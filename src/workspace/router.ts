// Workspace routing compatibility surface.
// The canonical URL contract lives in `src/shared/urls.ts` (shared by the workspace, the
// harness and tests). Re-exported here so workspace modules keep a single local import.

export {
  PAGE_IDS,
  PAGE_LABELS,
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
  type WorkspaceRoute,
} from '../shared/urls';
