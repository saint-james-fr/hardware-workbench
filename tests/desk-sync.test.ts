// The browser half of autosave against the real desk API and real files: only the network and the
// page around it are stand-ins.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { deskApi } from '../scripts/vite-desk-api';
import { DeskSync, type DeskSyncStatus } from '../src/app/desk-sync';
import { Store } from '../src/app/store';
import { commitAgentVersion, listVersions, readVersion, restoreVersion } from '../src/harness/desk-state';
import { makeTempProject } from '../src/harness/project';

type Handler = (req: unknown, res: unknown, next: () => void) => Promise<void> | void;
type Reply = { status: number; text: string };

const NETLIST = readFileSync(join(import.meta.dirname, '../circuits/breadboard-debug.netlist.yaml'), 'utf8');
const REL = 'circuits/v1.yaml';

let project: string;
let handler: Handler;
let metaToken: string;
let pageToken: string;
let online: boolean;
/** Runs once, while the next request is on its way. */
let meanwhile: (() => void) | null;
let sockets: { emit(data: string): void; close(): void }[];
const open: DeskSync[] = [];

const server = (token: string): Handler => {
  const plugin = deskApi('/unused', { token, roots: () => [join(project, '..')] });
  let captured: Handler | null = null;
  (plugin.configureServer as (s: unknown) => void)({ middlewares: { use: (fn: Handler) => (captured = fn) } });
  return captured!;
};

const request = (method: string, url: string, headers: Record<string, string>, body: string): Promise<Reply> =>
  new Promise((resolve) => {
    const req = Object.assign(new PassThrough(), { method, url, headers });
    const res = {
      statusCode: 200,
      setHeader: () => undefined,
      write: () => true,
      end: (text = '') => resolve({ status: res.statusCode, text }),
    };
    void handler(req, res, () => resolve({ status: 404, text: '' }));
    req.end(body);
  });

class FakeEventSource {
  onmessage: ((e: { data: string }) => void) | null = null;
  onopen: (() => void) | null = null;
  private readonly req = Object.assign(new PassThrough(), { method: 'GET', headers: {} });
  constructor(url: string) {
    Object.assign(this.req, { url });
    const write = (chunk: string): boolean => {
      const data = /^data: (.*)$/m.exec(chunk)?.[1];
      if (data) this.onmessage?.({ data });
      return true;
    };
    void handler(
      this.req,
      { statusCode: 200, setHeader: () => undefined, write, end: () => undefined },
      () => undefined,
    );
    sockets.push({ emit: (data) => this.onmessage?.({ data }), close: () => this.close() });
  }
  close(): void {
    this.req.emit('close');
  }
}

const settle = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const yamlFile = (): string => join(project, REL);
const sidecar = () => JSON.parse(readFileSync(join(project, 'circuits/v1.desk.json'), 'utf8')).doc as Store['doc'];

const openDesk = async () => {
  const store = new Store();
  const statuses: DeskSyncStatus[] = [];
  const external: (string | undefined)[] = [];
  const sync = new DeskSync(store, 'desk-sync', 'v1', {
    onStatus: (s) => statuses.push(s),
    onNetlist: () => undefined,
    onExternal: (v) => external.push(v?.author),
    onVersions: () => undefined,
  });
  store.replace((await sync.load()).doc);
  sync.start();
  open.push(sync);
  await settle(5);
  return { store, sync, statuses, external };
};

beforeEach(() => {
  project = makeTempProject({ name: 'desk-sync' });
  writeFileSync(yamlFile(), NETLIST);
  metaToken = pageToken = 'token-1';
  online = true;
  sockets = [];
  meanwhile = null;
  handler = server(pageToken);
  const meta = { getAttribute: () => metaToken, setAttribute: (_: string, value: string) => void (metaToken = value) };
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { querySelector: () => meta }));
  vi.stubGlobal('location', { href: 'http://127.0.0.1/desk/' });
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    if (!online) throw new TypeError('fetch failed');
    if (!String(url).includes('/api/'))
      return new Response(`<html><head><meta name="hwb-desk-token" content="${pageToken}"></head></html>`);
    meanwhile?.();
    meanwhile = null;
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const { status, text } = await request(init.method ?? 'GET', String(url), headers, String(init.body ?? ''));
    return new Response(text, { status });
  });
});
afterEach(() => {
  for (const sync of open.splice(0)) sync.stop();
  for (const socket of sockets) socket.close();
  vi.unstubAllGlobals();
  rmSync(join(project, '..'), { recursive: true, force: true });
});

