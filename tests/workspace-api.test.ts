import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKSPACE_TOKEN_HEADER, workspaceApi } from '../scripts/vite-workspace-api';
import { makeTempProject, validateProject } from '../src/harness/project';
import type { EdaOpenPlan } from '../src/harness/workspace-open';
import { defaultWorkspaceSettings } from '../src/shared/workspace-settings';

const ROOT = join(import.meta.dirname, '..');
const TOKEN = 'test-workspace-session-token';

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => unknown;
type ConfigureHook = ((this: unknown, server: unknown) => void) | { handler: (this: unknown, server: unknown) => void };

const temps: string[] = [];
const originalRoots = process.env.HWB_PROJECT_ROOTS;

afterEach(() => {
  if (originalRoots === undefined) delete process.env.HWB_PROJECT_ROOTS;
  else process.env.HWB_PROJECT_ROOTS = originalRoots;
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const getMiddleware = (
  root: string,
  token: string,
  options: {
    reveal?: (absPath: string) => void;
    launch?: (plan: EdaOpenPlan) => void | Promise<void>;
    settingsPath?: string;
  } = {},
): Middleware => {
  const plugin = workspaceApi(root, { humanToken: token, ...options });
  const configure = plugin.configureServer as unknown as ConfigureHook | undefined;
  const handler = typeof configure === 'function' ? configure : configure?.handler;
  if (handler === undefined) throw new Error('workspaceApi did not register configureServer');
  let middleware: Middleware | null = null;
  handler.call(plugin, {
    middlewares: {
      use(fn: Middleware) {
        middleware = fn;
      },
    },
  });
  if (middleware === null) throw new Error('workspaceApi did not register middleware');
  return middleware;
};

const invoke = async (
  middleware: Middleware,
  options: { method: string; url: string; headers?: Record<string, string>; body?: string },
): Promise<{ status: number; body: string; headers: Record<string, string>; nextCalled: boolean }> => {
  const req = new Readable({ read() {} }) as unknown as IncomingMessage;
  Object.assign(req, {
    method: options.method,
    url: options.url,
    headers: options.headers ?? {},
  });
  req.push(options.body ?? '');
  req.push(null);
  let status = 200;
  let body = '';
  const headers: Record<string, string> = {};
  const res = {
    get statusCode() {
      return status;
    },
    set statusCode(value: number) {
      status = value;
    },
    setHeader(name: string, value: string | number | readonly string[]) {
      headers[name.toLowerCase()] = Array.isArray(value) ? value.join(',') : String(value);
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) body += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    },
  } as unknown as ServerResponse;
  let nextCalled = false;
  await middleware(req, res, () => {
    nextCalled = true;
  });
  return { status, body, headers, nextCalled };
};

const jsonHeaders = (token?: string): Record<string, string> => ({
  'content-type': 'application/json',
  ...(token ? { [WORKSPACE_TOKEN_HEADER]: token } : {}),
});

const setupProject = (): {
  project: string;
  root: string;
  middleware: Middleware;
  settingsPath: string;
} => {
  const project = makeTempProject({ name: 'ws-api' });
  const root = join(project, '..');
  temps.push(root);
  process.env.HWB_PROJECT_ROOTS = root;
  writeFileSync(join(project, 'spec/goals.md'), '# Goals\n\noriginal\n', 'utf8');
  mkdirSync(join(project, 'events'), { recursive: true });
  const settingsPath = join(root, '.hwb', 'workspace-settings.json');
  const middleware = getMiddleware(ROOT, TOKEN, { settingsPath });
  return { project, root, middleware, settingsPath };
};

const parse = <T = Record<string, unknown>>(body: string): T => JSON.parse(body) as T;

describe('workspaceApi token injection', () => {
  it('injects the workspace token into the application HTML only and generates fresh tokens per instance', () => {
    const plugin = workspaceApi(ROOT, { humanToken: TOKEN });
    const transform = plugin.transformIndexHtml as unknown as (
      this: unknown,
      html: string,
      ctx: { path: string; filename: string },
    ) => string;
    const html = '<html><head><title>x</title></head><body></body></html>';
    const expected = `<meta name="hwb-workspace-token" content="${TOKEN}" />`;

    expect(transform.call(plugin, html, { path: '/app/', filename: join(ROOT, 'app/index.html') })).toContain(expected);
    expect(transform.call(plugin, html, { path: '/app', filename: join(ROOT, 'app/index.html') })).toContain(expected);
    expect(transform.call(plugin, html, { path: '/app/index.html', filename: join(ROOT, 'app/index.html') })).toContain(
      expected,
    );
    expect(transform.call(plugin, html, { path: '/other', filename: join(ROOT, 'app/index.html') })).toContain(
      expected,
    );
    expect(transform.call(plugin, html, { path: '/desk/', filename: join(ROOT, 'desk/index.html') })).not.toContain(
      'hwb-workspace-token',
    );

    const extract = (instance: ReturnType<typeof workspaceApi>): string => {
      const hook = instance.transformIndexHtml as unknown as (
        this: unknown,
        html: string,
        ctx: { path: string; filename: string },
      ) => string;
      const out = hook.call(instance, html, {
        path: '/app/',
        filename: join(ROOT, 'app/index.html'),
      });
      return /content="([^"]+)"/.exec(out)?.[1] ?? '';
    };
    const tokenA = extract(workspaceApi(ROOT));
    const tokenB = extract(workspaceApi(ROOT));
    expect(tokenA.length).toBeGreaterThanOrEqual(32);
    expect(tokenA).not.toBe(tokenB);
  });
});

