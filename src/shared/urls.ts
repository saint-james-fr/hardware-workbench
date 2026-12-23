// Single source of truth for every URL the app parses or builds.
//
// Surfaces
//   /app/       — 3D desk + simulator (project/variant bar, circuit library, workspace embed)
//   /workspace/ — project workspace SPA: /workspace/?page=<id>&project=<id>&variant=<id>
//   /embed/     — standalone desk page for the phone app; /embed/?play for the website player
//   /embed/schematic.html — standalone schematic viewer
//   /api/...    — dev APIs (see apiUrls)
//
// Rules
//   - Parsing and building live here; no other module builds URL strings by hand.
//   - Query values are built with URLSearchParams and parsed trimmed (blank == absent).
//   - Persistent app params (project, variant, embed, panel) survive URL rewrites;
//     one-shot params (circuit, open, new, netlist, desk, example) are consumed once.
//   - Legacy aliases are folded into their canonical name here so callers never need to
//     know about them (`board` -> `variant`).
//   - The workspace route is always `/workspace/?page=...` (single SPA entry).

import type { StageId } from './workspace-types';

const enc = (value: string): string => encodeURIComponent(value);

// ---------------------------------------------------------------------------
// Path constants + surface detection
// ---------------------------------------------------------------------------

export const APP_PATH = '/app/';
export const WORKSPACE_PATH = '/workspace/';
export const EMBED_PATH = '/embed/';
export const EMBED_SCHEMATIC_PATH = '/embed/schematic.html';

export const API_BASE = {
  projects: '/api/projects',
  workspace: '/api/workspace',
  circuits: '/api/circuits',
  workspaces: '/api/workspaces',
  desk: '/api/desk',
} as const;

/** True for the desk app entry and any asset/page below it (`/app`, `/app/`, `/app/...`). */
export const isAppSurfacePath = (pathname: string): boolean => pathname === '/app' || pathname.startsWith('/app/');

/** True for the workspace entry and anything below it (`/workspace`, `/workspace/`, `/workspace/...`). */
export const isWorkspaceSurfacePath = (pathname: string): boolean =>
  pathname === '/workspace' || pathname.startsWith('/workspace/');

/** True only for the single workspace SPA entry (`/workspace` or `/workspace/`). */
export const isWorkspaceRoutePath = (pathname: string): boolean =>
  pathname === '/workspace' || pathname === '/workspace/';

// ---------------------------------------------------------------------------
// Query helpers
// ---------------------------------------------------------------------------

/** Trim a query value; blank/absent becomes null. */
export const trimToNull = (value: string | null | undefined): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

/** `?variant=<id>` for a scoped list endpoint, or '' when no variant is given. */
const variantQuery = (variant?: string | null): string => {
  const clean = trimToNull(variant);
  return clean ? `?variant=${enc(clean)}` : '';
};

/**
 * Extract the query part from any accepted input: `?a=1`, `a=1`, `/app/?a=1`, a full URL,
 * or a URL with a hash. The returned string starts with `?` when a query exists.
 */
export function searchOf(input: string): string {
  if (typeof input !== 'string') return '';
  const raw = input.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      return new URL(raw).search;
    } catch {
      return '';
    }
  }
  const withoutHash = raw.split('#')[0] ?? '';
  const q = withoutHash.indexOf('?');
  return q >= 0 ? withoutHash.slice(q) : withoutHash;
}

/** Parsed search params from any query string / URL / path+query input. */
export const searchParamsOf = (input: string): URLSearchParams => new URLSearchParams(searchOf(input));

/** Remove query keys from an absolute URL, returning the URL string (hash preserved). */
export function removeUrlParams(href: string, keys: readonly string[]): string {
  const url = new URL(href);
  for (const key of keys) url.searchParams.delete(key);
  return url.toString();
}

// ---------------------------------------------------------------------------
// Embed mode (`/app/?embed=breadboard|bench|<anything>`)
// ---------------------------------------------------------------------------

