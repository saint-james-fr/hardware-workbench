import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { APP_PATH, WORKSPACE_PATH, buildWorkspaceHref, isProjectPage, type PageId } from '../src/shared/urls.js';

export type SurfaceRedirect = {
  status: 308;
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
 * Canonical entry routing for the dev/preview server. `/` opens the workspace app (the desk at
 * `/app/` was the old fork's root, now only an embed/standalone surface). Mock design pages
 * redirect to real workspace routes.
 */
export function surfaceRedirect(rawUrl: string): SurfaceRedirect | null {
  const url = new URL(rawUrl, 'http://local');
  const { pathname, search } = url;

  if (pathname === '/') {
    return { status: 308, location: `${WORKSPACE_PATH}${search}` };
  }
  if (pathname === '/workspace') {
    return { status: 308, location: `${WORKSPACE_PATH}${search}` };
  }
  if (pathname === '/app') {
    return { status: 308, location: `${APP_PATH}${search}` };
  }

  const mockPrefix = '/docs/workbench/mock';
  if (pathname === mockPrefix || pathname === `${mockPrefix}/`) {
    return { status: 308, location: buildWorkspaceHref('projects') };
  }
  if (pathname.startsWith(`${mockPrefix}/`) && pathname.endsWith('.html')) {
    const file = pathname.slice(mockPrefix.length + 1);
    if (!file.includes('/')) return { status: 308, location: mockWorkspaceHref(file) };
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
