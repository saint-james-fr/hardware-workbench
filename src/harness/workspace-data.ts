// Server-side aggregation + safe file writes for the /workspace frontend API.
// Reads the real project tree (files are the source of truth) and never touches the
// legacy /api/projects helpers' write boundaries. All paths are contained to the project root.

import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { isContainedPath } from './datasheet';
import {
  bomCurrentPath,
  bomVariantCurrentRel,
  bomVariantDirRel,
  bomVariantExportsRel,
  bomVariantVersionRel,
  createBomRevision,
  exportBom,
  importBom,
  migrateLegacyBom,
  resolveBomVariant,
} from './bom';
import { createProjectVariant } from './variants';
import { attachOrder } from './orders';
import { appendToolEvent } from './tool-log';
import { appendJsonlRecord } from './jsonl';
import { compileFromYaml } from '../engine/compile/pipeline';
import { drawSchematic, type Schematic } from '../engine/schematic/schematic';
import { pcbEmitReport } from './pcb.ts';
import { manifestScopeForVariant, resolveEffectiveEda, type EffectiveEdaConfig } from './eda-config.ts';
import { schematicPdf } from '../ui/pdf';
import { partRef, supplyRef } from '../ui/refs';
import { buildContext, createProject } from './project';
import {
  projectDetail,
  projectRoots,
  readProjectFile,
  resolveProjectPath,
  projectContentType,
  type ProjectDocEntry,
  type ProjectLock,
  type ProjectSummary,
} from './project-registry';
import { mergeBenchScenarioResults, parseDebugScenarioYaml } from '../shared/debug-scenarios';
import { normalizeProjectPath } from '../shared/project-links';
import { apiUrls, buildWorkspaceHref, supplierUrls, type PageId } from '../shared/urls';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  EDA_GIT_POLICIES,
  GATE_STRICTNESS,
  PROJECT_ADAPTERS,
  TOOL_KEYS,
  VERIFICATION_MODES,
  cloneWorkspaceSettings,
  defaultWorkspaceSettings,
  isEdaGitPolicy,
  isGateStrictness,
  isProjectAdapterId,
  isVerificationMode,
  isValidVariantName,
  normalizeProjectRoots,
  normalizeWorkspaceSettings,
  type WorkspaceSettings,
} from '../shared/workspace-settings';
import type {
  ArtifactEntry,
  BenchWorkspaceView,
  BomDiffEntry,
  BomExportResultView,
  BomImportUploadResult,
  BomItem,
  BomRevisionCreateResult,
  VariantCreateResult,
  BomSummary,
  BomVersionDetail,
  BomVersionSummary,
  BomWorkspaceView,
  DebugScenario,
  OrderAttachUploadResult,
  DecisionEntry,
  DocComment,
  DocEditRequest,
  DocLock,
  DocLockRequest,
  DocLocksFile,
  HistoryEvent,
  PcbSummary,
  ProjectLike,
  ScaffoldRequest,
  ScaffoldResult,
  SchematicEmitResult,
  SchematicSummary,
  SpecDocView,
  SpecWorkspaceView,
  StageId,
  StageRow,
  StageState,
  WorkspaceAsset,
  WorkspaceBenchEventInput,
  WorkspaceOverview,
  ProjectNotes,
  NotesEditRequest,
} from '../shared/workspace-types';

/** URL for workspace artifact content (covers pcb/, doc-locks.json as well as legacy doc groups). */
export const workspaceContentUrl = (projectId: string, rel: string): string => apiUrls.workspaceContent(projectId, rel);

const WORKSPACE_READ_GROUPS = new Set([
  'spec',
  'bom',
  'locks',
  'events',
  'decisions',
  'reports',
  'datasheets',
  'orders',
  'eda',
  'circuits',
  'pcb',
  'assets',
  'notes',
]);
const WORKSPACE_READ_ROOT_FILES = new Set(['hwb.yaml', 'doc-locks.json']);

/** The one persistent project notebook (plain markdown, agent-readable). */
export const WORKSPACE_NOTES_PATH = 'notes/notes.md';
const WORKSPACE_NOTES_MAX_CHARS = 1_000_000;
const WORKSPACE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
const WORKSPACE_IMAGE_MAX_COUNT = 12;
const WORKSPACE_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

const workspaceContentType = (rel: string): string => {
  if (/\.zip$/i.test(rel)) return 'application/zip';
  if (/\.tsv$/i.test(rel)) return 'text/tab-separated-values; charset=utf-8';
  if (/\.(jpe?g)$/i.test(rel)) return 'image/jpeg';
  if (/\.png$/i.test(rel)) return 'image/png';
  if (/\.webp$/i.test(rel)) return 'image/webp';
  if (/\.gif$/i.test(rel)) return 'image/gif';
  if (/\.svg$/i.test(rel)) return 'image/svg+xml; charset=utf-8';
  if (/\.(eprj3?|epcb2?|epro)$/i.test(rel)) return 'application/octet-stream';
  return projectContentType(rel);
};

/** Read a contained project file for the workspace artifact viewer (public read). */
export const readWorkspaceContent = (projectDir: string, rel: string): { data: Buffer; contentType: string } => {
  const normalized = rel.replaceAll('\\', '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Invalid path');
  }
  if (normalized.split('/').includes('..') || normalized.startsWith('/')) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  const first = normalized.split('/')[0] ?? '';
  if (!WORKSPACE_READ_GROUPS.has(first) && !WORKSPACE_READ_ROOT_FILES.has(normalized)) {
    throw new WorkspaceDataError(403, 'PATH_NOT_READABLE', `Reading is limited to project files: ${normalized}`);
  }
  const abs = path.resolve(projectDir, normalized);
  if (!isContainedPath(projectDir, abs)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  if (!existsSync(abs)) {
    throw new WorkspaceDataError(404, 'FILE_NOT_FOUND', `Not found: ${normalized}`);
  }
  let real: string;
  try {
    real = realpathSync(abs);
    const rootReal = realpathSync(projectDir);
    if (!isContainedPath(rootReal, real)) {
      throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
    }
  } catch (error) {
    if (error instanceof WorkspaceDataError) throw error;
    throw new WorkspaceDataError(404, 'FILE_NOT_FOUND', `Not found: ${normalized}`);
  }
  const stat = statSync(real);
  if (stat.isDirectory()) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path is a directory');
  }
  return { data: readFileSync(real), contentType: workspaceContentType(normalized) };
};

export class WorkspaceDataError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'WorkspaceDataError';
    this.code = code;
    this.status = status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const readText = (file: string): string | null => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

const readYamlObject = (file: string): Record<string, unknown> | null => {
  const text = readText(file);
  if (text === null) return null;
  try {
    const parsed: unknown = parseYaml(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const readJsonlRecords = (file: string): Record<string, unknown>[] => {
  const text = readText(file);
  if (text === null) return [];
  const out: Record<string, unknown>[] = [];
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed)) out.push(parsed);
    } catch {
      /* validation reports malformed lines; workspace read stays best-effort */
    }
  }
  return out;
};

const statFile = (file: string): { bytes: number; updatedAt: string | null } => {
  try {
    const stat = statSync(file);
    return { bytes: stat.size, updatedAt: stat.mtime.toISOString() };
  } catch {
    return { bytes: 0, updatedAt: null };
  }
};

const mtimeIso = (file: string): string | null => {
  try {
    return statSync(file).mtime.toISOString();
  } catch {
    return null;
  }
};

const maxIso = (values: Array<string | null | undefined>): string | null => {
  let best: string | null = null;
  for (const value of values) {
    if (typeof value !== 'string' || !value) continue;
    if (best === null || value > best) best = value;
  }
  return best;
};

const atomicWriteFile = (file: string, content: string): void => {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  try {
    writeFileSync(tmp, content, 'utf8');
    renameSync(tmp, file);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* ignore cleanup failure */
    }
    throw error;
  }
};

const atomicWriteBytes = (file: string, data: Buffer): void => {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, file);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* ignore cleanup failure */
    }
    throw error;
  }
};

const walkFiles = (dir: string, relPrefix: string): string[] => {
  if (!existsSync(dir)) return [];
  const prefix = relPrefix ? `${relPrefix.replace(/\/$/, '')}/` : '';
  const out: string[] = [];
  const walk = (cur: string, rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const abs = path.join(cur, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(abs, childRel);
      else if (entry.isFile()) out.push(`${prefix}${childRel}`);
    }
  };
  walk(dir, '');
  return out.sort();
};

const normalizeRelPath = (raw: unknown): string => {
  if (typeof raw !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'path must be a string');
  }
  const normalized = normalizeProjectPath(raw);
  if (normalized === null || normalized.length === 0 || normalized.includes('\0')) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Invalid project path');
  }
  return normalized;
};

const normalizeSpecPath = (raw: unknown): string => {
  const rel = normalizeRelPath(raw);
  if (!/^spec\/[\w./-]+\.md$/i.test(rel)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Editable spec paths must be under spec/ and end with .md');
  }
  return rel;
};

const realpathOfExistingAncestor = (abs: string): string => {
  const tail: string[] = [];
  let cur = path.resolve(abs);
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  let real: string;
  try {
    real = realpathSync(cur);
  } catch {
    real = cur;
  }
  return tail.length > 0 ? path.join(real, ...tail) : real;
};