describe('a desk that cannot save', () => {
  it('asks before leaving while the server is down', async () => {
    const { store, sync, statuses } = await openDesk();
    online = false;
    store.update((d) => void (d.name = 'edited'));
    await sync.flush();
    expect(statuses.at(-1)?.kind).toBe('offline');
    expect(sync.leaving()).toBe(true);
  });

  it('takes the new token after a server restart and saves', async () => {
    const { store, sync } = await openDesk();
    pageToken = 'token-2';
    handler = server(pageToken);
    store.update((d) => void (d.name = 'after restart'));
    await sync.flush();
    expect(sidecar().name).toBe('after restart');
    expect(sync.unsaved).toBe(false);
  });

  it('says what is wrong with an unreadable circuit file instead of "unreachable"', async () => {
    const { store, sync, statuses } = await openDesk();
    writeFileSync(yamlFile(), NETLIST.replace(/type: resistor/, 'type: warp-core'));
    store.update((d) => void (d.name = 'edited'));
    await sync.flush();
    const last = statuses.at(-1)!;
    expect(last.kind).toBe('error');
    expect('message' in last && last.message).toMatch(/warp-core/);
    expect(sync.leaving()).toBe(true);
  });
});

describe('a version restored', () => {
  const withProgram = async () => {
    const desk = await openDesk();
    const { store, sync } = desk;
    store.update((d) => void (d.parts[0]!.data = 'Z29vZA=='));
    await sync.flush();
    const good = listVersions(project, 'v1', REL)[0]!;
    await sync.label(good, 'good program');
    store.update((d) => void (d.parts[0]!.data = 'YmFk'), { history: false });
    await sync.flush();
    return { ...desk, good };
  };

  it('puts a stored program back on the desk, and the next edit keeps it', async () => {
    const { store, sync, good } = await withProgram();
    await sync.restore(good);
    expect(store.doc.parts[0]!.data).toBe('Z29vZA==');
    store.update((d) => void (d.name = 'next edit'));
    await sync.flush();
    expect(sidecar().parts[0]!.data).toBe('Z29vZA==');
  });

  it('reaches an open desk when the CLI or an agent did it', async () => {
    const { store, sync, good, external } = await withProgram();
    restoreVersion(project, 'v1', REL, good.id);
    await vi.waitFor(() => expect(external).toContain('restore'), { timeout: 3000 });
    expect(store.doc.parts[0]!.data).toBe('Z29vZA==');
    store.update((d) => void (d.name = 'next edit'));
    await sync.flush();
    expect(sidecar().parts[0]!.data).toBe('Z29vZA==');
  });
});

