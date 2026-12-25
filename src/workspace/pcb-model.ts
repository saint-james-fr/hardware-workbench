// Pure PCB page view-model helpers: variant-scoped file list, preview selection and DRC chips.
// Kept free of DOM globals so Node tests can import it safely.

import type { ArtifactEntry, PcbExportRow, WorkspaceOverview } from '../shared/workspace-types';
import { apiUrls } from '../shared/urls';
import { findArtifactByPath } from './view-utils';
import { isRecord } from '../shared/guards';

/** The variant a file path names. The longest id wins: `v1-tap.pdf` belongs to `v1-tap`, not to `v1`. */
export const variantOfPath = (path: string, variantIds: readonly string[]): string | null => {
  let found: string | null = null;
  for (const id of variantIds) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (!new RegExp(`(^|[^A-Za-z0-9])${escaped}(?![A-Za-z0-9])`).test(path)) continue;
    if (found === null || id.length > found.length) found = id;
  }
  return found;
};

const variantIdsOf = (overview: WorkspaceOverview): string[] => (overview.project?.variants ?? []).map((v) => v.id);

export type PcbFileRole = 'pcb-source' | 'eda-project' | 'manifest' | 'export' | 'preview' | 'other';

export type PcbFileRow = {
  path: string;
  role: PcbFileRole;
  label: string;
  kind: string;
  bytes: number | null;
  updatedAt: string | null;
  url: string | null;
  sha256: string | null;
  exists: boolean;
};

export type PcbFileSources = {
  primaryPath?: string | null;
  pcbPath?: string | null;
  manifestPath?: string | null;
};

export type PcbFilesView = {
  revision: string | null;
  primary: PcbFileRow[];
  other: PcbFileRow[];
  previews: ArtifactEntry[];
  /** Newest file of the active variant. */
  latestUpdatedAt: string | null;
};

const KIND_LABELS: Record<string, string> = {
  gerber: 'Gerber',
  'easyeda-gerber': 'EasyEDA Gerber',
  'pick-place': 'Pick & place',
  'smt-cpl': 'JLC SMT CPL',
  'smt-bom': 'JLC SMT BOM',
  'easyeda-pick-place': 'EasyEDA pick & place',
  'easyeda-bom': 'EasyEDA BOM',
  'drc-report': 'DRC report',
  'drc-report-json': 'DRC report (JSON)',
  'board-stats': 'Board stats',
  'board-preview-top': 'Board preview (top)',
  'board-preview-bottom': 'Board preview (bottom)',
  'drill-report': 'Drill report',
  'pcb-fab': 'PCB fab CSV',
  'pcb-export': 'PCB export',
};

