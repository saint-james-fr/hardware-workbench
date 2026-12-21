// Pure render-gallery filters/labels shared by the Renders page and unit tests.

import type { RenderEntry } from '../shared/workspace-types';

export type RenderVariantScope = 'variant' | 'all';

export type RenderSourceFilter = 'all' | 'manifest' | 'drafts';

export type RenderFilterOptions = {
  /** Active workspace variant; project-wide entries (`variant === null`) stay visible. */
  variant?: string | null;
  scope?: RenderVariantScope;
  kind?: string | null;
  source?: RenderSourceFilter;
  query?: string;
};

/** Human label for a manifest render kind (`hero` → `Hero`, `exploded-sandwich` → `Exploded sandwich`). */
export function humanizeRenderKind(kind: string): string {
  const cleaned = kind.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Render';
  return `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`;
}

/** Distinct render kinds in a stable alphabetical order. */
export function renderKindOptions(entries: readonly RenderEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.kind.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

const entryTime = (entry: RenderEntry): number => {
  const raw = entry.ts ?? entry.updatedAt;
  const parsed = raw ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Newest synced/draft renders first; ties fall back to kind then path. */
export function sortRenderEntries(entries: readonly RenderEntry[]): RenderEntry[] {
  return entries
    .slice()
    .sort((a, b) => entryTime(b) - entryTime(a) || a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));
}

/** Default variant scope: active variant when it has renders (or shared drafts), else all variants. */
export function defaultRenderScope(
  entries: readonly RenderEntry[],
  variant: string | null | undefined,
): RenderVariantScope {
  const active = typeof variant === 'string' ? variant.trim() : '';
  if (!active) return 'all';
  return entries.some((entry) => entry.variant === null || entry.variant === active) ? 'variant' : 'all';
}

/** Pure filter + sort for the Renders gallery toolbar. */
export function filterRenderEntries(entries: readonly RenderEntry[], options: RenderFilterOptions = {}): RenderEntry[] {
  const scope = options.scope ?? 'all';
  const variant = typeof options.variant === 'string' ? options.variant.trim() : '';
  const kind = typeof options.kind === 'string' ? options.kind.trim() : '';
  const source = options.source ?? 'all';
  const terms = (options.query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = entries.filter((entry) => {
    if (scope === 'variant' && variant && entry.variant !== null && entry.variant !== variant) return false;
    if (kind && kind !== 'all' && entry.kind !== kind) return false;
    if (source === 'manifest' && entry.unsynced) return false;
    if (source === 'drafts' && !entry.unsynced) return false;
    if (terms.length) {
      const hay =
        `${entry.kind} ${entry.label} ${entry.variant ?? ''} ${entry.revision ?? ''} ${entry.path}`.toLowerCase();
      if (!terms.every((term) => hay.includes(term))) return false;
    }
    return true;
  });
  return sortRenderEntries(filtered);
}

/** Counts used by the Renders page summary strip. */
export function renderEntryCounts(entries: readonly RenderEntry[]): {
  total: number;
  synced: number;
  unverified: number;
  drafts: number;
  missing: number;
  mismatched: number;
} {
  let synced = 0;
  let unverified = 0;
  let drafts = 0;
  let missing = 0;
  let mismatched = 0;
  for (const entry of entries) {
    if (entry.status === 'synced') synced += 1;
    else if (entry.status === 'unverified') unverified += 1;
    else if (entry.status === 'draft') drafts += 1;
    else if (entry.status === 'missing') missing += 1;
    else if (entry.status === 'hash-mismatch') mismatched += 1;
  }
  return { total: entries.length, synced, unverified, drafts, missing, mismatched };
}