describe('an outside edit', () => {
  const resistor = (store: Store) => store.doc.parts.find((p) => p.def === 'resistor')!;

  it('is announced even when the agent commits it at once', async () => {
    const { external } = await openDesk();
    writeFileSync(yamlFile(), `${readFileSync(yamlFile(), 'utf8')}# touch\n`);
    commitAgentVersion(project, 'v1', REL, 'touched');
    await vi.waitFor(() => expect(external).toContain('agent'), { timeout: 3000 });
  });

  it('does not bring back parts deleted on the desk, nor values changed there', async () => {
    const { store, sync, external } = await openDesk();
    const gone = store.doc.parts.find((p) => p.def !== 'resistor' && p.pins.length === 2)!.id;
    const kept = resistor(store).id;
    store.update((d) => {
      d.parts = d.parts.filter((p) => p.id !== gone);
      d.parts.find((p) => p.id === kept)!.value = 4321;
    });
    await sync.flush();
    const wires = store.doc.wires.length;
    const check = (): void => {
      expect(store.doc.parts.some((p) => p.id === gone)).toBe(false);
      expect(store.doc.parts.find((p) => p.id === kept)!.value).toBe(4321);
      expect(store.doc.wires).toHaveLength(wires);
    };
    writeFileSync(yamlFile(), `${readFileSync(yamlFile(), 'utf8')}# a comment\n`);
    await vi.waitFor(() => expect(external).toHaveLength(1), { timeout: 3000 });
    check();
    // A real netlist edit, of something else.
    const doc = parse(readFileSync(yamlFile(), 'utf8')) as { nets: Record<string, string[]> };
    const net = Object.keys(doc.nets)[0]!;
    writeFileSync(yamlFile(), readFileSync(yamlFile(), 'utf8').replace(`${net}:`, `${net}_RENAMED:`));
    await vi.waitFor(() => expect(external).toHaveLength(2), { timeout: 3000 });
    check();
    // And the same with the desk closed meanwhile.
    sync.stop();
    writeFileSync(yamlFile(), `${readFileSync(yamlFile(), 'utf8')}# closed\n`);
    const again = await openDesk();
    expect(again.store.doc.parts.some((p) => p.id === gone)).toBe(false);
    expect(again.store.doc.parts.find((p) => p.id === kept)!.value).toBe(4321);
  });

  it('goes away completely with two quick undos', async () => {
    const { store, sync, external } = await openDesk();
    store.update((d) => void (d.name = 'mine'));
    await sync.flush();
    const before = readFileSync(yamlFile(), 'utf8');
    const ref = Object.entries(
      (parse(before) as { parts: Record<string, { type: string; value?: string }> }).parts,
    ).find(([, p]) => p.type === 'resistor')!;
    writeFileSync(yamlFile(), before.replace(new RegExp(`(${ref[0]}:.*value: )[^,}]+`), '$133k'));
    await vi.waitFor(() => expect(external).toHaveLength(1), { timeout: 3000 });
    store.undo();
    store.undo();
    await sync.flush();
    const after = parse(readFileSync(yamlFile(), 'utf8')) as { parts: Record<string, { value: unknown }> };
    expect(after.parts[ref[0]]!.value).toEqual(ref[1].value);
  });

  it('ends a preview, banner included', async () => {
    const { store, sync, statuses, external } = await openDesk();
    store.update((d) => void (d.name = 'mine'));
    await sync.flush();
    await sync.preview(listVersions(project, 'v1', REL).at(-1)!);
    writeFileSync(yamlFile(), `${readFileSync(yamlFile(), 'utf8')}# a comment\n`);
    await vi.waitFor(() => expect(external).toHaveLength(1), { timeout: 3000 });
    expect(store.peeking).toBe(false);
    expect(statuses.at(-1)?.kind).not.toBe('preview');
  });
});

describe('"Update netlist from desk"', () => {
  const moveOneEnd = (store: Store): void =>
    store.update((d) => {
      const r = d.parts.find((p) => p.def === 'resistor')!;
      d.parts = d.parts.filter((p) => p !== r);
    });

  it('makes its own version, so the netlist before the click can be restored', async () => {
    const { store, sync } = await openDesk();
    moveOneEnd(store);
    await sync.flush();
    const before = readFileSync(yamlFile(), 'utf8');
    await sync.updateNetlistFromDesk();
    expect(readFileSync(yamlFile(), 'utf8')).not.toBe(before);
    const texts = listVersions(project, 'v1', REL).map((v) => readVersion(project, 'v1', REL, v.id).yaml);
    expect(texts).toContain(before);
  });

  it('uses the desk, not the old version being looked at', async () => {
    const { store, sync } = await openDesk();
    moveOneEnd(store);
    await sync.flush();
    const parts = store.doc.parts.length;
    await sync.preview(listVersions(project, 'v1', REL).at(-1)!);
    await sync.updateNetlistFromDesk();
    expect(Object.keys((parse(readFileSync(yamlFile(), 'utf8')) as { parts: object }).parts)).toHaveLength(parts);
  });

  it('saves an edit made while it is on its way', async () => {
    const { store, sync } = await openDesk();
    moveOneEnd(store);
    await sync.flush();
    meanwhile = () => store.update((d) => void (d.name = 'meanwhile'));
    await sync.updateNetlistFromDesk();
    await sync.flush();
    expect(sidecar().name).toBe('meanwhile');
  });
});

it('keeps both desks in History when two of them save within seconds', async () => {
  const a = await openDesk();
  const b = await openDesk();
  a.store.update((d) => void (d.name = 'desk A'));
  await a.sync.flush();
  await settle(20);
  b.store.update((d) => void (d.parts[0]!.data = 'Qg=='));
  await b.sync.flush();
  const saved = listVersions(project, 'v1', REL).map((v) => readVersion(project, 'v1', REL, v.id).doc);
  expect(saved.map((d) => [d?.name === 'desk A', d?.parts[0]!.data])).toEqual([
    [true, 'Qg=='],
    [true, undefined],
    [false, undefined],
  ]);
});
