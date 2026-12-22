// Read-only view of hardware projects linked to the visualizer (HWB convention pack).
// Files are the source of truth: we scan hwb.yaml + the project tree on disk and expose
// variants (circuits/*.yaml), docs entries, locks and a ranked "Needs you" queue.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { isContainedPath, parseStrictIsoTimestamp } from './datasheet.js';
import { readCachedJsonl, readCachedYamlObject } from './file-cache.js';
import { appendJsonlRecord } from './jsonl.js';
import { evidenceSha256, pinoutSha256 } from './lock-hashes.js';
import { deskLayoutMode } from '../engine/compile/intent/desk-policy.js';
import type { NetlistDoc } from '../engine/compile/intent/parse-doc.js';
import { buildContext, type HwbContext } from './project.js';
import { bomCurrentPath, bomVariantCurrentRel, listBomVariantIds, migrateLegacyBom } from './bom.js';
import { projectDefaultsFromManifest, variantOverridesFromDoc } from './build-config.js';
import {
  resolveEffectiveBuildConfig,
  type AssemblyConfig,
  type BuildConfigSource,
  type BuildMedium,
  type DeskMode,
} from '../shared/build-config.js';

export type ProjectVariant = {
  id: string;
  name: string;
  /** Project-relative netlist path, e.g. `circuits/prototype-v1.yaml` */
  path: string;
  kind: 'netlist';
  /** Bredbord desk expectation for this variant (`skip` = PCB/EDA-authoritative netlist). */
  deskLayoutMode: 'desk' | 'skip' | 'auto' | 'partial';
  /** Effective build medium (variant override or project default). */
  buildMedium: BuildMedium | null;
  buildMediumSource: 'variant' | 'project' | 'unset';
  /** Effective desk mode source. */
  deskSource: BuildConfigSource;
  /** Effective SMD assembly strategy. */
  assembly: AssemblyConfig;
  assemblySource: 'variant' | 'project' | 'unset';
  /** Matching mirror in the visualizer repo, when present. */
  mirrorPath: string | null;
};

export type ProjectDocEntry = {
  path: string;
  label: string;
  group:
    | 'spec'
    | 'notes'
    | 'bom'
    | 'locks'
    | 'events'
    | 'decisions'
    | 'reports'
    | 'datasheets'
    | 'orders'
    | 'eda'
    | 'circuits'
    | 'visualization';
  kind: 'markdown' | 'yaml' | 'json' | 'jsonl' | 'pdf' | 'csv' | 'text' | 'image' | 'video';
  bytes: number;
};

export type ProjectLock = {
  path: string;
  ref: string;
  mpn: string;
  package: string | null;
  status: 'draft' | 'locked' | 'stale';
  /** Effective status after checking sidecar/PDF hashes. */
  effectiveStatus: 'draft' | 'locked' | 'stale';
  staleReason: string | null;
  pinout: Record<string, string>;
  evidence: Record<string, unknown>[];
  locked_by: string | null;
  locked_at: string | null;
  pinout_sha256: string | null;
  evidence_sha256: string | null;
  note: string | null;
};

export type NeedsYouItem = {
  id: string;
  kind: 'lock' | 'open_question' | 'order_mapping' | 'finding';
  title: string;
  detail: string;
  target?: string;
};

export type ProjectSummary = {
  id: string;
  name: string;
  dir: string;
  mode: string | null;
  buildMedium: BuildMedium | null;
  deskMode: DeskMode | null;
  assembly: AssemblyConfig;
  adapters: { schematic: string | null; pcb: string | null };
  circuitsDir: string;
  variants: ProjectVariant[];
  bomRevision: string | null;
  locks: ProjectLock[];
  needsYou: NeedsYouItem[];
};

export type ProjectDetail = ProjectSummary & {
  docs: ProjectDocEntry[];
  context: HwbContext | null;
  edaManifest: Record<string, unknown> | null;
};

const DOC_GROUPS: Record<string, ProjectDocEntry['group']> = {
  spec: 'spec',
  notes: 'notes',
  bom: 'bom',
  locks: 'locks',
  events: 'events',
  decisions: 'decisions',
  reports: 'reports',
  datasheets: 'datasheets',
  orders: 'orders',
  eda: 'eda',
  circuits: 'circuits',
  visualization: 'visualization',
};

/** Top-level dirs a project file endpoint may serve (read-only docs drawer). */
const READABLE_PREFIXES = [...Object.keys(DOC_GROUPS), 'assets'];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const readYamlObject = (file: string): Record<string, unknown> | null => readCachedYamlObject(file);