describe('workspaceApi read endpoints', () => {
  it('serves overview/spec/bench publicly and returns JSON 404 for missing projects', async () => {
    const { project, middleware } = setupProject();

    const overview = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/overview',
    });
    expect(overview.status).toBe(200);
    const overviewBody = parse<{ projectId: string; stages: unknown[] }>(overview.body);
    expect(overviewBody.projectId).toBe('ws-api');
    expect(overviewBody.stages).toHaveLength(7);

    const spec = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/spec',
    });
    expect(spec.status).toBe(200);
    const specBody = parse<{ docs: Array<{ path: string; content: string }> }>(spec.body);
    expect(specBody.docs.some((doc) => doc.path === 'spec/goals.md' && doc.content.includes('original'))).toBe(true);

    const bench = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/bench',
    });
    expect(bench.status).toBe(200);
    expect(Array.isArray(parse<{ scenarios: unknown[] }>(bench.body).scenarios)).toBe(true);

    const missing = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/no-such-project/overview',
    });
    expect(missing.status).toBe(404);
    expect(parse<{ error: string }>(missing.body).error).toContain('No project');

    const notFound = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/whatever',
    });
    expect(notFound.status).toBe(404);

    const outside = await invoke(middleware, { method: 'GET', url: '/api/projects/ws-api' });
    expect(outside.nextCalled).toBe(true);
    expect(existsSync(join(project, 'events/session.jsonl'))).toBe(false);
  });

  it('serves BOM revisions and diff publicly, with 404 for unknown revisions', async () => {
    const { project, middleware } = setupProject();
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-a.yaml'),
      'revision: 2026-12-19-a\nreason: "first"\nitems:\n  - { ref: R1, mpn: "10k", qty: 1 }\n',
      'utf8',
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-b.yaml'),
      'revision: 2026-12-19-b\nreason: "second"\nitems:\n  - { ref: R1, mpn: "22k", qty: 2 }\n',
      'utf8',
    );
    writeFileSync(join(project, 'bom/variants/prototype-v1/current.yaml'), 'revision: 2026-12-19-b\n', 'utf8');

    const current = await invoke(middleware, { method: 'GET', url: '/api/workspace/projects/ws-api/bom' });
    expect(current.status).toBe(200);
    const body = parse<{
      currentRevision: string;
      selected: { revision: string; items: Array<{ ref: string; mpn: string }> };
      previousRevision: string;
      diff: Array<{ ref: string; status: string }>;
      versions: Array<{ revision: string }>;
    }>(current.body);
    expect(body.currentRevision).toBe('2026-12-19-b');
    expect(body.selected.revision).toBe('2026-12-19-b');
    expect(body.selected.items[0]).toMatchObject({ ref: 'R1', mpn: '22k' });
    expect(body.previousRevision).toBe('2026-12-19-a');
    expect(body.diff).toMatchObject([{ ref: 'R1', status: 'changed' }]);
    expect(body.versions.map((v) => v.revision)).toEqual(['2026-12-19-a', '2026-12-19-b']);

    const first = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/bom?revision=2026-12-19-a',
    });
    expect(first.status).toBe(200);
    const firstBody = parse<{ selected: { revision: string }; previousRevision: string | null; diff: unknown[] }>(
      first.body,
    );
    expect(firstBody.selected.revision).toBe('2026-12-19-a');
    expect(firstBody.previousRevision).toBeNull();
    expect(firstBody.diff).toEqual([]);

    const missing = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/bom?revision=2099-01-01-z',
    });
    expect(missing.status).toBe(404);
    expect(parse<{ code: string }>(missing.body).code).toBe('BOM_REVISION_NOT_FOUND');
  });

  it('serves project content with ETag revalidation (304 avoids re-sending the file)', async () => {
    const { middleware } = setupProject();
    const url = '/api/workspace/projects/ws-api/content?path=spec%2Fgoals.md';
    const first = await invoke(middleware, { method: 'GET', url });
    expect(first.status).toBe(200);
    expect(first.body).toContain('original');
    expect(first.headers.etag).toMatch(/^".+"$/);
    expect(first.headers['cache-control']).toContain('no-cache');
    const revalidated = await invoke(middleware, {
      method: 'GET',
      url,
      headers: { 'if-none-match': first.headers.etag! },
    });
    expect(revalidated.status).toBe(304);
    expect(revalidated.body).toBe('');
    expect(revalidated.headers.etag).toBe(first.headers.etag);
  });

  it('exports/imports BOM and attaches orders through token-protected action endpoints', async () => {
    const { project, middleware } = setupProject();
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-a.yaml'),
      'revision: 2026-12-19-a\nreason: "first"\nitems:\n  - { ref: R1, mpn: "10k", qty: 1 }\n',
      'utf8',
    );
    writeFileSync(join(project, 'bom/variants/prototype-v1/current.yaml'), 'revision: 2026-12-19-a\n', 'utf8');

    const forged = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/bom-export',
      headers: jsonHeaders(),
      body: JSON.stringify({ vendor: 'digikey' }),
    });
    expect(forged.status).toBe(403);

    const exported = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/bom-export',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ vendor: 'digikey', revision: '2026-12-19-a' }),
    });
    expect(exported.status).toBe(200);
    const exportBody = parse<{ artifact: string; rows: number }>(exported.body);
    expect(exportBody.artifact).toMatch(/^bom\/variants\/prototype-v1\/exports\/digikey-2026-12-19-a-.*\.csv$/);
    expect(exportBody.rows).toBe(1);
    expect(existsSync(join(project, exportBody.artifact))).toBe(true);

    const csv = 'ref,mpn,qty\nR1,10k,1\nR2,22k,1\n';
    const imported = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/bom-import',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        fileName: 'supplier.csv',
        dataUrl: `data:text/csv;base64,${Buffer.from(csv).toString('base64')}`,
        reason: 'supplier upload',
        revision: '2026-12-19-b',
      }),
    });
    expect(imported.status).toBe(200);
    expect(parse<{ revision: string }>(imported.body).revision).toBe('2026-12-19-b');
    expect(readFileSync(join(project, 'bom/variants/prototype-v1/current.yaml'), 'utf8')).toContain(
      'revision: 2026-12-19-b',
    );

    const order = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/order-attach',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        files: [
          {
            name: 'invoice.pdf',
            dataUrl: `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n').toString('base64')}`,
          },
        ],
        vendor: 'digikey',
        bomRevision: '2026-12-19-b',
        kind: 'parts',
        orderId: 'order-1',
      }),
    });
    expect(order.status).toBe(200);
    const orderBody = parse<{ orderId: string; indexPath: string }>(order.body);
    expect(orderBody.orderId).toBe('order-1');
    expect(existsSync(join(project, orderBody.indexPath))).toBe(true);
  });
  it('creates variants and BOM revisions through token-protected endpoints and scopes reads by variant', async () => {
    const { project, middleware } = setupProject();
    const forgedVariant = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/variants',
      headers: jsonHeaders(),
      body: JSON.stringify({ id: 'rev-2' }),
    });
    expect(forgedVariant.status).toBe(403);

    const created = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/variants',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ id: 'rev-2', name: 'Rev 2' }),
    });
    expect(created.status).toBe(200);
    expect(parse<{ id: string; path: string }>(created.body)).toMatchObject({
      id: 'rev-2',
      path: 'circuits/rev-2.yaml',
    });
    expect(existsSync(join(project, 'bom/variants/rev-2/current.yaml'))).toBe(true);

    const revision = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/bom-revision',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ variant: 'rev-2', reason: 'first rev2 BOM', revision: '2026-12-19-a' }),
    });
    expect(revision.status).toBe(200);
    expect(parse<{ variant: string; versionPath: string }>(revision.body)).toMatchObject({
      variant: 'rev-2',
      versionPath: 'bom/variants/rev-2/versions/2026-12-19-a.yaml',
    });

    const proto = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/bom?variant=rev-2',
    });
    expect(proto.status).toBe(200);
    expect(parse<{ variant: string; versions: Array<{ revision: string }> }>(proto.body)).toMatchObject({
      variant: 'rev-2',
      versions: [{ revision: '2026-12-19-a' }],
    });

    const overview = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/overview?variant=rev-2',
    });
    expect(overview.status).toBe(200);
    expect(parse<{ variantId: string; bom: { variant: string; revision: string } }>(overview.body)).toMatchObject({
      variantId: 'rev-2',
      bom: { variant: 'rev-2', revision: '2026-12-19-a' },
    });
  });
});

