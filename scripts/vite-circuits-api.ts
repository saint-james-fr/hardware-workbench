import fs from 'node:fs';
import type { Plugin } from 'vite';
import type { CircuitLibraryItem } from '../src/shared/project-types.ts';
import { listCircuitLibrary, resolveCircuitLibraryPath } from '../src/harness/circuits-library.ts';
import { sendJson as json } from './http-util.ts';

/** Dev-only: list and read YAML / desk JSON under `circuits/` and `public/circuits/`. */
export const circuitsLibraryApi = (root: string): Plugin => {
  return {
    name: 'circuits-library-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url?.split('?')[0] ?? '';
        if (!url.startsWith('/api/circuits')) return next();
        if (req.method !== 'GET') {
          json(res, 405, { error: 'Method not allowed' });
          return;
        }

        try {
          if (url === '/api/circuits') {
            const items = listCircuitLibrary(root);
            json(res, 200, { items } satisfies { items: CircuitLibraryItem[] });
            return;
          }

          if (url === '/api/circuits/content') {
            const q = new URL(req.url!, 'http://local').searchParams.get('path');
            if (!q) {
              json(res, 400, { error: 'Missing path query' });
              return;
            }
            const abs = resolveCircuitLibraryPath(root, q);
            if (!fs.existsSync(abs)) {
              json(res, 404, { error: 'Not found' });
              return;
            }
            const isYaml = /\.ya?ml$/i.test(abs);
            res.statusCode = 200;
            res.setHeader('Content-Type', isYaml ? 'text/yaml; charset=utf-8' : 'application/json; charset=utf-8');
            res.end(fs.readFileSync(abs, 'utf8'));
            return;
          }

          json(res, 404, { error: 'Not found' });
        } catch (e) {
          json(res, 400, { error: e instanceof Error ? e.message : String(e) });
        }
      });
    },
  };
};