const readJsonl = (file: string): Record<string, unknown>[] => readCachedJsonl(file);

/** Cheap stat stamp used to validate cached project summaries without re-reading files. */
const fileStamp = (file: string): string => {
  try {
    const stat = statSync(file, { bigint: true });
    return `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  } catch {
    return '-';
  }
};

const appendDirStamps = (dir: string, rel: string, out: string[]): void => {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    out.push(`${rel}:-`);
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const abs = path.join(dir, entry.name);
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) appendDirStamps(abs, childRel, out);
    else out.push(`${childRel}=${fileStamp(abs)}`);
  }
};

const summaryCache = new Map<string, { signature: string; summary: ProjectSummary }>();
const fileHashCache = new Map<string, { stamp: string; hash: string }>();

/** Signature of every input `projectFromDir` reads (cheap stats, no file bodies). */
const projectSignature = (dir: string): string => {
  const parts: string[] = [`hwb.yaml=${fileStamp(path.join(dir, 'hwb.yaml'))}`];
  for (const group of ['circuits', 'locks', 'bom', 'datasheets', 'orders']) {
    appendDirStamps(path.join(dir, group), group, parts);
  }
  parts.push(`events/session.jsonl=${fileStamp(path.join(dir, 'events/session.jsonl'))}`);
  return parts.join('\n');
};

/** Project roots from env (`HWB_PROJECT_ROOTS`, path-delimiter separated), else `~/hardware-projects`. */
export const projectRoots = (env: NodeJS.ProcessEnv = process.env, home: string = homedir()): string[] => {
  const raw = env.HWB_PROJECT_ROOTS ?? env.HWB_PROJECTS;
  if (raw && raw.trim()) {
    return raw
      .split(path.delimiter)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => path.resolve(p));
  }
  return [path.resolve(home, 'hardware-projects')];
};

const projectIdFromManifest = (dir: string, manifest: Record<string, unknown> | null): string => {
  const name = typeof manifest?.name === 'string' ? manifest.name.trim() : '';
  return name || path.basename(dir);
};

const scanVariants = (
  dir: string,
  projectId: string,
  repoRoot: string | null,
  circuitsDir: string,
  manifest: Record<string, unknown> | null,
): ProjectVariant[] => {
  const base = path.join(dir, circuitsDir);
  if (!existsSync(base)) return [];
  const projectDefaults = projectDefaultsFromManifest(manifest);
  const out: ProjectVariant[] = [];
  const walk = (cur: string, rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(cur, ent.name);
      const relPath = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        walk(abs, relPath);
        continue;
      }
      if (!/\.ya?ml$/i.test(ent.name)) continue;
      if (/^library\.ya?ml$/i.test(ent.name)) continue;
      const id = relPath.replace(/\.ya?ml$/i, '');
      const raw = readYamlObject(abs);
      const name = typeof raw?.name === 'string' && raw.name.trim() ? raw.name.trim() : id;
      const pathInProject = `${circuitsDir.replace(/\/$/, '')}/${relPath}`;
      const mirrorCandidate = repoRoot ? `circuits/${projectId}/${relPath}` : null;
      const mirrorPath =
        mirrorCandidate && repoRoot && existsSync(path.join(repoRoot, mirrorCandidate)) ? mirrorCandidate : null;
      const doc = raw as NetlistDoc | null;
      const effective = resolveEffectiveBuildConfig(projectDefaults, variantOverridesFromDoc(raw));
      const rawMode = doc !== null && typeof doc === 'object' ? deskLayoutMode(doc) : ('auto' as const);
      const layoutMode = effective.deskSkipped ? ('skip' as const) : rawMode === 'skip' ? ('auto' as const) : rawMode;
      out.push({
        id,
        name,
        path: pathInProject,
        kind: 'netlist',
        deskLayoutMode: layoutMode,
        buildMedium: effective.buildMedium,
        buildMediumSource: effective.buildMediumSource,
        deskSource: effective.deskSource,
        assembly: effective.assembly,
        assemblySource: effective.assemblySource,
        mirrorPath,
      });
    }
  };
  walk(base, '');
  return out.sort((a, b) => a.id.localeCompare(b.id));
};

const sha256File = (file: string): string => {
  const stamp = fileStamp(file);
  const cached = fileHashCache.get(file);
  if (cached !== undefined && cached.stamp === stamp) return cached.hash;
  const hash = createHash('sha256');
  hash.update(readFileSync(file));
  const digest = hash.digest('hex');
  fileHashCache.set(file, { stamp, hash: digest });
  return digest;
};

const normalizeHash = (value: string): string => value.trim().toLowerCase();

const lockedLockInvalidReason = (lock: ProjectLock): string | null => {
  if (lock.ref.trim() === '' || lock.mpn.trim() === '') {
    return 'Invalid locked lock: `ref` and `mpn` are required';
  }
  if (lock.locked_by !== 'human') {
    return 'Invalid locked lock: only a human can lock physical facts (`locked_by: human`)';
  }
  if (lock.locked_at === null || parseStrictIsoTimestamp(lock.locked_at) === null) {
    return 'Invalid locked lock: `locked_at` must be a strict ISO-8601 timestamp';
  }
  if (Object.keys(lock.pinout).length === 0) {
    return 'Invalid locked lock: non-empty `pinout` mapping is required';
  }
  if (lock.evidence.length === 0) {
    return 'Invalid locked lock: at least one evidence entry is required';
  }
  return null;
};

/** Check lock fields and evidence sidecars/PDFs; returns stale/invalid reason or null. */
export const staleReasonForLock = (projectDir: string, lock: ProjectLock): string | null => {
  if (lock.status === 'stale') return 'Lock status is stale — human re-lock needed';
  if (lock.status !== 'locked') return null;
  const invalid = lockedLockInvalidReason(lock);
  if (invalid !== null) return invalid;
  if (lock.pinout_sha256 !== null && normalizeHash(lock.pinout_sha256) !== pinoutSha256(lock.pinout)) {
    return 'Lock pinout_sha256 differs from the canonical pinout — human re-lock needed';
  }
  if (lock.evidence_sha256 !== null && normalizeHash(lock.evidence_sha256) !== evidenceSha256(lock.evidence)) {
    return 'Lock evidence_sha256 differs from the canonical evidence — human re-lock needed';
  }
  for (const ev of lock.evidence) {
    const shaFile = typeof ev.sha256_file === 'string' ? ev.sha256_file : null;
    if (!shaFile) return 'Invalid locked lock: evidence lacks `sha256_file` datasheet sidecar';
    const sidecarPath = path.resolve(projectDir, shaFile);
    if (!/^datasheets\/[^/\\]+\.sha256\.json$/.test(shaFile) || !isContainedPath(projectDir, sidecarPath)) {
      return `Evidence sidecar path escapes project or is not datasheets/*.sha256.json: ${shaFile}`;
    }
    if (!existsSync(sidecarPath)) return `Evidence sidecar missing: ${shaFile}`;
    let sidecar: Record<string, unknown> | null = null;
    try {
      const parsed: unknown = JSON.parse(readFileSync(sidecarPath, 'utf8'));
      sidecar = isRecord(parsed) ? parsed : null;
    } catch {
      return `Evidence sidecar unreadable: ${shaFile}`;
    }
    if (sidecar === null) return `Evidence sidecar invalid: ${shaFile}`;
    const pdfRel = typeof sidecar.file === 'string' && sidecar.file.trim() ? sidecar.file : null;
    const expected = typeof sidecar.sha256 === 'string' && sidecar.sha256.trim() ? sidecar.sha256 : null;
    const fetchedAt = typeof sidecar.fetched_at === 'string' && sidecar.fetched_at.trim() ? sidecar.fetched_at : null;
    if (!pdfRel || !expected) return `Evidence sidecar incomplete: ${shaFile}`;
    if (
      typeof sidecar.mpn === 'string' &&
      sidecar.mpn.trim() &&
      lock.mpn.trim() &&
      sidecar.mpn.trim().toUpperCase() !== lock.mpn.trim().toUpperCase()
    ) {
      return `Evidence sidecar MPN ${sidecar.mpn} differs from lock MPN ${lock.mpn}`;
    }
    if (fetchedAt === null) return `Evidence sidecar incomplete (missing fetched_at): ${shaFile}`;
    const fetchedMs = parseStrictIsoTimestamp(fetchedAt);
    if (fetchedMs === null) return `Evidence sidecar has invalid fetched_at: ${shaFile}`;
    const lockedMs = lock.locked_at === null ? null : parseStrictIsoTimestamp(lock.locked_at);
    if (lockedMs === null) return 'Lock timestamp is missing or invalid — cannot verify datasheet freshness';
    if (fetchedMs > lockedMs) {
      return `Datasheet sidecar ${shaFile} was fetched after lock timestamp`;
    }
    const evidenceDigest = typeof ev.sha256 === 'string' && ev.sha256.trim() ? ev.sha256 : null;
    if (evidenceDigest === null) {
      return `Locked evidence lacks sha256 digest binding: ${shaFile}`;
    }
    if (normalizeHash(evidenceDigest) !== normalizeHash(expected)) {
      return `Lock evidence digest differs from ${shaFile}`;
    }
    const pdfPath = path.resolve(projectDir, pdfRel);
    if (path.isAbsolute(pdfRel) || !isContainedPath(projectDir, pdfPath)) {
      return `Evidence PDF path escapes project or is absolute: ${pdfRel}`;
    }
    if (!existsSync(pdfPath)) continue; // PDF may be gitignored/absent: sidecar still matches
    try {
      if (normalizeHash(sha256File(pdfPath)) !== normalizeHash(expected)) {
        return `PDF hash differs from ${shaFile}`;
      }
    } catch {
      return `Cannot hash ${pdfRel}`;
    }
  }
  return null;
};

export const readProjectLocks = (projectDir: string): ProjectLock[] => {
  const dir = path.join(projectDir, 'locks');
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.yaml') && !f.startsWith('_'))
    .sort();
  const locks: ProjectLock[] = [];
  for (const file of files) {
    const rel = `locks/${file}`;
    const raw = readYamlObject(path.join(dir, file));
    if (!raw) continue;
    const pinout: Record<string, string> = {};
    if (isRecord(raw.pinout)) {
      for (const [k, v] of Object.entries(raw.pinout)) pinout[k] = String(v);
    }
    const evidence = Array.isArray(raw.evidence) ? raw.evidence.filter(isRecord) : [];
    const status = raw.status === 'locked' || raw.status === 'stale' ? raw.status : 'draft';
    const lock: ProjectLock = {
      path: rel,
      ref: String(raw.ref ?? ''),
      mpn: String(raw.mpn ?? ''),
      package: typeof raw.package === 'string' ? raw.package : null,
      status,
      effectiveStatus: status,
      staleReason: null,
      pinout,
      evidence,
      locked_by: typeof raw.locked_by === 'string' ? raw.locked_by : null,
      locked_at: typeof raw.locked_at === 'string' ? raw.locked_at : null,
      pinout_sha256: typeof raw.pinout_sha256 === 'string' ? raw.pinout_sha256 : null,
      evidence_sha256: typeof raw.evidence_sha256 === 'string' ? raw.evidence_sha256 : null,
      note: typeof raw.note === 'string' ? raw.note : null,
    };
    const stale = staleReasonForLock(projectDir, lock);
    lock.staleReason = stale;
    lock.effectiveStatus = stale && status === 'locked' ? 'stale' : status;
    locks.push(lock);
  }
  return locks;
};

const walkFiles = (dir: string, relPrefix: string, out: { abs: string; rel: string; size: number }[]): void => {
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (ent.name.startsWith('.')) continue;
    const abs = path.join(dir, ent.name);
    const rel = `${relPrefix}${ent.name}`;
    if (ent.isDirectory()) walkFiles(abs, `${rel}/`, out);
    else {
      let size = 0;
      try {
        size = statSync(abs).size;
      } catch {
        /* ignore */
      }
      out.push({ abs, rel, size });
    }
  }
};

