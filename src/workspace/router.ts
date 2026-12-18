// Pure routing helpers for the workspace SPA. No DOM access: the shell and tests share these.
//
// URL contract: /workspace/?page=<id>&project=<id>&variant=<id>
// - Projects and Kickoff are workspace-level pages (no project/variant scope).
// - Project pages require a project; a missing/invalid page defaults to Home when a project is
//   set, otherwise Projects.
// - An invalid page id falls back to the same default. Variants without a project are dropped.

import type { PageId } from './types';
import type { StageId } from '../shared/workspace-types';

export type WorkspaceRoute = {
  page: PageId;
  project: string | null;
  variant: string | null;
};

export const PAGE_IDS: readonly PageId[] = [
  'projects',
  'kickoff',
  'home',
  'spec',
  'bom',
  'schematic',
  'bredbord',
  'bench',
  'pcb',
  'history',
  'artifacts',
];

export const WORKSPACE_PAGES: readonly PageId[] = ['projects', 'kickoff'];

export const DESK_PAGES: readonly PageId[] = ['bredbord', 'bench'];

export const PAGE_LABELS: Record<PageId, string> = {
  projects: 'Projects',
  kickoff: 'New project',
  home: 'Home',
  spec: 'Spec & decisions',
  bom: 'BOM & orders',
  schematic: 'Schematic / EDA',
  bredbord: 'Bredbord',
  bench: 'Bench',
  pcb: 'PCB & fab',
  history: 'History',
  artifacts: 'Artifacts',
};

const PAGE_SET = new Set<string>(PAGE_IDS);

export const isPageId = (value: unknown): value is PageId =>
  typeof value === 'string' && PAGE_SET.has(value);

export const isProjectPage = (page: PageId): boolean => !WORKSPACE_PAGES.includes(page);

export const isDeskPage = (page: PageId): boolean => DESK_PAGES.includes(page);

const clean = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

export type WorkspaceRouteInput = {
  page?: string | null;
  project?: string | null;
  variant?: string | null;
};

/** Normalize any raw query/page values into a canonical, valid workspace route. */
export function normalizeWorkspaceRoute(input: WorkspaceRouteInput): WorkspaceRoute {
  const project = clean(input.project);
  let page: PageId;
  if (isPageId(input.page)) {
    page = input.page;
  } else {
    page = project ? 'home' : 'projects';
  }
  if (!isProjectPage(page)) {
    // Projects and Kickoff are global; project/variant have no scope there.
    return { page, project: null, variant: null };
  }
  if (!project) {
    return { page: 'projects', project: null, variant: null };
  }
  return { page, project, variant: clean(input.variant) };
}

/** Parse `?page=...&project=...&variant=...` (or a full URL's query) into a canonical route. */
export function parseWorkspaceRoute(search: string): WorkspaceRoute {
  let raw = typeof search === 'string' ? search : '';
  const q = raw.indexOf('?');
  if (q >= 0) raw = raw.slice(q + 1);
  else if (raw.startsWith('?')) raw = raw.slice(1);
  if (raw.startsWith('?')) raw = raw.slice(1);
  const hashIndex = raw.indexOf('#');
  if (hashIndex >= 0) raw = raw.slice(0, hashIndex);
  const params = new URLSearchParams(raw);
  return normalizeWorkspaceRoute({
    page: params.get('page'),
    project: params.get('project'),
    variant: params.get('variant'),
  });
}

/** Canonical query string (`?page=...&project=...&variant=...`) for a route. */
export function routeToSearch(route: WorkspaceRouteInput): string {
  const normalized = normalizeWorkspaceRoute(route);
  const params = new URLSearchParams();
  params.set('page', normalized.page);
  if (normalized.project) params.set('project', normalized.project);
  if (normalized.project && normalized.variant) params.set('variant', normalized.variant);
  return `?${params.toString()}`;
}

/** Deep-linkable workspace href; keeps `/workspace/` as the single SPA entry. */
export function buildWorkspaceHref(
  page: PageId,
  options: { project?: string | null; variant?: string | null } = {},
): string {
  return `/workspace/${routeToSearch({
    page,
    project: options.project ?? null,
    variant: options.variant ?? null,
  })}`;
}

export const routesEqual = (a: WorkspaceRoute, b: WorkspaceRoute): boolean =>
  a.page === b.page && a.project === b.project && a.variant === b.variant;

/** Resolve the global variant scope: keep a valid requested id, else the project's default. */
export function resolveVariant(
  requested: string | null | undefined,
  variants: ReadonlyArray<{ id: string }>,
): string | null {
  const wanted = typeof requested === 'string' ? requested.trim() : '';
  if (wanted && variants.some((v) => v.id === wanted)) return wanted;
  return variants[0]?.id ?? null;
}

export const STAGE_PAGE: Record<StageId, PageId> = {
  kickoff: 'spec',
  spec: 'spec',
  bom: 'bom',
  eda: 'schematic',
  bredbord: 'bredbord',
  pcb: 'pcb',
  release: 'artifacts',
};

export function stagePage(stage: StageId): PageId {
  return STAGE_PAGE[stage] ?? 'spec';
}

/** Parse a workspace href into a route, or null when it is not a /workspace/ link. */
export function routeFromHref(href: string, base = 'http://workspace.local'): WorkspaceRoute | null {
  let url: URL;
  try {
    url = new URL(href, base);
  } catch {
    return null;
  }
  if (url.pathname !== '/workspace' && url.pathname !== '/workspace/') return null;
  try {
    if (url.origin !== new URL(base).origin) return null;
  } catch {
    // base without a valid origin: skip the origin check
  }
  return parseWorkspaceRoute(url.search);
}
