import { randomBytes, timingSafeEqual } from 'node:crypto';
import { statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { IndexHtmlTransformContext, Plugin } from 'vite';
import { isAppSurfacePath } from '../src/shared/urls.js';
import {
  appendBenchEvent,
  discoverProjects,
  findProject,
  projectContentType,
  projectDetail,
  readProjectFile,
  resolveProjectPath,
  setProjectLock,
} from '../src/harness/project-registry.js';
import { readBenchWorkspace, readWorkspaceSettings, workspaceProjectRoots } from '../src/harness/workspace-data.js';

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

const parseBody = (body: string): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(body);
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
};

/** Header carrying the per-dev-server human-channel token injected into the served app page. */
export const HUMAN_TOKEN_HEADER = 'x-hwb-human-token';

export type ProjectApiOptions = {
  /** Override token for tests; production generates a fresh random token per dev server process. */
  humanToken?: string;
};

const tokenMatches = (expected: string, actual: string | string[] | undefined): boolean => {
  const candidate = Array.isArray(actual) ? actual[0] : actual;
  if (typeof candidate !== 'string' || candidate.length === 0) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(candidate, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
};

const etagMatches = (header: string | string[] | undefined, etag: string): boolean => {
  const raw = Array.isArray(header) ? header.join(',') : header;
  if (typeof raw !== 'string' || raw.trim().length === 0) return false;
  return raw.split(',').some((part) => {
    const value = part.trim();
    return value === '*' || value === etag || value === `W/${etag}`;
  });
};

/** Dev-only API for linked hardware projects (docs, variants, human locks, bench events). */
export const projectApi = (root: string, options: ProjectApiOptions = {}): Plugin => {
  const humanToken = options.humanToken ?? randomBytes(32).toString('hex');
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };
  const requireHumanToken = (req: IncomingMessage, res: ServerResponse): boolean => {
    if (tokenMatches(humanToken, req.headers[HUMAN_TOKEN_HEADER])) return true;
    json(res, 403, {
      error:
        'Human-channel token required for lock/bench mutations — open the app page from the dev server so it can send the per-session token',
    });
    return false;
  };

  return {
    name: 'hardware-project-api',
    transformIndexHtml(html: string, ctx: IndexHtmlTransformContext): string {
      const path = (ctx.path ?? '').split('?')[0] ?? '';
      const filename = (ctx.filename ?? '').replaceAll('\\', '/');
      if (!isAppSurfacePath(path) && !filename.endsWith('/app/index.html')) return html;
      const meta = `<meta name="hwb-human-token" content="${humanToken}" />`;
      return html.includes('</head>') ? html.replace('</head>', `    ${meta}\n  </head>`) : `${meta}\n${html}`;
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        const url = new URL(rawUrl, 'http://local');
        if (!url.pathname.startsWith('/api/projects')) return next();

        try {
          const roots = workspaceProjectRoots(root);
          if (url.pathname === '/api/projects' && req.method === 'GET') {
            json(res, 200, { items: discoverProjects(roots, root), roots });
            return;
          }

          const m = /^\/api\/projects\/([\w.-]+)(?:\/(content|lock|bench))?$/.exec(url.pathname);
          if (!m) {
            json(res, 404, { error: 'Not found' });
            return;
          }
          const projectId = m[1]!;
          const action = m[2] ?? null;
          const project = findProject(roots, projectId, root);
          if (!project) {
            json(res, 404, { error: `No project \`${projectId}\` in ${roots.join(', ')}` });
            return;
          }
          const authorName = readWorkspaceSettings(root).authorName;

          if (action === null && req.method === 'GET') {
            json(res, 200, projectDetail(project, { light: true }));
            return;
          }

          if (action === 'content' && req.method === 'GET') {
            const rel = url.searchParams.get('path');
            if (!rel) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const abs = resolveProjectPath(project.dir, rel, 'read');
            const info = statSync(abs, { bigint: true });
            const etag = `"${info.size.toString(16)}-${info.mtimeNs.toString(16)}"`;
            const lastModified = new Date(Number(info.mtimeMs)).toUTCString();
            res.setHeader('Cache-Control', 'private, no-cache');
            res.setHeader('ETag', etag);
            res.setHeader('Last-Modified', lastModified);
            if (etagMatches(req.headers['if-none-match'], etag)) {
              res.statusCode = 304;
              res.end();
              return;
            }
            const data = readProjectFile(project.dir, rel);
            res.statusCode = 200;
            res.setHeader('Content-Type', projectContentType(rel));
            res.setHeader('Content-Length', String(data.byteLength));
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.end(data);
            return;
          }

          if (action === 'bench' && req.method === 'GET') {
            json(res, 200, readBenchWorkspace(project, { variant: url.searchParams.get('variant') }));
            return;
          }

          if (action === 'bench' && req.method === 'POST') {
            const body = parseBody(await readBody(req));
            if (!requireHumanToken(req, res)) return;
            if (body.by !== undefined && body.by !== 'human') {
              json(res, 403, { error: 'Bench measurements are logged by a human' });
              return;
            }
            const event = appendBenchEvent(project.dir, {
              step: body.step as number | string,
              result: body.result as 'pass' | 'fail' | 'skip',
              ...(typeof body.scenario === 'string' && body.scenario.trim() ? { scenario: body.scenario.trim() } : {}),
              ...(body.measurement !== undefined ? { measurement: body.measurement as Record<string, unknown> } : {}),
              ...(typeof body.note === 'string' ? { note: body.note } : {}),
              ...(Array.isArray(body.selection) ? { selection: body.selection as string[] } : {}),
              ...(authorName ? { actor: authorName } : {}),
            });
            json(res, 200, { event });
            return;
          }

          if (action === 'lock' && req.method === 'PUT') {
            const rel = url.searchParams.get('path');
            if (!rel) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const body = parseBody(await readBody(req));
            if (!requireHumanToken(req, res)) return;
            if (body.actor !== 'human') {
              json(res, 403, { error: 'Only a human can lock or unlock physical facts' });
              return;
            }
            const locked = body.locked !== false;
            const lock = setProjectLock(project.dir, rel, {
              locked,
              actor: 'human',
              ...(authorName ? { authorName } : {}),
            });
            json(res, 200, { lock, project: findProject(roots, projectId, root) });
            return;
          }

          json(res, 405, { error: 'Method not allowed' });
        } catch (e) {
          json(res, 400, { error: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
};