export type EmbedKind = 'breadboard' | 'bench' | 'generic';

export type EmbedMode = {
  active: boolean;
  kind: EmbedKind;
  value: string | null;
};

/** Enables embed mode for any non-empty `embed` value; breadboard/bench get a surface kind. */
export function embedModeOf(search: string): EmbedMode {
  const value = trimToNull(searchParamsOf(search).get('embed')) ?? '';
  if (!value) return { active: false, kind: 'generic', value: null };
  const kind: EmbedKind = value === 'breadboard' ? 'breadboard' : value === 'bench' ? 'bench' : 'generic';
  return { active: true, kind, value };
}

/** Classes added to `<html>` before first paint for an embed mode. */
export function embedClasses(mode: EmbedMode): string[] {
  if (!mode.active) return [];
  const classes = ['embed'];
  if (mode.kind === 'breadboard') classes.push('embed-breadboard');
  if (mode.kind === 'bench') classes.push('embed-bench');
  return classes;
}

export type DeskEmbed = 'breadboard' | 'bench';

// ---------------------------------------------------------------------------
// Desk app URL contract (`/app/`)
//
// Persistent params:
//   project=<projectId>   linked hardware project
//   variant=<variantId>   variant inside that project
//   embed=breadboard|bench|...  workspace iframe embed mode
//   panel=docs            open the docs drawer after the project loads
//
// One-shot params (consumed on load, then stripped from the address):
//   circuit=<library path>   open a circuit from the repo circuit library
//   open=<localCircuitId>    switch to a circuit kept in this browser
//   new                      start a new empty circuit
//   example=<index>          open a built-in example by index
//   netlist=<slug>           load /circuits/<slug>.yaml
//   desk=<slug>              load /circuits/<slug>.breadboard.json
//
// Legacy alias folded into canonical form:
//   board=<variantId>        same as variant=...
//
// Hash:
//   #debug                   frame-rate readout in the desk corner
// ---------------------------------------------------------------------------

export type DeskPanel = 'docs';

export type DeskUrlState = {
  circuit: string | null;
  project: string | null;
  variant: string | null;
  embed: EmbedMode;
  panel: DeskPanel | null;
  open: string | null;
  new: boolean;
  example: number | null;
  netlist: string | null;
  desk: string | null;
  debug: boolean;
  /** True when the URL asks the desk to open a circuit/project/example (used for the loading state). */
  opening: boolean;
};

export const DESK_ONE_SHOT_PARAMS = ['circuit', 'open', 'new', 'netlist', 'desk', 'example'] as const;
export const DESK_PERSISTENT_PARAMS = ['project', 'variant', 'embed', 'panel'] as const;
export const DESK_LEGACY_ALIASES = { board: 'variant' } as const;

const parseExampleIndex = (raw: string | null): number | null => {
  const value = trimToNull(raw);
  if (!value || !/^\d+$/.test(value)) return null;
  const index = Number(value);
  return Number.isSafeInteger(index) ? index : null;
};

