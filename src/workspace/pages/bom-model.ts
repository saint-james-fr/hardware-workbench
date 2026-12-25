// Pure BOM page view-model helpers: state shape, items-view preference and artifact link resolution.

import type { ArtifactEntry, BomWorkspaceView, WorkspaceOverview } from '../../shared/workspace-types';
import type { BomViewMode } from '../bom-group';
import { findArtifactByPath } from '../view-utils';

export type BomTabId = 'bom' | 'exports';

export type BomPageState = {
  overview: WorkspaceOverview;
  view: BomWorkspaceView;
  busyRevision: string | null;
  busyAction: 'export-digikey' | 'export-jlcpcb' | null;
  activeTab: BomTabId;
  itemsView: BomViewMode;
};

export const ITEMS_VIEW_STORAGE_KEY = 'hwb.bom.itemsView';

export function readBomItemsViewPreference(storage: Pick<Storage, 'getItem'> | null | undefined): BomViewMode {
  if (!storage) return 'compact';
  try {
    return storage.getItem(ITEMS_VIEW_STORAGE_KEY) === 'expanded' ? 'expanded' : 'compact';
  } catch {
    return 'compact';
  }
}

export function saveBomItemsViewPreference(
  mode: BomViewMode,
  storage: Pick<Storage, 'setItem'> | null | undefined,
): void {
  if (!storage) return;
  try {
    storage.setItem(ITEMS_VIEW_STORAGE_KEY, mode);
  } catch {
    // preference persistence is best-effort
  }
}

export const looksLikeFile = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /\.[a-z0-9]{1,8}($|[?#])/i.test(trimmed);
};

export function resolveBomArtifactHref(input: {
  artifacts: ArtifactEntry[];
  value: string;
  contentUrl: (path: string) => string;
}): string | null {
  const trimmed = input.value.trim();
  if (!trimmed) return null;
  const exact = findArtifactByPath(input.artifacts, trimmed);
  if (exact?.url) return exact.url;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (looksLikeFile(trimmed)) return input.contentUrl(trimmed);
  return null;
}