/** Resolve a project-relative path and verify it (including symlinks) stays inside the project. */
const safeProjectPath = (projectDir: string, rel: string): string => {
  if (rel.includes('\0')) throw new WorkspaceDataError(400, 'INVALID_PATH', 'Invalid project path');
  const abs = path.resolve(projectDir, rel);
  if (!isContainedPath(projectDir, abs)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  const rootReal = realpathSync(projectDir);
  const targetReal = realpathOfExistingAncestor(abs);
  if (targetReal !== rootReal && !isContainedPath(rootReal, targetReal)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  return abs;
};

/** Sniff an uploaded raster image from its magic bytes; SVG/HTML/scripts are never accepted. */
const sniffImageType = (buffer: Buffer): { ext: 'png' | 'jpg' | 'webp' | 'gif'; contentType: string } | null => {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (buffer.length >= 6) {
    const head = buffer.subarray(0, 6).toString('ascii');
    if (head === 'GIF87a' || head === 'GIF89a') {
      return { ext: 'gif', contentType: 'image/gif' };
    }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
};

/** Validate project-relative image attachments referenced by comments/bench events. */
const normalizeImagePaths = (projectDir: string, raw: unknown): string[] | undefined => {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`images` must be an array of project-relative image paths');
  }
  if (raw.length > WORKSPACE_IMAGE_MAX_COUNT) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', `Too many images (max ${WORKSPACE_IMAGE_MAX_COUNT})`);
  }
  const out: string[] = [];
  for (const item of raw) {
    const normalized = normalizeRelPath(item);
    if (!normalized.startsWith('assets/') || !WORKSPACE_IMAGE_EXT_RE.test(normalized)) {
      throw new WorkspaceDataError(400, 'INVALID_IMAGE_PATH', `Not a project image asset: ${normalized}`);
    }
    const abs = safeProjectPath(projectDir, normalized);
    if (!existsSync(abs)) {
      throw new WorkspaceDataError(400, 'INVALID_IMAGE_PATH', `Image not found: ${normalized}`);
    }
    let isFile = false;
    try {
      isFile = statSync(abs).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      throw new WorkspaceDataError(400, 'INVALID_IMAGE_PATH', `Image not found: ${normalized}`);
    }
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out;
};

// --- doc-locks.json -------------------------------------------------------

const docLocksFile = (projectDir: string): string => path.join(projectDir, 'doc-locks.json');

/** Read `doc-locks.json` (best-effort); malformed files read as `{}` for display. */
export const readDocLocks = (projectDir: string): Record<string, DocLock> => {
  const text = readText(docLocksFile(projectDir));
  if (text === null) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || !isRecord(parsed.locks)) return {};
    const locks: Record<string, DocLock> = {};
    for (const [rel, raw] of Object.entries(parsed.locks)) {
      if (!isRecord(raw) || typeof raw.locked !== 'boolean') continue;
      const lock: DocLock = {
        locked: raw.locked,
        by: typeof raw.by === 'string' && raw.by.trim() ? raw.by : 'human',
        at: typeof raw.at === 'string' ? raw.at : '',
      };
      if (typeof raw.note === 'string' && raw.note.trim()) lock.note = raw.note;
      locks[rel] = lock;
    }
    return locks;
  } catch {
    return {};
  }
};

