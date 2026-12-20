// Pure BOM page view-model helpers: state shape, items-view preference and artifact link resolution.

import type { ArtifactEntry, BomWorkspaceView, WorkspaceOverview } from '../../shared/workspace-types';
import type { BomViewMode } from '../bom-group';
import { findArtifactByPath } from '../ui';

export type BomTabId = 'bom' | 'exports';
export type BomActionId = 'export-digikey' | 'export-jlcpcb' | 'import' | 'order' | 'new-revision' | null;

export type BomPageState = {
  overview: WorkspaceOverview;
  view: BomWorkspaceView;
  busyRevision: string | null;
  busyAction: BomActionId;
  activeTab: BomTabId;
  itemsView: BomViewMode;
};

export const ITEMS_VIEW_STORAGE_KEY = 'hwb.bom.itemsView';

export function readBomItemsViewPreference(storage?: Pick<Storage, 'getItem'>): BomViewMode {
  try {
    const store = storage ?? localStorage;
    return store.getItem(ITEMS_VIEW_STORAGE_KEY) === 'compact' ? 'compact' : 'expanded';
  } catch {
    return 'expanded';
  }
}

export function saveBomItemsViewPreference(mode: BomViewMode, storage?: Pick<Storage, 'setItem'>): void {
  try {
    const store = storage ?? localStorage;
    store.setItem(ITEMS_VIEW_STORAGE_KEY, mode);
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
