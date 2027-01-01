// Workspace read models: project overview, BOM, spec/comments, bench scenarios and history.
// Pure reads over the project tree; writes live in commands.ts / projects.ts.

import { WorkspaceDataError } from '../workspace-error.ts';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { isContainedPath } from '../safe-path.ts';
import {
  bomCurrentPath,
  bomVariantCurrentRel,
  bomVariantDirRel,
  bomVariantExportsRel,
  bomVariantVersionRel,
  resolveBomVariant,
} from '../bom';
import { derivePcbDrc, isOtherPcbRevision, pcbEmitReport } from '../pcb.ts';
import { manifestScopeForVariant, resolveEffectiveEda, type EffectiveEdaConfig } from '../eda-config.ts';
import { readBuildConfigView } from '../build-config.ts';
import { readRenderGallery } from '../visualization.ts';
import { readEnclosureView } from '../enclosure.ts';
import { projectDetail } from '../project-registry';
import type { ProjectDocEntry, ProjectLock, ProjectSummary } from '../../shared/project-types';
import { mergeBenchScenarioResults, parseDebugScenarioYaml } from '../../shared/debug-scenarios';
import { buildWorkspaceHref, supplierUrls, type PageId } from '../../shared/urls';
import type {
  ArtifactEntry,
  BenchWorkspaceView,
  BomDiffEntry,
  BomItem,
  BomSummary,
  BomVersionDetail,
  BomVersionSummary,
  BomWorkspaceView,
  DebugScenario,
  DecisionEntry,
  DocComment,
  DocLock,
  HistoryEvent,
  PcbSummary,
  ProjectLike,
  SchematicSummary,
  SpecDocView,
  SpecWorkspaceView,
  StageId,
  StageRow,
  StageState,
  WorkspaceOverview,
} from '../../shared/workspace-types';
import {
  WORKSPACE_IMAGE_EXT_RE,
  docLocksFile,
  maxIso,
  mtimeIso,
  readDocLocks,
  statFile,
  walkFiles,
  workspaceContentUrl,
  readWorkspaceContent,
} from './common';
import { isNonEmptyString, isRecord } from '../../shared/guards';
import { readCachedJsonl, readCachedText, readCachedYamlObject } from '../file-cache';

// --- history / stage helpers ---------------------------------------------

const SCENE_STAGE: Record<number, StageId> = {
  1: 'spec',
  2: 'bom',
  3: 'eda',
  4: 'bredbord',
  5: 'bredbord',
  6: 'pcb',
  7: 'release',
};

const stageFromScene = (scene: unknown, fallback: StageId): StageId => {
  if (typeof scene === 'number' && Number.isInteger(scene)) return SCENE_STAGE[scene] ?? fallback;
  return fallback;
};

const STAGE_FROM_GROUP: Record<string, StageId> = {
  spec: 'spec',
  bom: 'bom',
  eda: 'eda',
  circuits: 'bredbord',
  locks: 'bredbord',
  datasheets: 'bredbord',
  decisions: 'spec',
  orders: 'bom',
};

/** Stage named by a tool, a decision topic or an event kind, for records without a scene. */
const stageFromWords = (text: string): StageId | null => {
  if (/pcb|gerber|panel|faceplate|layout|routed|visualization|render|enclosure/i.test(text)) return 'pcb';
  if (/\bbom\b|order|sourcing/i.test(text)) return 'bom';
  if (/schematic|easyeda|jlceda|kicad|\beda\b/i.test(text)) return 'eda';
  if (/bench|breadboard|\bdesk\b|\blvs\b/i.test(text)) return 'bredbord';
  return null;
};

const stageForPath = (rel: string, group = rel.split('/')[0]!): StageId => {
  if (rel === 'hwb.yaml') return 'kickoff';
  if (rel === 'doc-locks.json') return 'spec';
  if (rel.startsWith('pcb/')) return 'pcb';
  if (rel.startsWith('spec/')) return 'spec';
  if (rel.startsWith('visualization/') || rel.startsWith('mechanical/')) return 'pcb';
  if (rel.startsWith('reports/debug-scenarios/')) return 'bredbord';
  if (rel.startsWith('events/bench') || rel.startsWith('reports/bench')) return 'bredbord';
  if (rel.startsWith('events/tool') || rel.startsWith('reports/schematic')) return 'eda';
  if (rel.startsWith('reports/pcb') || rel.includes('pcb-drc')) return 'pcb';
  if (rel.startsWith('reports/validation')) return 'release';
  return STAGE_FROM_GROUP[group] ?? 'spec';
};

const ACTORS = new Set(['human', 'agent', 'tool', 'compiler', 'system']);

const normalizeActor = (value: unknown, fallback: HistoryEvent['actor']): HistoryEvent['actor'] => {
  return typeof value === 'string' && ACTORS.has(value) ? (value as HistoryEvent['actor']) : fallback;
};