const readDocLocksStrict = (projectDir: string): Record<string, DocLock> => {
  const file = docLocksFile(projectDir);
  const text = readText(file);
  if (text === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new WorkspaceDataError(
      409,
      'DOC_LOCKS_INVALID',
      `doc-locks.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(parsed) || !isRecord(parsed.locks)) {
    throw new WorkspaceDataError(409, 'DOC_LOCKS_INVALID', 'doc-locks.json must be { version: 1, locks: {...} }');
  }
  return readDocLocks(projectDir);
};

const writeDocLocks = (projectDir: string, locks: Record<string, DocLock>): void => {
  const sorted: Record<string, DocLock> = {};
  for (const key of Object.keys(locks).sort()) sorted[key] = locks[key]!;
  const file: DocLocksFile = { version: 1, locks: sorted };
  atomicWriteFile(docLocksFile(projectDir), `${JSON.stringify(file, null, 2)}\n`);
};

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

const stageForPath = (rel: string, group = ''): StageId => {
  if (rel === 'hwb.yaml') return 'kickoff';
  if (rel === 'doc-locks.json') return 'spec';
  if (rel.startsWith('pcb/')) return 'pcb';
  if (rel.startsWith('spec/')) return 'spec';
  if (rel.startsWith('reports/debug-scenarios/')) return 'bredbord';
  if (rel.startsWith('events/bench') || rel.startsWith('reports/bench')) return 'bredbord';
  if (rel.startsWith('events/tool') || rel.startsWith('reports/schematic')) return 'eda';
  if (rel.startsWith('reports/pcb') || rel.includes('pcb-drc')) return 'pcb';
  if (rel.startsWith('reports/validation')) return 'release';
  if (group && STAGE_FROM_GROUP[group]) return STAGE_FROM_GROUP[group]!;
  return 'spec';
};

const ACTORS = new Set(['human', 'agent', 'tool', 'compiler', 'system']);

const normalizeActor = (value: unknown, fallback: HistoryEvent['actor']): HistoryEvent['actor'] => {
  return typeof value === 'string' && ACTORS.has(value) ? (value as HistoryEvent['actor']) : fallback;
};

const truncate = (text: string, max = 160): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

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

  readJsonlRecords(path.join(projectDir, 'decisions/log.jsonl')).forEach((rec, index) => {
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
      stage: stageFromScene(rec.scene, 'spec'),
      title: `Decision — ${topic}`,
      detail: truncate(detailBits.filter(Boolean).join(' · ')),
      actor: normalizeActor(rec.by, 'agent'),
      kind: typeof rec.kind === 'string' ? rec.kind : 'decision',
    });
  });

  readJsonlRecords(path.join(projectDir, 'events/session.jsonl')).forEach((rec, index) => {
    const ts = typeof rec.ts === 'string' ? rec.ts : '';
    const kind = typeof rec.kind === 'string' ? rec.kind : 'session';
    const body = typeof rec.body === 'string' ? rec.body : '';
    const docPath = typeof rec.path === 'string' ? rec.path : null;
    const isDocEdit = kind === 'doc.edit';
    push(isDocEdit ? 'docs' : 'events', index, {
      ts,
      stage: isDocEdit && docPath ? stageForPath(docPath) : stageFromScene(rec.scene, 'spec'),
      title: isDocEdit ? `Doc edit — ${docPath ?? 'spec'}` : kind.replace(/_/g, ' '),
      detail: truncate(body),
      actor: normalizeActor(rec.by, 'agent'),
      kind,
    });
  });

  readJsonlRecords(path.join(projectDir, 'events/tool.jsonl')).forEach((rec, index) => {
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
      stage: stageFromScene(rec.scene, 'eda'),
      title: `Tool — ${tool}`,
      detail: truncate(detail),
      actor: normalizeActor(rec.by, 'tool'),
      kind: typeof rec.kind === 'string' ? rec.kind : 'tool.run',
    });
  });

  readJsonlRecords(path.join(projectDir, 'events/bench.jsonl')).forEach((rec, index) => {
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
      detail: truncate(note || measurement),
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
      detail: truncate(lock.staleReason ?? lock.note ?? lock.path),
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
      detail: truncate(lock.note ?? `by ${lock.by}`),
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
    raw = readYamlObject(abs);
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
    const index = readYamlObject(path.join(ordersDir, entry.name, 'index.yaml'));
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
  try {
    migrateLegacyBom(projectDir);
  } catch {
    /* read model stays best-effort; validation surfaces conflicts */
  }
  const variant = resolveBomVariant(projectDir, requestedVariant ?? null);
  const currentPath = bomCurrentPath(projectDir, variant);
  const current = existsSync(currentPath) ? readYamlObject(currentPath) : null;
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
        versionObj = readYamlObject(abs);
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

  const hasAnything =
    current !== null || versions.length > 0 || exportsList.length > 0 || ordersList.length > 0;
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

const bomItemField = (item: BomItem, field: string): string => {
  const raw = (item as unknown as Record<string, unknown>)[field];
  if (raw === undefined || raw === null) return '';
  return typeof raw === 'string' ? raw : String(raw);
};

const diffBomItems = (before: BomItem[], after: BomItem[]): BomDiffEntry[] => {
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
  const detail = projectDetail(project);
  const projectDir = detail.dir;
  const projectId = detail.id;
  const docs = detail.docs;
  try {
    migrateLegacyBom(projectDir, options.variant ? { variant: options.variant } : {});
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'BOM_MIGRATION_FAILED',
      error instanceof Error ? error.message : String(error),
    );
  }
  const variant = resolveBomVariant(projectDir, options.variant ?? null);
  const currentPath = bomCurrentPath(projectDir, variant);
  const currentRaw = existsSync(currentPath) ? readYamlObject(currentPath) : null;
  const currentRevision =
    currentRaw && isNonEmptyString(currentRaw.revision) ? currentRaw.revision.trim() : null;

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
    const raw = readYamlObject(path.join(versionsDir, file));
    const revision =
      raw && isNonEmptyString(raw.revision) ? raw.revision.trim() : file.replace(/\.ya?ml$/i, '');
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

  const requested =
    typeof options.revision === 'string' && options.revision.trim() ? options.revision.trim() : null;
  const selectedRevision = requested
    ? requested
    : (currentRevision && entries.has(currentRevision)
        ? currentRevision
        : orderedRevisions[orderedRevisions.length - 1] ?? null);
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
        ? orderedRevisions[selectedIndex - 1] ?? null
        : null;

  let diff: BomDiffEntry[] = [];
  if (previousRevision) {
    const prevEntry = entries.get(previousRevision)!;
    const parsedPrev = parseBomVersionObject(projectDir, projectId, docs, prevEntry.raw);
    diff = diffBomItems(parsedPrev.items, parsedSelected.items);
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

const exportEntries = (manifest: Record<string, unknown> | null): Array<{ kind: string; path: string }> => {
  if (!manifest || !Array.isArray(manifest.exports)) return [];
  const out: Array<{ kind: string; path: string }> = [];
  for (const raw of manifest.exports) {
    if (!isRecord(raw)) continue;
    const pathValue = typeof raw.path === 'string' ? raw.path : null;
    if (!pathValue) continue;
    out.push({ kind: typeof raw.kind === 'string' ? raw.kind : '', path: pathValue });
  }
  return out;
};

const isPcbExport = (kind: string, relPath: string): boolean =>
  PCB_EXPORT_KIND.test(kind) || relPath.startsWith('pcb/') || /pcb/i.test(relPath);

const readSchematicSummary = (
  manifest: Record<string, unknown> | null,
  effectiveEda: EffectiveEdaConfig,
): SchematicSummary | null => {
  const entries = exportEntries(manifest);
  const artifacts = entries.filter((entry) => !isPcbExport(entry.kind, entry.path)).map((entry) => entry.path);
  const schematicRaw = manifest && isRecord(manifest.schematic) ? manifest.schematic : null;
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

const readPcbSummary = (manifest: Record<string, unknown> | null): PcbSummary | null => {
  const entries = exportEntries(manifest);
  const pcbRaw = manifest && isRecord(manifest.pcb) ? manifest.pcb : null;
  const exportMap: Record<string, string> = {};
  if (pcbRaw && isRecord(pcbRaw.exports)) {
    for (const [key, value] of Object.entries(pcbRaw.exports)) {
      if (typeof value === 'string' && value.trim()) exportMap[key] = value;
    }
  }
  const artifacts = new Set<string>(Object.values(exportMap));
  for (const entry of entries) {
    if (!isPcbExport(entry.kind, entry.path)) continue;
    artifacts.add(entry.path);
    if (entry.kind && !(entry.kind in exportMap)) exportMap[entry.kind] = entry.path;
  }
  if (!pcbRaw && artifacts.size === 0) return null;

  return {
    revision: pcbRaw && isNonEmptyString(pcbRaw.revision) ? pcbRaw.revision.trim() : null,
    status: pcbRaw && isNonEmptyString(pcbRaw.status) ? pcbRaw.status.trim() : null,
    artifacts: [...artifacts].sort(),
    exports: exportMap,
    manifest,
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

const extractMarkdownTitle = (content: string, rel: string): string => {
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
  readJsonlRecords(path.join(projectDir, 'events/comments.jsonl')).forEach((rec, index) => {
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
  const session = readJsonlRecords(path.join(projectDir, 'events/session.jsonl'));
  const docs: SpecDocView[] = [];
  for (const rel of walkFiles(path.join(projectDir, 'spec'), 'spec')) {
    if (!/\.md$/i.test(rel)) continue;
    let content: string;
    try {
      content = readProjectFile(projectDir, rel).toString('utf8');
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
  const detail = projectDetail(project);
  const projectDir = project.dir;
  const variantId = options.variantId ?? detail.variants[0]?.id ?? null;
  const docLocks = readDocLocks(projectDir);
  const history = collectHistory(projectDir, detail, docLocks);
  const bom = readBomSummary(projectDir, detail.id, detail.docs, variantId);
  const edaManifest = detail.edaManifest;
  const effectiveEda = resolveEffectiveEda(projectDir, { variant: variantId });
  const manifestScope = manifestScopeForVariant(edaManifest, variantId);
  const schematic = readSchematicSummary(manifestScope, effectiveEda);
  const pcb = readPcbSummary(manifestScope);
  let pcbReadiness = null;
  try {
    pcbReadiness = pcbEmitReport(projectDir, variantId);
  } catch {
    pcbReadiness = null;
  }
  const artifacts = buildArtifacts(detail.id, projectDir, detail.docs, docLocks);
  const specDocs = readSpecDocs(projectDir);
  const openQuestions = detail.context?.openQuestions ?? [];

  const specDocsList = detail.docs.filter((doc) => doc.group === 'spec' && doc.kind === 'markdown');
  const specUpdated = maxIso([
    ...specDocsList.map((doc) => mtimeIso(path.join(projectDir, doc.path))),
    mtimeIso(path.join(projectDir, 'decisions/log.jsonl')),
    mtimeIso(path.join(projectDir, 'events/comments.jsonl')),
  ]);
  const specState: StageState =
    specDocs.length === 0 && detail.docs.every((doc) => doc.group !== 'spec') && openQuestions.length === 0
      ? STAGE_STATE_BLANK
      : openQuestions.length > 0 || specDocs.length === 0
        ? STAGE_STATE_NEEDS
        : STAGE_STATE_DONE;

  const bomState: StageState =
    bom === null
      ? STAGE_STATE_BLANK
      : bom.revision !== null && bom.currentFile !== null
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
        : STAGE_STATE_NEEDS;

  const bredbordDocs = detail.docs.some(
    (doc) =>
      doc.group === 'circuits' ||
      doc.group === 'locks' ||
      doc.group === 'datasheets' ||
      doc.path === 'events/bench.jsonl',
  );
  const benchEvents = readJsonlRecords(path.join(projectDir, 'events/bench.jsonl'));
  const lockAllGood = detail.locks.every((lock) => lock.effectiveStatus === 'locked');
  const bredbordHasAny =
    bredbordDocs || detail.variants.length > 0 || detail.locks.length > 0 || benchEvents.length > 0;
  const bredbordState: StageState = !bredbordHasAny
    ? STAGE_STATE_BLANK
    : detail.variants.length > 0 && lockAllGood
      ? STAGE_STATE_DONE
      : STAGE_STATE_NEEDS;
  const bredbordUpdated = maxIso([
    ...detail.docs
      .filter((doc) => ['circuits', 'locks', 'datasheets', 'reports', 'events'].includes(doc.group))
      .map((doc) => mtimeIso(path.join(projectDir, doc.path))),
    ...detail.variants.map((variant) => mtimeIso(path.join(projectDir, variant.path))),
  ]);
  const benchesCount = benchEvents.length;
  const lockedCount = detail.locks.filter((lock) => lock.effectiveStatus === 'locked').length;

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
          ? `${openQuestions.length} open question(s)`
          : 'No spec docs yet'
        : `${specDocs.length} spec doc(s) · ${detail.context?.decisions.length ?? 0} decision(s)`,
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
          ? `BOM not initialized${bom.variant ? ` · ${bom.variant}` : ''}`
          : `rev ${bom.revision}${bom.variant ? ` · ${bom.variant}` : ''}${bom.items.length > 0 ? ` · ${bom.items.length} item(s)` : ''}`,
      bomUpdated,
      'bom',
      detail.id,
      variantId,
    ),
    makeStage(
      'eda',
      edaState,
      schematic === null
        ? 'No EDA manifest yet'
        : (schematic.status ??
            `${schematic.artifacts.length} schematic artifact(s)${edaManifest ? '' : ' · no manifest'}`),
      edaUpdated,
      'schematic',
      detail.id,
      variantId,
    ),
    makeStage(
      'bredbord',
      bredbordState,
      `${detail.variants.length} variant(s) · ${lockedCount}/${detail.locks.length} lock(s) locked · ${benchesCount} bench step(s)`,
      bredbordUpdated,
      'bredbord',
      detail.id,
      variantId,
    ),
    makeStage(
      'pcb',
      pcbStates,
      pcb === null ? 'No PCB yet' : (pcb.status ?? pcb.revision ?? `${pcb.artifacts.length} PCB artifact(s)`),
      pcbUpdated,
      'pcb',
      detail.id,
      variantId,
    ),
    makeStage(
      'release',
      releaseState,
      releaseEvents.length > 0
        ? `${releaseEvents.length} release/firmware decision(s)`
        : releaseState === STAGE_STATE_NEEDS
          ? 'Release/rev-2 decision pending'
          : 'No release plan yet',
      releaseUpdated,
      'history',
      detail.id,
      variantId,
    ),
  ];

  const projectLike: ProjectLike = {
    id: detail.id,
    name: detail.name,
    dir: detail.dir,
    mode: detail.mode,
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
    docLocks,
    needsYou: detail.needsYou,
  };
};

/** Spec page data: markdown docs, decisions, comments, doc locks, open questions. */
export const readSpecWorkspace = (project: ProjectSummary): SpecWorkspaceView => {
  const projectDir = project.dir;
  const docLocks = readDocLocks(projectDir);
  const decisions = readJsonlRecords(path.join(projectDir, 'decisions/log.jsonl')) as DecisionEntry[];
  const context = buildContext(projectDir);
  return {
    docs: readSpecDocs(projectDir),
    decisions,
    comments: parseComments(projectDir),
    docLocks,
    openQuestions: context.openQuestions,
  };
};

/** Bench page data: parsed debug scenarios (`reports/debug-scenarios/*.yaml`) merged with bench results. */
export const readBenchWorkspace = (project: ProjectSummary): BenchWorkspaceView => {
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
    const text = readText(path.join(scenariosDir, file));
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

  const events = readJsonlRecords(path.join(projectDir, 'events/bench.jsonl'));
  const merged = mergeBenchScenarioResults(scenarios, events);
  return {
    scenarios: merged.scenarios,
    events,
    defaultScenarioId: merged.defaultScenarioId,
  };
};

// --- public write API ----------------------------------------------------

export type WorkspaceWriteOptions = {
  now?: string;
  /** Configured human author name attached as `actor` to written events (empty = omitted). */
  actor?: string;
};

const actorName = (options: { actor?: string }): string | undefined => {
  const value = typeof options.actor === 'string' ? options.actor.trim() : '';
  return value ? value.slice(0, 80) : undefined;
};

export type ScaffoldOptions = {
  roots?: string[];
  repoRoot?: string | null;
  home?: string;
  /** Workspace defaults used when the request omits adapters / git policy / verification mode. */
  settings?: WorkspaceSettings;
};

export type WorkspaceSettingsOptions = {
  /** Override the settings file path (tests / custom layouts). */
  settingsPath?: string;
};

/** Local workspace settings file (gitignored): defaults for newly scaffolded projects. */
export const workspaceSettingsPath = (root: string): string =>
  path.join(path.resolve(root), '.hwb', 'workspace-settings.json');

const settingsFileFor = (root: string, options: WorkspaceSettingsOptions = {}): string =>
  options.settingsPath !== undefined && options.settingsPath.trim() !== ''
    ? path.resolve(options.settingsPath)
    : workspaceSettingsPath(root);

/** Read workspace defaults; missing or malformed files/fields fall back to template defaults. */
export const readWorkspaceSettings = (root: string, options: WorkspaceSettingsOptions = {}): WorkspaceSettings => {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(readFileSync(settingsFileFor(root, options), 'utf8'));
  } catch {
    return defaultWorkspaceSettings();
  }
  return normalizeWorkspaceSettings(parsed);
};

const isProjectRootEntry = (value: unknown): value is string => {
  if (!isNonEmptyString(value)) return false;
  const trimmed = value.trim();
  return path.isAbsolute(trimmed) || trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\');
};

const applySettingsInput = (
  base: WorkspaceSettings,
  input: {
    adapters?: unknown;
    edaGitPolicy?: unknown;
    projectRoots?: unknown;
    verificationMode?: unknown;
    defaultVariantName?: unknown;
    authorName?: unknown;
    gateStrictness?: unknown;
    tools?: unknown;
    retention?: unknown;
  },
): WorkspaceSettings => {
  const next = cloneWorkspaceSettings(base);
  if (input.adapters !== undefined) {
    if (!isRecord(input.adapters)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_ADAPTER',
        '`adapters` must be an object with schematic and/or pcb adapter ids',
      );
    }
    for (const key of ['schematic', 'pcb'] as const) {
      const value = input.adapters[key];
      if (value === undefined) continue;
      if (!isProjectAdapterId(value)) {
        throw new WorkspaceDataError(
          400,
          'INVALID_ADAPTER',
          `Invalid ${key} adapter ${JSON.stringify(value)} (allowed: ${PROJECT_ADAPTERS.join(', ')})`,
        );
      }
      next.adapters[key] = value;
    }
  }
  if (input.edaGitPolicy !== undefined) {
    if (!isEdaGitPolicy(input.edaGitPolicy)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_GIT_POLICY',
        `Invalid edaGitPolicy ${JSON.stringify(input.edaGitPolicy)} (allowed: ${EDA_GIT_POLICIES.join(', ')})`,
      );
    }
    next.edaGitPolicy = input.edaGitPolicy;
  }
  if (input.projectRoots !== undefined) {
    if (!Array.isArray(input.projectRoots) || input.projectRoots.some((entry) => !isProjectRootEntry(entry))) {
      throw new WorkspaceDataError(
        400,
        'INVALID_PROJECT_ROOTS',
        '`projectRoots` must be an array of absolute or ~/... folder paths',
      );
    }
    next.projectRoots = normalizeProjectRoots(input.projectRoots);
  }
  if (input.verificationMode !== undefined) {
    if (!isVerificationMode(input.verificationMode)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_VERIFICATION_MODE',
        `Invalid verificationMode ${JSON.stringify(input.verificationMode)} (allowed: ${VERIFICATION_MODES.join(', ')})`,
      );
    }
    next.verificationMode = input.verificationMode;
  }
  if (input.defaultVariantName !== undefined) {
    if (typeof input.defaultVariantName !== 'string' || !isValidVariantName(input.defaultVariantName.trim())) {
      throw new WorkspaceDataError(
        400,
        'INVALID_VARIANT_NAME',
        '`defaultVariantName` must be a short variant id (letters, digits, . _ -, e.g. prototype-v1)',
      );
    }
    next.defaultVariantName = input.defaultVariantName.trim();
  }
  if (input.authorName !== undefined) {
    if (typeof input.authorName !== 'string' || input.authorName.trim().length > 80 || /[\r\n\0]/.test(input.authorName)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_AUTHOR_NAME',
        '`authorName` must be a single-line string of at most 80 characters (empty clears it)',
      );
    }
    next.authorName = input.authorName.trim();
  }
  if (input.gateStrictness !== undefined) {
    if (!isGateStrictness(input.gateStrictness)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_GATE_STRICTNESS',
        `Invalid gateStrictness ${JSON.stringify(input.gateStrictness)} (allowed: ${GATE_STRICTNESS.join(', ')})`,
      );
    }
    next.gateStrictness = input.gateStrictness;
  }
  if (input.tools !== undefined) {
    if (!isRecord(input.tools)) {
      throw new WorkspaceDataError(400, 'INVALID_TOOLS', '`tools` must be an object of tool paths');
    }
    const allowed = new Set<string>(TOOL_KEYS);
    for (const key of Object.keys(input.tools)) {
      if (!allowed.has(key)) {
        throw new WorkspaceDataError(400, 'INVALID_TOOLS', `Unknown tool path key: ${key} (allowed: ${TOOL_KEYS.join(', ')})`);
      }
    }
    for (const key of TOOL_KEYS) {
      const value = input.tools[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.length > 500 || /[\r\n\0]/.test(value)) {
        throw new WorkspaceDataError(
          400,
          'INVALID_TOOLS',
          `\`tools.${key}\` must be a single-line path or command (empty = auto-detect)`,
        );
      }
      next.tools[key] = value.trim();
    }
  }
  if (input.retention !== undefined) {
    if (!isRecord(input.retention)) {
      throw new WorkspaceDataError(400, 'INVALID_RETENTION', '`retention` must be an object');
    }
    const allowed = new Set(['deskHistoryMaxVersions', 'deskHistoryMaxAgeDays']);
    for (const key of Object.keys(input.retention)) {
      if (!allowed.has(key)) {
        throw new WorkspaceDataError(400, 'INVALID_RETENTION', `Unknown retention key: ${key}`);
      }
    }
    for (const key of ['deskHistoryMaxVersions', 'deskHistoryMaxAgeDays'] as const) {
      const value = input.retention[key];
      if (value === undefined) continue;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100000) {
        throw new WorkspaceDataError(400, 'INVALID_RETENTION', `\`retention.${key}\` must be an integer >= 0 (0 = unlimited)`);
      }
      next.retention[key] = value;
    }
  }
  return next;
};

