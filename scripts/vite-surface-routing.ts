import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import {
  DESK_PATH,
  WORKSPACE_PATH,
  buildWorkspaceHref,
  isLegacyDeskSearch,
  isProjectPage,
  isWorkspaceRoutePath,
  type PageId,
} from '../src/shared/urls.js';

export type SurfaceRedirect = {
  /** Temporary on purpose: browsers keep a permanent redirect after the routes change again. */
  status: 302;
  location: string;
};

/**
 * Design-lab mock pages under `docs/workbench/mock/` are historical static artifacts. Never serve
 * them as the running app: send old bookmarks to the real workspace routes instead.
 */
const MOCK_PROJECT = 'demo-pedal';
const MOCK_VARIANT = 'prototype-v1';
const MOCK_PAGE_MAP: Record<string, PageId> = {
  'index.html': 'projects',
  'directions.html': 'projects',
  'projects.html': 'projects',
  'kickoff.html': 'kickoff',
  'project-home.html': 'home',
  'spec.html': 'spec',
  'bom.html': 'bom',
  'schematic.html': 'schematic',
  'bredbord.html': 'bredbord',
  'bench.html': 'bench',
  'bench-multimeter.html': 'bench',
  'lock-inspector.html': 'home',
  'pcb.html': 'pcb',
  'renders.html': 'renders',
  'history.html': 'history',
  'artifacts.html': 'artifacts',
};

export function mockWorkspaceHref(file: string): string {
  const page: PageId = MOCK_PAGE_MAP[file] ?? 'projects';
  if (!isProjectPage(page)) return buildWorkspaceHref(page);
  return buildWorkspaceHref(page, { project: MOCK_PROJECT, variant: MOCK_VARIANT });
}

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

  const mockPrefix = '/docs/workbench/mock';
  if (pathname === mockPrefix || pathname === `${mockPrefix}/`) {
    return { status: 302, location: buildWorkspaceHref('projects') };
  }
  if (pathname.startsWith(`${mockPrefix}/`) && pathname.endsWith('.html')) {
    const file = pathname.slice(mockPrefix.length + 1);
    if (!file.includes('/')) return { status: 302, location: mockWorkspaceHref(file) };
  }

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