const collectHistory = (
  projectDir: string,
  project: ProjectSummary,
  docLocks: Record<string, DocLock>,
): HistoryEvent[] => {
  const out: HistoryEvent[] = [];
  const push = (
    source: NonNullable<HistoryEvent['source']>,
    index: number,
    event: Omit<HistoryEvent, 'id' | 'source'>,
  ): void => {
    out.push({ ...event, id: `${source}-${index}-${event.ts}`, source });
  };

  readCachedJsonl(path.join(projectDir, 'decisions/log.jsonl')).forEach((rec, index) => {
    const ts = typeof rec.ts === 'string' ? rec.ts : '';
    const topic = typeof rec.topic === 'string' ? rec.topic : 'decision';
    const decision = typeof rec.decision === 'string' ? rec.decision : '';
    const rejected = Array.isArray(rec.rejected)
      ? rec.rejected.filter((item): item is string => typeof item === 'string')
      : [];
    const detailBits = [decision];
    if (rejected.length > 0) detailBits.push(`rejected: ${rejected.join(', ')}`);
    push('decisions', index, {
      ts,
      stage: stageFromScene(rec.scene, stageFromWords(topic.replaceAll('_', ' ')) ?? 'spec'),
      title: `Decision — ${topic}`,
      detail: detailBits.filter(Boolean).join(' · '),
      actor: normalizeActor(rec.by, 'agent'),
      kind: typeof rec.kind === 'string' ? rec.kind : 'decision',
    });
  });

  const sessionStage = (kind: string): StageId =>
    kind === 'project.created' ? 'kickoff' : (stageFromWords(kind.replaceAll('_', ' ')) ?? 'spec');
  readCachedJsonl(path.join(projectDir, 'events/session.jsonl')).forEach((rec, index) => {
    const ts = typeof rec.ts === 'string' ? rec.ts : '';
    const kind = typeof rec.kind === 'string' ? rec.kind : 'session';
    const body = typeof rec.body === 'string' ? rec.body : '';
    const docPath = typeof rec.path === 'string' ? rec.path : null;
    const isDocEdit = kind === 'doc.edit';
    push(isDocEdit ? 'docs' : 'events', index, {
      ts,
      stage: isDocEdit && docPath ? stageForPath(docPath) : stageFromScene(rec.scene, sessionStage(kind)),
      title: isDocEdit ? `Doc edit — ${docPath ?? 'spec'}` : kind.replace(/_/g, ' '),
      detail: body,
      actor: normalizeActor(rec.by, 'agent'),
      kind,
    });
  });

  readCachedJsonl(path.join(projectDir, 'events/tool.jsonl')).forEach((rec, index) => {
    const ts = typeof rec.ts === 'string' ? rec.ts : '';
    const tool = typeof rec.tool === 'string' ? rec.tool : 'tool';
    const outputs = isRecord(rec.outputs) ? rec.outputs : null;
    const artifact = outputs && typeof outputs.artifact === 'string' ? outputs.artifact : null;
    const detail =
      typeof rec.note === 'string' && rec.note.trim()
        ? rec.note
        : artifact
          ? `artifact: ${artifact}`
          : typeof rec.exit === 'number'
            ? `exit ${rec.exit}`
            : '';
    push('events', index, {
      ts,
      stage: stageFromScene(
        rec.scene,
        artifact ? stageForPath(artifact) : (stageFromWords(tool.replaceAll('_', ' ')) ?? 'eda'),
      ),
      title: `Tool — ${tool}`,
      detail,
      actor: normalizeActor(rec.by, 'tool'),
      kind: typeof rec.kind === 'string' ? rec.kind : 'tool.run',
    });
  });

  readCachedJsonl(path.join(projectDir, 'events/bench.jsonl')).forEach((rec, index) => {
    const ts = typeof rec.ts === 'string' ? rec.ts : '';
    const result = typeof rec.result === 'string' ? rec.result : '';
    const step = rec.step !== undefined && rec.step !== null ? String(rec.step) : '?';
    const note = typeof rec.note === 'string' ? rec.note : '';
    const measurement = isRecord(rec.measurement) ? JSON.stringify(rec.measurement) : '';
    const scenario = typeof rec.scenario === 'string' ? `${rec.scenario} · ` : '';
    push('bench', index, {
      ts,
      stage: 'bredbord',
      title: `Bench ${scenario}step ${step} — ${result || 'unknown'}`,
      detail: note || measurement,
      actor: normalizeActor(rec.by, 'human'),
      kind: typeof rec.kind === 'string' ? rec.kind : 'bench.step',
    });
  });

  project.locks.forEach((lock, index) => {
    const file = path.join(projectDir, lock.path);
    const ts = lock.locked_at ?? mtimeIso(file) ?? '';
    push('locks', index, {
      ts,
      stage: 'bredbord',
      title: `Lock ${lock.ref} ${lock.mpn} — ${lock.effectiveStatus}`,
      detail: lock.staleReason ?? lock.note ?? lock.path,
      actor: normalizeActor(lock.locked_by, 'human'),
      kind: 'lock',
    });
  });

  const docLocksUpdatedAt = mtimeIso(docLocksFile(projectDir));
  Object.entries(docLocks).forEach(([rel, lock], index) => {
    push('docs', index, {
      ts: lock.at || docLocksUpdatedAt || '',
      stage: stageForPath(rel),
      title: `Doc ${lock.locked ? 'locked' : 'unlocked'} — ${rel}`,
      detail: lock.note ?? `by ${lock.by}`,
      actor: normalizeActor(lock.by, 'human'),
      kind: 'doc.lock',
    });
  });

  return out
    .map((event, order) => ({ event, order }))
    .sort((a, b) => {
      if (a.event.ts !== b.event.ts) return a.event.ts < b.event.ts ? 1 : -1;
      return b.order - a.order;
    })
    .map(({ event }) => event);
};

// --- BOM / EDA summaries -------------------------------------------------

type BomAssetRule = {
  refs: string[];
  prefixes: string[];
  mpns: string[];
  image: string | null;
  imageAlt: string | null;
  datasheet: string | null;
  datasheetLabel: string | null;
  url: string | null;
  sourceLabel: string | null;
};

const relInsideProject = (projectDir: string, value: string): boolean => {
  const clean = value.replaceAll('\\', '/').trim();
  if (!clean || clean.startsWith('/') || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return false;
  if (clean.split('/').includes('..')) return false;
  const abs = path.resolve(projectDir, clean);
  return isContainedPath(projectDir, abs) && existsSync(abs);
};

const normalizeMpnKey = (value: string): string => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

const readBomAssetRules = (projectDir: string): BomAssetRule[] => {
  const manifests = ['assets/bom/manifest.yaml', 'assets/bom/manifest.yml', 'assets/parts/bom.yaml'];
  let raw: Record<string, unknown> | null = null;
  for (const rel of manifests) {
    const abs = path.join(projectDir, rel);
    if (!existsSync(abs)) continue;
    raw = readCachedYamlObject(abs);
    if (raw !== null) break;
  }
  if (!raw) return [];
  const list = Array.isArray(raw.entries)
    ? raw.entries
    : Array.isArray(raw.items)
      ? raw.items
      : Array.isArray(raw.assets)
        ? raw.assets
        : [];
  const stringList = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean)
      : typeof value === 'string' && value.trim()
        ? [value.trim()]
        : [];
  const out: BomAssetRule[] = [];
  for (const entry of list) {
    if (!isRecord(entry)) continue;
    const icon =
      typeof entry.image === 'string' && relInsideProject(projectDir, entry.image) ? entry.image.trim() : null;
    const datasheet =
      typeof entry.datasheet === 'string'
        ? /^https?:\/\//i.test(entry.datasheet.trim()) || relInsideProject(projectDir, entry.datasheet)
          ? entry.datasheet.trim()
          : null
        : null;
    const url = typeof entry.url === 'string' && /^https?:\/\//i.test(entry.url.trim()) ? entry.url.trim() : null;
    if (!icon && !datasheet && !url) continue;
    out.push({
      refs: stringList(entry.refs ?? entry.ref),
      prefixes: stringList(entry.prefixes ?? entry.prefix),
      mpns: stringList(entry.mpns ?? entry.mpn),
      image: icon,
      imageAlt: typeof entry.image_alt === 'string' && entry.image_alt.trim() ? entry.image_alt.trim() : null,
      datasheet,
      datasheetLabel:
        typeof entry.datasheet_label === 'string' && entry.datasheet_label.trim() ? entry.datasheet_label.trim() : null,
      url,
      sourceLabel: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim() : null,
    });
  }
  return out;
};

const bomRuleMatches = (rule: BomAssetRule, item: BomItem): boolean => {
  const ref = item.ref.trim().toUpperCase();
  const mpn = item.mpn.trim();
  const mpnKey = normalizeMpnKey(mpn);
  if (rule.refs.some((candidate) => candidate.toUpperCase() === ref)) return true;
  if (rule.prefixes.some((prefix) => ref.startsWith(prefix.toUpperCase()))) return true;
  if (mpnKey) {
    for (const candidate of rule.mpns) {
      const candidateKey = normalizeMpnKey(candidate);
      if (!candidateKey) continue;
      if (candidateKey === mpnKey || candidateKey.includes(mpnKey) || mpnKey.includes(candidateKey)) return true;
    }
  }
  return false;
};