describe('workspaceApi mutation auth + writes', () => {
  it('returns 403 for forged mutations and 200 with the workspace token', async () => {
    const { project, middleware } = setupProject();
    const specRel = 'spec/goals.md';
    const specPath = join(project, specRel);

    // Without token: every mutation is rejected and no files change.
    const forgedSpec = await invoke(middleware, {
      method: 'PUT',
      url: `/api/workspace/projects/ws-api/spec?path=${encodeURIComponent(specRel)}`,
      headers: jsonHeaders(),
      body: JSON.stringify({ path: specRel, content: '# Goals\nforged\n' }),
    });
    expect(forgedSpec.status).toBe(403);
    expect(parse<{ error: string; code: string }>(forgedSpec.body).code).toBe('WORKSPACE_TOKEN_REQUIRED');
    expect(readFileSync(specPath, 'utf8')).toContain('original');

    const wrongToken = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/comments',
      headers: jsonHeaders('wrong-token'),
      body: JSON.stringify({ doc: specRel, body: 'forged' }),
    });
    expect(wrongToken.status).toBe(403);
    expect(existsSync(join(project, 'events/comments.jsonl'))).toBe(false);

    for (const [method, url, body] of [
      ['PUT', `/api/workspace/projects/ws-api/spec?path=${encodeURIComponent(specRel)}`, { content: 'x' }],
      ['POST', '/api/workspace/projects/ws-api/comments', { doc: specRel, body: 'x' }],
      ['PUT', `/api/workspace/projects/ws-api/doc-lock?path=${encodeURIComponent(specRel)}`, { locked: true }],
      ['POST', '/api/workspace/projects/ws-api/decisions', { topic: 't', decision: 'd' }],
      ['POST', '/api/workspace/projects/ws-api/bench', { step: 1, result: 'pass' }],
    ] as const) {
      const res = await invoke(middleware, {
        method,
        url,
        headers: jsonHeaders(),
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(403);
    }
    expect(existsSync(join(project, 'events/bench.jsonl'))).toBe(false);
    expect(existsSync(join(project, 'doc-locks.json'))).toBe(false);

    // Valid token: edit spec, comment, doc-lock freeze + conflict, decision, bench.
    const edited = await invoke(middleware, {
      method: 'PUT',
      url: `/api/workspace/projects/ws-api/spec?path=${encodeURIComponent(specRel)}`,
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ path: specRel, content: '# Goals\n\nedited\n', summary: 'edit goals' }),
    });
    expect(edited.status).toBe(200);
    const editedDoc = parse<{
      doc: { path: string; title: string; content: string; edited: boolean; locked: boolean };
    }>(edited.body).doc;
    expect(editedDoc).toMatchObject({
      path: specRel,
      title: 'Goals',
      content: '# Goals\n\nedited\n',
      edited: true,
      locked: false,
    });
    expect(readFileSync(specPath, 'utf8')).toContain('edited');

    const comment = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/comments',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ doc: specRel, body: 'looks good', quote: 'edited' }),
    });
    expect(comment.status).toBe(200);
    const commentBody = parse<{ comment: { id: string; by: string; doc: string; body: string; quote?: string } }>(
      comment.body,
    ).comment;
    expect(commentBody).toMatchObject({ by: 'human', doc: specRel, body: 'looks good', quote: 'edited' });
    expect(commentBody.id.length).toBeGreaterThan(0);
    expect(readFileSync(join(project, 'events/comments.jsonl'), 'utf8')).toContain('looks good');

    const lock = await invoke(middleware, {
      method: 'PUT',
      url: `/api/workspace/projects/ws-api/doc-lock?path=${encodeURIComponent(specRel)}`,
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ locked: true, note: 'freeze' }),
    });
    expect(lock.status).toBe(200);
    const lockBody = parse<{
      lock: { locked: boolean; by: string; at: string; note?: string };
      docLocks: Record<string, unknown>;
    }>(lock.body);
    expect(lockBody.lock).toMatchObject({ locked: true, by: 'human', note: 'freeze' });
    expect(lockBody.docLocks[specRel]).toEqual(lockBody.lock);
    expect(readFileSync(join(project, 'doc-locks.json'), 'utf8')).toContain('"version": 1');

    const frozen = await invoke(middleware, {
      method: 'PUT',
      url: `/api/workspace/projects/ws-api/spec?path=${encodeURIComponent(specRel)}`,
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ content: '# Goals\nfrozen write\n' }),
    });
    expect(frozen.status).toBe(409);
    expect(parse<{ code: string; error: string }>(frozen.body).code).toBe('DOC_FROZEN');
    expect(readFileSync(specPath, 'utf8')).toContain('edited');
    expect(readFileSync(specPath, 'utf8')).not.toContain('frozen write');

    const unlocked = await invoke(middleware, {
      method: 'PUT',
      url: `/api/workspace/projects/ws-api/doc-lock?path=${encodeURIComponent(specRel)}`,
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ locked: false }),
    });
    expect(unlocked.status).toBe(200);
    expect(parse<{ lock: { locked: boolean } }>(unlocked.body).lock.locked).toBe(false);

    const decision = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/decisions',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        topic: 'spec.goals',
        decision: 'keep it simple',
        rejected: ['complex'],
        refs: [specRel],
        scene: 1,
        supersedes: 'spec.goals@1',
        note: 'reviewed',
      }),
    });
    expect(decision.status).toBe(200);
    const decisionBody = parse<{ decision: Record<string, unknown> }>(decision.body).decision;
    expect(decisionBody).toMatchObject({
      kind: 'decision',
      scene: 1,
      by: 'human',
      topic: 'spec.goals',
      decision: 'keep it simple',
      rejected: ['complex'],
      refs: [specRel],
      supersedes: 'spec.goals@1',
      note: 'reviewed',
    });
    expect(readFileSync(join(project, 'decisions/log.jsonl'), 'utf8')).toContain('keep it simple');

    const bench = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/bench',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        scenario: 'j2',
        step: 'check-net',
        result: 'pass',
        measurement: { ohms: 0.2 },
        probes: { red: { net: 'AUDIO_R' } },
        selection: ['J2', 'AUDIO_R'],
        note: 'continuity',
      }),
    });
    expect(bench.status).toBe(200);
    const benchBody = parse<{ event: Record<string, unknown> }>(bench.body).event;
    expect(benchBody).toMatchObject({
      kind: 'bench.step',
      scene: 5,
      by: 'human',
      scenario: 'j2',
      step: 'check-net',
      result: 'pass',
      probes: { red: { net: 'AUDIO_R' } },
      selection: ['J2', 'AUDIO_R'],
      note: 'continuity',
    });
    expect(readFileSync(join(project, 'events/bench.jsonl'), 'utf8')).toContain('"scenario":"j2"');

    const jsonlErrors = validateProject(project).findings.filter((f) => f.code.startsWith('JSONL'));
    expect(jsonlErrors).toEqual([]);

    // Spec read reflects the comment, doc lock entry and decision.
    const specView = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/spec',
    });
    const specBody = parse<{
      docs: Array<{ path: string; locked: boolean; edited: boolean }>;
      comments: unknown[];
      decisions: Array<{ topic?: string }>;
      docLocks: Record<string, { locked: boolean }>;
    }>(specView.body);
    expect(specBody.docs.find((d) => d.path === specRel)?.locked).toBe(false);
    expect(specBody.comments).toHaveLength(1);
    expect(specBody.decisions.some((d) => d.topic === 'spec.goals')).toBe(true);
    expect(specBody.docLocks[specRel]?.locked).toBe(false);
  });

  it('rejects path traversal and malformed bodies with JSON errors and no writes outside the project', async () => {
    const { project, middleware } = setupProject();
    const outside = join(project, '..', 'escaped.md');

    for (const badPath of [
      '../escaped.md',
      'spec/../../escaped.md',
      'spec/../escaped.md',
      '/etc/passwd',
      'other/doc.md',
      'spec/file.txt',
    ]) {
      const res = await invoke(middleware, {
        method: 'PUT',
        url: `/api/workspace/projects/ws-api/spec?path=${encodeURIComponent(badPath)}`,
        headers: jsonHeaders(TOKEN),
        body: JSON.stringify({ content: 'pwned' }),
      });
      expect([400, 403]).toContain(res.status);
      expect(parse<{ error: string }>(res.body).error.length).toBeGreaterThan(0);
    }
    expect(existsSync(outside)).toBe(false);
    expect(existsSync(join(project, 'spec/file.txt'))).toBe(false);
    expect(readFileSync(join(project, 'spec/goals.md'), 'utf8')).toContain('original');

    const badComment = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/comments',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ doc: '../spec/goals.md', body: 'x' }),
    });
    expect(badComment.status).toBe(400);

    const badLock = await invoke(middleware, {
      method: 'PUT',
      url: `/api/workspace/projects/ws-api/doc-lock?path=${encodeURIComponent('../outside')}`,
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ locked: true }),
    });
    expect(badLock.status).toBe(400);

    const missingQuery = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/projects/ws-api/spec',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ content: 'x' }),
    });
    expect(missingQuery.status).toBe(400);

    const badJson = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/decisions',
      headers: jsonHeaders(TOKEN),
      body: '{not json',
    });
    expect(badJson.status).toBe(400);
    expect(parse<{ error: string }>(badJson.body).error).toContain('Invalid JSON');

    const missingProject = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ghost/decisions',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ topic: 't', decision: 'd' }),
    });
    expect(missingProject.status).toBe(404);

    const wrongMethod = await invoke(middleware, {
      method: 'DELETE',
      url: '/api/workspace/projects/ws-api/spec',
      headers: jsonHeaders(TOKEN),
    });
    expect(wrongMethod.status).toBe(405);
    expect(existsSync(join(project, 'events/comments.jsonl'))).toBe(false);
    expect(existsSync(join(project, 'doc-locks.json'))).toBe(false);
  });
});