const docKind = (file: string): ProjectDocEntry['kind'] => {
  if (/\.pdf$/i.test(file)) return 'pdf';
  if (/\.md$/i.test(file)) return 'markdown';
  if (/\.jsonl$/i.test(file)) return 'jsonl';
  if (/\.json$/i.test(file)) return 'json';
  if (/\.csv$/i.test(file)) return 'csv';
  if (/\.ya?ml$/i.test(file)) return 'yaml';
  if (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(file)) return 'image';
  if (/\.(mp4|webm|mov|m4v)$/i.test(file)) return 'video';
  return 'text';
};

/** Every docs entry in a hardware project, grouped for the docs drawer. */
export const readProjectDocs = (projectDir: string): ProjectDocEntry[] => {
  const out: ProjectDocEntry[] = [];
  for (const [dir, group] of Object.entries(DOC_GROUPS)) {
    const abs = path.join(projectDir, dir);
    if (!existsSync(abs)) continue;
    const files: { abs: string; rel: string; size: number }[] = [];
    walkFiles(abs, `${dir}/`, files);
    for (const f of files) {
      // Skip sha256 sidecars from the main list? keep them; drawer shows datasheets + sidecars.
      out.push({
        path: f.rel,
        label: path.basename(f.rel),
        group,
        kind: docKind(f.rel),
        bytes: f.size,
      });
    }
  }
  return out;
};