/** Validate + persist workspace defaults; fields omitted merge from the current settings. */
export const writeWorkspaceSettings = (
  root: string,
  input: unknown,
  options: WorkspaceSettingsOptions = {},
): WorkspaceSettings => {
  if (!isRecord(input)) {
    throw new WorkspaceDataError(
      400,
      'INVALID_SETTINGS',
      'Settings body must be a JSON object with adapters and/or edaGitPolicy',
    );
  }
  const next = applySettingsInput(readWorkspaceSettings(root, options), {
    adapters: input.adapters,
    edaGitPolicy: input.edaGitPolicy,
    projectRoots: input.projectRoots,
    verificationMode: input.verificationMode,
    defaultVariantName: input.defaultVariantName,
    authorName: input.authorName,
    gateStrictness: input.gateStrictness,
    tools: input.tools,
    retention: input.retention,
  });
  atomicWriteFile(settingsFileFor(root, options), `${JSON.stringify(next, null, 2)}\n`);
  return next;
};

const expandHome = (dir: string, home: string): string => {
  if (dir === '~') return home;
  if (dir.startsWith('~/') || dir.startsWith(`~${path.sep}`)) {
    return path.join(home, dir.slice(2));
  }
  return dir;
};

/**
 * Project roots for the workspace: `HWB_PROJECT_ROOTS` env override, else roots saved in
 * `.hwb/workspace-settings.json`, else the generic default root.
 */