describe('workspaceApi reveal EDA folder', () => {
  it('reveals only contained EDA paths and requires the workspace token', async () => {
    const project = makeTempProject({ name: 'ws-reveal' });
    const root = join(project, '..');
    temps.push(root);
    process.env.HWB_PROJECT_ROOTS = root;
    mkdirSync(join(project, 'eda/demo'), { recursive: true });
    const revealed: string[] = [];
    const middleware = getMiddleware(ROOT, TOKEN, { reveal: (abs) => revealed.push(abs) });
    const call = (body: unknown, headers = jsonHeaders(TOKEN)) =>
      invoke(middleware, {
        method: 'POST',
        url: '/api/workspace/projects/ws-reveal/reveal',
        headers,
        body: JSON.stringify(body),
      });

    expect((await call({ path: 'eda/demo' }, jsonHeaders())).status).toBe(403);
    expect((await call({ path: '../outside' })).status).toBe(400);
    expect((await call({ path: 'spec' })).status).toBe(400);
    expect((await call({ path: 'eda/../spec' })).status).toBe(400);
    expect((await call({ path: 'eda/missing' })).status).toBe(404);
    const ok = await call({ path: 'eda/demo' });
    expect(ok.status).toBe(200);
    expect(parse<{ ok: boolean; path: string }>(ok.body)).toEqual({ ok: true, path: 'eda/demo' });
    expect(revealed).toEqual([realpathSync(join(project, 'eda/demo'))]);
  });
});