const bomDatasheetFallback = (
  projectDir: string,
  projectId: string,
  item: BomItem,
  docs: ProjectDocEntry[],
): { url: string; label: string } | null => {
  const key = normalizeMpnKey(item.mpn);
  if (!key) return null;
  const candidates = docs.filter((doc) => doc.group === 'datasheets' && /\.pdf$/i.test(doc.path));
  for (const doc of candidates) {
    const stem = doc.path
      .split('/')
      .pop()!
      .replace(/\.pdf$/i, '');
    const stemKey = normalizeMpnKey(stem);
    if (!stemKey) continue;
    if (stemKey === key || stemKey.includes(key) || key.includes(stemKey)) {
      if (!relInsideProject(projectDir, doc.path)) continue;
      return { url: workspaceContentUrl(projectId, doc.path), label: stem };
    }
  }
  return null;
};

type ParsedBomVersion = {
  revision: string | null;
  reason: string | null;
  since: string | null;
  status: string | null;
  source: string | null;
  links: Record<string, string>;
  items: BomItem[];
};

const parseBomVersionObject = (
  projectDir: string,
  projectId: string,
  docs: ProjectDocEntry[],
  raw: Record<string, unknown> | null,
): ParsedBomVersion => {
  const rawItems = raw && Array.isArray(raw.items) ? (raw.items as unknown[]) : [];
  const assetRules = readBomAssetRules(projectDir);
  const items: BomItem[] = [];
  for (const entry of rawItems) {
    if (!isRecord(entry)) continue;
    if (!isNonEmptyString(entry.ref)) continue;
    const item: BomItem = {
      ref: entry.ref.trim(),
      mpn: typeof entry.mpn === 'string' ? entry.mpn : String(entry.mpn ?? ''),
      description: typeof entry.description === 'string' ? entry.description : String(entry.description ?? ''),
      qty:
        typeof entry.qty === 'number' && Number.isFinite(entry.qty)
          ? entry.qty
          : typeof entry.qty === 'string'
            ? entry.qty
            : '',
    };
    if (typeof entry.footprint === 'string' && entry.footprint.trim()) item.footprint = entry.footprint;
    if (typeof entry.grade === 'string' && entry.grade.trim()) item.grade = entry.grade;
    if (typeof entry.note === 'string' && entry.note.trim()) item.note = entry.note;
    if (typeof entry.kind === 'string' && entry.kind.trim()) item.kind = entry.kind.trim();
    for (const key of ['needed_qty', 'order_qty', 'pack_size'] as const) {
      if (typeof entry[key] === 'number' && Number.isFinite(entry[key])) item[key] = entry[key] as number;
    }
    if (Array.isArray(entry.used_by)) {
      const refs = entry.used_by
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter(Boolean);
      if (refs.length > 0) item.used_by = refs;
    } else if (typeof entry.used_by === 'string' && entry.used_by.trim()) {
      item.used_by = [entry.used_by.trim()];
    }
    if (typeof entry.for_ref === 'string' && entry.for_ref.trim()) item.for_ref = entry.for_ref.trim();
    if (typeof entry.included_on === 'string' && entry.included_on.trim()) item.included_on = entry.included_on.trim();
    const rule = assetRules.find((candidate) => bomRuleMatches(candidate, item));
    if (rule?.image) {
      item.imageUrl = workspaceContentUrl(projectId, rule.image);
      item.imageAlt = rule.imageAlt ?? `${item.mpn || item.ref} — ${item.description}`;
    }
    if (rule?.datasheet) {
      item.datasheetUrl = /^https?:\/\//i.test(rule.datasheet)
        ? rule.datasheet
        : workspaceContentUrl(projectId, rule.datasheet);
      const fileLabel = rule.datasheet.split('/').pop() ?? 'Datasheet';
      item.datasheetLabel = rule.datasheetLabel ?? fileLabel.replace(/\.pdf$/i, '');
    } else {
      const fallback = bomDatasheetFallback(projectDir, projectId, item, docs);
      if (fallback) {
        item.datasheetUrl = fallback.url;
        item.datasheetLabel = fallback.label;
      }
    }
    if (rule?.url) {
      item.sourceUrl = rule.url;
      item.sourceLabel = rule.sourceLabel ?? 'Source';
    }
    if (item.mpn.trim()) item.searchUrl = supplierUrls.digikey(item.mpn.trim());
    items.push(item);
  }
  const links: Record<string, string> = {};
  if (raw && isRecord(raw.links)) {
    for (const [key, value] of Object.entries(raw.links)) {
      if (typeof value === 'string' && value.trim()) links[key] = value.trim();
    }
  }
  return {
    revision: raw && isNonEmptyString(raw.revision) ? raw.revision.trim() : null,
    reason: raw && typeof raw.reason === 'string' ? raw.reason : null,
    since: raw && typeof raw.since === 'string' && raw.since.trim() ? raw.since.trim() : null,
    status: raw && typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim() : null,
    source: raw && typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : null,
    links,
    items,
  };
};