const readOrderMappingNeeds = (projectDir: string): NeedsYouItem[] => {
  const items: NeedsYouItem[] = [];
  const ordersDir = path.join(projectDir, 'orders');
  if (!existsSync(ordersDir)) return items;
  const walk = (dir: string, rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const abs = path.join(dir, ent.name);
      const r = `${rel}/${ent.name}`;
      if (ent.isDirectory()) {
        walk(abs, r);
      } else if (/^index\.ya?ml$/.test(ent.name)) {
        const raw = readYamlObject(abs);
        const mapping = isRecord(raw?.mapping) ? raw.mapping : null;
        const status = typeof mapping?.status === 'string' ? mapping.status : null;
        if (status && status !== 'ok' && status !== 'matched') {
          items.push({
            id: `order:${r}`,
            kind: 'order_mapping',
            title: `Order mapping needs check — ${r}`,
            detail: typeof mapping?.note === 'string' ? mapping.note : `mapping.status: ${status}`,
            target: r,
          });
        }
      }
    }
  };
  walk(ordersDir, 'orders');
  return items;
};

const collectNeedsYou = (projectDir: string, locks: ProjectLock[]): NeedsYouItem[] => {
  const items: NeedsYouItem[] = [];
  const locksDir = path.join(projectDir, 'locks');
  if (existsSync(locksDir)) {
    const parsedPaths = new Set(locks.map((lock) => lock.path));
    for (const file of readdirSync(locksDir)) {
      if (!file.endsWith('.yaml') || file.startsWith('_')) continue;
      const rel = `locks/${file}`;
      if (parsedPaths.has(rel)) continue;
      items.push({
        id: `lock:${rel}`,
        kind: 'finding',
        title: `Invalid lock file — ${rel}`,
        detail: 'Lock YAML could not be parsed as a mapping/object',
        target: rel,
      });
    }
  }
  for (const lock of locks) {
    if (lock.effectiveStatus === 'draft') {
      items.push({
        id: `lock:${lock.path}`,
        kind: 'lock',
        title: `Lock ${lock.ref} ${lock.mpn} — ${lock.path}`,
        detail: `status: draft — human gate G2 requires a human lock`,
        target: lock.path,
      });
    } else if (lock.effectiveStatus === 'stale') {
      const invalid = lock.staleReason?.startsWith('Invalid locked lock:') === true;
      items.push({
        id: `lock:${lock.path}`,
        kind: invalid ? 'finding' : 'lock',
        title: `${invalid ? 'Invalid locked lock' : 'Stale lock'} ${lock.ref} ${lock.mpn} — ${lock.path}`,
        detail: lock.staleReason ?? 'Evidence changed since approval',
        target: lock.path,
      });
    }
  }
  for (const ev of readJsonl(path.join(projectDir, 'events/session.jsonl'))) {
    if (ev.needs_you === true && ev.resolved !== true) {
      items.push({
        id: `session:${String(ev.ts ?? '')}:${String(ev.body ?? '').slice(0, 24)}`,
        kind: 'open_question',
        title: String(ev.body ?? 'Open question'),
        detail: `events/session.jsonl${ev.scene !== undefined ? ` · scene ${String(ev.scene)}` : ''}`,
        target: 'events/session.jsonl',
      });
    }
  }
  items.push(...readOrderMappingNeeds(projectDir));
  return items;
};