/** True for the `#debug` hash (also accepts `#other&debug`). */
export const isDeskDebugHash = (hash: string): boolean => hash.replace(/^#/, '').split('&').includes('debug');

/** Parse any `/app/` address into a safe, typed state (legacy aliases already normalized). */
export function parseDeskUrl(search: string, hash = ''): DeskUrlState {
  const params = searchParamsOf(search);
  const circuit = trimToNull(params.get('circuit'));
  const project = trimToNull(params.get('project'));
  const legacyVariant = trimToNull(params.get('board')); // DESK_LEGACY_ALIASES.board
  const variant = trimToNull(params.get('variant')) ?? legacyVariant;
  const embed = embedModeOf(search);
  const panel: DeskPanel | null = trimToNull(params.get('panel')) === 'docs' ? 'docs' : null;
  const open = trimToNull(params.get('open'));
  const fresh = params.has('new');
  const example = parseExampleIndex(params.get('example'));
  const netlist = trimToNull(params.get('netlist'));
  const desk = trimToNull(params.get('desk'));
  const debug = isDeskDebugHash(hash);
  return {
    circuit,
    project,
    variant,
    embed,
    panel,
    open,
    new: fresh,
    example,
    netlist,
    desk,
    debug,
    opening: Boolean(open || fresh || example !== null || netlist || desk || circuit || project),
  };
}

export type DeskHrefOptions = {
  project?: string | null;
  variant?: string | null;
  circuit?: string | null;
  open?: string | null;
  new?: boolean;
  example?: number | null;
  netlist?: string | null;
  desk?: string | null;
  embed?: string | null;
  panel?: DeskPanel | null;
  hash?: string | null;
};

/** Canonical query string for a desk URL; parameters are emitted in a fixed order. */
export function deskSearch(options: DeskHrefOptions = {}): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string | null | undefined): void => {
    const clean = trimToNull(value);
    if (clean) params.set(key, clean);
  };
  set('project', options.project);
  set('variant', options.variant);
  set('circuit', options.circuit);
  set('open', options.open);
  if (options.example !== null && options.example !== undefined && Number.isSafeInteger(options.example))
    params.set('example', String(options.example));
  set('netlist', options.netlist);
  set('desk', options.desk);
  if (options.new) params.set('new', '');
  set('embed', options.embed);
  if (options.panel === 'docs') params.set('panel', 'docs');
  const query = params.toString().replace(/(^|&)new=(?=&|$)/, '$1new');
  return query ? `?${query}` : '';
}

/** Canonical `/app/` href for the given options. */
export function deskHref(options: DeskHrefOptions = {}): string {
  const hash = options.hash ? (options.hash.startsWith('#') ? options.hash : `#${options.hash}`) : '';
  return `${APP_PATH}${deskSearch(options)}${hash}`;
}

/** Same-origin embed URL for a workspace iframe (`/app/?project=...&variant=...&embed=...`). */
export function buildDeskUrl(projectId: string, variantId: string | null | undefined, embed: DeskEmbed): string {
  return deskHref({ project: projectId, variant: trimToNull(variantId), embed });
}

/**
 * Strip one-shot params and legacy aliases, keeping only the persistent app state and hash.
 * `href` may be absolute or relative; the result is path + search + hash.
 */
export function canonicalDeskUrl(href: string, base = 'http://local'): string {
  const url = new URL(href, base);
  const state = parseDeskUrl(url.search, url.hash);
  const search = deskSearch({
    project: state.project,
    variant: state.variant,
    embed: state.embed.active ? state.embed.value : null,
    panel: state.panel,
  });
  return `${url.pathname}${search}${url.hash}`;
}

/** Patch the persistent project/variant/embed/panel state of an `/app/` href. */
export function updateDeskUrl(
  href: string,
  patch: { project?: string | null; variant?: string | null; embed?: string | null; panel?: DeskPanel | null },
  base = 'http://local',
): string {
  const url = new URL(href, base);
  const state = parseDeskUrl(url.search, url.hash);
  const search = deskSearch({
    project: 'project' in patch ? patch.project : state.project,
    variant: 'variant' in patch ? patch.variant : state.variant,
    embed: 'embed' in patch ? patch.embed : state.embed.active ? state.embed.value : null,
    panel: 'panel' in patch ? patch.panel : state.panel,
  });
  return `${url.pathname}${search}${url.hash}`;
}

// ---------------------------------------------------------------------------
// Standalone embed pages (`/embed/`, `/embed/schematic.html`)
// ---------------------------------------------------------------------------

export type EmbedPageQuery = {
  /** `/embed/?play`: run-only mode for the website's circuit page. */
  play: boolean;
};

export function parseEmbedPageUrl(search: string): EmbedPageQuery {
  return { play: searchParamsOf(search).has('play') };
}