const readOrdersForVariant = (projectDir: string, variant: string, revisionIds: Set<string>): string[] => {
  const ordersDir = path.join(projectDir, 'orders');
  if (!existsSync(ordersDir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(ordersDir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    const index = readCachedYamlObject(path.join(ordersDir, entry.name, 'index.yaml'));
    const orderVariant = index && isNonEmptyString(index.variant) ? index.variant.trim() : null;
    const orderRevision = index && isNonEmptyString(index.bom_revision) ? index.bom_revision.trim() : null;
    if (orderVariant !== null) {
      if (orderVariant === variant) out.push(`orders/${entry.name}`);
    } else if (orderRevision === null || revisionIds.has(orderRevision)) {
      // Legacy order index without a variant: scope by the revision it references (or show untyped legacy metadata).
      out.push(`orders/${entry.name}`);
    }
  }
  return out.sort();
};

const readBomSummary = (
  projectDir: string,
  projectId: string,
  docs: ProjectDocEntry[] = [],
  requestedVariant?: string | null,
): BomSummary | null => {
  const variant = resolveBomVariant(projectDir, requestedVariant ?? null);
  const currentPath = bomCurrentPath(projectDir, variant);
  const current = existsSync(currentPath) ? readCachedYamlObject(currentPath) : null;
  const revision = current && isNonEmptyString(current.revision) ? current.revision.trim() : null;
  const reason = current && typeof current.reason === 'string' ? current.reason : null;

  let currentFile: string | null = null;
  let versionObj: Record<string, unknown> | null = null;
  if (revision) {
    for (const ext of ['yaml', 'yml']) {
      const rel = `bom/variants/${variant}/versions/${revision}.${ext}`;
      const abs = path.join(projectDir, rel);
      if (existsSync(abs)) {
        currentFile = rel;
        versionObj = readCachedYamlObject(abs);
        break;
      }
    }
  }
  if (versionObj === null && current) versionObj = current;
  const parsed = parseBomVersionObject(projectDir, projectId, docs, versionObj);
  const items = parsed.items;

  const versionsDir = path.join(projectDir, bomVariantDirRel(variant), 'versions');
  const versions = existsSync(versionsDir)
    ? readdirSync(versionsDir)
        .filter((name) => /\.ya?ml$/i.test(name) && !name.startsWith('.'))
        .sort()
        .map((name) => name.replace(/\.ya?ml$/i, ''))
    : [];

  const exportsRel = bomVariantExportsRel(variant);
  const exportsDir = path.join(projectDir, exportsRel);
  const exportsList = existsSync(exportsDir)
    ? readdirSync(exportsDir, { withFileTypes: true })
        .filter((entry) => !entry.name.startsWith('.') && entry.isFile())
        .map((entry) => `${exportsRel}/${entry.name}`)
        .sort()
    : [];

  const revisionIds = new Set<string>(versions);
  if (revision) revisionIds.add(revision);
  const ordersList = readOrdersForVariant(projectDir, variant, revisionIds);

  const hasAnything = current !== null || versions.length > 0 || exportsList.length > 0 || ordersList.length > 0;
  if (!hasAnything) return null;

  return {
    variant,
    revision,
    reason,
    currentFile,
    items,
    versions,
    exports: exportsList,
    orders: ordersList,
  };
};

const bomItemField = (item: object | undefined, field: string): string => {
  const raw = (item as Record<string, unknown> | undefined)?.[field];
  if (raw === undefined || raw === null) return '';
  return isRecord(raw) ? JSON.stringify(raw) : String(raw);
};

/** `raw` holds the YAML items too: a field the page does not model, such as `lcsc`, still decides what is ordered. */
const diffBomItems = (before: BomItem[], after: BomItem[], raw: [unknown, unknown]): BomDiffEntry[] => {
  const [rawBefore, rawAfter] = raw.map(
    (items) =>
      new Map((Array.isArray(items) ? items : []).filter(isRecord).map((item) => [String(item.ref).trim(), item])),
  ) as [Map<string, Record<string, unknown>>, Map<string, Record<string, unknown>>];
  const beforeByRef = new Map(before.map((item) => [item.ref, item]));
  const afterByRef = new Map(after.map((item) => [item.ref, item]));
  const refs = [...new Set([...beforeByRef.keys(), ...afterByRef.keys()])].sort((a, b) => a.localeCompare(b));
  const fields = [
    'mpn',
    'description',
    'qty',
    'footprint',
    'grade',
    'note',
    'kind',
    'needed_qty',
    'order_qty',
    'pack_size',
    'used_by',
    'for_ref',
    'included_on',
  ];
  const entries: BomDiffEntry[] = [];
  for (const ref of refs) {
    const prev = beforeByRef.get(ref) ?? null;
    const next = afterByRef.get(ref) ?? null;
    if (!prev && next) {
      entries.push({ ref, status: 'added', changes: [], before: null, after: next });
      continue;
    }
    if (prev && !next) {
      entries.push({ ref, status: 'removed', changes: [], before: prev, after: null });
      continue;
    }
    if (!prev || !next) continue;
    const changes = fields
      .map((field) => ({ field, before: bomItemField(prev, field), after: bomItemField(next, field) }))
      .concat(
        [...new Set([rawBefore, rawAfter].flatMap((items) => Object.keys(items.get(ref) ?? {})))]
          .filter((field) => field !== 'ref' && !fields.includes(field))
          .map((field) => ({
            field,
            before: bomItemField(rawBefore.get(ref), field),
            after: bomItemField(rawAfter.get(ref), field),
          })),
      )
      .filter((change) => change.before !== change.after);
    if (changes.length > 0) entries.push({ ref, status: 'changed', changes, before: prev, after: next });
  }
  return entries;
};

/** Revision-aware BOM view scoped to one circuit variant: revisions, selected revision, diff, exports, orders. */
export const readBomWorkspace = (
  project: ProjectSummary,
  options: { revision?: string | null; variant?: string | null } = {},
): BomWorkspaceView => {
  const detail = projectDetail(project, { light: true });
  const projectDir = detail.dir;
  const projectId = detail.id;
  const docs = detail.docs;
  const variant = resolveBomVariant(projectDir, options.variant ?? null);
  const currentPath = bomCurrentPath(projectDir, variant);
  const currentRaw = existsSync(currentPath) ? readCachedYamlObject(currentPath) : null;
  const currentRevision = currentRaw && isNonEmptyString(currentRaw.revision) ? currentRaw.revision.trim() : null;

  const versionsDir = path.join(projectDir, bomVariantDirRel(variant), 'versions');
  const versionFiles = existsSync(versionsDir)
    ? readdirSync(versionsDir)
        .filter((name) => /\.ya?ml$/i.test(name) && !name.startsWith('.'))
        .sort()
    : [];

  type VersionEntry = {
    summary: BomVersionSummary;
    raw: Record<string, unknown> | null;
  };
  const entries = new Map<string, VersionEntry>();
  for (const file of versionFiles) {
    const raw = readCachedYamlObject(path.join(versionsDir, file));
    const revision = raw && isNonEmptyString(raw.revision) ? raw.revision.trim() : file.replace(/\.ya?ml$/i, '');
    const itemsRaw = raw && Array.isArray(raw.items) ? raw.items : [];
    const summary: BomVersionSummary = {
      revision,
      variant,
      reason: raw && typeof raw.reason === 'string' ? raw.reason : null,
      since: raw && typeof raw.since === 'string' && raw.since.trim() ? raw.since.trim() : null,
      status: raw && typeof raw.status === 'string' && raw.status.trim() ? raw.status.trim() : null,
      source: raw && typeof raw.source === 'string' && raw.source.trim() ? raw.source.trim() : null,
      file: bomVariantVersionRel(variant, revision),
      isCurrent: currentRevision === revision,
      itemCount: itemsRaw.length,
    };
    entries.set(revision, { summary, raw });
  }

  // A variant with only current.yaml (no versions files yet) still shows one placeholder revision.
  if (entries.size === 0 && currentRaw !== null) {
    const revision = currentRevision ?? 'current';
    entries.set(revision, {
      summary: {
        revision,
        variant,
        reason: typeof currentRaw.reason === 'string' ? currentRaw.reason : null,
        since: typeof currentRaw.since === 'string' && currentRaw.since.trim() ? currentRaw.since.trim() : null,
        status: typeof currentRaw.status === 'string' && currentRaw.status.trim() ? currentRaw.status.trim() : null,
        source: typeof currentRaw.source === 'string' && currentRaw.source.trim() ? currentRaw.source.trim() : null,
        file: currentRevision ? bomVariantVersionRel(variant, revision) : bomVariantCurrentRel(variant),
        isCurrent: true,
        itemCount: Array.isArray(currentRaw.items) ? currentRaw.items.length : 0,
      },
      raw: currentRaw,
    });
  }

  const orderedRevisions = [...entries.keys()].sort();
  const summaries = orderedRevisions.map((revision) => entries.get(revision)!.summary);

  const requested = typeof options.revision === 'string' && options.revision.trim() ? options.revision.trim() : null;
  const selectedRevision = requested
    ? requested
    : currentRevision && entries.has(currentRevision)
      ? currentRevision
      : (orderedRevisions[orderedRevisions.length - 1] ?? null);
  if (requested && !entries.has(requested)) {
    throw new WorkspaceDataError(
      404,
      'BOM_REVISION_NOT_FOUND',
      `BOM revision not found: ${requested} in variant ${variant} (known: ${orderedRevisions.join(', ') || 'none'})`,
    );
  }
  const exportsRel = bomVariantExportsRel(variant);
  const exportsDir = path.join(projectDir, exportsRel);
  const exportsList = existsSync(exportsDir)
    ? readdirSync(exportsDir, { withFileTypes: true })
        .filter((entry) => !entry.name.startsWith('.') && entry.isFile())
        .map((entry) => `${exportsRel}/${entry.name}`)
        .sort()
    : [];
  const revisionIds = new Set<string>(orderedRevisions);
  if (currentRevision) revisionIds.add(currentRevision);
  const ordersList = readOrdersForVariant(projectDir, variant, revisionIds);

  if (!selectedRevision) {
    return {
      projectId,
      variant,
      currentRevision,
      currentFile: null,
      versions: [],
      selected: null,
      previousRevision: null,
      diff: [],
      exports: exportsList,
      orders: ordersList,
    };
  }

  const selectedEntry = entries.get(selectedRevision)!;
  const parsedSelected = parseBomVersionObject(projectDir, projectId, docs, selectedEntry.raw);
  const selected: BomVersionDetail = {
    revision: selectedRevision,
    variant,
    reason: parsedSelected.reason,
    since: parsedSelected.since,
    status: parsedSelected.status,
    source: parsedSelected.source,
    file: selectedEntry.summary.file,
    links: parsedSelected.links,
    items: parsedSelected.items,
  };

  const selectedIndex = orderedRevisions.indexOf(selectedRevision);
  const rawPrevious =
    selectedEntry.raw && isNonEmptyString(selectedEntry.raw.previous_revision)
      ? selectedEntry.raw.previous_revision.trim()
      : null;
  const previousRevision =
    rawPrevious && entries.has(rawPrevious)
      ? rawPrevious
      : selectedIndex > 0
        ? (orderedRevisions[selectedIndex - 1] ?? null)
        : null;

  let diff: BomDiffEntry[] = [];
  if (previousRevision) {
    const prevEntry = entries.get(previousRevision)!;
    const parsedPrev = parseBomVersionObject(projectDir, projectId, docs, prevEntry.raw);
    diff = diffBomItems(parsedPrev.items, parsedSelected.items, [prevEntry.raw?.items, selectedEntry.raw?.items]);
  }

  return {
    projectId,
    variant,
    currentRevision,
    currentFile:
      currentRevision && entries.has(currentRevision)
        ? entries.get(currentRevision)!.summary.file
        : currentRaw !== null
          ? bomVariantCurrentRel(variant)
          : null,
    versions: summaries,
    selected,
    previousRevision,
    diff,
    exports: exportsList,
    orders: ordersList,
  };
};

const PCB_EXPORT_KIND = /gerber|pick.?and.?place|pcb|jlc/i;

const exportEntries = (
  manifest: Record<string, unknown> | null,
): Array<{ kind: string; path: string; sha256: string | null; ts: string | null }> => {
  if (!manifest || !Array.isArray(manifest.exports)) return [];
  const out: Array<{ kind: string; path: string; sha256: string | null; ts: string | null }> = [];
  for (const raw of manifest.exports) {
    if (!isRecord(raw)) continue;
    const pathValue = typeof raw.path === 'string' ? raw.path : null;
    if (!pathValue) continue;
    out.push({
      kind: typeof raw.kind === 'string' ? raw.kind : '',
      path: pathValue,
      sha256: typeof raw.sha256 === 'string' && raw.sha256.trim() ? raw.sha256.trim() : null,
      ts: typeof raw.ts === 'string' && raw.ts.trim() ? raw.ts.trim() : null,
    });
  }
  return out;
};

const isPcbExport = (kind: string, relPath: string): boolean =>
  PCB_EXPORT_KIND.test(kind) || relPath.startsWith('pcb/') || /pcb/i.test(relPath);

const readSchematicSummary = (
  manifest: Record<string, unknown> | null,
  projectDirAbs: string,
  effectiveEda: EffectiveEdaConfig,
): SchematicSummary | null => {
  const entries = exportEntries(manifest);
  const schematicRaw = manifest && isRecord(manifest.schematic) ? manifest.schematic : null;
  // The declared source and the drawing `hwb schematic emit` writes count too, once they exist.
  const drawings = [schematicRaw?.source, `reports/schematic/${effectiveEda.variant}-schematic.pdf`].filter(
    (rel): rel is string => typeof rel === 'string' && relInsideProject(projectDirAbs, rel),
  );
  const artifacts = [
    ...new Set([
      ...entries.filter((entry) => !isPcbExport(entry.kind, entry.path)).map((entry) => entry.path),
      ...drawings,
    ]),
  ];
  if (manifest === null && artifacts.length === 0) return null;

  const easyedaRaw = manifest && isRecord(manifest.easyeda) ? manifest.easyeda : null;
  const urlCandidates = [easyedaRaw?.url, schematicRaw?.url, manifest?.url];
  const easyedaUrl =
    urlCandidates.find((value): value is string => typeof value === 'string' && /^https?:\/\//i.test(value)) ?? null;

  return {
    adapter: manifest && isNonEmptyString(manifest.adapter) ? manifest.adapter.trim() : effectiveEda.adapters.schematic,
    projectPath:
      manifest && isNonEmptyString(manifest.project_dir) ? manifest.project_dir.trim() : effectiveEda.project_dir,
    manifest,
    artifacts,
    status: schematicRaw && isNonEmptyString(schematicRaw.status) ? schematicRaw.status.trim() : null,
    easyedaUrl,
  };
};

const readPcbSummary = (
  manifest: Record<string, unknown> | null,
  projectDirAbs: string,
  effectiveEda: EffectiveEdaConfig,
): PcbSummary | null => {
  const entries = exportEntries(manifest);
  const pcbRaw = manifest && isRecord(manifest.pcb) ? manifest.pcb : null;
  const exportMap: Record<string, string> = {};
  if (pcbRaw && isRecord(pcbRaw.exports)) {
    for (const [key, value] of Object.entries(pcbRaw.exports)) {
      if (typeof value === 'string' && value.trim() && !isOtherPcbRevision(manifest, value)) exportMap[key] = value;
    }
  }
  const artifacts = new Set<string>(Object.values(exportMap));
  const exportRows: Array<{ kind: string; path: string; sha256: string | null; ts: string | null }> = [];
  for (const entry of entries) {
    if (!isPcbExport(entry.kind, entry.path) || isOtherPcbRevision(manifest, entry.path)) continue;
    artifacts.add(entry.path);
    exportRows.push({
      kind: entry.kind,
      path: entry.path,
      sha256: entry.sha256,
      ts: entry.ts,
    });
    if (entry.kind && !(entry.kind in exportMap)) exportMap[entry.kind] = entry.path;
  }
  for (const [kind, pathValue] of Object.entries(exportMap)) {
    if (!exportRows.some((row) => row.path === pathValue && row.kind === kind)) {
      exportRows.push({ kind, path: pathValue, sha256: null, ts: null });
    }
  }
  if (!pcbRaw && artifacts.size === 0) return null;

  const source = pcbRaw && isNonEmptyString(pcbRaw.source) ? pcbRaw.source.trim() : null;
  const manifestProjectDir = manifest && isNonEmptyString(manifest.project_dir) ? manifest.project_dir.trim() : null;
  const bomRevision = pcbRaw && isNonEmptyString(pcbRaw.bom_revision) ? pcbRaw.bom_revision.trim() : null;
  return {
    revision: pcbRaw && isNonEmptyString(pcbRaw.revision) ? pcbRaw.revision.trim() : null,
    status: pcbRaw && isNonEmptyString(pcbRaw.status) ? pcbRaw.status.trim() : null,
    artifacts: [...artifacts].sort(),
    exports: exportMap,
    manifest,
    source,
    projectDir: manifestProjectDir ?? effectiveEda.project_dir,
    bomRevision,
    drc: derivePcbDrc(projectDirAbs, manifest),
    exportRows,
  };
};

// --- artifacts -----------------------------------------------------------

const artifactLabel = (rel: string): string => rel;

const buildArtifacts = (
  projectId: string,
  projectDir: string,
  docs: ProjectDocEntry[],
  docLocks: Record<string, DocLock>,
): ArtifactEntry[] => {
  const seen = new Set<string>();
  const out: ArtifactEntry[] = [];
  const add = (
    rel: string,
    group: string,
    kind: string,
    fallbackBytes: number,
    lockState: Record<string, DocLock>,
  ): void => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const abs = path.join(projectDir, rel);
    const stat = statFile(abs);
    const stage = stageForPath(rel, group);
    out.push({
      path: rel,
      label: artifactLabel(rel),
      group,
      kind,
      bytes: stat.updatedAt === null ? fallbackBytes : stat.bytes,
      updatedAt: stat.updatedAt,
      stage,
      url: workspaceContentUrl(projectId, rel),
      editable: /^spec\/.+\.md$/i.test(rel) && lockState[rel]?.locked !== true,
    });
  };

  for (const doc of docs) {
    add(doc.path, doc.group, doc.kind, doc.bytes, docLocks);
  }
  const rootFiles: Array<{ rel: string; group: string; kind: string }> = [
    { rel: 'hwb.yaml', group: 'project', kind: 'yaml' },
    { rel: 'doc-locks.json', group: 'docs', kind: 'json' },
  ];
  for (const extra of rootFiles) {
    if (existsSync(path.join(projectDir, extra.rel))) {
      add(extra.rel, extra.group, extra.kind, 0, docLocks);
    }
  }
  for (const rel of walkFiles(path.join(projectDir, 'pcb'), 'pcb')) {
    add(rel, 'pcb', docKindFor(rel), 0, docLocks);
  }
  for (const rel of walkFiles(path.join(projectDir, 'assets/notes'), 'assets/notes')) {
    add(rel, 'notes', docKindFor(rel), 0, docLocks);
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
};

const docKindFor = (rel: string): string => {
  if (/\.pdf$/i.test(rel)) return 'pdf';
  if (/\.(png|jpe?g|webp|gif|svg)$/i.test(rel)) return 'image';
  if (/\.md$/i.test(rel)) return 'markdown';
  if (/\.jsonl$/i.test(rel)) return 'jsonl';
  if (/\.json$/i.test(rel)) return 'json';
  if (/\.csv$/i.test(rel)) return 'csv';
  if (/\.zip$/i.test(rel)) return 'binary';
  if (/\.ya?ml$/i.test(rel)) return 'yaml';
  return 'text';
};

// --- spec / comments helpers ---------------------------------------------

export const extractMarkdownTitle = (content: string, rel: string): string => {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  for (const line of body.replace(/\r\n?/g, '\n').split('\n')) {
    const match = /^\s*#\s+(.+?)\s*#*\s*$/.exec(line);
    if (match && match[1]?.trim()) return match[1].trim();
  }
  return path.basename(rel).replace(/\.md$/i, '');
};

const sessionHasDocEdit = (session: Record<string, unknown>[], rel: string): boolean =>
  session.some(
    (event) => event.kind === 'doc.edit' && (event.path === rel || event.doc === rel || event.document === rel),
  );

const parseComments = (projectDir: string): DocComment[] => {
  const out: DocComment[] = [];
  readCachedJsonl(path.join(projectDir, 'events/comments.jsonl')).forEach((rec, index) => {
    if (!isNonEmptyString(rec.doc) || !isNonEmptyString(rec.body)) return;
    const comment: DocComment = {
      id: isNonEmptyString(rec.id) ? rec.id : `comment-${index + 1}`,
      ts: typeof rec.ts === 'string' ? rec.ts : '',
      by: rec.by === 'agent' ? 'agent' : 'human',
      doc: rec.doc.trim(),
      body: rec.body,
    };
    if (typeof rec.quote === 'string' && rec.quote.trim()) comment.quote = rec.quote;
    if (typeof rec.parent === 'string' && rec.parent.trim()) comment.parent = rec.parent;
    if (Array.isArray(rec.images)) {
      const images = rec.images.filter(
        (item): item is string =>
          typeof item === 'string' && item.trim().startsWith('assets/') && WORKSPACE_IMAGE_EXT_RE.test(item.trim()),
      );
      if (images.length) comment.images = images.map((item) => item.trim());
    }
    out.push(comment);
  });
  return out;
};

const readSpecDocs = (projectDir: string): SpecDocView[] => {
  const docLocks = readDocLocks(projectDir);
  const session = readCachedJsonl(path.join(projectDir, 'events/session.jsonl'));
  const docs: SpecDocView[] = [];
  for (const rel of walkFiles(path.join(projectDir, 'spec'), 'spec')) {
    if (!/\.md$/i.test(rel)) continue;
    let content: string;
    try {
      content = readWorkspaceContent(projectDir, rel).data.toString('utf8');
    } catch {
      continue;
    }
    const stat = statFile(path.join(projectDir, rel));
    const lock = docLocks[rel] ?? null;
    const edited = sessionHasDocEdit(session, rel) || lock !== null;
    const view: SpecDocView = {
      path: rel,
      title: extractMarkdownTitle(content, rel),
      content,
      updatedAt: stat.updatedAt,
      edited,
      locked: lock?.locked === true,
      lock,
    };
    docs.push(view);
  }
  return docs.sort((a, b) => a.path.localeCompare(b.path));
};

// --- bench scenarios -----------------------------------------------------

// --- public read API -----------------------------------------------------

export type OverviewOptions = {
  variantId?: string | null;
  now?: string;
};

const STAGE_STATE_DONE = 'done' as const;
const STAGE_STATE_NEEDS = 'needs' as const;
const STAGE_STATE_BLANK = 'blank' as const;
const STAGE_STATE_SKIPPED = 'skipped' as const;

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

const makeStage = (
  id: StageId,
  state: StageState,
  latest: string,
  updated: string | null,
  page: PageId,
  projectId: string,
  variantId: string | null,
): StageRow => ({
  id,
  state,
  latest,
  updated,
  href: buildWorkspaceHref(page, { project: projectId, variant: variantId }),
});

/** Aggregate the project overview view from real files on disk. */
export const readWorkspaceOverview = (
  project: ProjectSummary,
  repoRoot: string | null = null,
  options: OverviewOptions = {},
): WorkspaceOverview => {
  // Variant mirror paths are already resolved by findProject()/projectDetail() against repoRoot.
  void repoRoot;
  const detail = projectDetail(project, { light: true });
  const projectDir = project.dir;
  const variantId = options.variantId ?? detail.variants[0]?.id ?? null;
  const docLocks = readDocLocks(projectDir);
  const history = collectHistory(projectDir, detail, docLocks);
  const bom = readBomSummary(projectDir, detail.id, detail.docs, variantId);
  const edaManifest = detail.edaManifest;
  const effectiveEda = resolveEffectiveEda(projectDir, { variant: variantId });
  const manifestScope = manifestScopeForVariant(edaManifest, variantId);
  const buildConfig = readBuildConfigView(projectDir, variantId);
  const deskSkipped = buildConfig.effective.deskSkipped;
  const schematic = readSchematicSummary(manifestScope, projectDir, effectiveEda);
  const pcb = readPcbSummary(manifestScope, projectDir, effectiveEda);
  let pcbReadiness = null;
  try {
    pcbReadiness = pcbEmitReport(projectDir, variantId);
  } catch {
    pcbReadiness = null;
  }
  const artifacts = buildArtifacts(detail.id, projectDir, detail.docs, docLocks);
  const renders = readRenderGallery(projectDir, { variant: variantId, projectId: detail.id });
  const enclosure = readEnclosureView(projectDir, { variant: variantId, projectId: detail.id });
  const specDocs = readSpecDocs(projectDir);
  const openQuestions = detail.context?.openQuestions ?? [];

  const specDocsList = detail.docs.filter((doc) => doc.group === 'spec' && doc.kind === 'markdown');
  const specUpdated = maxIso([
    ...specDocsList.map((doc) => mtimeIso(path.join(projectDir, doc.path))),
    mtimeIso(path.join(projectDir, 'decisions/log.jsonl')),
    mtimeIso(path.join(projectDir, 'events/comments.jsonl')),
  ]);
  // Template docs keep their placeholder date until someone writes them; pcb-plan.md has none.
  const writtenSpecDocs = specDocs.filter(
    (doc) => doc.path !== 'spec/pcb-plan.md' && !/^date:\s*"?YYYY-MM-DD/m.test(doc.content),
  );
  const specState: StageState =
    openQuestions.length > 0 ? STAGE_STATE_NEEDS : writtenSpecDocs.length > 0 ? STAGE_STATE_DONE : STAGE_STATE_BLANK;

  const bomState: StageState =
    bom === null || bom.revision === null
      ? STAGE_STATE_BLANK
      : bom.currentFile !== null
        ? STAGE_STATE_DONE
        : STAGE_STATE_NEEDS;
  const bomUpdated = maxIso([
    bom?.variant ? mtimeIso(bomCurrentPath(projectDir, bom.variant)) : null,
    bom?.currentFile ? mtimeIso(path.join(projectDir, bom.currentFile)) : null,
  ]);

  const edaExports = exportEntries(manifestScope);
  const edaUpdated = maxIso([
    mtimeIso(path.join(projectDir, 'eda/manifest.yaml')),
    ...edaExports.map((entry) => mtimeIso(path.join(projectDir, entry.path))),
  ]);
  const edaState: StageState =
    schematic === null
      ? STAGE_STATE_BLANK
      : schematic.status !== null || schematic.artifacts.length > 0
        ? STAGE_STATE_DONE
        : isRecord(manifestScope?.schematic)
          ? STAGE_STATE_NEEDS
          : STAGE_STATE_BLANK;

  const benchEvents = readCachedJsonl(path.join(projectDir, 'events/bench.jsonl'));
  const lockedCount = detail.locks.filter((lock) => lock.effectiveStatus === 'locked').length;
  const hasEvidence = detail.locks.length > 0 || benchEvents.length > 0;
  const activeVariant = detail.variants.find((variant) => variant.id === variantId);
  const hasParts =
    activeVariant !== undefined &&
    Object.keys(readCachedYamlObject(path.join(projectDir, activeVariant.path))?.parts ?? {}).length > 0;
  const bredbordState: StageState = deskSkipped
    ? STAGE_STATE_SKIPPED
    : !hasEvidence && !hasParts
      ? STAGE_STATE_BLANK
      : hasEvidence && lockedCount === detail.locks.length
        ? STAGE_STATE_DONE
        : STAGE_STATE_NEEDS;
  const bredbordUpdated = maxIso([
    ...detail.docs
      .filter((doc) => ['circuits', 'locks', 'datasheets', 'reports', 'events'].includes(doc.group))
      .map((doc) => mtimeIso(path.join(projectDir, doc.path))),
    ...detail.variants.map((variant) => mtimeIso(path.join(projectDir, variant.path))),
  ]);

  const pcbStates =
    pcb === null
      ? STAGE_STATE_BLANK
      : pcb.artifacts.length > 0 && (pcb.status === null || !/draft|pending|not.?started|empty/i.test(pcb.status))
        ? STAGE_STATE_DONE
        : pcb.status !== null || pcb.artifacts.length > 0
          ? STAGE_STATE_NEEDS
          : STAGE_STATE_BLANK;
  const pcbUpdated = maxIso([
    mtimeIso(path.join(projectDir, 'eda/manifest.yaml')),
    ...(pcb?.artifacts ?? []).map((rel) => mtimeIso(path.join(projectDir, rel))),
  ]);

  const releaseEvents = history.filter((event) => event.stage === 'release' && event.source === 'decisions');
  const releaseHasDir = existsSync(path.join(projectDir, 'release'));
  const releaseState: StageState =
    releaseEvents.length > 0
      ? STAGE_STATE_DONE
      : releaseHasDir || pcbStates === STAGE_STATE_DONE
        ? STAGE_STATE_NEEDS
        : STAGE_STATE_BLANK;
  const releaseUpdated = maxIso([
    ...releaseEvents.map((event) => event.ts),
    mtimeIso(path.join(projectDir, 'release')),
  ]);

  const stages: StageRow[] = [
    makeStage(
      'kickoff',
      existsSync(path.join(projectDir, 'hwb.yaml')) ? STAGE_STATE_DONE : STAGE_STATE_NEEDS,
      `Project linked — ${detail.name}${detail.mode ? ` (${detail.mode})` : ''}`,
      mtimeIso(path.join(projectDir, 'hwb.yaml')),
      'spec',
      detail.id,
      variantId,
    ),
    makeStage(
      'spec',
      specState,
      specDocs.length === 0
        ? openQuestions.length > 0
          ? count(openQuestions.length, 'open question')
          : 'No spec documents yet'
        : specState === STAGE_STATE_BLANK
          ? 'Only the empty template so far'
          : `${count(specDocs.length, 'document')} · ${count(detail.context?.decisions.length ?? 0, 'decision')}`,
      specUpdated,
      'spec',
      detail.id,
      variantId,
    ),
    makeStage(
      'bom',
      bomState,
      bom === null
        ? 'No BOM yet'
        : bom.revision === null
          ? `No BOM revision yet${bom.variant ? ` · ${bom.variant}` : ''}`
          : `rev ${bom.revision}${bom.variant ? ` · ${bom.variant}` : ''}${bom.items.length > 0 ? ` · ${count(bom.items.length, 'item')}` : ''}`,
      bomUpdated,
      'bom',
      detail.id,
      variantId,
    ),
    makeStage(
      'eda',
      edaState,
      schematic === null
        ? 'No schematic yet'
        : (schematic.status ??
            (schematic.artifacts.length > 0
              ? count(schematic.artifacts.length, 'schematic file')
              : 'No schematic yet')),
      edaUpdated,
      'schematic',
      detail.id,
      variantId,
    ),
    makeStage(
      'bredbord',
      bredbordState,
      deskSkipped
        ? 'Not used: this variant goes straight to a PCB'
        : bredbordState === STAGE_STATE_BLANK
          ? 'No parts on the breadboard yet'
          : [
              count(detail.variants.length, 'variant'),
              detail.locks.length > 0 ? `${lockedCount}/${detail.locks.length} pinouts locked` : 'no pinout locks',
              count(benchEvents.length, 'bench step'),
            ].join(' · '),
      bredbordUpdated,
      deskSkipped ? 'pcb' : 'bredbord',
      detail.id,
      variantId,
    ),
    makeStage(
      'pcb',
      pcbStates,
      pcb === null ? 'No PCB yet' : (pcb.status ?? pcb.revision ?? count(pcb.artifacts.length, 'PCB file')),
      pcbUpdated,
      'pcb',
      detail.id,
      variantId,
    ),
    makeStage(
      'release',
      releaseState,
      releaseEvents.length > 0
        ? count(releaseEvents.length, 'release decision')
        : releaseState === STAGE_STATE_NEEDS
          ? 'Release decision pending'
          : 'No release plan yet',
      releaseUpdated,
      'artifacts',
      detail.id,
      variantId,
    ),
  ];

  const projectLike: ProjectLike = {
    id: detail.id,
    name: detail.name,
    dir: detail.dir,
    mode: detail.mode,
    buildMedium: detail.buildMedium ?? null,
    deskMode: detail.deskMode ?? null,
    assembly: detail.assembly ?? {},
    adapters: detail.adapters,
    variants: detail.variants,
    bomRevision: detail.bomRevision,
    locks: detail.locks as ProjectLock[],
    needsYou: detail.needsYou,
    docs: detail.docs,
    context: detail.context as unknown as Record<string, unknown> | null,
    edaManifest: detail.edaManifest,
  };

  return {
    projectId: detail.id,
    variantId,
    generatedAt: options.now ?? new Date().toISOString(),
    project: projectLike,
    stages,
    recent: history.slice(0, 8),
    history,
    artifacts,
    renders,
    enclosure,
    bom,
    schematic,
    pcb,
    pcbReadiness,
    effectiveEda: {
      variant: effectiveEda.variant,
      adapters: effectiveEda.adapters,
      projectDir: effectiveEda.project_dir,
      projectName: effectiveEda.project_name,
      gitPolicy: effectiveEda.git_policy,
    },
    buildConfig,
    docLocks,
    needsYou: detail.needsYou,
  };
};

/** Spec page data: markdown docs, decisions, comments, doc locks, open questions. */
export const readSpecWorkspace = (project: ProjectSummary): SpecWorkspaceView => {
  const projectDir = project.dir;
  const docLocks = readDocLocks(projectDir);
  const decisions = readCachedJsonl(path.join(projectDir, 'decisions/log.jsonl')) as DecisionEntry[];
  const openQuestions = readCachedJsonl(path.join(projectDir, 'events/session.jsonl')).filter(
    (event) => (event.kind === 'open_question' || event.needs_you === true) && event.resolved !== true,
  );
  return {
    docs: readSpecDocs(projectDir),
    decisions,
    comments: parseComments(projectDir),
    docLocks,
    openQuestions,
  };
};

/**
 * Bench page data: parsed debug scenarios (`reports/debug-scenarios/*.yaml`) merged with bench results.
 * With a `variant`, scenarios tagged for another variant are left out; untagged scenarios stay project-wide.
 */
export const readBenchWorkspace = (
  project: ProjectSummary,
  options: { variant?: string | null } = {},
): BenchWorkspaceView => {
  const projectDir = project.dir;
  const scenariosDir = path.join(projectDir, 'reports/debug-scenarios');
  const scenarioFiles = existsSync(scenariosDir)
    ? readdirSync(scenariosDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name) && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort()
    : [];

  const scenarios: DebugScenario[] = [];
  for (const file of scenarioFiles) {
    const rel = `reports/debug-scenarios/${file}`;
    const text = readCachedText(path.join(scenariosDir, file));
    if (text === null) continue;
    const parsed = parseDebugScenarioYaml(text, { sourcePath: rel });
    if (parsed.ok) {
      scenarios.push(parsed.scenario);
    } else {
      const stem = file.replace(/\.ya?ml$/i, '');
      scenarios.push({
        id: /^[A-Za-z0-9][\w.-]*$/.test(stem) ? stem : 'invalid-scenario',
        title: stem || 'Invalid debug scenario',
        createdBy: 'unknown',
        steps: [],
        sourcePath: rel,
        errors: parsed.errors,
      });
    }
  }

  const variant = options.variant?.trim() || null;
  const inScope = variant ? scenarios.filter((s) => !s.variant || s.variant === variant) : scenarios;
  const events = readCachedJsonl(path.join(projectDir, 'events/bench.jsonl'));
  const merged = mergeBenchScenarioResults(inScope, events);
  return {
    scenarios: merged.scenarios,
    events,
    defaultScenarioId: merged.defaultScenarioId,
  };
};