const readManifest = (projectDir: string): Record<string, unknown> | null =>
  readYamlObject(path.join(projectDir, 'hwb.yaml'));

const projectFromDir = (dir: string, repoRoot: string | null): ProjectSummary | null => {
  const manifest = readManifest(dir);
  if (!manifest) return null;
  const id = projectIdFromManifest(dir, manifest);
  const adaptersRaw = isRecord(manifest.adapters) ? manifest.adapters : null;
  const visualizer = isRecord(manifest.visualizer) ? manifest.visualizer : null;
  const circuitsDir =
    typeof visualizer?.circuits_dir === 'string' && visualizer.circuits_dir.trim()
      ? visualizer.circuits_dir.trim()
      : 'circuits';
  const variants = scanVariants(dir, id, repoRoot, circuitsDir, manifest);
  const locks = readProjectLocks(dir);
  try {
    migrateLegacyBom(dir);
  } catch {
    /* validation reports migration conflicts; discovery stays best-effort */
  }
  const bomRevisions: Record<string, string | null> = {};
  for (const variant of variants) {
    if (!/^[\w.-]+$/.test(variant.id)) continue;
    const current = readYamlObject(bomCurrentPath(dir, variant.id));
    bomRevisions[variant.id] =
      current && typeof current.revision === 'string' && current.revision.trim() ? current.revision.trim() : null;
  }
  if (variants.length === 0) {
    for (const bomVariant of listBomVariantIds(dir)) {
      const current = readYamlObject(bomCurrentPath(dir, bomVariant));
      if (current && typeof current.revision === 'string' && current.revision.trim()) {
        bomRevisions[bomVariant] = current.revision.trim();
      }
    }
  }
  const focusVariant = variants.find((variant) => bomRevisions[variant.id] !== null) ?? variants[0] ?? null;
  const bomRevision = focusVariant ? (bomRevisions[focusVariant.id] ?? null) : null;
  void bomVariantCurrentRel;
  return {
    id,
    name: id,
    dir,
    mode: typeof manifest.mode === 'string' ? manifest.mode : null,
    buildMedium: projectDefaultsFromManifest(manifest).buildMedium ?? null,
    deskMode: projectDefaultsFromManifest(manifest).deskMode ?? null,
    assembly: projectDefaultsFromManifest(manifest).assembly ?? {},
    adapters: {
      schematic: typeof adaptersRaw?.schematic === 'string' ? adaptersRaw.schematic : null,
      pcb: typeof adaptersRaw?.pcb === 'string' ? adaptersRaw.pcb : null,
    },
    circuitsDir,
    variants,
    bomRevision,
    locks,
    needsYou: collectNeedsYou(dir, locks),
  };
};

