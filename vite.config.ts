import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { agentOutApi } from './scripts/vite-agent-out-api.ts';
import { circuitsLibraryApi } from './scripts/vite-circuits-api.ts';
import { projectApi } from './scripts/vite-project-api.ts';
import { workspaceApi } from './scripts/vite-workspace-api.ts';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

const appSlash: Plugin = {
  name: 'app-slash',
  configureServer(server) {
    server.middlewares.use(redirect);
  },
  configurePreviewServer(server) {
    server.middlewares.use(redirect);
  },
};

function redirect(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  const [pathname, query] = (req.url ?? '').split(/(?=\?)/);
  if (pathname !== '/app') return next();
  res.statusCode = 308;
  res.setHeader('Location', `/app/${query ?? ''}`);
  res.end();
}

export default defineConfig({
  plugins: [appSlash, agentOutApi(ROOT), circuitsLibraryApi(ROOT), projectApi(ROOT), workspaceApi(ROOT)],
  server: { port: 5173, strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        app: 'app/index.html',
        embed: 'embed/index.html',
        workspace: 'workspace/index.html',
      },
    },
  },
});