describe('workspaceApi open EDA file in desktop app', () => {
  it('launches only contained EDA/PCB files with the workspace token and resolves EasyEDA projects', async () => {
    const project = makeTempProject({ name: 'ws-open' });
    const root = join(project, '..');
    temps.push(root);
    process.env.HWB_PROJECT_ROOTS = root;
    mkdirSync(join(project, 'eda/kicad'), { recursive: true });
    writeFileSync(join(project, 'eda/kicad/board.kicad_pcb'), '(kicad_pcb)', 'utf8');
    writeFileSync(join(project, 'eda/kicad/notes.md'), '# notes\n', 'utf8');
    mkdirSync(join(project, 'eda/easy/pcb'), { recursive: true });
    writeFileSync(join(project, 'eda/easy/demo.eprj3'), '{}\n', 'utf8');
    writeFileSync(join(project, 'eda/easy/pcb/PCB1.epcb2'), '{}\n', 'utf8');
    const launched: EdaOpenPlan[] = [];
    const middleware = getMiddleware(ROOT, TOKEN, {
      launch: (plan) => {
        launched.push(plan);
      },
    });
    const call = (body: unknown, headers = jsonHeaders(TOKEN)) =>
      invoke(middleware, {
        method: 'POST',
        url: '/api/workspace/projects/ws-open/open',
        headers,
        body: JSON.stringify(body),
      });

    expect((await call({ path: 'eda/kicad/board.kicad_pcb' }, jsonHeaders())).status).toBe(403);
    expect((await call({ path: '../outside.eprj3' })).status).toBe(400);
    expect((await call({ path: 'spec/goals.md' })).status).toBe(400);
    expect((await call({ path: 'eda/kicad/notes.md' })).status).toBe(400);
    expect((await call({ path: 'eda/kicad/missing.kicad_pcb' })).status).toBe(404);
    expect(launched).toHaveLength(0);

    const kicad = await call({ path: 'eda/kicad/board.kicad_pcb' });
    expect(kicad.status).toBe(200);
    expect(parse<{ ok: boolean; path: string; opened: string; app: string }>(kicad.body)).toEqual({
      ok: true,
      path: 'eda/kicad/board.kicad_pcb',
      opened: 'eda/kicad/board.kicad_pcb',
      app: 'KiCad PCB Editor',
    });
    expect(launched).toHaveLength(1);
    expect(launched[0]?.targetPath).toBe(realpathSync(join(project, 'eda/kicad/board.kicad_pcb')));

    const easyeda = await call({ path: 'eda/easy/pcb/PCB1.epcb2' });
    expect(easyeda.status).toBe(200);
    expect(parse<{ ok: boolean; path: string; opened: string; app: string }>(easyeda.body)).toEqual({
      ok: true,
      path: 'eda/easy/pcb/PCB1.epcb2',
      opened: 'eda/easy/demo.eprj3',
      app: 'EasyEDA Pro',
    });
    expect(launched[1]?.targetPath).toBe(realpathSync(join(project, 'eda/easy/demo.eprj3')));
  });

  it('surfaces launcher failures as a 500 error', async () => {
    const project = makeTempProject({ name: 'ws-open-fail' });
    const root = join(project, '..');
    temps.push(root);
    process.env.HWB_PROJECT_ROOTS = root;
    mkdirSync(join(project, 'eda/kicad'), { recursive: true });
    writeFileSync(join(project, 'eda/kicad/board.kicad_pcb'), '(kicad_pcb)', 'utf8');
    const middleware = getMiddleware(ROOT, TOKEN, {
      launch: () => {
        throw new Error('KiCad not installed');
      },
    });
    const result = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-open-fail/open',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ path: 'eda/kicad/board.kicad_pcb' }),
    });
    expect(result.status).toBe(500);
    expect(parse<{ error: string }>(result.body).error).toContain('KiCad not installed');
  });
});

describe('workspaceApi scaffold', () => {
  it('requires the token and only scaffolds inside configured roots', async () => {
    const { root, middleware } = setupProject();

    const forged = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(),
      body: JSON.stringify({ dir: join(root, 'forged-pedal') }),
    });
    expect(forged.status).toBe(403);
    expect(existsSync(join(root, 'forged-pedal'))).toBe(false);

    const created = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'new-pedal') }),
    });
    expect(created.status).toBe(200);
    const result = parse<{ id: string; dir: string; name: string }>(created.body);
    expect(result).toEqual({ id: 'new-pedal', dir: join(root, 'new-pedal'), name: 'new-pedal' });
    expect(existsSync(join(result.dir, 'hwb.yaml'))).toBe(true);

    const relative = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: 'relative-pedal' }),
    });
    expect(relative.status).toBe(200);
    expect(parse<{ dir: string }>(relative.body).dir).toBe(join(root, 'relative-pedal'));

    const outside = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, '..', 'escaped-pedal') }),
    });
    expect(outside.status).toBe(400);
    expect(parse<{ code: string }>(outside.body).code).toBe('OUTSIDE_ROOTS');
    expect(existsSync(join(root, '..', 'escaped-pedal'))).toBe(false);

    const nonEmpty = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'new-pedal') }),
    });
    expect(nonEmpty.status).toBe(409);
    expect(parse<{ code: string }>(nonEmpty.body).code).toBe('TARGET_NOT_EMPTY');

    const badName = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'Bad Name') }),
    });
    expect(badName.status).toBe(400);
    expect(parse<{ code: string }>(badName.body).code).toBe('INVALID_NAME');

    const wrongMethod = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/scaffold',
    });
    expect(wrongMethod.status).toBe(405);
  });

  it('deletes a project by moving it to trash, token-protected', async () => {
    const { project, root, middleware } = setupProject();

    const forged = await invoke(middleware, {
      method: 'DELETE',
      url: '/api/workspace/projects/ws-api',
      headers: jsonHeaders(),
    });
    expect(forged.status).toBe(403);
    expect(existsSync(project)).toBe(true);

    const deleted = await invoke(middleware, {
      method: 'DELETE',
      url: '/api/workspace/projects/ws-api',
      headers: jsonHeaders(TOKEN),
    });
    expect(deleted.status).toBe(200);
    const result = parse<{ ok: boolean; id: string; dir: string; trashedTo: string }>(deleted.body);
    expect(result.ok).toBe(true);
    expect(result.id).toBe('ws-api');
    expect(result.dir).toBe(project);
    expect(existsSync(project)).toBe(false);
    expect(existsSync(join(result.trashedTo, 'hwb.yaml'))).toBe(true);
    expect(result.trashedTo.startsWith(join(root, '.hwb-trash'))).toBe(true);

    const missing = await invoke(middleware, {
      method: 'DELETE',
      url: '/api/workspace/projects/ws-api',
      headers: jsonHeaders(TOKEN),
    });
    expect(missing.status).toBe(404);
  });
});