export function embedPageHref(options: EmbedPageQuery = { play: false }): string {
  return `${EMBED_PATH}${options.play ? '?play' : ''}`;
}

// ---------------------------------------------------------------------------
// Workspace route contract (`/workspace/`)
//
// /workspace/?page=<id>&project=<projectId>&variant=<variantId>
// - Projects, Kickoff and Settings are workspace-level pages (no project/variant scope).
// - Project pages require a project; a missing/invalid page defaults to Home when a project
//   is set, otherwise Projects.
// - An invalid page id falls back to the same default. Variants without a project are dropped.
// ---------------------------------------------------------------------------

export type PageId =
  | 'projects'
  | 'kickoff'
  | 'settings'
  | 'home'
  | 'spec'
  | 'bom'
  | 'schematic'
  | 'bredbord'
  | 'bench'
  | 'pcb'
  | 'renders'
  | 'history'
  | 'artifacts';

export type WorkspaceRoute = {
  page: PageId;
  project: string | null;
  variant: string | null;
};

export const PAGE_IDS: readonly PageId[] = [
  'projects',
  'kickoff',
  'settings',
  'home',
  'spec',
  'bom',
  'schematic',
  'bredbord',
  'bench',
  'pcb',
  'renders',
  'history',
  'artifacts',
];

export const WORKSPACE_PAGES: readonly PageId[] = ['projects', 'kickoff', 'settings'];

export const DESK_PAGES: readonly PageId[] = ['bredbord', 'bench'];

export const PAGE_LABELS: Record<PageId, string> = {
  projects: 'Projects',
  kickoff: 'New project',
  settings: 'Settings',
  home: 'Home',
  spec: 'Spec & decisions',
  bom: 'BOM & orders',
  schematic: 'Schematic / EDA',
  bredbord: 'Bredbord',
  bench: 'Bench',
  pcb: 'PCB & fab',
  renders: 'Renders',
  history: 'History',
  artifacts: 'Artifacts',
};

const PAGE_SET = new Set<string>(PAGE_IDS);

export const isPageId = (value: unknown): value is PageId => typeof value === 'string' && PAGE_SET.has(value);

export const isProjectPage = (page: PageId): boolean => !WORKSPACE_PAGES.includes(page);

export const isDeskPage = (page: PageId): boolean => DESK_PAGES.includes(page);

export type WorkspaceRouteInput = {
  page?: string | null;
  project?: string | null;
  variant?: string | null;
};

/** Normalize any raw query/page values into a canonical, valid workspace route. */
export function normalizeWorkspaceRoute(input: WorkspaceRouteInput): WorkspaceRoute {
  const project = trimToNull(input.project);
  const page: PageId = isPageId(input.page) ? input.page : project ? 'home' : 'projects';
  if (!isProjectPage(page)) {
    // Projects, Kickoff and Settings are global; project/variant have no scope there.
    return { page, project: null, variant: null };
  }
  if (!project) {
    return { page: 'projects', project: null, variant: null };
  }
  return { page, project, variant: trimToNull(input.variant) };
}

