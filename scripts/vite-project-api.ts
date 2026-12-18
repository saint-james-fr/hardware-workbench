import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import {
  appendBenchEvent,
  discoverProjects,
  findProject,
  projectContentType,
  projectDetail,
  projectRoots,
  readProjectFile,
  setProjectLock,
} from '../src/harness/project-registry.js';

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

/** Dev-only API for linked hardware projects (docs, variants, human locks, bench events). */
export const projectApi = (root: string): Plugin => {
  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };

  return {
    name: 'hardware-project-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const rawUrl = req.url ?? '';
        const url = new URL(rawUrl, 'http://local');
        if (!url.pathname.startsWith('/api/projects')) return next();

        try {
          const roots = projectRoots();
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

          if (action === null && req.method === 'GET') {
            json(res, 200, projectDetail(project));
            return;
          }

          if (action === 'content' && req.method === 'GET') {
            const rel = url.searchParams.get('path');
            if (!rel) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const data = readProjectFile(project.dir, rel);
            res.statusCode = 200;
            res.setHeader('Content-Type', projectContentType(rel));
            res.end(data);
            return;
          }

          if (action === 'bench' && req.method === 'POST') {
            const body = parseBody(await readBody(req));
            if (body.by !== undefined && body.by !== 'human') {
              json(res, 403, { error: 'Bench measurements are logged by a human' });
              return;
            }
            const event = appendBenchEvent(project.dir, {
              step: body.step as number | string,
              result: body.result as 'pass' | 'fail' | 'skip',
              ...(body.measurement !== undefined
                ? { measurement: body.measurement as Record<string, unknown> }
                : {}),
              ...(typeof body.note === 'string' ? { note: body.note } : {}),
              ...(Array.isArray(body.selection) ? { selection: body.selection as string[] } : {}),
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
            if (body.actor !== 'human') {
              json(res, 403, { error: 'Only a human can lock or unlock physical facts' });
              return;
            }
            const locked = body.locked !== false;
            const lock = setProjectLock(project.dir, rel, { locked, actor: 'human' });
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
