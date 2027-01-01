import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { deskApi } from '../scripts/vite-desk-api';
import { makeTempProject } from '../src/harness/project';
import { compileFromYaml } from '../src/engine/compile/pipeline';
import { deskToYamlLayout, patchYamlLayout } from '../src/engine/compile/emit/yaml-layout';

type Handler = (req: unknown, res: unknown, next: () => void) => Promise<void> | void;

const TOKEN = 'test-desk-token';
const NETLIST = readFileSync(join(import.meta.dirname, '../circuits/breadboard-debug.netlist.yaml'), 'utf8');

let project: string;
let handler: Handler;

const call = async (
  method: string,
  url: string,
  body?: unknown,
  token: string | null = TOKEN,
): Promise<{ status: number; json: Record<string, unknown> }> => {
  const req = Object.assign(new PassThrough(), {
    method,
    url,
    headers: token ? { 'x-hwb-desk-token': token } : {},
  });
  let status = 200;
  let text = '';
  const done = new Promise<void>((resolve) => {
    const res = {
      set statusCode(v: number) {
        status = v;
      },
      get statusCode() {
        return status;
      },
      setHeader: () => undefined,
      write: () => true,
      end: (chunk?: string) => {
        text = chunk ?? '';
        resolve();
      },
    };
    void handler(req, res, () => resolve());
  });
  req.end(body === undefined ? '' : JSON.stringify(body));
  await done;
  return { status, json: text ? (JSON.parse(text) as Record<string, unknown>) : {} };
};

beforeEach(() => {
  project = makeTempProject({ name: 'desk-api' });
  writeFileSync(join(project, 'circuits/v1.yaml'), NETLIST);
  const plugin = deskApi('/unused', { token: TOKEN, roots: () => [join(project, '..')] });
  let captured: Handler | null = null;
  (plugin.configureServer as (s: unknown) => void)({ middlewares: { use: (fn: Handler) => (captured = fn) } });
  handler = captured!;
});
afterEach(() => rmSync(join(project, '..'), { recursive: true, force: true }));

describe('desk API', () => {
  it('loads, autosaves with the token, refuses stale bases, and versions every change', async () => {
    const base = '/api/desk/desk-api/v1';
    const state = await call('GET', base);
    expect(state.status).toBe(200);
    expect(state.json.sidecar).toBeNull();

    const desk = compileFromYaml(String(state.json.yaml)).doc;
    desk.wires[0]!.color = 'purple';
    const yaml = patchYamlLayout(String(state.json.yaml), deskToYamlLayout(desk, parse(String(state.json.yaml))));

    expect((await call('PUT', base, { yaml, doc: desk, baseHash: state.json.yamlHash }, null)).status).toBe(403);
    const saved = await call('PUT', base, { yaml, doc: desk, baseHash: state.json.yamlHash });
    expect(saved.status).toBe(200);
    expect(readFileSync(join(project, 'circuits/v1.yaml'), 'utf8')).toContain('layout: desk');
    expect(JSON.parse(readFileSync(join(project, 'circuits/v1.desk.json'), 'utf8')).doc.wires[0].color).toBe('purple');

    const stale = await call('PUT', base, { yaml, doc: desk, baseHash: state.json.yamlHash });
    expect(stale.status).toBe(409);
    expect(stale.json.yamlHash).toBe(saved.json.yamlHash);

    // An agent edits the file directly: it shows up as an external version.
    writeFileSync(join(project, 'circuits/v1.yaml'), `${yaml}# agent touch\n`);
    const versions = await call('GET', `${base}/versions`);
    const list = versions.json.versions as { id: string; author: string }[];
    expect(list.map((v) => v.author)).toEqual(['external', 'human', 'external']);

    const first = list[2]!;
    const named = await call('PUT', `${base}/versions/${first.id}/label`, { label: 'Netlist only' });
    expect((named.json.version as { label: string }).label).toBe('Netlist only');
    const restored = await call('POST', `${base}/versions/${first.id}/restore`, {});
    expect(restored.status).toBe(200);
    expect(readFileSync(join(project, 'circuits/v1.yaml'), 'utf8')).toBe(NETLIST);
    const after = (await call('GET', `${base}/versions`)).json.versions as { author: string }[];
    expect(after[0]!.author).toBe('restore');
    expect(after).toHaveLength(4);
  });

  it('asks for the token before a restore or a name', async () => {
    const base = '/api/desk/desk-api/v1/versions';
    const [first] = (await call('GET', base)).json.versions as { id: string; label?: string }[];
    expect((await call('POST', `${base}/${first!.id}/restore`, {}, null)).status).toBe(403);
    expect((await call('PUT', `${base}/${first!.id}/label`, { label: 'x' }, 'wrong')).status).toBe(403);
    expect((await call('GET', base)).json.versions).toEqual([first]);
  });

  it('refuses a netlist change sent as a layout save', async () => {
    const base = '/api/desk/desk-api/v1';
    const state = await call('GET', base);
    const yaml = String(state.json.yaml).replace('unconnected: [U1.6, ', 'unconnected: [');
    const saved = await call('PUT', base, { yaml, doc: {}, baseHash: state.json.yamlHash });
    expect([saved.status, saved.json.code]).toEqual([422, 'INTENT_CHANGED']);
  });

  it('tells an open desk about a save and about an edit made to the file', async () => {
    const base = '/api/desk/desk-api/v1';
    const state = await call('GET', base);
    const sent: string[] = [];
    const req = Object.assign(new PassThrough(), { method: 'GET', url: `${base}/events`, headers: {} });
    const res = { statusCode: 0, setHeader: () => undefined, write: (line: string) => sent.push(line) };
    await handler(req, res, () => undefined);
    const events = () =>
      sent
        .filter((line) => line.startsWith('data: '))
        .map((line) => JSON.parse(line.slice(6)) as { version: { author: string }; clientId?: string });
    try {
      const desk = compileFromYaml(String(state.json.yaml)).doc;
      const yaml = patchYamlLayout(String(state.json.yaml), deskToYamlLayout(desk, parse(String(state.json.yaml))));
      await call('PUT', base, { yaml, doc: desk, baseHash: state.json.yamlHash, clientId: 'tab-1' });
      expect(events().at(-1)).toMatchObject({ version: { author: 'human' }, clientId: 'tab-1' });
      writeFileSync(join(project, 'circuits/v1.yaml'), `${yaml}# agent touch\n`);
      await vi.waitFor(() => expect(events().at(-1)!.version.author).toBe('external'), 5_000);
    } finally {
      req.emit('close');
    }
  });

  it('404s unknown projects and variants', async () => {
    expect((await call('GET', '/api/desk/nope/v1')).status).toBe(404);
    expect((await call('GET', '/api/desk/desk-api/nope')).status).toBe(404);
  });
});