export const workspaceProjectRoots = (root: string, options: WorkspaceSettingsOptions = {}): string[] => {
  const envRaw = process.env.HWB_PROJECT_ROOTS ?? process.env.HWB_PROJECTS;
  if (envRaw && envRaw.trim()) return projectRoots();
  const configured = readWorkspaceSettings(root, options).projectRoots;
  if (!configured.length) return projectRoots();
  const home = homedir();
  return configured.map((entry) => path.resolve(expandHome(entry.trim(), home)));
};

/** Scaffold a new project via createProject() under a configured project root. */
export const scaffoldWorkspaceProject = (input: ScaffoldRequest, options: ScaffoldOptions = {}): ScaffoldResult => {
  if (!isRecord(input) || !isNonEmptyString(input.dir)) {
    throw new WorkspaceDataError(400, 'INVALID_DIR', 'Scaffold `dir` is required');
  }
  const roots = (options.roots ?? projectRoots()).map((root) => path.resolve(root));
  if (roots.length === 0) {
    throw new WorkspaceDataError(400, 'NO_PROJECT_ROOTS', 'No project roots are configured (HWB_PROJECT_ROOTS)');
  }
  const home = options.home ?? homedir();
  const rawDir = expandHome(input.dir.trim(), home);
  const target = path.isAbsolute(rawDir) ? path.resolve(rawDir) : path.resolve(roots[0]!, rawDir);

  const rootReal = roots.map((root) => {
    const real = realpathOfExistingAncestor(root);
    return real;
  });
  const targetReal = realpathOfExistingAncestor(target);
  const contained = rootReal.some((root) => targetReal !== root && isContainedPath(root, targetReal));
  if (!contained) {
    throw new WorkspaceDataError(
      400,
      'OUTSIDE_ROOTS',
      `Scaffold directory must be inside a configured project root (${roots.join(', ')})`,
    );
  }

  if (existsSync(target)) {
    let isDir = false;
    try {
      isDir = statSync(target).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) {
      throw new WorkspaceDataError(409, 'TARGET_NOT_EMPTY', `Target path exists and is not a directory: ${target}`);
    }
    if (readdirSync(target).length > 0) {
      throw new WorkspaceDataError(409, 'TARGET_NOT_EMPTY', `Target directory is not empty: ${target}`);
    }
  }

  const name = isNonEmptyString(input.name) ? input.name.trim() : path.basename(target);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new WorkspaceDataError(400, 'INVALID_NAME', `Project name must be kebab-case (letters, digits, -): ${name}`);
  }
  const baseSettings = normalizeWorkspaceSettings(
    options.settings ?? (options.repoRoot ? readWorkspaceSettings(options.repoRoot) : DEFAULT_WORKSPACE_SETTINGS),
  );
  const resolved = applySettingsInput(baseSettings, {
    adapters: input.adapters,
    edaGitPolicy: input.edaGitPolicy,
    verificationMode: input.verificationMode,
  });
  try {
    if (existsSync(target)) rmdirSync(target);
    createProject(target, {
      name,
      ...(options.repoRoot ? { visualizerRepo: options.repoRoot } : {}),
      schematicAdapter: resolved.adapters.schematic,
      pcbAdapter: resolved.adapters.pcb,
      edaGitPolicy: resolved.edaGitPolicy,
      variantName: resolved.defaultVariantName,
      verificationMode: resolved.verificationMode,
      ...(resolved.authorName ? { authorName: resolved.authorName } : {}),
    });
  } catch (error) {
    if (error instanceof WorkspaceDataError) throw error;
    throw new WorkspaceDataError(400, 'SCAFFOLD_FAILED', error instanceof Error ? error.message : String(error));
  }
  return { id: name, dir: target, name };
};

/** Result of moving a project folder to the recoverable `.hwb-trash/` folder under its root. */
export type DeleteWorkspaceProjectResult = {
  ok: true;
  id: string;
  dir: string;
  trashedTo: string;
};

/**
 * Delete a project from the workspace by moving its folder to `<root>/.hwb-trash/<id>-<timestamp>`.
 * The folder is hidden from discovery (dot-prefixed) and stays recoverable on disk.
 * Refuses project roots themselves and paths outside configured roots.
 */
