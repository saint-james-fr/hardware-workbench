import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { DESK_PATH, WORKSPACE_PATH, isLegacyDeskSearch, isWorkspaceRoutePath } from '../src/shared/urls.js';

export type SurfaceRedirect = {
  /** Temporary on purpose: browsers keep a permanent redirect after the routes change again. */
  status: 302;
  location: string;
};

/**
 * Entry routing, shared by the dev server and `npm run serve`. The application lives at `/app/`
 * and the 3D desk at `/desk/`. Until 2026-12 they were at `/workspace/` and `/app/`, so old links
 * still redirect: `/workspace/…` by path, desk links by their desk-only query params.
 */
export function surfaceRedirect(rawUrl: string): SurfaceRedirect | null {
  const { pathname, search } = new URL(rawUrl, 'http://local');
  const to = (path: string): SurfaceRedirect => ({ status: 302, location: `${path}${search}` });

  if (pathname === '/' || pathname === '/workspace' || pathname.startsWith('/workspace/')) return to(WORKSPACE_PATH);
  if (isWorkspaceRoutePath(pathname) && isLegacyDeskSearch(search)) return to(DESK_PATH);
  if (`${pathname}/` === WORKSPACE_PATH) return to(WORKSPACE_PATH);
  if (`${pathname}/` === DESK_PATH) return to(DESK_PATH);

  return null;
}

export function surfaceRouting(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    const target = surfaceRedirect(req.url ?? '/');
    if (!target) return next();
    res.statusCode = target.status;
    res.setHeader('Location', target.location);
    res.end();
  };
  return {
    name: 'hwb-surface-routing',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