/** Cached `projectFromDir` — re-reads only when a relevant project input stat changed. */
const summaryForDir = (dir: string, repoRoot: string | null): ProjectSummary | null => {
  const key = `${repoRoot ?? ''}\0${dir}`;
  const signature = projectSignature(dir);
  const cached = summaryCache.get(key);
  if (cached !== undefined && cached.signature === signature) return cached.summary;
  const summary = projectFromDir(dir, repoRoot);
  if (summary === null) {
    summaryCache.delete(key);
    return null;
  }
  // `projectFromDir` may migrate legacy BOM files, so re-stamp after it ran.
  summaryCache.set(key, { signature: projectSignature(dir), summary });
  return summary;
};

/** Discover projects under the given roots (a root may itself be a project or hold subprojects). */
export const discoverProjects = (roots: string[], repoRoot: string | null = null): ProjectSummary[] => {
  const dirs: string[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    try {
      if (!statSync(root).isDirectory()) continue;
    } catch {
      continue;
    }
    if (existsSync(path.join(root, 'hwb.yaml'))) {
      dirs.push(root);
      continue;
    }
    for (const ent of readdirSync(root, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const sub = path.join(root, ent.name);
      if (existsSync(path.join(sub, 'hwb.yaml'))) dirs.push(sub);
    }
  }
  const projects = dirs.flatMap((dir) => {
    const p = summaryForDir(dir, repoRoot);
    return p ? [p] : [];
  });
  return projects.sort((a, b) => a.id.localeCompare(b.id));
};

export const findProject = (roots: string[], id: string, repoRoot: string | null = null): ProjectSummary | null => {
  if (!/^[\w.-]+$/.test(id)) return null;
  return discoverProjects(roots, repoRoot).find((p) => p.id === id) ?? null;
};

export type ProjectDetailOptions = {
  /** Workspace/UI reads only need docs + open questions/decisions; skip full validation. */
  light?: boolean;
};

const readWorkspaceUiContext = (projectDir: string): HwbContext => {
  const session = readJsonl(path.join(projectDir, 'events/session.jsonl'));
  const openQuestions = session.filter(
    (event) => (event.kind === 'open_question' || event.needs_you === true) && event.resolved !== true,
  );
  const decisions = readJsonl(path.join(projectDir, 'decisions/log.jsonl'));
  return { openQuestions, decisions } as unknown as HwbContext;
};

export const projectDetail = (summary: ProjectSummary, options: ProjectDetailOptions = {}): ProjectDetail => {
  const docs = readProjectDocs(summary.dir);
  return {
    ...summary,
    docs,
    context: options.light === true ? readWorkspaceUiContext(summary.dir) : buildContext(summary.dir),
    edaManifest: readYamlObject(path.join(summary.dir, 'eda/manifest.yaml')),
  };
};

export type BenchEventInput = {
  scenario?: string;
  step: number | string;
  result: 'pass' | 'fail' | 'skip';
  measurement?: Record<string, unknown>;
  note?: string;
  selection?: string[];
  /** Configured human author name attached as `actor`. */
  actor?: string;
};

/** Append a human bench step result to `events/bench.jsonl` (append-only event trace). */
export const appendBenchEvent = (projectDir: string, input: BenchEventInput): Record<string, unknown> => {
  const result = input.result;
  if (result !== 'pass' && result !== 'fail' && result !== 'skip') {
    throw new Error('result must be pass | fail | skip');
  }
  const step = input.step;
  if (typeof step !== 'number' && typeof step !== 'string') throw new Error('step is required');
  if (typeof step === 'string' && !step.trim()) throw new Error('step is required');
  const record: Record<string, unknown> = {
    ts: new Date().toISOString(),
    kind: 'bench.step',
    scene: 5,
    by: 'human',
    ...(typeof input.actor === 'string' && input.actor.trim() ? { actor: input.actor.trim().slice(0, 80) } : {}),
    step,
    result,
  };
  if (typeof input.scenario === 'string' && input.scenario.trim()) {
    record.scenario = input.scenario.trim();
  }
  if (input.measurement && typeof input.measurement === 'object' && !Array.isArray(input.measurement)) {
    record.measurement = input.measurement;
  }
  if (typeof input.note === 'string' && input.note.trim()) record.note = input.note.trim();
  if (Array.isArray(input.selection) && input.selection.length) {
    record.selection = input.selection.filter((x): x is string => typeof x === 'string');
  }
  appendJsonlRecord(path.join(projectDir, 'events', 'bench.jsonl'), record);
  return record;
};

/** Safe resolution of a project-relative file for reading/writing docs endpoints. */
export const resolveProjectPath = (projectDir: string, rel: string, mode: 'read' | 'lock' = 'read'): string => {
  const normalized = rel.replaceAll('\\', '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) throw new Error('Invalid path');
  if (normalized.split('/').includes('..')) throw new Error('Path escapes project root');
  const first = normalized.split('/')[0] ?? '';
  if (mode === 'read') {
    if (!READABLE_PREFIXES.includes(first) && normalized !== 'hwb.yaml') {
      throw new Error(`Reading is limited to project docs dirs (${READABLE_PREFIXES.join(', ')})`);
    }
  } else if (first !== 'locks' || !/^locks\/[\w.-]+\.ya?ml$/.test(normalized)) {
    throw new Error('Writing is limited to locks/*.yaml');
  }
  if (mode === 'read' && !/^[\w./-]+$/.test(normalized)) throw new Error('Invalid characters in path');
  const abs = path.resolve(projectDir, normalized);
  const fromRoot = path.relative(projectDir, abs);
  if (fromRoot.startsWith('..') || path.isAbsolute(fromRoot)) throw new Error('Path escapes project root');
  return abs;
};

export const projectContentType = (rel: string): string => {
  if (/\.pdf$/i.test(rel)) return 'application/pdf';
  if (/\.(jpe?g)$/i.test(rel)) return 'image/jpeg';
  if (/\.png$/i.test(rel)) return 'image/png';
  if (/\.webp$/i.test(rel)) return 'image/webp';
  if (/\.gif$/i.test(rel)) return 'image/gif';
  if (/\.svg$/i.test(rel)) return 'image/svg+xml; charset=utf-8';
  if (/\.jsonl$/i.test(rel)) return 'application/x-ndjson; charset=utf-8';
  if (/\.json$/i.test(rel)) return 'application/json; charset=utf-8';
  if (/\.ya?ml$/i.test(rel)) return 'text/yaml; charset=utf-8';
  if (/\.md$/i.test(rel)) return 'text/markdown; charset=utf-8';
  if (/\.csv$/i.test(rel)) return 'text/csv; charset=utf-8';
  return 'text/plain; charset=utf-8';
};

/** Read a safe project file as a Buffer (text or PDF). */
export const readProjectFile = (projectDir: string, rel: string): Buffer => {
  const abs = resolveProjectPath(projectDir, rel, 'read');
  if (!existsSync(abs)) throw new Error(`Not found: ${rel}`);
  return readFileSync(abs);
};

export type LockEventInput = {
  kind: 'lock' | 'unlock';
  ref: string;
  mpn: string;
  locked: boolean;
  pinout_sha256?: string;
  evidence_sha256?: string;
  reason?: string;
  note?: string;
  ts?: string;
  /** Configured human author name attached as `actor`. */
  actor?: string;
};

/** Append one lock/unlock event to `events/locks.jsonl` (append-only provenance trace). */
export const appendLockEvent = (projectDir: string, input: LockEventInput): Record<string, unknown> => {
  const record: Record<string, unknown> = {
    ts: input.ts ?? new Date().toISOString(),
    kind: input.kind,
    ref: input.ref,
    mpn: input.mpn,
    locked: input.locked,
    by: 'human',
    ...(typeof input.actor === 'string' && input.actor.trim() ? { actor: input.actor.trim().slice(0, 80) } : {}),
  };
  if (input.pinout_sha256) record.pinout_sha256 = input.pinout_sha256;
  if (input.evidence_sha256) record.evidence_sha256 = input.evidence_sha256;
  if (typeof input.reason === 'string' && input.reason.trim()) record.reason = input.reason.trim();
  if (typeof input.note === 'string' && input.note.trim()) record.note = input.note.trim();
  appendJsonlRecord(path.join(projectDir, 'events', 'locks.jsonl'), record);
  return record;
};

/**
 * Human-only lock/unlock write: rewrites `locks/<file>.yaml` with status, locked_by=human,
 * locked_at, and content-addressed `pinout_sha256` / `evidence_sha256` on lock. Every lock and
 * unlock appends a provenance event to `events/locks.jsonl`. Unlocking returns the file to a
 * clean draft (human/hash fields removed); prior hashes remain in the append-only event stream.
 * Callers must pass actor='human'; agents cannot lock physical facts.
 */
export const setProjectLock = (
  projectDir: string,
  rel: string,
  input: { locked: boolean; actor: string; now?: string; reason?: string; note?: string; authorName?: string },
): ProjectLock => {
  if (input.actor !== 'human') throw new Error('Only a human can lock or unlock physical facts');
  const abs = resolveProjectPath(projectDir, rel, 'lock');
  if (!existsSync(abs)) throw new Error(`Lock file not found: ${rel}`);
  const raw = readYamlObject(abs);
  if (!raw) throw new Error(`Cannot parse ${rel}`);
  const now = input.now ?? new Date().toISOString();
  const previousPinoutSha = typeof raw.pinout_sha256 === 'string' ? raw.pinout_sha256 : undefined;
  const previousEvidenceSha = typeof raw.evidence_sha256 === 'string' ? raw.evidence_sha256 : undefined;
  let nextPinoutSha: string | undefined;
  let nextEvidenceSha: string | undefined;
  if (input.locked) {
    nextPinoutSha = pinoutSha256(isRecord(raw.pinout) ? raw.pinout : {});
    nextEvidenceSha = evidenceSha256(Array.isArray(raw.evidence) ? raw.evidence : []);
    raw.status = 'locked';
    raw.locked_by = 'human';
    raw.locked_at = now;
    raw.pinout_sha256 = nextPinoutSha;
    raw.evidence_sha256 = nextEvidenceSha;
  } else {
    raw.status = 'draft';
    delete raw.locked_by;
    delete raw.locked_at;
    delete raw.pinout_sha256;
    delete raw.evidence_sha256;
  }
  writeFileSync(abs, stringifyYaml(raw), 'utf8');
  appendLockEvent(projectDir, {
    ts: now,
    kind: input.locked ? 'lock' : 'unlock',
    ref: typeof raw.ref === 'string' ? raw.ref : '',
    mpn: typeof raw.mpn === 'string' ? raw.mpn : '',
    locked: input.locked,
    ...(typeof input.authorName === 'string' && input.authorName.trim()
      ? { actor: input.authorName.trim().slice(0, 80) }
      : {}),
    ...(input.locked
      ? { pinout_sha256: nextPinoutSha, evidence_sha256: nextEvidenceSha }
      : { pinout_sha256: previousPinoutSha, evidence_sha256: previousEvidenceSha }),
    ...(input.reason !== undefined ? { reason: input.reason } : {}),
    ...(input.note !== undefined ? { note: input.note } : {}),
  });
  const lock = readProjectLocks(projectDir).find((l) => l.path === rel);
  if (!lock) throw new Error(`Lock not found after write: ${rel}`);
  return lock;
};