describe('workspaceApi folder picker listing', () => {
  it('lists folders only with the workspace token and guards paths', async () => {
    const { root, middleware } = setupProject();
    mkdirSync(join(root, 'projects-a'));
    mkdirSync(join(root, 'projects-b'));
    const forbidden = await invoke(middleware, {
      method: 'GET',
      url: `/api/workspace/fs?path=${encodeURIComponent(root)}`,
    });
    expect(forbidden.status).toBe(403);
    expect(parse<{ code: string }>(forbidden.body).code).toBe('WORKSPACE_TOKEN_REQUIRED');
    const listed = await invoke(middleware, {
      method: 'GET',
      url: `/api/workspace/fs?path=${encodeURIComponent(root)}`,
      headers: jsonHeaders(TOKEN),
    });
    expect(listed.status).toBe(200);
    const body = parse<{ path: string; dirs: Array<{ name: string; path: string }> }>(listed.body);
    expect(body.path).toBe(root);
    expect(body.dirs.map((dir) => dir.name)).toEqual(['projects-a', 'projects-b', 'ws-api']);
    const missing = await invoke(middleware, {
      method: 'GET',
      url: `/api/workspace/fs?path=${encodeURIComponent(join(root, 'missing'))}`,
      headers: jsonHeaders(TOKEN),
    });
    expect(missing.status).toBe(400);
    expect(parse<{ code: string }>(missing.body).code).toBe('NOT_FOUND');
  });
});