export const deleteWorkspaceProject = (
  project: Pick<ProjectSummary, 'id' | 'name' | 'dir'>,
  options: { roots?: string[]; home?: string; now?: Date } = {},
): DeleteWorkspaceProjectResult => {
  const roots = (options.roots ?? projectRoots()).map((root) => path.resolve(root));
  if (roots.length === 0) {
    throw new WorkspaceDataError(400, 'NO_PROJECT_ROOTS', 'No project roots are configured (HWB_PROJECT_ROOTS)');
  }
  const projectDir = path.resolve(project.dir);
  if (!existsSync(path.join(projectDir, 'hwb.yaml'))) {
    throw new WorkspaceDataError(404, 'PROJECT_NOT_FOUND', `Project folder has no hwb.yaml: ${projectDir}`);
  }
  const projectReal = realpathSync(projectDir);
  let parentRoot: string | null = null;
  for (const root of roots) {
    let rootReal: string;
    try {
      rootReal = realpathSync(root);
    } catch {
      continue;
    }
    if (projectReal === rootReal) {
      throw new WorkspaceDataError(
        400,
        'PROJECT_IS_ROOT',
        `Project "${project.id}" is itself a configured project root (${root}); delete it manually.`,
      );
    }
    if (isContainedPath(rootReal, projectReal)) {
      // Keep the configured root spelling in the returned path (symlinks like /var -> /private/var).
      parentRoot = root;
      break;
    }
  }
  if (parentRoot === null) {
    throw new WorkspaceDataError(
      400,
      'OUTSIDE_ROOTS',
      `Project "${project.id}" is outside configured project roots (${roots.join(', ')})`,
    );
  }
  const trashRoot = path.join(parentRoot, '.hwb-trash');
  mkdirSync(trashRoot, { recursive: true });
  const stamp = (options.now ?? new Date()).toISOString().replace(/[:.]/g, '-');
  let trashedTo = path.join(trashRoot, `${project.id}-${stamp}`);
  let suffix = 1;
  while (existsSync(trashedTo)) trashedTo = path.join(trashRoot, `${project.id}-${stamp}-${suffix++}`);
  try {
    renameSync(projectReal, trashedTo);
  } catch (error) {
    throw new WorkspaceDataError(
      500,
      'DELETE_FAILED',
      `Could not move project folder to trash: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { ok: true, id: project.id, dir: projectDir, trashedTo };
};

/** Max upload size (base64 data URLs) for BOM imports and order attachments. */
const WORKSPACE_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

const sha256BufferHex = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');

const decodeWorkspaceUpload = (
  input: { name?: unknown; dataUrl?: unknown },
  label: string,
): { name: string; buffer: Buffer } => {
  const rawName = typeof input.name === 'string' ? input.name.trim() : '';
  if (!rawName || rawName.includes('/') || rawName.includes('\\') || rawName.includes('\0') || /^\.+$/.test(rawName)) {
    throw new WorkspaceDataError(400, 'INVALID_FILE_NAME', `${label}: invalid file name`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(rawName)) {
    throw new WorkspaceDataError(400, 'INVALID_FILE_NAME', `${label}: unsupported characters in file name`);
  }
  if (typeof input.dataUrl !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_UPLOAD', `${label}: missing file data`);
  }
  const match = /^data:[a-z0-9.+/-]+;base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(input.dataUrl.trim());
  if (!match) {
    throw new WorkspaceDataError(400, 'INVALID_UPLOAD', `${label}: expected a base64 data URL`);
  }
  const buffer = Buffer.from(match[1]!.replace(/\s+/g, ''), 'base64');
  if (buffer.length === 0) throw new WorkspaceDataError(400, 'EMPTY_UPLOAD', `${label}: empty upload`);
  if (buffer.length > WORKSPACE_UPLOAD_MAX_BYTES) {
    throw new WorkspaceDataError(413, 'UPLOAD_TOO_LARGE', `${label}: file is larger than 25 MB`);
  }
  return { name: rawName, buffer };
};

const withTempUploadFiles = <T>(
  files: Array<{ name: string; buffer: Buffer }>,
  run: (paths: string[]) => T,
): T => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hwb-upload-'));
  try {
    const paths = files.map((file) => {
      const abs = path.join(dir, file.name);
      writeFileSync(abs, file.buffer);
      return abs;
    });
    return run(paths);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Create a new BOM revision for a variant from the workspace UI (tool-logged). */
export const createWorkspaceBomRevision = (
  projectDir: string,
  input: { variant?: unknown; reason?: unknown; from?: unknown; revision?: unknown; since?: unknown },
  options: WorkspaceWriteOptions = {},
): BomRevisionCreateResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason) throw new WorkspaceDataError(400, 'INVALID_REASON', '`reason` is required');
  const variant = typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  const from = typeof input.from === 'string' && input.from.trim() ? input.from.trim() : undefined;
  const revision = typeof input.revision === 'string' && input.revision.trim() ? input.revision.trim() : undefined;
  const since = typeof input.since === 'string' && input.since.trim() ? input.since.trim() : undefined;
  let result;
  try {
    result = createBomRevision(projectDir, {
      reason,
      ...(variant ? { variant } : {}),
      ...(from ? { from } : {}),
      ...(revision ? { revision } : {}),
      ...(since ? { since } : {}),
    });
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'BOM_REVISION_CREATE_FAILED',
      error instanceof Error ? error.message : String(error),
    );
  }
  const versionSha = sha256BufferHex(readFileSync(path.join(projectDir, result.versionPath)));
  const currentSha = sha256BufferHex(readFileSync(path.join(projectDir, result.currentPath)));
  appendToolEvent(projectDir, {
    tool: 'hwb bom new-revision',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: {
      variant: result.variant,
      from: result.from,
      ...(revision ? { revision } : {}),
      reason,
      source: 'workspace-ui',
    },
    outputs: {
      artifact: result.versionPath,
      sha256: versionSha,
      artifacts: [
        { path: result.versionPath, sha256: versionSha },
        { path: result.currentPath, sha256: currentSha },
      ],
      variant: result.variant,
      revision: result.revision,
      from: result.from,
    },
    exit: 0,
  });
  return {
    variant: result.variant,
    revision: result.revision,
    from: result.from,
    versionPath: result.versionPath,
    currentPath: result.currentPath,
  };
};

/** Create a new circuit variant (with its own BOM namespace) from the workspace UI (tool-logged). */
export const createWorkspaceVariant = (
  projectDir: string,
  input: { id?: unknown; name?: unknown; from?: unknown; copyLayout?: unknown },
  options: WorkspaceWriteOptions = {},
): VariantCreateResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id) throw new WorkspaceDataError(400, 'INVALID_VARIANT_ID', '`id` is required');
  const name = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : undefined;
  const from = typeof input.from === 'string' && input.from.trim() ? input.from.trim() : undefined;
  let result;
  try {
    result = createProjectVariant(projectDir, {
      id,
      ...(name ? { name } : {}),
      ...(from ? { from } : {}),
      copyLayout: input.copyLayout === true,
    });
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'VARIANT_CREATE_FAILED',
      error instanceof Error ? error.message : String(error),
    );
  }
  const yamlSha = sha256BufferHex(readFileSync(path.join(projectDir, result.path)));
  appendToolEvent(projectDir, {
    tool: 'workspace variant new',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: {
      variant: result.id,
      name: result.name,
      ...(from ? { from } : {}),
      copy_layout: input.copyLayout === true,
      source: 'workspace-ui',
    },
    outputs: {
      artifact: result.path,
      sha256: yamlSha,
      artifacts: [{ path: result.path, sha256: yamlSha }],
      variant: result.id,
      bom_current: result.bomCurrentPath,
    },
    exit: 0,
  });
  return result;
};

/** Export a BOM revision to an immutable vendor CSV from the workspace UI (tool-logged). */
export const exportWorkspaceBom = (
  projectDir: string,
  input: { vendor?: unknown; revision?: unknown; variant?: unknown },
  options: WorkspaceWriteOptions = {},
): BomExportResultView => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const vendor = typeof input.vendor === 'string' ? input.vendor.trim().toLowerCase() : '';
  if (vendor !== 'digikey' && vendor !== 'jlcpcb') {
    throw new WorkspaceDataError(400, 'INVALID_VENDOR', '`vendor` must be digikey or jlcpcb');
  }
  const revision =
    typeof input.revision === 'string' && input.revision.trim() ? input.revision.trim() : undefined;
  const variant =
    typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  let result;
  try {
    result = exportBom(projectDir, { vendor, ...(variant ? { variant } : {}), ...(revision ? { revision } : {}) });
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'BOM_EXPORT_FAILED',
      error instanceof Error ? error.message : String(error),
    );
  }
  appendToolEvent(projectDir, {
    tool: 'hwb bom export',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: { vendor, variant: result.variant, revision: result.revision, source: 'workspace-ui' },
    outputs: {
      artifact: result.artifact,
      sha256: result.sha256,
      artifacts: [{ path: result.artifact, sha256: result.sha256 }],
      vendor: result.vendor,
      variant: result.variant,
      revision: result.revision,
      rows: result.rows,
      format: result.format,
    },
    exit: 0,
  });
  return {
    vendor: result.vendor,
    variant: result.variant,
    revision: result.revision,
    artifact: result.artifact,
    sha256: result.sha256,
    rows: result.rows,
    format: result.format,
  };
};

/** Import an uploaded supplier BOM/SBOM CSV or JSON as a new revision (tool-logged). */
export const importWorkspaceBom = (
  projectDir: string,
  input: { fileName?: unknown; dataUrl?: unknown; reason?: unknown; revision?: unknown; variant?: unknown },
  options: WorkspaceWriteOptions = {},
): BomImportUploadResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const file = decodeWorkspaceUpload(
    { name: input.fileName, dataUrl: input.dataUrl },
    'BOM import',
  );
  if (!/\.(csv|tsv|json)$/i.test(file.name)) {
    throw new WorkspaceDataError(400, 'INVALID_FILE_TYPE', 'BOM import expects a .csv, .tsv or .json file');
  }
  const reason =
    typeof input.reason === 'string' && input.reason.trim()
      ? input.reason.trim()
      : `Imported ${file.name}`;
  const revision =
    typeof input.revision === 'string' && input.revision.trim() ? input.revision.trim() : undefined;
  const variant =
    typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  return withTempUploadFiles([file], ([tmpPath]) => {
    let result;
    try {
      result = importBom(projectDir, {
        file: tmpPath!,
        reason,
        ...(variant ? { variant } : {}),
        ...(revision ? { revision } : {}),
      });
    } catch (error) {
      throw new WorkspaceDataError(
        400,
        'BOM_IMPORT_FAILED',
        error instanceof Error ? error.message : String(error),
      );
    }
    if (result.versionPath !== null && result.currentPath !== null) {
      const versionSha = sha256BufferHex(readFileSync(path.join(projectDir, result.versionPath)));
      const currentSha = sha256BufferHex(readFileSync(path.join(projectDir, result.currentPath)));
      appendToolEvent(projectDir, {
        tool: 'hwb bom import',
        by: 'human',
        ...(actorName(options) ? { actor: actorName(options)! } : {}),
        inputs: {
          file: file.name,
          reason,
          ...(variant ? { variant } : {}),
          ...(revision ? { revision } : {}),
          ...(result.revision !== null ? { imported_revision: result.revision } : {}),
          dry_run: false,
          source_sha256: result.sourceSha256,
        },
        outputs: {
          artifact: result.versionPath,
          sha256: versionSha,
          artifacts: [
            { path: result.versionPath, sha256: versionSha },
            { path: result.currentPath, sha256: currentSha },
          ],
          variant: result.variant,
          revision: result.revision,
          items: result.items.length,
          warnings: result.warnings.length,
          warning_codes: result.warnings.map((warning) => warning.code),
          source_sha256: result.sourceSha256,
        },
        exit: 0,
      });
    }
    return {
      variant: result.variant,
      revision: result.revision,
      versionPath: result.versionPath,
      currentPath: result.currentPath,
      items: result.items.length,
      warnings: result.warnings.map((warning) => ({
        code: warning.code,
        severity: warning.severity,
        ...(warning.row !== undefined ? { row: warning.row } : {}),
        ...(warning.ref !== undefined ? { ref: warning.ref } : {}),
        message: warning.message,
      })),
      source: file.name,
      dryRun: result.dryRun,
    };
  });
};

/** Attach uploaded order files (PDF/CSV/invoice) to a BOM revision (tool-logged). */
export const attachWorkspaceOrder = (
  projectDir: string,
  input: {
    files?: unknown;
    vendor?: unknown;
    bomRevision?: unknown;
    variant?: unknown;
    kind?: unknown;
    orderId?: unknown;
    placed?: unknown;
    note?: unknown;
  },
  options: WorkspaceWriteOptions = {},
): OrderAttachUploadResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  if (!Array.isArray(input.files) || input.files.length === 0) {
    throw new WorkspaceDataError(400, 'MISSING_FILES', 'Upload at least one order file');
  }
  const files = input.files.map((entry, index) =>
    decodeWorkspaceUpload(isRecord(entry) ? entry : {}, `Order file #${index + 1}`),
  );
  const vendor = typeof input.vendor === 'string' ? input.vendor.trim() : '';
  if (!vendor) throw new WorkspaceDataError(400, 'INVALID_VENDOR', '`vendor` is required');
  const bomRevision = typeof input.bomRevision === 'string' ? input.bomRevision.trim() : '';
  if (!bomRevision) throw new WorkspaceDataError(400, 'INVALID_REVISION', '`bomRevision` is required');
  const variant = typeof input.variant === 'string' && input.variant.trim() ? input.variant.trim() : undefined;
  const kindRaw = typeof input.kind === 'string' && input.kind.trim() ? input.kind.trim() : 'parts';
  if (kindRaw !== 'parts' && kindRaw !== 'pcb-fab') {
    throw new WorkspaceDataError(400, 'INVALID_KIND', '`kind` must be parts or pcb-fab');
  }
  const orderId =
    typeof input.orderId === 'string' && input.orderId.trim() ? input.orderId.trim() : undefined;
  const placed = typeof input.placed === 'string' && input.placed.trim() ? input.placed.trim() : undefined;
  const note = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : undefined;
  return withTempUploadFiles(files, (paths) => {
    let result;
    try {
      result = attachOrder(projectDir, {
        files: paths,
        vendor,
        bomRevision,
        ...(variant ? { variant } : {}),
        kind: kindRaw,
        ...(orderId ? { orderId } : {}),
        ...(placed ? { placed } : {}),
        ...(note ? { note } : {}),
      });
    } catch (error) {
      throw new WorkspaceDataError(
        400,
        'ORDER_ATTACH_FAILED',
        error instanceof Error ? error.message : String(error),
      );
    }
    const indexSha = sha256BufferHex(readFileSync(path.join(projectDir, result.indexPath)));
    const artifacts = [
      { path: result.indexPath, sha256: indexSha },
      ...result.files.map((file) => ({
        path: file.path,
        sha256: sha256BufferHex(readFileSync(path.join(projectDir, file.path))),
      })),
    ];
    appendToolEvent(projectDir, {
      tool: 'hwb order attach',
      by: 'human',
      ...(actorName(options) ? { actor: actorName(options)! } : {}),
      inputs: {
        vendor: result.orderId ? vendor : vendor,
        variant: result.variant ?? variant,
        bom_revision: bomRevision,
        kind: kindRaw,
        order_id: result.orderId,
        ...(placed ? { placed } : {}),
        ...(note ? { note } : {}),
        files: result.files.map((file) => file.path),
      },
      outputs: {
        artifact: result.indexPath,
        sha256: indexSha,
        artifacts,
        order_id: result.orderId,
        order_dir: result.orderDir,
        mapping_status: result.mappingStatus,
        lines: result.lines.length,
        lines_matched: result.lines.filter((line) => line.bom_ref !== null).length,
        warnings: result.warnings.length,
        ...(result.warnings.length > 0 ? { warning_messages: result.warnings } : {}),
      },
      exit: 0,
    });
    return {
      variant: result.variant ?? variant ?? null,
      orderId: result.orderId,
      orderDir: result.orderDir,
      indexPath: result.indexPath,
      files: result.files,
      mappingStatus: result.mappingStatus,
      lines: result.lines,
      warnings: result.warnings,
    };
  });
};

/** Write a spec markdown file (human channel) + append a validate-compatible `doc.edit` event. */
export const editSpecDoc = (
  projectDir: string,
  input: DocEditRequest,
  options: WorkspaceWriteOptions = {},
): SpecDocView => {
  if (!isRecord(input) || typeof input.content !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`content` must be a string');
  }
  const rel = normalizeSpecPath(input.path);
  const abs = safeProjectPath(projectDir, rel);
  const locks = readDocLocks(projectDir);
  if (locks[rel]?.locked === true) {
    throw new WorkspaceDataError(409, 'DOC_FROZEN', `Document is frozen by a human lock: ${rel}`);
  }
  const now = options.now ?? new Date().toISOString();
  const summary = isNonEmptyString(input.summary) ? input.summary.trim() : undefined;
  atomicWriteFile(abs, input.content);
  appendJsonlRecord(path.join(projectDir, 'events/session.jsonl'), {
    ts: now,
    kind: 'doc.edit',
    scene: 1,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    body: summary ?? `Edited ${rel}`,
    path: rel,
    ...(summary ? { summary } : {}),
  });
  const stat = statFile(abs);
  const lock = locks[rel] ?? null;
  return {
    path: rel,
    title: extractMarkdownTitle(input.content, rel),
    content: input.content,
    updatedAt: stat.updatedAt ?? now,
    edited: true,
    locked: lock?.locked === true,
    lock,
  };
};

/** Append a human comment to `events/comments.jsonl` for an existing project doc. */
export const addDocComment = (
  projectDir: string,
  input: { doc: string; body: string; quote?: string; parent?: string; images?: string[] },
  options: WorkspaceWriteOptions & { id?: string } = {},
): DocComment => {
  if (!isRecord(input) || !isNonEmptyString(input.doc)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`doc` is required');
  }
  if (!isNonEmptyString(input.body)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`body` is required');
  }
  const rel = normalizeRelPath(input.doc);
  let abs: string;
  try {
    abs = resolveProjectPath(projectDir, rel, 'read');
  } catch (error) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', error instanceof Error ? error.message : String(error));
  }
  if (!existsSync(abs)) {
    throw new WorkspaceDataError(404, 'DOC_NOT_FOUND', `Document not found: ${rel}`);
  }
  const images = normalizeImagePaths(projectDir, input.images);
  const comment: DocComment = {
    id: options.id ?? randomUUID(),
    ts: options.now ?? new Date().toISOString(),
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    doc: rel,
    body: input.body.trim(),
  };
  if (isNonEmptyString(input.quote)) comment.quote = input.quote;
  if (isNonEmptyString(input.parent)) comment.parent = input.parent.trim();
  if (images && images.length > 0) comment.images = images;
  appendJsonlRecord(path.join(projectDir, 'events/comments.jsonl'), {
    id: comment.id,
    ts: comment.ts,
    by: comment.by,
    ...(comment.actor !== undefined ? { actor: comment.actor } : {}),
    doc: comment.doc,
    ...(comment.quote !== undefined ? { quote: comment.quote } : {}),
    body: comment.body,
    ...(comment.parent !== undefined ? { parent: comment.parent } : {}),
    ...(comment.images !== undefined ? { images: comment.images } : {}),
  });
  return comment;
};