export const pcbKindLabel = (kind: string): string => {
  const clean = kind.trim();
  if (!clean) return '';
  const known = KIND_LABELS[clean.toLowerCase()];
  if (known) return known;
  return clean.replace(/[-_]+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
};

const fileTypeLabel = (path: string): string => {
  const base = path.split(/[?#]/)[0]?.split('/').pop() ?? path;
  const dot = base.lastIndexOf('.');
  if (dot > 0 && dot < base.length - 1) {
    const ext = base.slice(dot + 1).toUpperCase();
    return ext.length <= 6 ? ext : ext.slice(0, 6);
  }
  return 'FILE';
};

const manifestExportRows = (manifest: Record<string, unknown> | null | undefined): PcbExportRow[] => {
  if (!isRecord(manifest)) return [];
  const rows: PcbExportRow[] = [];
  const push = (row: PcbExportRow): void => {
    if (!row.path) return;
    if (rows.some((existing) => existing.path === row.path && existing.kind === row.kind)) return;
    rows.push(row);
  };
  if (Array.isArray(manifest.exports)) {
    for (const raw of manifest.exports) {
      if (!isRecord(raw)) continue;
      const pathValue = typeof raw.path === 'string' ? raw.path.trim() : '';
      const kind = typeof raw.kind === 'string' ? raw.kind.trim() : '';
      const isPcb =
        /gerber|pick.?and.?place|pcb|jlc|drc|board|drill/i.test(kind) ||
        pathValue.startsWith('pcb/') ||
        /pcb/i.test(pathValue);
      if (!isPcb) continue;
      push({
        kind,
        path: pathValue,
        sha256: typeof raw.sha256 === 'string' && raw.sha256.trim() ? raw.sha256.trim() : null,
        ts: typeof raw.ts === 'string' && raw.ts.trim() ? raw.ts.trim() : null,
      });
    }
  }
  const pcb = isRecord(manifest.pcb) ? manifest.pcb : null;
  if (pcb && isRecord(pcb.exports)) {
    for (const [kind, value] of Object.entries(pcb.exports)) {
      if (typeof value !== 'string' || !value.trim()) continue;
      push({ kind, path: value.trim(), sha256: null, ts: null });
    }
  }
  return rows;
};

const exportRowsFor = (overview: WorkspaceOverview): PcbExportRow[] => {
  const fromSummary = overview.pcb?.exportRows ?? [];
  if (fromSummary.length > 0) return fromSummary;
  return manifestExportRows(overview.pcb?.manifest);
};

export const isPcbPreviewArtifact = (artifact: ArtifactEntry): boolean => {
  const rel = artifact.path || '';
  if (/schematic/i.test(rel.split('/').pop() ?? '')) return false;
  if (/\.pdf($|[?#])/i.test(rel)) return /(^|\/)pcb\//i.test(rel) || /board[-_ ]?preview/i.test(rel);
  if (/\.(png|jpe?g|webp|gif|svg)$/i.test(rel) && /(^|\/)reports\/previews\//i.test(rel)) {
    return /board|panel|pcb/i.test(rel);
  }
  return false;
};

const previewScore = (artifact: ArtifactEntry): number => {
  const rel = artifact.path;
  let score = 0;
  if (/board[-_ ]?preview[-_ ]?top/i.test(rel)) score += 3;
  if (/board[-_ ]?preview[-_ ]?bottom/i.test(rel)) score += 2;
  if (/3d|iso/i.test(rel)) score += 2;
  if (/reports\/previews\//i.test(rel)) score += 1;
  if (/\.pdf$/i.test(rel)) score += 1;
  return score;
};

/**
 * Board previews of the active variant: its revision folder, else files that name the variant.
 * Files that name neither are only shown when the project has no other variant they could belong to.
 */
export const selectPcbPreviews = (
  artifacts: ArtifactEntry[],
  variantId: string | null,
  revision: string | null,
  variantIds: readonly string[] = [],
): ArtifactEntry[] => {
  const candidates = artifacts
    .filter(isPcbPreviewArtifact)
    .slice()
    .sort((a, b) => {
      const diff = previewScore(b) - previewScore(a);
      if (diff !== 0) return diff;
      return a.path.localeCompare(b.path);
    });
  const revisionScoped = revision ? candidates.filter((artifact) => artifact.path.includes(`/${revision}/`)) : [];
  if (revisionScoped.length > 0) return revisionScoped;
  const ids = variantId && !variantIds.includes(variantId) ? [...variantIds, variantId] : variantIds;
  const variantScoped = variantId
    ? candidates.filter((artifact) => variantOfPath(artifact.path, ids) === variantId)
    : [];
  if (variantScoped.length > 0) return variantScoped;
  return ids.length > 1 ? [] : candidates;
};

const latestIso = (dates: Array<string | null | undefined>): string | null => {
  let best: string | null = null;
  let bestTime = Number.NEGATIVE_INFINITY;
  for (const value of dates) {
    if (!value) continue;
    const time = Date.parse(value);
    if (!Number.isFinite(time)) continue;
    if (time > bestTime) {
      bestTime = time;
      best = value;
    }
  }
  return best;
};

/** Build the variant-scoped PCB file list shown on the PCB page. */
export function buildPcbFilesView(
  overview: WorkspaceOverview,
  options: { variantId?: string | null; sources?: PcbFileSources | null } = {},
): PcbFilesView {
  const artifacts = overview.artifacts ?? [];
  const readiness = overview.pcbReadiness ?? null;
  const summary = overview.pcb ?? null;
  const revision = summary?.revision ?? readiness?.revision ?? null;
  const variantId = options.variantId ?? overview.variantId ?? null;
  const sources = options.sources ?? {};
  const docs = overview.project?.docs ?? [];
  const docPaths = new Set(docs.map((doc) => doc.path));
  const projectId = overview.projectId || '';
  const rows: PcbFileRow[] = [];
  const seen = new Set<string>();

  const contentUrl = (rel: string): string => apiUrls.workspaceContent(projectId, rel);
  const artifactFor = (rel: string): ArtifactEntry | undefined => findArtifactByPath(artifacts, rel);
  const exists = (rel: string): boolean => {
    if (readiness?.pcbPath === rel && readiness.pcbExists === true) return true;
    return Boolean(artifactFor(rel)) || docPaths.has(rel);
  };
  const addRow = (input: {
    path: string;
    role: PcbFileRole;
    label: string;
    kind?: string;
    sha256?: string | null;
    updatedAt?: string | null;
    forceMissing?: boolean;
  }): void => {
    const rel = input.path.trim();
    if (!rel || seen.has(`${input.role}:${rel}`)) return;
    seen.add(`${input.role}:${rel}`);
    const artifact = artifactFor(rel);
    const present = input.forceMissing ? false : exists(rel);
    rows.push({
      path: rel,
      role: input.role,
      label: input.label,
      kind: artifact?.kind ?? input.kind ?? fileTypeLabel(rel),
      bytes: artifact?.bytes ?? null,
      updatedAt: input.updatedAt ?? artifact?.updatedAt ?? null,
      url: present ? (artifact?.url ?? contentUrl(rel)) : null,
      sha256: input.sha256 ?? null,
      exists: present,
    });
  };

  const sourcePath = sources.pcbPath?.trim() || readiness?.pcbPath?.trim() || summary?.source?.trim() || null;
  const adapter =
    overview.effectiveEda?.adapters?.pcb ??
    readiness?.adapter ??
    overview.project?.adapters?.pcb ??
    overview.schematic?.adapter ??
    null;
  let sourceMissing = false;
  if (sourcePath) {
    if (sources.pcbPath) sourceMissing = !exists(sources.pcbPath);
    else if (readiness?.pcbPath === sourcePath) sourceMissing = readiness.pcbExists !== true;
    else sourceMissing = !exists(sourcePath);
  }
  if (sourcePath) {
    const isEasyeda = adapter === 'easyeda-mcp' || /\.epcb2$/i.test(sourcePath);
    addRow({
      path: sourcePath,
      role: 'pcb-source',
      label: isEasyeda ? 'PCB document' : 'PCB source',
      kind: 'pcb-source',
      forceMissing: sourceMissing,
    });
  }

  const projectPath = sources.primaryPath?.trim() || null;
  if (projectPath && projectPath !== sourcePath) {
    addRow({
      path: projectPath,
      role: 'eda-project',
      label: adapter === 'easyeda-mcp' || /\.eprj3?$/i.test(projectPath) ? 'EasyEDA project' : 'KiCad project',
      kind: 'eda-project',
    });
  }

  const manifestPath =
    sources.manifestPath?.trim() || (summary?.manifest || overview.project?.edaManifest ? 'eda/manifest.yaml' : null);
  if (manifestPath) {
    addRow({
      path: manifestPath,
      role: 'manifest',
      label: 'Manifest',
      kind: 'yaml',
    });
  }

  const exportRows = exportRowsFor(overview);
  for (const row of exportRows) {
    addRow({
      path: row.path,
      role: /board[-_ ]?preview/i.test(row.path) || /preview/i.test(row.kind) ? 'preview' : 'export',
      label: pcbKindLabel(row.kind) || fileTypeLabel(row.path),
      kind: row.kind,
      sha256: row.sha256,
      updatedAt: row.ts,
    });
  }

  // Files on disk under the active revision folder that the manifest did not list.
  const activePrefix = revision ? `pcb/versions/${revision}/` : null;
  for (const artifact of artifacts) {
    if (!artifact.path.startsWith('pcb/')) continue;
    if (activePrefix && artifact.path.startsWith(activePrefix)) {
      if (rows.some((row) => row.path === artifact.path)) continue;
      addRow({
        path: artifact.path,
        role: isPcbPreviewArtifact(artifact) ? 'preview' : 'other',
        label: isPcbPreviewArtifact(artifact) ? 'Board preview' : 'PCB file',
        kind: artifact.kind,
      });
    }
  }

  const primary = rows;
  const primaryPaths = new Set(primary.map((row) => row.path));
  const other: PcbFileRow[] = [];
  const otherSeen = new Set<string>();
  for (const artifact of artifacts) {
    if (!artifact.path.startsWith('pcb/')) continue;
    if (primaryPaths.has(artifact.path)) continue;
    if (activePrefix && artifact.path.startsWith(activePrefix)) continue;
    if (artifact.path === 'pcb/versions/.gitkeep') continue;
    if (otherSeen.has(artifact.path)) continue;
    otherSeen.add(artifact.path);
    other.push({
      path: artifact.path,
      role: isPcbPreviewArtifact(artifact) ? 'preview' : 'other',
      label: isPcbPreviewArtifact(artifact) ? 'Board preview' : 'Other revision file',
      kind: artifact.kind,
      bytes: artifact.bytes,
      updatedAt: artifact.updatedAt,
      url: artifact.url ?? contentUrl(artifact.path),
      sha256: null,
      exists: true,
    });
  }

  const previews = selectPcbPreviews(artifacts, variantId, revision, variantIdsOf(overview));
  return {
    revision,
    primary,
    other,
    previews,
    latestUpdatedAt: latestIso(primary.map((row) => row.updatedAt)),
  };
}

export type PcbDrcChip = { ok: boolean; label: string };

/** The DRC result recorded for the active variant; `pcb.drc` may hold one text or one text per board. */
export function pcbDrcOf(overview: WorkspaceOverview): PcbDrcChip | null {
  const text = overview.pcb?.drc ?? overview.pcbReadiness?.drc;
  if (text) return pcbDrcStatus(text);
  const pcb = isRecord(overview.pcb?.manifest?.pcb) ? overview.pcb.manifest.pcb : null;
  if (!isRecord(pcb?.drc)) return null;
  const chips = Object.entries(pcb.drc)
    .filter(([board, value]) => board !== 'erc' && typeof value === 'string')
    .map(([, value]) => pcbDrcStatus(value as string))
    .filter((chip): chip is PcbDrcChip => chip !== null);
  return chips.find((chip) => !chip.ok) ?? chips[0] ?? null;
}

/** Normalize a DRC summary into a status chip; null when no DRC result exists. */
export function pcbDrcStatus(drc: string | null | undefined): PcbDrcChip | null {
  const text = (drc ?? '').trim();
  if (!text) return null;
  const open = /\b([1-9]\d*)\s+unconnected/i.exec(text);
  if (open) return { ok: false, label: `DRC ${open[1]} unconnected` };
  if (/found\s+0\s+drc\s+violations|\b0\s+(fatalError\/)?errors?\b|\b0\s+violations?\b/i.test(text)) {
    return { ok: true, label: 'DRC 0 errors' };
  }
  const count = /\b(\d+)\s+(?:drc\s+)?violations?|\b(\d+)\s+(?:fatalError\/)?errors?\b/i.exec(text);
  if (count) {
    const n = count[1] ?? count[2] ?? '?';
    return { ok: false, label: `DRC ${n} error${n === '1' ? '' : 's'}` };
  }
  return { ok: false, label: text.length > 48 ? `${text.slice(0, 47)}…` : text };
}