/** Parse `?page=...&project=...&variant=...` (or a full URL) into a canonical route. */
export function parseWorkspaceRoute(searchOrHref: string): WorkspaceRoute {
  const params = searchParamsOf(searchOrHref);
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

/** Canonical `/workspace/?...` href for a route, with optional hash. */
export function workspaceRouteHref(route: WorkspaceRouteInput, options: { hash?: string | null } = {}): string {
  const hash = options.hash ? (options.hash.startsWith('#') ? options.hash : `#${options.hash}`) : '';
  return `${WORKSPACE_PATH}${routeToSearch(route)}${hash}`;
}

/** Deep-linkable workspace href; keeps `/workspace/` as the single SPA entry. */
export function buildWorkspaceHref(
  page: PageId,
  options: { project?: string | null; variant?: string | null; hash?: string | null } = {},
): string {
  return workspaceRouteHref(
    { page, project: options.project ?? null, variant: options.variant ?? null },
    { hash: options.hash },
  );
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
  if (!isWorkspaceRoutePath(url.pathname)) return null;
  try {
    if (url.origin !== new URL(base).origin) return null;
  } catch {
    // base without a valid origin: skip the origin check
  }
  return parseWorkspaceRoute(url.search);
}

// ---------------------------------------------------------------------------
// Circuit library query (`?circuit=`)
// ---------------------------------------------------------------------------

/** Turn a `?circuit=` value (already URL-decoded) into a repo-relative library path. */
export function normalizeCircuitQueryPath(raw: string): string {
  let path = raw.trim().replaceAll('\\', '/').replace(/^\//, '');
  if (!path) throw new Error('Empty circuit path');
  if (!path.startsWith('circuits/') && !path.startsWith('public/circuits/')) {
    path = `circuits/${path}`;
  }
  if (!/\.(ya?ml|breadboard\.json)$/i.test(path)) path = `${path}.yaml`;
  return path;
}

// ---------------------------------------------------------------------------
// API + static asset URLs
// ---------------------------------------------------------------------------

const workspaceProjectBase = (projectId: string): string => `${API_BASE.workspace}/projects/${enc(projectId)}`;

export const apiUrls = {
  // Legacy project API (`/api/projects`, public reads + human-token mutations).
  projects: (): string => API_BASE.projects,
  project: (projectId: string): string => `${API_BASE.projects}/${enc(projectId)}`,
  projectContent: (projectId: string, path: string): string =>
    `${API_BASE.projects}/${enc(projectId)}/content?path=${enc(path)}`,
  projectLock: (projectId: string, path: string): string =>
    `${API_BASE.projects}/${enc(projectId)}/lock?path=${enc(path)}`,
  projectBench: (projectId: string, variant?: string | null): string =>
    `${API_BASE.projects}/${enc(projectId)}/bench${variantQuery(variant)}`,

  // Workspace API (`/api/workspace`, public reads + workspace-token mutations).
  workspaceProject: workspaceProjectBase,
  workspaceContent: (projectId: string, path: string): string =>
    `${workspaceProjectBase(projectId)}/content?path=${enc(path)}`,
  workspacePdfInfo: (projectId: string, path: string): string =>
    `${workspaceProjectBase(projectId)}/pdf-info?path=${enc(path)}`,
  workspaceOverview: (projectId: string, variant?: string | null): string => {
    const base = `${workspaceProjectBase(projectId)}/overview`;
    const clean = trimToNull(variant);
    return clean ? `${base}?variant=${enc(clean)}` : base;
  },
  workspaceSpec: (projectId: string): string => `${workspaceProjectBase(projectId)}/spec`,
  workspaceBench: (projectId: string, variant?: string | null): string =>
    `${workspaceProjectBase(projectId)}/bench${variantQuery(variant)}`,
  workspaceBom: (projectId: string, revision?: string | null, variant?: string | null): string => {
    const base = `${workspaceProjectBase(projectId)}/bom`;
    const params: string[] = [];
    const cleanRevision = trimToNull(revision);
    const cleanVariant = trimToNull(variant);
    if (cleanRevision) params.push(`revision=${enc(cleanRevision)}`);
    if (cleanVariant) params.push(`variant=${enc(cleanVariant)}`);
    return params.length ? `${base}?${params.join('&')}` : base;
  },
  workspaceBomRevision: (projectId: string): string => `${workspaceProjectBase(projectId)}/bom-revision`,
  workspaceBomExport: (projectId: string): string => `${workspaceProjectBase(projectId)}/bom-export`,
  workspaceBomImport: (projectId: string): string => `${workspaceProjectBase(projectId)}/bom-import`,
  workspaceVariants: (projectId: string): string => `${workspaceProjectBase(projectId)}/variants`,
  workspaceConfig: (projectId: string): string => `${workspaceProjectBase(projectId)}/config`,
  workspaceSchematicEmit: (projectId: string): string => `${workspaceProjectBase(projectId)}/schematic-emit`,
  workspaceOrderAttach: (projectId: string): string => `${workspaceProjectBase(projectId)}/order-attach`,
  workspaceSaveSpec: (projectId: string, path: string): string =>
    `${workspaceProjectBase(projectId)}/spec?path=${enc(path)}`,
  workspaceComments: (projectId: string): string => `${workspaceProjectBase(projectId)}/comments`,
  workspaceDocLock: (projectId: string, path: string): string =>
    `${workspaceProjectBase(projectId)}/doc-lock?path=${enc(path)}`,
  workspaceDecisions: (projectId: string): string => `${workspaceProjectBase(projectId)}/decisions`,
  workspaceBenchEvents: (projectId: string): string => `${workspaceProjectBase(projectId)}/bench`,
  workspaceNotes: (projectId: string): string => `${workspaceProjectBase(projectId)}/notes`,
  workspaceAssets: (projectId: string): string => `${workspaceProjectBase(projectId)}/assets`,
  workspaceReveal: (projectId: string): string => `${workspaceProjectBase(projectId)}/reveal`,
  workspaceOpen: (projectId: string): string => `${workspaceProjectBase(projectId)}/open`,
  workspaceScaffold: (): string => `${API_BASE.workspace}/scaffold`,
  workspaceSettings: (): string => `${API_BASE.workspace}/settings`,
  workspaceFs: (dir?: string | null): string => {
    const clean = typeof dir === 'string' ? dir.trim() : '';
    return clean ? `${API_BASE.workspace}/fs?path=${enc(clean)}` : `${API_BASE.workspace}/fs`;
  },

  // Repo circuit library + agent-out workspaces.
  circuits: (): string => API_BASE.circuits,
  circuitContent: (path: string): string => `${API_BASE.circuits}/content?path=${enc(path)}`,
  circuitNetlist: (slug: string): string => `/circuits/${enc(slug)}.yaml`,
  circuitDeskJson: (slug: string): string => `/circuits/${enc(slug)}.breadboard.json`,
  agentWorkspaces: (): string => API_BASE.workspaces,
  agentWorkspace: (slug: string): string => `${API_BASE.workspaces}/${enc(slug)}`,

  // Desk persistence (`/api/desk/:project/:variant`, public reads + desk-token writes).
  deskState: (projectId: string, variantId: string): string => `${API_BASE.desk}/${enc(projectId)}/${enc(variantId)}`,
  deskEvents: (projectId: string, variantId: string): string =>
    `${API_BASE.desk}/${enc(projectId)}/${enc(variantId)}/events`,
  deskVersions: (projectId: string, variantId: string): string =>
    `${API_BASE.desk}/${enc(projectId)}/${enc(variantId)}/versions`,
  deskVersion: (projectId: string, variantId: string, versionId: string): string =>
    `${API_BASE.desk}/${enc(projectId)}/${enc(variantId)}/versions/${enc(versionId)}`,
  deskRestore: (projectId: string, variantId: string, versionId: string): string =>
    `${API_BASE.desk}/${enc(projectId)}/${enc(variantId)}/versions/${enc(versionId)}/restore`,
  deskLabel: (projectId: string, variantId: string, versionId: string): string =>
    `${API_BASE.desk}/${enc(projectId)}/${enc(variantId)}/versions/${enc(versionId)}/label`,
} as const;

/** External supplier / manufacturer search links derived from an MPN. */
export const supplierUrls = {
  digikey: (mpn: string): string => `https://www.digikey.com/en/products/result?keywords=${enc(mpn)}`,
  mouser: (mpn: string): string => `https://www.mouser.com/c/?q=${enc(mpn)}`,
} as const;

/** Static browser assets served from `public/` (or bundled) rather than the dev APIs. */
export const assetUrls = {
  picoFirmware: (name: string, base = '/'): string => `${base}pico/${enc(name)}.uf2`,
} as const;
