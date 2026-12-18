import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKSPACE_TOKEN_HEADER, workspaceApi } from '../scripts/vite-workspace-api';
import { makeTempProject, validateProject } from '../src/harness/project';

const ROOT = join(import.meta.dirname, '..');
const TOKEN = 'test-workspace-session-token';

type Middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => unknown;
type ConfigureHook =
  | ((this: unknown, server: unknown) => void)
  | { handler: (this: unknown, server: unknown) => void };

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
  options: { reveal?: (absPath: string) => void } = {},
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

const setupProject = (): { project: string; root: string; middleware: Middleware } => {
  const project = makeTempProject({ name: 'ws-api' });
  const root = join(project, '..');
  temps.push(root);
  process.env.HWB_PROJECT_ROOTS = root;
  writeFileSync(join(project, 'spec/goals.md'), '# Goals\n\noriginal\n', 'utf8');
  mkdirSync(join(project, 'events'), { recursive: true });
  const middleware = getMiddleware(ROOT, TOKEN);
  return { project, root, middleware };
};

const parse = <T = Record<string, unknown>>(body: string): T => JSON.parse(body) as T;

describe('workspaceApi token injection', () => {
  it('injects the workspace token into /workspace/ HTML only and generates fresh tokens per instance', () => {
    const plugin = workspaceApi(ROOT, { humanToken: TOKEN });
    const transform = plugin.transformIndexHtml as unknown as (
      this: unknown,
      html: string,
      ctx: { path: string; filename: string },
    ) => string;
    const html = '<html><head><title>x</title></head><body></body></html>';
    const expected = `<meta name="hwb-workspace-token" content="${TOKEN}" />`;

    expect(
      transform.call(plugin, html, { path: '/workspace/', filename: join(ROOT, 'workspace/index.html') }),
    ).toContain(expected);
    expect(
      transform.call(plugin, html, { path: '/workspace', filename: join(ROOT, 'workspace/index.html') }),
    ).toContain(expected);
    expect(
      transform.call(plugin, html, { path: '/workspace/index.html', filename: join(ROOT, 'workspace/index.html') }),
    ).toContain(expected);
    expect(
      transform.call(plugin, html, { path: '/other', filename: join(ROOT, 'workspace/index.html') }),
    ).toContain(expected);
    expect(
      transform.call(plugin, html, { path: '/app/', filename: join(ROOT, 'app/index.html') }),
    ).not.toContain('hwb-workspace-token');
    expect(
      transform.call(plugin, html, { path: '/embed/', filename: join(ROOT, 'embed/index.html') }),
    ).not.toContain('hwb-workspace-token');

    const extract = (instance: ReturnType<typeof workspaceApi>): string => {
      const hook = instance.transformIndexHtml as unknown as (
        this: unknown,
        html: string,
        ctx: { path: string; filename: string },
      ) => string;
      const out = hook.call(instance, html, {
        path: '/workspace/',
        filename: join(ROOT, 'workspace/index.html'),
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
    const editedDoc = parse<{ doc: { path: string; title: string; content: string; edited: boolean; locked: boolean } }>(
      edited.body,
    ).doc;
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
    const lockBody = parse<{ lock: { locked: boolean; by: string; at: string; note?: string }; docLocks: Record<string, unknown> }>(
      lock.body,
    );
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
});
