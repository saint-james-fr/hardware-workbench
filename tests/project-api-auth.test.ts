import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { projectApi, HUMAN_TOKEN_HEADER } from '../scripts/vite-project-api';
import { makeTempProject } from '../src/harness/project';

const ROOT = join(import.meta.dirname, '..');
const TOKEN = 'test-human-session-token';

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

const getMiddleware = (root: string, token: string): Middleware => {
  const plugin = projectApi(root, { humanToken: token });
  const configure = plugin.configureServer as unknown as ConfigureHook | undefined;
  const handler = typeof configure === 'function' ? configure : configure?.handler;
  if (handler === undefined) throw new Error('projectApi did not register configureServer');
  let middleware: Middleware | null = null;
  handler.call(plugin, {
    middlewares: {
      use(fn: Middleware) {
        middleware = fn;
      },
    },
  });
  if (middleware === null) throw new Error('projectApi did not register middleware');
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

const setupProject = (): { project: string; root: string; middleware: Middleware } => {
  const project = makeTempProject({ name: 'auth-project' });
  const root = join(project, '..');
  temps.push(root);
  process.env.HWB_PROJECT_ROOTS = root;
  mkdirSync(join(project, 'locks'), { recursive: true });
  writeFileSync(
    join(project, 'locks/u2-pt2399.yaml'),
    [
      'ref: U2',
      'mpn: PT2399',
      'status: draft',
      'pinout:',
      '  "1": VCC',
      'evidence: []',
      '',
    ].join('\n'),
  );
  return { project, root, middleware: getMiddleware(ROOT, TOKEN) };
};

describe('human-only lock/bench channel auth', () => {
  it('returns 403 for forged lock/bench requests without the per-session token', async () => {
    const { project, middleware } = setupProject();
    const lockRel = 'locks/u2-pt2399.yaml';
    const lockPath = join(project, lockRel);

    const forgedLock = await invoke(middleware, {
      method: 'PUT',
      url: `/api/projects/auth-project/lock?path=${encodeURIComponent(lockRel)}`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actor: 'human', locked: true }),
    });
    expect(forgedLock.status).toBe(403);
    expect(JSON.parse(forgedLock.body).error).toContain('Human-channel token');
    expect(readFileSync(lockPath, 'utf8')).toContain('status: draft');
    expect(readFileSync(lockPath, 'utf8')).not.toContain('locked_by');

    const wrongToken = await invoke(middleware, {
      method: 'PUT',
      url: `/api/projects/auth-project/lock?path=${encodeURIComponent(lockRel)}`,
      headers: { 'content-type': 'application/json', [HUMAN_TOKEN_HEADER]: 'wrong-token' },
      body: JSON.stringify({ actor: 'human', locked: true }),
    });
    expect(wrongToken.status).toBe(403);
    expect(readFileSync(lockPath, 'utf8')).toContain('status: draft');

    const forgedBench = await invoke(middleware, {
      method: 'POST',
      url: '/api/projects/auth-project/bench',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ by: 'human', step: 1, result: 'pass' }),
    });
    expect(forgedBench.status).toBe(403);
    expect(existsSync(join(project, 'events/bench.jsonl'))).toBe(false);

    // Read-only API still works without the token (normal dev UX).
    const detail = await invoke(middleware, { method: 'GET', url: '/api/projects/auth-project' });
    expect(detail.status).toBe(200);
    expect(JSON.parse(detail.body).id).toBe('auth-project');

    // The served page's token authorizes the human-channel mutations.
    const validLock = await invoke(middleware, {
      method: 'PUT',
      url: `/api/projects/auth-project/lock?path=${encodeURIComponent(lockRel)}`,
      headers: { 'content-type': 'application/json', [HUMAN_TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ actor: 'human', locked: true }),
    });
    expect(validLock.status).toBe(200);
    const validLockBody = JSON.parse(validLock.body) as { lock: { status: string; locked_by: string } };
    expect(validLockBody.lock.status).toBe('locked');
    expect(validLockBody.lock.locked_by).toBe('human');
    expect(readFileSync(lockPath, 'utf8')).toContain('status: locked');

    const validBench = await invoke(middleware, {
      method: 'POST',
      url: '/api/projects/auth-project/bench',
      headers: { 'content-type': 'application/json', [HUMAN_TOKEN_HEADER]: TOKEN },
      body: JSON.stringify({ by: 'human', step: 1, result: 'pass' }),
    });
    expect(validBench.status).toBe(200);
    expect(readFileSync(join(project, 'events/bench.jsonl'), 'utf8')).toContain('"by":"human"');
  });

  it('injects the token into the served app page only and generates a fresh token per server', () => {
    const plugin = projectApi(ROOT, { humanToken: TOKEN });
    const transform = plugin.transformIndexHtml as unknown as (
      this: unknown,
      html: string,
      ctx: { path: string; filename: string },
    ) => string;
    const html = '<html><head><title>x</title></head><body></body></html>';
    const appHtml = transform.call(plugin, html, { path: '/app/', filename: join(ROOT, 'app/index.html') });
    expect(appHtml).toContain(`<meta name="hwb-human-token" content="${TOKEN}" />`);
    const embedHtml = transform.call(plugin, html, {
      path: '/embed/',
      filename: join(ROOT, 'embed/index.html'),
    });
    expect(embedHtml).not.toContain('hwb-human-token');

    const extract = (instance: ReturnType<typeof projectApi>): string => {
      const hook = instance.transformIndexHtml as unknown as (
        this: unknown,
        html: string,
        ctx: { path: string; filename: string },
      ) => string;
      const out = hook.call(instance, html, { path: '/app/', filename: join(ROOT, 'app/index.html') });
      return /content="([^"]+)"/.exec(out)?.[1] ?? '';
    };
    const tokenA = extract(projectApi(ROOT));
    const tokenB = extract(projectApi(ROOT));
    expect(tokenA.length).toBeGreaterThanOrEqual(32);
    expect(tokenA).not.toBe(tokenB);
  });
});