describe('workspaceApi settings + scaffold options', () => {
  const defaults = defaultWorkspaceSettings();

  it('serves settings publicly and protects validated writes with the workspace token', async () => {
    const { middleware, settingsPath } = setupProject();

    const initial = await invoke(middleware, { method: 'GET', url: '/api/workspace/settings' });
    expect(initial.status).toBe(200);
    expect(parse(initial.body)).toMatchObject({
      settings: defaults,
      defaults,
      envOverride: true,
      effectiveRoots: [process.env.HWB_PROJECT_ROOTS],
    });
    const initialTools = parse<{ toolsStatus: Array<{ key: string; available: boolean }> }>(initial.body).toolsStatus;
    expect(initialTools.map((tool) => tool.key)).toEqual(['pdftotext', 'easyedaCli', 'kicadCli']);
    expect(initialTools.every((tool) => typeof tool.available === 'boolean')).toBe(true);

    const forged = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(),
      body: JSON.stringify({ edaGitPolicy: 'track' }),
    });
    expect(forged.status).toBe(403);
    expect(parse<{ code: string }>(forged.body).code).toBe('WORKSPACE_TOKEN_REQUIRED');
    expect(existsSync(settingsPath)).toBe(false);

    const wrongToken = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders('wrong-token'),
      body: JSON.stringify({ edaGitPolicy: 'track' }),
    });
    expect(wrongToken.status).toBe(403);
    expect(existsSync(settingsPath)).toBe(false);

    const badAdapter = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ adapters: { schematic: 'bogus' } }),
    });
    expect(badAdapter.status).toBe(400);
    expect(parse<{ code: string; error: string }>(badAdapter.body).code).toBe('INVALID_ADAPTER');
    expect(parse<{ error: string }>(badAdapter.body).error).toContain('easyeda-mcp');

    const badGit = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ edaGitPolicy: 'nope' }),
    });
    expect(badGit.status).toBe(400);
    expect(parse<{ code: string }>(badGit.body).code).toBe('INVALID_GIT_POLICY');

    const malformed = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(TOKEN),
      body: '{bad json',
    });
    expect(malformed.status).toBe(400);
    expect(parse<{ code: string }>(malformed.body).code).toBe('INVALID_JSON');

    const saved = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        adapters: { schematic: 'kicad', pcb: 'skidl' },
        edaGitPolicy: 'track',
        projectRoots: ['~/projects/one'],
        verificationMode: 'desk-analysis',
        defaultVariantName: 'rev-2',
        authorName: 'Maxence',
        gateStrictness: 'strict',
        tools: { pdftotext: '/opt/homebrew/bin/pdftotext' },
        retention: { deskHistoryMaxVersions: 40, deskHistoryMaxAgeDays: 14 },
      }),
    });
    expect(saved.status).toBe(200);
    const savedSettings = {
      ...defaults,
      adapters: { schematic: 'kicad', pcb: 'skidl' },
      edaGitPolicy: 'track',
      projectRoots: ['~/projects/one'],
      verificationMode: 'desk-analysis',
      defaultVariantName: 'rev-2',
      authorName: 'Maxence',
      gateStrictness: 'strict',
      tools: { pdftotext: '/opt/homebrew/bin/pdftotext', easyedaCli: '', kicadCli: '' },
      retention: { deskHistoryMaxVersions: 40, deskHistoryMaxAgeDays: 14 },
    };
    expect(parse<{ settings: unknown }>(saved.body).settings).toEqual(savedSettings);
    expect(JSON.parse(readFileSync(settingsPath, 'utf8'))).toEqual(savedSettings);

    const readBack = await invoke(middleware, { method: 'GET', url: '/api/workspace/settings' });
    expect(readBack.status).toBe(200);
    expect(parse<{ settings: unknown }>(readBack.body).settings).toEqual(savedSettings);

    const wrongMethod = await invoke(middleware, { method: 'POST', url: '/api/workspace/settings' });
    expect(wrongMethod.status).toBe(405);
  });

  it('uses workspace settings as scaffold defaults and accepts per-project overrides', async () => {
    const { root, middleware } = setupProject();

    const saveDefaults = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        adapters: { schematic: 'kicad', pcb: 'skidl' },
        edaGitPolicy: 'manifest_only',
      }),
    });
    expect(saveDefaults.status).toBe(200);

    const fromDefaults = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'settings-pedal') }),
    });
    expect(fromDefaults.status).toBe(200);
    const defaultsManifest = readFileSync(join(root, 'settings-pedal', 'hwb.yaml'), 'utf8');
    expect(defaultsManifest).toMatch(/^\s*schematic:\s*kicad(?:\s+#.*)?$/m);
    expect(defaultsManifest).toMatch(/^\s*pcb:\s*skidl(?:\s+#.*)?$/m);
    expect(defaultsManifest).toMatch(/^\s*git_policy:\s*manifest_only(?:\s+#.*)?$/m);
    expect(existsSync(join(root, 'settings-pedal', 'circuits', 'prototype-v1.yaml'))).toBe(true);
    expect(readFileSync(join(root, 'settings-pedal', 'decisions', 'log.jsonl'), 'utf8')).toContain('verification.mode');

    const overridden = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        dir: join(root, 'override-pedal'),
        adapters: { schematic: 'easyeda-mcp', pcb: 'import-only' },
        edaGitPolicy: 'track',
      }),
    });
    expect(overridden.status).toBe(200);
    const overrideManifest = readFileSync(join(root, 'override-pedal', 'hwb.yaml'), 'utf8');
    expect(overrideManifest).toMatch(/^\s*schematic:\s*easyeda-mcp(?:\s+#.*)?$/m);
    expect(overrideManifest).toMatch(/^\s*pcb:\s*import-only(?:\s+#.*)?$/m);
    expect(overrideManifest).toMatch(/^\s*git_policy:\s*track(?:\s+#.*)?$/m);

    const overriddenMode = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'mode-b-pedal'), verificationMode: 'desk-analysis' }),
    });
    expect(overriddenMode.status).toBe(200);
    expect(readFileSync(join(root, 'mode-b-pedal', 'decisions', 'log.jsonl'), 'utf8')).toContain('Mode B');

    const badAdapter = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'bad-adapter'), adapters: { schematic: 'bogus' } }),
    });
    expect(badAdapter.status).toBe(400);
    expect(parse<{ code: string }>(badAdapter.body).code).toBe('INVALID_ADAPTER');
    expect(existsSync(join(root, 'bad-adapter'))).toBe(false);

    const badGit = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'bad-git'), edaGitPolicy: 'bogus' }),
    });
    expect(badGit.status).toBe(400);
    expect(parse<{ code: string }>(badGit.body).code).toBe('INVALID_GIT_POLICY');
    expect(existsSync(join(root, 'bad-git'))).toBe(false);
  });

  it('attaches the configured author identity to human workspace writes', async () => {
    const { project, middleware } = setupProject();
    const save = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ authorName: 'Maxence' }),
    });
    expect(save.status).toBe(200);
    const decision = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/decisions',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ topic: 'spec.goals', decision: 'Keep it simple' }),
    });
    expect(decision.status).toBe(200);
    const body = parse<{ decision: { by: string; actor?: string } }>(decision.body);
    expect(body.decision.by).toBe('human');
    expect(body.decision.actor).toBe('Maxence');
    expect(validateProject(project).findings.some((finding) => finding.severity === 'error')).toBe(false);
  });

  it('persists build defaults, scaffolds them, and updates project/variant config through the config endpoint', async () => {
    const { root, middleware } = setupProject();
    const save = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/settings',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        buildMedium: 'pcb',
        deskMode: 'skip',
        assembly: { smd: 'direct' },
      }),
    });
    expect(save.status).toBe(200);
    expect(
      parse<{ settings: { buildMedium: string; deskMode: string; assembly: unknown } }>(save.body).settings,
    ).toMatchObject({
      buildMedium: 'pcb',
      deskMode: 'skip',
      assembly: { smd: 'direct' },
    });

    const scaffold = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/scaffold',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dir: join(root, 'pcb-default') }),
    });
    expect(scaffold.status).toBe(200);
    const manifest = readFileSync(join(root, 'pcb-default', 'hwb.yaml'), 'utf8');
    expect(manifest).toContain('build_medium: pcb');
    expect(manifest).toContain('desk: skip');
    expect(manifest).toContain('smd: direct');

    const before = await invoke(middleware, { method: 'GET', url: '/api/workspace/projects/pcb-default/overview' });
    expect(before.status).toBe(200);
    expect(
      parse<{ buildConfig: { effective: { deskSkipped: boolean; buildMedium: string } } }>(before.body).buildConfig
        .effective,
    ).toMatchObject({ deskSkipped: true, buildMedium: 'pcb' });

    const noToken = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/pcb-default/config',
      headers: jsonHeaders(),
      body: JSON.stringify({ variant: { id: 'prototype-v1', deskMode: 'auto' } }),
    });
    expect(noToken.status).toBe(403);

    const updated = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/pcb-default/config',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({
        project: { deskMode: 'auto' },
        variant: {
          id: 'prototype-v1',
          buildMedium: 'perfboard',
          assembly: { smd: 'breakout', breakouts: ['bob-13655'] },
        },
      }),
    });
    expect(updated.status).toBe(200);
    expect(parse<{ changed: string[] }>(updated.body).changed).toEqual(
      expect.arrayContaining(['project.desk', 'variant.prototype-v1.build_medium', 'variant.prototype-v1.assembly']),
    );
    const after = await invoke(middleware, { method: 'GET', url: '/api/workspace/projects/pcb-default/overview' });
    expect(
      parse<{ buildConfig: { effective: { deskSkipped: boolean; buildMedium: string; assembly: unknown } } }>(
        after.body,
      ).buildConfig.effective,
    ).toMatchObject({
      deskSkipped: false,
      buildMedium: 'perfboard',
      assembly: { smd: 'breakout', breakouts: ['bob-13655'] },
    });
  });
});

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n3sAAAAASUVORK5CYII=';

