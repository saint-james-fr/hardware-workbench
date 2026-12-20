import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

const SLUG = /^[\w.-]+$/;

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

/** Dev-only: read/write desk JSON under `agent-out/` (same tree MCP uses). */
export const agentOutApi = (root: string): Plugin => {
  const dir = path.join(root, 'agent-out');

  const json = (res: ServerResponse, status: number, body: unknown): void => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };

  return {
    name: 'agent-out-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url?.split('?')[0] ?? '';
        if (!url.startsWith('/api/workspaces')) return next();

        try {
          if (url === '/api/workspaces' && req.method === 'GET') {
            fs.mkdirSync(dir, { recursive: true });
            const items = fs
              .readdirSync(dir)
              .filter((f) => f.endsWith('.breadboard.json'))
              .map((f) => {
                const slug = f.slice(0, -'.breadboard.json'.length);
                const stat = fs.statSync(path.join(dir, f));
                let name = slug;
                try {
                  const doc = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { name?: string };
                  if (typeof doc.name === 'string' && doc.name.trim()) name = doc.name.trim();
                } catch {
                  /* keep slug */
                }
                return { slug, name, updatedAt: stat.mtimeMs };
              })
              .sort((a, b) => b.updatedAt - a.updatedAt);
            json(res, 200, { items });
            return;
          }

          const m = /^\/api\/workspaces\/([\w.-]+)$/.exec(url);
          if (!m) {
            json(res, 404, { error: 'Not found' });
            return;
          }
          const slug = m[1];
          if (!SLUG.test(slug)) {
            json(res, 400, { error: 'Bad slug' });
            return;
          }
          const file = path.join(dir, `${slug}.breadboard.json`);

          if (req.method === 'GET') {
            if (!fs.existsSync(file)) {
              json(res, 404, { error: 'Not found' });
              return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(fs.readFileSync(file, 'utf8'));
            return;
          }

          if (req.method === 'PUT') {
            fs.mkdirSync(dir, { recursive: true });
            const body = await readBody(req);
            JSON.parse(body);
            fs.writeFileSync(file, body);
            json(res, 200, { ok: true, slug });
            return;
          }

          json(res, 405, { error: 'Method not allowed' });
        } catch (e) {
          json(res, 500, { error: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
};