/** Write `doc-locks.json` atomically (logical doc freeze; distinct from physical `locks/*.yaml`). */
export const setDocLock = (
  projectDir: string,
  relInput: string,
  input: DocLockRequest,
  options: WorkspaceWriteOptions = {},
): { lock: DocLock; docLocks: Record<string, DocLock> } => {
  if (!isRecord(input) || typeof input.locked !== 'boolean') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`locked` must be a boolean');
  }
  const rel = normalizeRelPath(relInput);
  let abs: string;
  try {
    abs = resolveProjectPath(projectDir, rel, 'read');
  } catch (error) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', error instanceof Error ? error.message : String(error));
  }
  if (!existsSync(abs)) {
    throw new WorkspaceDataError(404, 'DOC_NOT_FOUND', `Document not found: ${rel}`);
  }
  const locks = readDocLocksStrict(projectDir);
  const lock: DocLock = {
    locked: input.locked,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    at: options.now ?? new Date().toISOString(),
  };
  if (isNonEmptyString(input.note)) lock.note = input.note.trim();
  locks[rel] = lock;
  writeDocLocks(projectDir, locks);
  return { lock, docLocks: readDocLocks(projectDir) };
};

/** Append a human decision to `decisions/log.jsonl` (validate-compatible shape). */
export const appendDecision = (
  projectDir: string,
  input: {
    topic: string;
    decision: string;
    rejected?: string[];
    refs?: string[];
    scene?: number;
    supersedes?: string;
    note?: string;
  },
  options: WorkspaceWriteOptions & { scene?: number } = {},
): DecisionEntry => {
  if (!isRecord(input) || !isNonEmptyString(input.topic) || !isNonEmptyString(input.decision)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`topic` and `decision` are required');
  }
  const scene = options.scene ?? input.scene ?? 1;
  if (typeof scene !== 'number' || !Number.isInteger(scene) || scene < 1 || scene > 7) {
    throw new WorkspaceDataError(400, 'INVALID_SCENE', '`scene` must be an integer 1..7');
  }
  const stringArray = (value: unknown, key: string): string[] | undefined => {
    if (value === undefined) return undefined;
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', `\`${key}\` must be an array of strings`);
    }
    return value.map((item) => item.trim()).filter(Boolean);
  };
  const rejected = stringArray(input.rejected, 'rejected');
  const refs = stringArray(input.refs, 'refs');
  const decision: DecisionEntry = {
    ts: options.now ?? new Date().toISOString(),
    kind: 'decision',
    scene,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    topic: input.topic.trim(),
    decision: input.decision.trim(),
  };
  if (rejected && rejected.length > 0) decision.rejected = rejected;
  if (refs && refs.length > 0) decision.refs = refs;
  if (isNonEmptyString(input.supersedes)) decision.supersedes = input.supersedes.trim();
  if (isNonEmptyString(input.note)) decision.note = input.note.trim();
  appendJsonlRecord(path.join(projectDir, 'decisions/log.jsonl'), decision);
  return decision;
};