describe('workspaceApi notes + assets + image attachments', () => {
  it('refuses a save that started from an older text, and adds a note after the current one', async () => {
    const { project, middleware } = setupProject();
    const put = async (url: string, body: unknown) =>
      invoke(middleware, { method: 'PUT', url, headers: jsonHeaders(TOKEN), body: JSON.stringify(body) });
    const notes = '/api/workspace/projects/ws-api/notes';
    const spec = `/api/workspace/projects/ws-api/spec?path=${encodeURIComponent('spec/goals.md')}`;
    const file = join(project, 'notes/notes.md');

    expect((await put(notes, { content: 'one\n', baseContent: '' })).status).toBe(200);
    for (const url of [notes, spec]) {
      const stale = await put(url, { content: 'mine', baseContent: 'older text' });
      expect(stale.status).toBe(409);
      expect(parse<{ code: string }>(stale.body).code).toBe('DOC_CHANGED');
    }
    expect((await put(notes, { append: 'two\n' })).status).toBe(200);
    expect(readFileSync(file, 'utf8')).toBe('one\n\ntwo\n');
  });

  it('reads/writes notes and uploads assets behind the workspace token', async () => {
    const { project, middleware } = setupProject();

    const emptyNotes = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/notes',
    });
    expect(emptyNotes.status).toBe(200);
    expect(parse<{ path: string; content: string; exists: boolean }>(emptyNotes.body)).toMatchObject({
      path: 'notes/notes.md',
      content: '',
      exists: false,
    });

    const forgedUpload = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/assets',
      headers: jsonHeaders(),
      body: JSON.stringify({ dataUrl: PNG_DATA_URL }),
    });
    expect(forgedUpload.status).toBe(403);
    expect(existsSync(join(project, 'assets/notes'))).toBe(false);

    const uploaded = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/assets',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dataUrl: PNG_DATA_URL }),
    });
    expect(uploaded.status).toBe(200);
    const asset = parse<{ asset: { path: string; url: string; contentType: string; bytes: number } }>(
      uploaded.body,
    ).asset;
    expect(asset.path).toMatch(/^assets\/notes\/[a-f0-9]{16}\.png$/);
    expect(asset.contentType).toBe('image/png');
    expect(existsSync(join(project, asset.path))).toBe(true);

    const content = await invoke(middleware, {
      method: 'GET',
      url: `/api/workspace/projects/ws-api/content?path=${encodeURIComponent(asset.path)}`,
    });
    expect(content.status).toBe(200);
    expect(content.headers['content-type']).toBe('image/png');
    expect(content.headers['x-content-type-options']).toBe('nosniff');

    const badUpload = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/assets',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}` }),
    });
    expect(badUpload.status).toBe(400);
    expect(parse<{ code: string }>(badUpload.body).code).toBe('INVALID_IMAGE');

    const forgedNotes = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/projects/ws-api/notes',
      headers: jsonHeaders(),
      body: JSON.stringify({ content: '# Notes\n' }),
    });
    expect(forgedNotes.status).toBe(403);
    expect(existsSync(join(project, 'notes/notes.md'))).toBe(false);

    const savedNotes = await invoke(middleware, {
      method: 'PUT',
      url: '/api/workspace/projects/ws-api/notes',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ content: `# Notes\n\n![scope](../${asset.path})\n`, summary: 'Added note' }),
    });
    expect(savedNotes.status).toBe(200);
    expect(parse<{ content: string; exists: boolean }>(savedNotes.body)).toMatchObject({
      path: 'notes/notes.md',
      exists: true,
    });
    expect(readFileSync(join(project, 'notes/notes.md'), 'utf8')).toContain(asset.path);

    const loadedNotes = await invoke(middleware, {
      method: 'GET',
      url: '/api/workspace/projects/ws-api/notes',
    });
    expect(parse<{ content: string }>(loadedNotes.body).content).toContain(asset.path);
  });

  it('persists images on comments and bench events with validation', async () => {
    const { project, middleware } = setupProject();
    const uploaded = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/assets',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ dataUrl: PNG_DATA_URL }),
    });
    const assetPath = parse<{ asset: { path: string } }>(uploaded.body).asset.path;

    const comment = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/comments',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ doc: 'spec/goals.md', body: 'photo attached', images: [assetPath] }),
    });
    expect(comment.status).toBe(200);
    expect(parse<{ comment: { images?: string[] } }>(comment.body).comment.images).toEqual([assetPath]);
    expect(readFileSync(join(project, 'events/comments.jsonl'), 'utf8')).toContain(assetPath);

    const bench = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/bench',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ step: 2, result: 'fail', images: [assetPath], note: 'OL' }),
    });
    expect(bench.status).toBe(200);
    expect(parse<{ event: { images?: string[] } }>(bench.body).event.images).toEqual([assetPath]);
    expect(readFileSync(join(project, 'events/bench.jsonl'), 'utf8')).toContain(assetPath);

    const badComment = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/comments',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ doc: 'spec/goals.md', body: 'bad', images: ['assets/notes/missing.png'] }),
    });
    expect(badComment.status).toBe(400);
    expect(parse<{ code: string }>(badComment.body).code).toBe('INVALID_IMAGE_PATH');

    const badBench = await invoke(middleware, {
      method: 'POST',
      url: '/api/workspace/projects/ws-api/bench',
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ step: 2, result: 'fail', images: ['../escape.png'] }),
    });
    expect(badBench.status).toBe(400);
  });
});

describe('workspaceApi schematic emit', () => {
  it('requires the workspace token and saves the schematic PDF from the variant netlist', async () => {
    const { project, middleware } = setupProject();
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(
      join(project, 'circuits/proto.yaml'),
      'name: Proto v1\nmeta: { board: bb830 }\nparts:\n  R1: { type: resistor, value: 1k }\n  R2: { type: resistor, value: 2k }\nnets:\n  A: [R1.1, R2.1]\n  B: [R1.2, R2.2]\n',
      'utf8',
    );
    const url = '/api/workspace/projects/ws-api/schematic-emit';
    const denied = await invoke(middleware, {
      method: 'POST',
      url,
      headers: jsonHeaders(),
      body: JSON.stringify({ variantId: 'proto' }),
    });
    expect(denied.status).toBe(403);

    const ok = await invoke(middleware, {
      method: 'POST',
      url,
      headers: jsonHeaders(TOKEN),
      body: JSON.stringify({ variantId: 'proto' }),
    });
    expect(ok.status).toBe(200);
    const result = parse<{ artifact: string; variantId: string; sheets: number }>(ok.body);
    expect(result.variantId).toBe('proto');
    expect(result.artifact).toBe('reports/schematic/proto-schematic.pdf');
    expect(result.sheets).toBeGreaterThan(0);
    expect(readFileSync(join(project, result.artifact)).subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });
});
