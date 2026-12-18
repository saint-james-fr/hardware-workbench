// Workspace routing compatibility surface.
// The canonical URL contract lives in `src/shared/urls.ts` (shared by the workspace, the
// harness and tests). Re-exported here so workspace modules keep a single local import.

export {
  DESK_PAGES,
  PAGE_IDS,
  PAGE_LABELS,
  STAGE_PAGE,
  WORKSPACE_PAGES,
  buildWorkspaceHref,
  isDeskPage,
  isPageId,
  isProjectPage,
  isWorkspaceRoutePath,
  normalizeWorkspaceRoute,
  parseWorkspaceRoute,
  resolveVariant,
  routeFromHref,
  routeToSearch,
  routesEqual,
  stagePage,
  workspaceRouteHref,
  type PageId,
  type WorkspaceRoute,
  type WorkspaceRouteInput,
} from '../shared/urls';