/** Append a human bench result to `events/bench.jsonl` (scenario/probes-aware, validation-compatible). */
export const appendWorkspaceBenchEvent = (
  projectDir: string,
  input: WorkspaceBenchEventInput,
  options: WorkspaceWriteOptions = {},
): Record<string, unknown> => {
  if (!isRecord(input)) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  }
  const rawStep = input.step;
  const validStep =
    (typeof rawStep === 'number' && Number.isFinite(rawStep) && Number.isInteger(rawStep)) || isNonEmptyString(rawStep);
  if (!validStep) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`step` must be an integer or non-empty string');
  }
  const result = input.result;
  if (result !== 'pass' && result !== 'fail' && result !== 'skip') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`result` must be pass | fail | skip');
  }
  const record: Record<string, unknown> = {
    ts: options.now ?? new Date().toISOString(),
    kind: 'bench.step',
    scene: 5,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    step: typeof rawStep === 'string' ? rawStep.trim() : rawStep,
    result,
  };
  if (input.scenario !== undefined) {
    if (!isNonEmptyString(input.scenario)) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`scenario` must be a non-empty string');
    }
    record.scenario = input.scenario.trim();
  }
  if (input.measurement !== undefined) {
    if (!isRecord(input.measurement)) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`measurement` must be an object');
    }
    record.measurement = input.measurement;
  }
  if (input.probes !== undefined) {
    if (!isRecord(input.probes) && !Array.isArray(input.probes)) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`probes` must be an object or array');
    }
    record.probes = input.probes;
  }
  if (input.note !== undefined) {
    if (typeof input.note !== 'string') {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`note` must be a string');
    }
    if (input.note.trim()) record.note = input.note.trim();
  }
  if (input.selection !== undefined) {
    if (!Array.isArray(input.selection) || input.selection.some((item) => typeof item !== 'string')) {
      throw new WorkspaceDataError(400, 'INVALID_BODY', '`selection` must be an array of strings');
    }
    const selection = input.selection.map((item) => item.trim()).filter(Boolean);
    if (selection.length > 0) record.selection = selection;
  }
  if (input.images !== undefined) {
    const images = normalizeImagePaths(projectDir, input.images);
    if (images && images.length > 0) record.images = images;
  }
  appendJsonlRecord(path.join(projectDir, 'events/bench.jsonl'), record);
  return record;
};

/** Save an uploaded raster image under assets/notes/<sha256-16>.<ext> (content-addressed). */
export const saveWorkspaceAsset = (
  projectDir: string,
  projectId: string,
  input: { dataUrl?: unknown },
): WorkspaceAsset => {
  if (!isRecord(input) || typeof input.dataUrl !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`dataUrl` must be a base64 image data URL');
  }
  const match = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(input.dataUrl.trim());
  if (!match) {
    throw new WorkspaceDataError(
      400,
      'INVALID_IMAGE',
      'Only PNG, JPEG, WebP or GIF image data URLs are accepted (no SVG or HTML uploads)',
    );
  }
  const base64 = match[2]!.replace(/\s+/g, '');
  if (base64.length > Math.ceil(WORKSPACE_IMAGE_MAX_BYTES / 3) * 4 + 16) {
    throw new WorkspaceDataError(413, 'IMAGE_TOO_LARGE', 'Image is larger than the 10 MB limit');
  }
  const buffer = Buffer.from(base64, 'base64');
  if (buffer.length === 0) {
    throw new WorkspaceDataError(400, 'INVALID_IMAGE', 'Empty image upload');
  }
  if (buffer.length > WORKSPACE_IMAGE_MAX_BYTES) {
    throw new WorkspaceDataError(413, 'IMAGE_TOO_LARGE', 'Image is larger than the 10 MB limit');
  }
  const type = sniffImageType(buffer);
  if (!type) {
    throw new WorkspaceDataError(400, 'INVALID_IMAGE', 'Uploaded bytes are not a PNG, JPEG, WebP or GIF image');
  }
  const sha256 = createHash('sha256').update(buffer).digest('hex');
  const rel = `assets/notes/${sha256.slice(0, 16)}.${type.ext}`;
  const abs = safeProjectPath(projectDir, rel);
  if (!existsSync(abs)) {
    atomicWriteBytes(abs, buffer);
  }
  return {
    path: rel,
    url: workspaceContentUrl(projectId, rel),
    sha256,
    bytes: buffer.length,
    contentType: type.contentType,
  };
};

/** Read the project notebook at notes/notes.md (missing file reads as empty). */
export const readWorkspaceNotes = (projectDir: string): ProjectNotes => {
  const abs = safeProjectPath(projectDir, WORKSPACE_NOTES_PATH);
  const content = readText(abs);
  const stat = statFile(abs);
  return {
    path: WORKSPACE_NOTES_PATH,
    content: content ?? '',
    exists: content !== null,
    updatedAt: stat.updatedAt,
  };
};

/** Write notes/notes.md atomically + append a validate-compatible `doc.edit` session event. */
export const writeWorkspaceNotes = (
  projectDir: string,
  input: NotesEditRequest,
  options: WorkspaceWriteOptions = {},
): ProjectNotes => {
  if (!isRecord(input) || typeof input.content !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`content` must be a string');
  }
  if (input.content.length > WORKSPACE_NOTES_MAX_CHARS) {
    throw new WorkspaceDataError(413, 'NOTES_TOO_LARGE', 'Notes are larger than the 1,000,000 character limit');
  }
  const abs = safeProjectPath(projectDir, WORKSPACE_NOTES_PATH);
  const previous = readText(abs);
  if (previous === input.content) return readWorkspaceNotes(projectDir);
  const now = options.now ?? new Date().toISOString();
  const summary = isNonEmptyString(input.summary) ? input.summary.trim() : undefined;
  atomicWriteFile(abs, input.content);
  appendJsonlRecord(path.join(projectDir, 'events/session.jsonl'), {
    ts: now,
    kind: 'doc.edit',
    scene: 1,
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    body: summary ?? `Edited ${WORKSPACE_NOTES_PATH}`,
    path: WORKSPACE_NOTES_PATH,
    ...(summary ? { summary } : {}),
  });
  return readWorkspaceNotes(projectDir);
};

/** Draw the variant schematic from its YAML netlist and save a vector PDF under reports/schematic/. */
export const emitWorkspaceSchematic = (
  project: ProjectSummary,
  input: unknown,
  options: WorkspaceWriteOptions = {},
): SchematicEmitResult => {
  if (!isRecord(input)) throw new WorkspaceDataError(400, 'INVALID_BODY', 'Request body must be an object');
  const requested = typeof input.variantId === 'string' ? input.variantId.trim() : '';
  const variant = requested
    ? project.variants.find((entry) => entry.id === requested)
    : project.variants[0];
  if (!variant) {
    throw new WorkspaceDataError(
      404,
      'NO_VARIANT',
      requested
        ? `No circuit variant \`${requested}\` in project ${project.id}`
        : `No circuit variant in circuits/ for project ${project.id}`,
    );
  }
  const source = variant.path;
  const sourceAbs = path.resolve(project.dir, source);
  if (!isContainedPath(project.dir, sourceAbs) || !existsSync(sourceAbs)) {
    throw new WorkspaceDataError(404, 'SOURCE_NOT_FOUND', `Source netlist not found: ${source}`);
  }
  const yamlText = readFileSync(sourceAbs, 'utf8');
  let doc: ReturnType<typeof compileFromYaml>['doc'];
  try {
    doc = compileFromYaml(yamlText).doc;
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'SCHEMATIC_COMPILE_FAILED',
      `Could not compile ${source}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const partIds = new Set(doc.parts.map((part) => part.id));
  const refOf = (id: string): string => (partIds.has(id) ? partRef(doc, id) : supplyRef(doc, id));
  const rawName = typeof (doc as unknown as { name?: unknown }).name === 'string'
    ? (doc as unknown as { name: string }).name.trim()
    : '';
  const title = rawName || `${project.name} — ${variant.id}`;
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  let schematic: Schematic;
  let pdf: Uint8Array;
  try {
    schematic = drawSchematic(doc, { refOf, title, date });
    pdf = schematicPdf(schematic, title);
  } catch (error) {
    throw new WorkspaceDataError(
      400,
      'SCHEMATIC_DRAW_FAILED',
      `Could not draw schematic from ${source}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const safeVariant = variant.id.replace(/[^A-Za-z0-9._-]+/g, '-') || 'schematic';
  const artifact = `reports/schematic/${safeVariant}-schematic.pdf`;
  const artifactAbs = safeProjectPath(project.dir, artifact);
  mkdirSync(path.dirname(artifactAbs), { recursive: true });
  writeFileSync(artifactAbs, pdf);
  const sha256 = createHash('sha256').update(pdf).digest('hex');
  const emittedAt = new Date().toISOString();
  const symbols = schematic.sheets.reduce((count, sheet) => count + sheet.parts.length, 0);
  appendToolEvent(project.dir, {
    tool: 'workspace schematic emit',
    by: 'human',
    ...(actorName(options) ? { actor: actorName(options)! } : {}),
    inputs: { variant: variant.id, source, format: 'pdf', from: 'workspace-ui' },
    outputs: {
      artifact,
      sha256,
      sheets: schematic.sheets.length,
      symbols,
      nets: schematic.nets.length,
    },
    exit: 0,
  });
  return {
    variantId: variant.id,
    source,
    artifact,
    url: workspaceContentUrl(project.id, artifact),
    sha256,
    bytes: pdf.byteLength,
    emittedAt,
    title,
    sheets: schematic.sheets.length,
    symbols,
    nets: schematic.nets.length,
  };
};
