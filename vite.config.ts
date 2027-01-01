import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { agentOutApi } from './scripts/vite-agent-out-api.ts';
import { circuitsLibraryApi } from './scripts/vite-circuits-api.ts';
import { deskApi } from './scripts/vite-desk-api.ts';
import { projectApi } from './scripts/vite-project-api.ts';
import { surfaceRouting } from './scripts/vite-surface-routing.ts';
import { workspaceApi } from './scripts/vite-workspace-api.ts';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    surfaceRouting(),
    agentOutApi(ROOT),
    circuitsLibraryApi(ROOT),
    projectApi(ROOT),
    workspaceApi(ROOT),
    deskApi(ROOT),
  ],
  // No cross-origin reads: the pages carry the write tokens.
  server: { port: 5173, strictPort: true, cors: false },
  // Some tests start real programs, which take a while on a busy machine.
  test: { include: ['tests/**/*.test.ts'], setupFiles: ['tests/setup.ts'], testTimeout: 30_000 },
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        app: 'app/index.html',
        desk: 'desk/index.html',
      },
    },
  },
});
