import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { isValidVariantName } from '../shared/workspace-settings.js';
import { readBuildMedium, validateBomItemExtras } from './bom-extras.js';
import { resolveVariantBuildConfig, readProjectBuildDefaults } from './build-config.js';
import type { Finding } from './project';

export type BomItem = Record<string, unknown> & { ref: string };
export type BomVersion = Record<string, unknown> & { revision: string; items: BomItem[] };

export type BomRevisionOptions = {
  variant?: string;
  reason: string;
  from?: string;
  revision?: string;
  since?: string;
};

export type BomRevisionResult = {
  variant: string;
  revision: string;
  from: string | null;
  versionPath: string;
  currentPath: string;
};

export type BomMigrationResult = {
  migrated: boolean;
  variant: string | null;
  revisions: string[];
  movedFiles: string[];
};

export type BomExportVendor = 'digikey' | 'jlcpcb';

export type BomExportOptions = {
  vendor: string;
  variant?: string;
  revision?: string;
  smtAssembly?: boolean;
  now?: string;
  board?: string;
  quantity?: number;
  layers?: number;
  thicknessMm?: number;
  copperOz?: number;
  color?: string;
  surface?: string;
};

export type BomExportResult = {
  vendor: BomExportVendor;
  variant: string;
  revision: string;
  artifact: string;
  sha256: string;
  rows: number;
  format: string;
};

export type BomImportWarning = {
  code: string;
  severity: 'warning' | 'error';
  row?: number;
  ref?: string;
  message: string;
};

export type BomImportOptions = {
  variant?: string;
  file: string;
  reason: string;
  revision?: string;
  since?: string;
  dryRun?: boolean;
};

export type BomImportResult = {
  variant: string | null;
  revision: string | null;
  versionPath: string | null;
  currentPath: string | null;
  items: BomItem[];
  warnings: BomImportWarning[];
  source: string;
  sourceSha256: string;
  dryRun: boolean;
};

export type BomChange = { field: string; from: unknown; to: unknown };

export type BomDiffEntry = {
  ref: string;
  status: 'added' | 'removed' | 'changed';
  changes?: BomChange[];
  item?: Record<string, unknown>;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
};

export type BomDiff = {
  from: string;
  to: string;
  fromReason?: string;
  toReason?: string;
  entries: BomDiffEntry[];
};

export const BOM_REVISION_ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*$/;
export const isValidBomRevisionId = (value: unknown): value is string =>
  typeof value === 'string' && BOM_REVISION_ID.test(value);
export const assertValidBomRevisionId = (revision: unknown): string => {
  if (!isValidBomRevisionId(revision)) {
    throw new Error(`BOM revision id must look like YYYY-MM-DD-<suffix>: ${String(revision)}`);
  }
  return revision;
};
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const ensureProjectRoot = (projectDir: string): string => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) {
    throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  }
  return root;
};

export const isValidBomVariant = (value: unknown): value is string =>
  typeof value === 'string' && isValidVariantName(value);

export const assertValidBomVariant = (variant: unknown): string => {
  if (!isValidBomVariant(variant)) {
    throw new Error(`BOM variant id must be a simple slug (got: ${String(variant)})`);
  }
  return variant;
};

// Scan project circuit variant ids (circuits YAML files minus library.yaml).
export const listProjectVariantIds = (projectDir: string): string[] => {
  const root = resolve(projectDir);
  const circuitsDir = join(root, 'circuits');
  if (!existsSync(circuitsDir)) return [];
  const ids: string[] = [];
  const walk = (dir: string, rel: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      const relPath = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(abs, relPath);
        continue;
      }
      if (!/\.ya?ml$/i.test(entry.name) || /^library\.ya?ml$/i.test(entry.name)) continue;
      ids.push(relPath.replace(/\.ya?ml$/i, ''));
    }
  };
  walk(circuitsDir, '');
  return ids.sort();
};

/** Variant folders that currently hold a BOM store. */
export const listBomVariantIds = (projectDir: string): string[] => {
  const dir = join(resolve(projectDir), 'bom/variants');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && isValidBomVariant(entry.name))
    .map((entry) => entry.name)
    .sort();
};

/** Resolve the BOM variant for an operation (explicit -> first project variant -> prototype-v1). */
export const resolveBomVariant = (projectDir: string, requested?: string | null): string => {
  if (typeof requested === 'string' && requested.trim()) return assertValidBomVariant(requested.trim());
  const existing = listProjectVariantIds(projectDir).filter(isValidBomVariant);
  if (existing.length > 0) return existing[0]!;
  return 'prototype-v1';
};

const projectSlug = (root: string): string => {
  try {
    const parsed: unknown = parseYaml(readFileSync(join(root, 'hwb.yaml'), 'utf8'));
    if (isRecord(parsed) && isNonEmptyString(parsed.name)) return parsed.name.trim();
  } catch {
    /* fall back to dir name */
  }
  return basename(root);
};

/** Make sure a circuit variant file exists for a BOM variant (first BOM on a fresh project). */
const ensureVariantCircuit = (root: string, variant: string): void => {
  if (!isValidBomVariant(variant)) return;
  const path = join(root, 'circuits', `${variant}.yaml`);
  if (existsSync(path) || existsSync(join(root, 'circuits', `${variant}.yml`))) return;
  mkdirSync(join(root, 'circuits'), { recursive: true });
  writeFileSync(
    path,
    [
      `# Starter netlist for ${projectSlug(root)} — add parts and nets (agents) or wire on the desk.`,
      `name: ${projectSlug(root)} — ${variant}`,
      'parts: {}',
      'nets: {}',
      'unconnected: []',
      '',
    ].join('\n'),
    'utf8',
  );
};

export const bomVariantDirRel = (variant: string): string => `bom/variants/${assertValidBomVariant(variant)}`;
export const bomVariantCurrentRel = (variant: string): string => `${bomVariantDirRel(variant)}/current.yaml`;
export const bomVariantVersionRel = (variant: string, revision: string): string =>
  `${bomVariantDirRel(variant)}/versions/${assertValidBomRevisionId(revision)}.yaml`;
export const bomVariantExportsRel = (variant: string): string => `${bomVariantDirRel(variant)}/exports`;

/** Safe path for a BOM revision file: rejects malformed ids and path escapes. */
export const bomVersionPath = (projectDir: string, variant: string, revision: string): string => {
  const validVariant = assertValidBomVariant(variant);
  const id = assertValidBomRevisionId(revision);
  const dir = resolve(projectDir, 'bom/variants', validVariant, 'versions');
  const path = resolve(dir, `${id}.yaml`);
  if (!path.startsWith(`${dir}${sep}`)) {
    throw new Error(`BOM revision path escapes bom variants: ${String(revision)}`);
  }
  return path;
};

export const bomCurrentPath = (projectDir: string, variant: string): string => {
  const validVariant = assertValidBomVariant(variant);
  return join(resolve(projectDir), 'bom/variants', validVariant, 'current.yaml');
};

const parseVersionFile = (path: string, ref: string): BomVersion => {
  let parsed: unknown;
  try {
    parsed = parseYaml(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${ref}: YAML parse error: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed)) throw new Error(`${ref}: YAML root must be an object`);
  if (!isNonEmptyString(parsed.revision)) throw new Error(`${ref}: missing string field revision`);
  if (!Array.isArray(parsed.items)) throw new Error(`${ref}: missing items list`);
  const items: BomItem[] = parsed.items.map((raw, index) => {
    if (!isRecord(raw)) throw new Error(`${ref}: item #${index + 1} must be an object`);
    if (!isNonEmptyString(raw.ref)) throw new Error(`${ref}: item #${index + 1} missing string ref`);
    return raw as BomItem;
  });
  return { ...parsed, revision: parsed.revision, items };
};

type BomRevisionLocation = { variant: string; abs: string; rel: string };

/** Locate a revision across variants (explicit variant first, then unique search). */
export const locateBomRevision = (
  projectDir: string,
  revision: string,
  variant?: string | null,
): BomRevisionLocation | null => {
  const root = resolve(projectDir);
  const id = assertValidBomRevisionId(revision);
  if (typeof variant === 'string' && variant.trim()) {
    const valid = assertValidBomVariant(variant.trim());
    const abs = join(root, bomVariantVersionRel(valid, id));
    return existsSync(abs) ? { variant: valid, abs, rel: bomVariantVersionRel(valid, id) } : null;
  }
  for (const candidate of listBomVariantIds(root)) {
    const abs = join(root, bomVariantVersionRel(candidate, id));
    if (existsSync(abs)) return { variant: candidate, abs, rel: bomVariantVersionRel(candidate, id) };
  }
  return null;
};

const readLegacyYaml = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

/** Metadata variant declared in a legacy BOM pointer/version, if any. */
const legacyDeclaredVariant = (root: string): string | null => {
  const current = readLegacyYaml(join(root, 'bom/current.yaml'));
  if (current && isNonEmptyString(current.variant) && isValidBomVariant(current.variant.trim())) {
    return current.variant.trim();
  }
  const dir = join(root, 'bom/versions');
  if (!existsSync(dir)) return null;
  for (const file of readdirSync(dir)
    .filter((name) => /\.ya?ml$/i.test(name))
    .sort()) {
    const raw = readLegacyYaml(join(dir, file));
    if (raw && isNonEmptyString(raw.variant) && isValidBomVariant(raw.variant.trim())) {
      return raw.variant.trim();
    }
  }
  return null;
};

const writeVariantVersionFile = (
  dest: string,
  variant: string,
  raw: Record<string, unknown>,
  header?: string,
): void => {
  const final: Record<string, unknown> = {};
  if (raw.revision !== undefined) final.revision = raw.revision;
  final.variant = isNonEmptyString(raw.variant) ? raw.variant.trim() : variant;
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'revision' || key === 'variant') continue;
    final[key] = value;
  }
  writeFileSync(dest, `${header ?? ''}${stringifyYaml(final)}`, 'utf8');
};

/**
 * Move a legacy project-level BOM store (`bom/current.yaml`, `bom/versions/*`, `bom/exports/*`)
 * into the variant-scoped store `bom/variants/<variant>/`. Idempotent and non-destructive on
 * conflicts (throws before overwriting).
 */
export const migrateLegacyBom = (projectDir: string, options: { variant?: string } = {}): BomMigrationResult => {
  const root = ensureProjectRoot(projectDir);
  const legacyCurrentPath = join(root, 'bom/current.yaml');
  const legacyVersionsDir = join(root, 'bom/versions');
  const legacyExportsDir = join(root, 'bom/exports');
  const legacyCurrentExists = existsSync(legacyCurrentPath);
  const legacyVersionFiles = existsSync(legacyVersionsDir)
    ? readdirSync(legacyVersionsDir)
        .filter((name) => /^[^._].*\.ya?ml$/i.test(name))
        .sort()
    : [];
  const legacyExportFiles = existsSync(legacyExportsDir)
    ? readdirSync(legacyExportsDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
        .map((entry) => entry.name)
        .sort()
    : [];
  if (!legacyCurrentExists && legacyVersionFiles.length === 0 && legacyExportFiles.length === 0) {
    const cleaned: string[] = [];
    for (const legacyDir of [legacyVersionsDir, legacyExportsDir]) {
      if (!existsSync(legacyDir)) continue;
      try {
        const remaining = readdirSync(legacyDir);
        if (remaining.every((name) => name === '.gitkeep')) {
          for (const name of remaining) rmSync(join(legacyDir, name), { force: true });
          rmdirSync(legacyDir);
          cleaned.push(legacyDir.endsWith('exports') ? 'bom/exports' : 'bom/versions');
        }
      } catch {
        /* ignore */
      }
    }
    return { migrated: cleaned.length > 0, variant: null, revisions: [], movedFiles: cleaned };
  }

  const legacyCurrent = readLegacyYaml(legacyCurrentPath);
  const hasRealData =
    (legacyCurrent !== null && isNonEmptyString(legacyCurrent.revision)) ||
    legacyVersionFiles.length > 0 ||
    legacyExportFiles.length > 0;
  if (!hasRealData) {
    // Template placeholder pointer (`revision: null`): drop it without creating a variant store.
    rmSync(legacyCurrentPath, { force: true });
    for (const legacyDir of [legacyVersionsDir, legacyExportsDir]) {
      if (!existsSync(legacyDir)) continue;
      try {
        const remaining = readdirSync(legacyDir);
        if (remaining.every((name) => name === '.gitkeep')) {
          for (const name of remaining) rmSync(join(legacyDir, name), { force: true });
          rmdirSync(legacyDir);
        }
      } catch {
        /* ignore */
      }
    }
    return { migrated: true, variant: null, revisions: [], movedFiles: ['bom/current.yaml'] };
  }

  const variant =
    options.variant !== undefined
      ? assertValidBomVariant(options.variant)
      : (legacyDeclaredVariant(root) ?? resolveBomVariant(root));
  assertValidBomVariant(variant);
  if (listProjectVariantIds(root).length === 0) ensureVariantCircuit(root, variant);
  const variantDirAbs = join(root, 'bom/variants', variant);
  const versionsDirAbs = join(variantDirAbs, 'versions');
  const exportsDirAbs = join(variantDirAbs, 'exports');
  mkdirSync(versionsDirAbs, { recursive: true });

  const revisions: string[] = [];
  const movedFiles: string[] = [];
  // Preflight conflicts before moving anything.
  for (const file of legacyVersionFiles) {
    const id = file.replace(/\.ya?ml$/i, '');
    if (existsSync(join(versionsDirAbs, `${id}.yaml`))) {
      throw new Error(
        `BOM migration conflict: destination already exists: bom/variants/${variant}/versions/${id}.yaml`,
      );
    }
  }
  for (const file of legacyExportFiles) {
    if (existsSync(join(exportsDirAbs, file))) {
      throw new Error(`BOM migration conflict: destination already exists: bom/variants/${variant}/exports/${file}`);
    }
  }

  for (const file of legacyVersionFiles) {
    const source = join(legacyVersionsDir, file);
    const id = file.replace(/\.ya?ml$/i, '');
    const dest = join(versionsDirAbs, `${id}.yaml`);
    const raw = readLegacyYaml(source);
    if (raw === null) {
      renameSync(source, dest);
    } else {
      writeVariantVersionFile(dest, variant, raw, '# Migrated from legacy bom/versions\n');
      rmSync(source, { force: true });
    }
    revisions.push(id);
    movedFiles.push(`bom/versions/${file}`);
  }
  if (legacyCurrentExists) {
    const destCurrent = join(variantDirAbs, 'current.yaml');
    const base: Record<string, unknown> = legacyCurrent ? { ...legacyCurrent } : {};
    delete base.variant;
    const current: Record<string, unknown> = {
      variant,
      revision: base.revision ?? null,
      reason: base.reason ?? 'not initialized',
      since: base.since ?? null,
      ...base,
    };
    delete current.variant;
    const ordered: Record<string, unknown> = {
      variant,
      revision: current.revision,
      reason: current.reason,
      since: current.since,
      ...Object.fromEntries(Object.entries(current).filter(([key]) => !['revision', 'reason', 'since'].includes(key))),
    };
    writeFileSync(destCurrent, stringifyYaml(ordered), 'utf8');
    rmSync(legacyCurrentPath, { force: true });
    movedFiles.push('bom/current.yaml');
  }
  if (legacyExportFiles.length > 0) {
    mkdirSync(exportsDirAbs, { recursive: true });
    for (const file of legacyExportFiles) {
      const source = join(legacyExportsDir, file);
      const dest = join(exportsDirAbs, file);
      renameSync(source, dest);
      movedFiles.push(`bom/exports/${file}`);
    }
  }
  // Remove emptied legacy directories (including leftover .gitkeep placeholders).
  for (const legacyDir of [legacyVersionsDir, legacyExportsDir]) {
    if (!existsSync(legacyDir)) continue;
    try {
      const remaining = readdirSync(legacyDir);
      if (remaining.every((name) => name === '.gitkeep')) {
        for (const name of remaining) rmSync(join(legacyDir, name), { force: true });
      }
      rmdirSync(legacyDir);
    } catch {
      /* not empty or cannot remove */
    }
  }

  // Stamp migrated orders with their variant (legacy order indexes have none).
  const ordersDir = join(root, 'orders');
  if (existsSync(ordersDir)) {
    for (const entry of readdirSync(ordersDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const indexPath = join(ordersDir, entry.name, 'index.yaml');
      const index = readLegacyYaml(indexPath);
      if (index === null || isNonEmptyString(index.variant)) continue;
      const revision = isNonEmptyString(index.bom_revision) ? index.bom_revision.trim() : '';
      if (!revision || !existsSync(join(versionsDirAbs, `${revision}.yaml`))) continue;
      const ordered: Record<string, unknown> = {};
      let inserted = false;
      for (const [key, value] of Object.entries(index)) {
        ordered[key] = value;
        if (key === 'bom_revision' && !inserted) {
          ordered.variant = variant;
          inserted = true;
        }
      }
      if (!inserted) ordered.variant = variant;
      writeFileSync(indexPath, stringifyYaml(ordered), 'utf8');
      movedFiles.push(`orders/${entry.name}/index.yaml`);
    }
  }
  return { migrated: true, variant, revisions, movedFiles };
};

export const ensureBomMigrated = (projectDir: string, options: { variant?: string } = {}): BomMigrationResult =>
  migrateLegacyBom(projectDir, options);

export const readBomVersion = (projectDir: string, revision: string, variant?: string | null): BomVersion => {
  const root = ensureProjectRoot(projectDir);
  migrateLegacyBom(root, variant ? { variant } : {});
  const id = assertValidBomRevisionId(revision);
  const location = locateBomRevision(root, id, variant);
  if (location === null) {
    const target = variant ? `${assertValidBomVariant(variant)}` : 'any variant';
    throw new Error(`BOM revision file not found: ${id}.yaml (${target})`);
  }
  const version = parseVersionFile(location.abs, location.rel);
  return { ...version, variant: isNonEmptyString(version.variant) ? version.variant.trim() : location.variant };
};

const readVariantCurrent = (root: string, variant: string): Record<string, unknown> | null => {
  const current = readLegacyYaml(bomCurrentPath(root, variant));
  return current;
};

const nextRevisionId = (root: string, variant: string): string => {
  const date = new Date().toISOString().slice(0, 10);
  const dir = join(root, 'bom/variants', variant, 'versions');
  const existing = existsSync(dir)
    ? new Set(
        readdirSync(dir)
          .filter((name) => name.endsWith('.yaml'))
          .map((name) => name.slice(0, -5)),
      )
    : new Set<string>();
  for (let i = 0; i < 26; i++) {
    const candidate = `${date}-${String.fromCharCode(97 + i)}`;
    if (!existing.has(candidate)) return candidate;
  }
  throw new Error(`No free BOM suffix for ${date}; pass --id <revision>`);
};

/** Create a new BOM revision (variant-scoped) copied from current/--from, update the variant current pointer, never overwrite source. */
export const createBomRevision = (projectDir: string, options: BomRevisionOptions): BomRevisionResult => {
  const root = ensureProjectRoot(projectDir);
  if (!isNonEmptyString(options.reason)) throw new Error('A non-empty --reason is required for a BOM revision');
  migrateLegacyBom(root, options.variant ? { variant: options.variant } : {});
  const variant = resolveBomVariant(root, options.variant);
  if (listProjectVariantIds(root).length === 0) ensureVariantCircuit(root, variant);
  else if (options.variant !== undefined && !listProjectVariantIds(root).includes(variant)) {
    throw new Error(`Variant not found: circuits/${variant}.yaml`);
  }
  const currentPath = bomCurrentPath(root, variant);
  let fromId: string | null = options.from ?? null;
  if (fromId === null && existsSync(currentPath)) {
    const currentRaw = readVariantCurrent(root, variant);
    if (currentRaw && isNonEmptyString(currentRaw.revision)) fromId = currentRaw.revision;
  }
  const source: Record<string, unknown> & { items: BomItem[] } =
    fromId !== null ? readBomVersion(root, fromId, variant) : { items: [] };
  const revision = options.revision ?? nextRevisionId(root, variant);
  assertValidBomRevisionId(revision);
  const versionPath = bomVersionPath(root, variant, revision);
  if (existsSync(versionPath)) {
    throw new Error(`BOM revision already exists: bom/variants/${variant}/versions/${revision}.yaml`);
  }
  if (fromId !== null && revision === fromId) {
    throw new Error('New BOM revision id must differ from its source revision');
  }

  const since = options.since ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const ordered: Record<string, unknown> = {
    revision,
    variant,
    reason: options.reason,
    since,
    ...(source.source !== undefined ? { source: source.source } : {}),
    ...(fromId !== null ? { previous_revision: fromId } : {}),
    ...(source.status !== undefined ? { status: source.status } : {}),
    ...(source.links !== undefined ? { links: source.links } : {}),
    items: source.items,
  };
  for (const [key, value] of Object.entries(source)) {
    if (!(key in ordered) && key !== 'variant') ordered[key] = value;
  }
  mkdirSync(join(root, 'bom/variants', variant, 'versions'), { recursive: true });
  writeFileSync(
    versionPath,
    `# Created by hwb bom new-revision${fromId !== null ? ` from ${fromId}` : ' (initial revision)'}\n${stringifyYaml(ordered)}`,
    'utf8',
  );
  writeFileSync(currentPath, stringifyYaml({ variant, revision, reason: options.reason, since }), 'utf8');
  return {
    variant,
    revision,
    from: fromId,
    versionPath: bomVariantVersionRel(variant, revision),
    currentPath: bomVariantCurrentRel(variant),
  };
};

const stableValue = (value: unknown): string => JSON.stringify(value ?? null);

const describeItem = (item: Record<string, unknown>): string => {
  const parts: string[] = [];
  if (isNonEmptyString(item.mpn)) parts.push(item.mpn);
  if (item.qty !== undefined) parts.push(`qty ${String(item.qty)}`);
  if (isNonEmptyString(item.description)) parts.push(item.description);
  return parts.length > 0 ? parts.join(' — ') : '(no mpn/qty/description)';
};

/** Compare two BOM revisions by item ref and field values. */
export const diffBomRevisions = (projectDir: string, from: string, to: string): BomDiff => {
  const root = ensureProjectRoot(projectDir);
  const a = readBomVersion(root, from);
  const b = readBomVersion(root, to);
  const aByRef = new Map<string, BomItem>();
  for (const item of a.items) {
    if (aByRef.has(item.ref)) throw new Error(`Duplicate ref ${item.ref} in BOM revision ${from}`);
    aByRef.set(item.ref, item);
  }
  const bByRef = new Map<string, BomItem>();
  for (const item of b.items) {
    if (bByRef.has(item.ref)) throw new Error(`Duplicate ref ${item.ref} in BOM revision ${to}`);
    bByRef.set(item.ref, item);
  }
  const refs = [...new Set([...aByRef.keys(), ...bByRef.keys()])].sort((x, y) => x.localeCompare(y));
  const entries: BomDiffEntry[] = [];
  for (const ref of refs) {
    const before = aByRef.get(ref);
    const after = bByRef.get(ref);
    if (before === undefined && after !== undefined) {
      entries.push({ ref, status: 'added', item: after });
      continue;
    }
    if (before !== undefined && after === undefined) {
      entries.push({ ref, status: 'removed', before });
      continue;
    }
    if (before === undefined || after === undefined) continue;
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    const changes: BomChange[] = [];
    for (const field of fields) {
      if (field === 'ref') continue;
      if (stableValue(before[field]) !== stableValue(after[field])) {
        changes.push({ field, from: before[field], to: after[field] });
      }
    }
    if (changes.length > 0) entries.push({ ref, status: 'changed', changes, before, after });
  }
  return {
    from,
    to,
    ...(isNonEmptyString(a.reason) ? { fromReason: a.reason } : {}),
    ...(isNonEmptyString(b.reason) ? { toReason: b.reason } : {}),
    entries,
  };
};

/** Human/agent readable BOM diff. */
export const formatBomDiff = (diff: BomDiff): string => {
  const lines: string[] = [`BOM diff ${diff.from} → ${diff.to}`];
  if (diff.fromReason !== undefined || diff.toReason !== undefined) {
    lines.push(`reason: ${diff.fromReason ?? '—'} → ${diff.toReason ?? '—'}`);
  }
  if (diff.entries.length === 0) {
    lines.push('No item changes.');
    return lines.join('\n');
  }
  for (const entry of diff.entries) {
    if (entry.status === 'added') {
      lines.push(`+ ${entry.ref}: ${describeItem(entry.item ?? {})}`);
    } else if (entry.status === 'removed') {
      lines.push(`- ${entry.ref}: ${describeItem(entry.before ?? {})}`);
    } else {
      const changes = (entry.changes ?? [])
        .map((change) => `${change.field}: ${stableValue(change.from)} → ${stableValue(change.to)}`)
        .join('; ');
      lines.push(`~ ${entry.ref}: ${changes}`);
    }
  }
  return lines.join('\n');
};

/** Deeper checks across all BOM revision files (variant-scoped + any legacy leftovers). */
export const validateBomRevisions = (projectDir: string, options: { buildMedium?: string | null } = {}): Finding[] => {
  const findings: Finding[] = [];
  const root = resolve(projectDir);
  const legacyBuildMedium = options.buildMedium !== undefined ? options.buildMedium : readBuildMedium(root);
  const projectDefaults = readProjectBuildDefaults(root);
  const effectiveByVariant = new Map<
    string | null,
    { buildMedium: string | null; assembly: ReturnType<typeof resolveVariantBuildConfig>['assembly'] }
  >();
  const effectiveFor = (variant: string | null) => {
    if (options.buildMedium !== undefined) {
      return { buildMedium: legacyBuildMedium, assembly: null };
    }
    const cached = effectiveByVariant.get(variant);
    if (cached) return cached;
    const effective = variant
      ? resolveVariantBuildConfig(root, variant)
      : {
          buildMedium: projectDefaults.buildMedium,
          assembly: projectDefaults.assembly,
        };
    const value = { buildMedium: effective.buildMedium, assembly: effective.assembly };
    effectiveByVariant.set(variant, value);
    return value;
  };
  const targets: Array<{ abs: string; rel: string; variant: string | null; expectedId: string }> = [];
  const legacyDir = join(root, 'bom/versions');
  if (existsSync(legacyDir)) {
    for (const file of readdirSync(legacyDir)
      .filter((name) => name.endsWith('.yaml') && !name.startsWith('_'))
      .sort()) {
      targets.push({
        abs: join(legacyDir, file),
        rel: `bom/versions/${file}`,
        variant: null,
        expectedId: file.slice(0, -5),
      });
    }
  }
  const variantsDir = join(root, 'bom/variants');
  if (existsSync(variantsDir)) {
    for (const entry of readdirSync(variantsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      if (!isValidBomVariant(entry.name)) {
        findings.push({
          code: 'BOM_VARIANT_ID',
          severity: 'error',
          ref: `bom/variants/${entry.name}`,
          message: 'BOM variant folder must be a simple variant id (letters, digits, . _ -)',
          expected: 'variant id matching circuits/<variant>.yaml',
          actual: entry.name,
          next_action: 'Rename the folder to match its circuit variant id',
        });
        continue;
      }
      const versionsDir = join(variantsDir, entry.name, 'versions');
      if (!existsSync(versionsDir)) continue;
      for (const file of readdirSync(versionsDir)
        .filter((name) => name.endsWith('.yaml') && !name.startsWith('_'))
        .sort()) {
        targets.push({
          abs: join(versionsDir, file),
          rel: `bom/variants/${entry.name}/versions/${file}`,
          variant: entry.name,
          expectedId: file.slice(0, -5),
        });
      }
    }
  }
  for (const target of targets) {
    const { rel: ref, expectedId, abs, variant } = target;
    const effective = effectiveFor(variant);
    if (!isValidBomRevisionId(expectedId)) {
      findings.push({
        code: 'BOM_REVISION_ID',
        severity: 'error',
        ref,
        message: 'BOM version filename must look like YYYY-MM-DD-<suffix>.yaml',
        expected: 'YYYY-MM-DD-<suffix>',
        actual: expectedId,
        next_action: 'Rename the revision file to a valid revision id and update its revision field',
      });
    }
    let raw: unknown;
    try {
      raw = parseYaml(readFileSync(abs, 'utf8'));
    } catch (error) {
      findings.push({
        code: 'BOM_VERSION_PARSE',
        severity: 'error',
        ref,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (!isRecord(raw)) {
      findings.push({
        code: 'BOM_VERSION_INVALID',
        severity: 'error',
        ref,
        message: 'BOM version YAML root must be an object',
      });
      continue;
    }
    if (!isNonEmptyString(raw.revision)) {
      findings.push({
        code: 'BOM_REVISION_FIELD',
        severity: 'error',
        ref,
        message: 'BOM version requires non-empty string `revision`',
      });
    } else if (raw.revision !== expectedId) {
      findings.push({
        code: 'BOM_REVISION_MISMATCH',
        severity: 'error',
        ref,
        message: 'revision field must match the file name',
        expected: expectedId,
        actual: raw.revision,
      });
    }
    if (variant !== null && raw.variant !== undefined && raw.variant !== variant) {
      findings.push({
        code: 'BOM_VARIANT_MISMATCH',
        severity: 'error',
        ref,
        message: 'variant field must match the variant folder',
        expected: variant,
        actual: String(raw.variant),
        next_action: 'Fix the variant field or move the revision under the right bom/variants/<variant>/ folder',
      });
    }
    if (!isNonEmptyString(raw.reason)) {
      findings.push({
        code: 'BOM_VERSION_FIELD',
        severity: 'error',
        ref,
        message: 'BOM version requires non-empty string `reason`',
      });
    }
    if (!Array.isArray(raw.items)) {
      findings.push({
        code: 'BOM_VERSION_FIELD',
        severity: 'error',
        ref,
        message: 'BOM version requires an `items` list',
      });
      continue;
    }
    const seen = new Set<string>();
    raw.items.forEach((item, index) => {
      const itemRef = `${ref}#items[${index}]`;
      if (!isRecord(item)) {
        findings.push({
          code: 'BOM_ITEM_INVALID',
          severity: 'error',
          ref: itemRef,
          message: 'BOM item must be a mapping/object',
        });
        return;
      }
      if (!isNonEmptyString(item.ref)) {
        findings.push({
          code: 'BOM_ITEM_FIELD',
          severity: 'error',
          ref: itemRef,
          message: 'BOM item requires non-empty string `ref`',
        });
      } else if (seen.has(item.ref)) {
        findings.push({
          code: 'BOM_DUPLICATE_REF',
          severity: 'error',
          ref,
          message: `Duplicate BOM item ref: ${item.ref}`,
        });
      } else {
        seen.add(item.ref);
      }
      if (!isNonEmptyString(item.mpn)) {
        findings.push({
          code: 'BOM_ITEM_FIELD',
          severity: 'error',
          ref: itemRef,
          message: 'BOM item requires non-empty string `mpn`',
        });
      }
      if (item.qty !== undefined && (typeof item.qty !== 'number' || !Number.isFinite(item.qty) || item.qty <= 0)) {
        findings.push({
          code: 'BOM_ITEM_QTY',
          severity: 'error',
          ref: itemRef,
          message: 'BOM item `qty` must be a positive number when present',
          actual: String(item.qty),
        });
      }
      validateBomItemExtras(item, itemRef, findings, {
        buildMedium: effective.buildMedium,
        assembly: effective.assembly,
        variant,
      });
    });
  }
  return findings;
};

const sha256Hex = (text: string | Uint8Array): string => createHash('sha256').update(text).digest('hex');

const csvCell = (value: unknown): string => {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

const normalizeIso = (value?: string): string => {
  const raw = value ?? new Date().toISOString();
  return raw.replace(/\.\d+Z$/, 'Z');
};

const fileStampOf = (iso: string): string => iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

const readProjectName = (root: string): string => {
  try {
    const parsed: unknown = parseYaml(readFileSync(join(root, 'hwb.yaml'), 'utf8'));
    if (isRecord(parsed) && isNonEmptyString(parsed.name)) return parsed.name;
  } catch {
    /* fall back to dir name */
  }
  return basename(root);
};

const currentRevisionOf = (root: string, variant: string): string | null => {
  const parsed = readVariantCurrent(root, variant);
  return parsed && isNonEmptyString(parsed.revision) ? parsed.revision.trim() : null;
};

const assertPositiveInteger = (field: string, value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value) || value <= 0) {
    throw new Error(`JLC export ${field} must be a positive integer (got: ${String(value)})`);
  }
  return value;
};

const assertPositiveNumber = (field: string, value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`JLC export ${field} must be a positive finite number (got: ${String(value)})`);
  }
  return value;
};

/** Export an immutable vendor CSV from a BOM revision (DigiKey normalized proof format or JLC PCB fab-only CSV). */
export const exportBom = (projectDir: string, options: BomExportOptions): BomExportResult => {
  const root = ensureProjectRoot(projectDir);
  const vendor = options.vendor.trim().toLowerCase();
  if (vendor !== 'digikey' && vendor !== 'jlcpcb') {
    throw new Error(`Unsupported BOM export vendor: ${options.vendor} (use digikey or jlcpcb)`);
  }
  migrateLegacyBom(root, options.variant ? { variant: options.variant } : {});
  let variant = resolveBomVariant(root, options.variant);
  if (!options.variant && options.revision && isNonEmptyString(options.revision)) {
    const loc = locateBomRevision(root, options.revision.trim(), null);
    if (loc !== null) variant = loc.variant;
  }
  const revision = options.revision ?? currentRevisionOf(root, variant);
  if (!isNonEmptyString(revision)) {
    throw new Error(
      `No BOM revision selected for variant ${variant}; pass --revision <rev> or create one with hwb bom new-revision`,
    );
  }
  assertValidBomRevisionId(revision);
  if (vendor === 'jlcpcb') {
    assertPositiveInteger('quantity', options.quantity ?? 1);
    assertPositiveInteger('layers', options.layers ?? 2);
    assertPositiveNumber('thicknessMm', options.thicknessMm ?? 1.6);
    assertPositiveNumber('copperOz', options.copperOz ?? 1);
  }
  const version = readBomVersion(root, revision, variant);
  const now = normalizeIso(options.now);
  const stamp = fileStampOf(now);
  const exportsRel = bomVariantExportsRel(variant);
  let relPath: string;
  let content: string;
  let rows: number;
  if (vendor === 'digikey') {
    relPath = `${exportsRel}/digikey-${revision}-${stamp}.csv`;
    const lines = ['ref,mpn,quantity,description,package'];
    for (const item of version.items) {
      lines.push(
        [
          csvCell(item.ref),
          csvCell(item.mpn),
          csvCell(item.qty ?? 1),
          csvCell(item.description ?? ''),
          csvCell(item.footprint ?? ''),
        ].join(','),
      );
    }
    rows = version.items.length;
    content = `${lines.join('\n')}\n`;
  } else {
    relPath = `${exportsRel}/jlcpcb-pcb-fab-only-${revision}-${stamp}.csv`;
    const board = options.board ?? readProjectName(root);
    const header = 'board,revision,quantity,layers,thickness_mm,copper_oz,color,surface,smt_assembly';
    const row = [
      csvCell(board),
      csvCell(revision),
      csvCell(options.quantity ?? 1),
      csvCell(options.layers ?? 2),
      csvCell(options.thicknessMm ?? 1.6),
      csvCell(options.copperOz ?? 1),
      csvCell(options.color ?? 'green'),
      csvCell(options.surface ?? 'HASL'),
      options.smtAssembly ? 'on' : 'off',
    ].join(',');
    rows = 1;
    content = `${header}\n${row}\n`;
  }
  const abs = join(root, relPath);
  if (existsSync(abs)) {
    throw new Error(`BOM export already exists (immutable): ${relPath}`);
  }
  mkdirSync(join(root, exportsRel), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return {
    vendor,
    variant,
    revision,
    artifact: relPath,
    sha256: sha256Hex(content),
    rows,
    format: vendor === 'digikey' ? 'ref,mpn,quantity,description,package' : 'jlcpcb-pcb-fab-only',
  };
};

export const parseCsvRows = (text: string, delimiter = ','): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((value) => value.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value.trim().length > 0)) rows.push(row);
  }
  return rows;
};

const headerKey = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

const pickField = (record: Record<string, unknown>, aliases: string[]): unknown => {
  const normalized = new Map<string, unknown>();
  for (const [key, value] of Object.entries(record)) normalized.set(headerKey(key), value);
  for (const alias of aliases) {
    const key = headerKey(alias);
    if (normalized.has(key)) return normalized.get(key);
  }
  return undefined;
};

const asTrimmedString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

/** Refs from one variant netlist (`circuits/<variant>.yaml`), or null when absent/unparseable. */
const collectCircuitRefs = (root: string, variant?: string | null): Set<string> | null => {
  const refs = new Set<string>();
  if (typeof variant === 'string' && variant.trim()) {
    const rel = variant.trim();
    const candidates = [join(root, 'circuits', `${rel}.yaml`), join(root, 'circuits', `${rel}.yml`)];
    const file = candidates.find((candidate) => existsSync(candidate));
    if (file === undefined) return null;
    try {
      const parsed: unknown = parseYaml(readFileSync(file, 'utf8'));
      if (!isRecord(parsed) || !isRecord(parsed.parts)) return null;
      for (const ref of Object.keys(parsed.parts)) refs.add(ref);
      return refs;
    } catch {
      return null;
    }
  }
  const circuitsDir = join(root, 'circuits');
  if (!existsSync(circuitsDir)) return null;
  let sawParts = false;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!/\.ya?ml$/i.test(entry.name) || /^library\.ya?ml$/i.test(entry.name)) continue;
      try {
        const parsed: unknown = parseYaml(readFileSync(abs, 'utf8'));
        if (!isRecord(parsed) || !isRecord(parsed.parts)) continue;
        sawParts = true;
        for (const ref of Object.keys(parsed.parts)) refs.add(ref);
      } catch {
        /* circuit YAML validity is checked elsewhere */
      }
    }
  };
  walk(circuitsDir);
  return sawParts ? refs : null;
};

type SupplierRow = { row: Record<string, unknown>; rowNo: number };

const collectJsonRows = (list: unknown[], warnings: BomImportWarning[]): SupplierRow[] => {
  const rawRows: SupplierRow[] = [];
  list.forEach((entry, index) => {
    const rowNo = index + 1;
    if (!isRecord(entry)) {
      warnings.push({
        code: 'BOM_IMPORT_ROW_INVALID',
        severity: 'warning',
        row: rowNo,
        message: 'JSON row is not an object; skipped',
      });
      return;
    }
    rawRows.push({ row: entry, rowNo });
  });
  return rawRows;
};

const readSupplierRows = (filePath: string): { rawRows: SupplierRow[]; warnings: BomImportWarning[] } => {
  const text = readFileSync(filePath, 'utf8');
  const trimmed = text.trimStart();
  const warnings: BomImportWarning[] = [];
  if (filePath.toLowerCase().endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      throw new Error(`SBOM JSON parse error: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (Array.isArray(parsed)) return { rawRows: collectJsonRows(parsed, warnings), warnings };
    if (isRecord(parsed) && Array.isArray(parsed.items)) {
      return { rawRows: collectJsonRows(parsed.items, warnings), warnings };
    }
    throw new Error('SBOM JSON must be an array of items or an object with an items list');
  }
  const rows = parseCsvRows(text);
  if (rows.length === 0) throw new Error('SBOM CSV is empty');
  const header = rows[0]!.map(headerKey);
  const find = (aliases: string[]): number => header.findIndex((key) => aliases.map(headerKey).includes(key));
  const refIdx = find(['ref', 'designator', 'reference', 'customer reference']);
  const mpnIdx = find([
    'mpn',
    'manufacturer part',
    'manufacturer_part_number',
    'manufacturer part number',
    'part number',
  ]);
  if (refIdx < 0 || mpnIdx < 0) {
    throw new Error('SBOM CSV requires a ref/designator column and an mpn/manufacturer part column');
  }
  const qtyIdx = find(['quantity', 'qty', 'count']);
  const descIdx = find(['description', 'desc', 'comment']);
  const pkgIdx = find(['package', 'footprint', 'supplier footprint']);
  const rawRows: SupplierRow[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i]!;
    const record: Record<string, unknown> = {};
    if (refIdx >= 0) record.ref = cells[refIdx] ?? '';
    if (mpnIdx >= 0) record.mpn = cells[mpnIdx] ?? '';
    if (qtyIdx >= 0) record.quantity = cells[qtyIdx] ?? '';
    if (descIdx >= 0) record.description = cells[descIdx] ?? '';
    if (pkgIdx >= 0) record.package = cells[pkgIdx] ?? '';
    rawRows.push({ row: record, rowNo: i + 1 });
  }
  return { rawRows, warnings };
};

/** Normalize a supplier BOM/SBOM CSV or JSON into a new BOM revision with `source: import` and mapping warnings. */
export const importBom = (projectDir: string, options: BomImportOptions): BomImportResult => {
  const root = ensureProjectRoot(projectDir);
  if (!isNonEmptyString(options.reason)) throw new Error('A non-empty --reason is required for BOM import');
  migrateLegacyBom(root, options.variant ? { variant: options.variant } : {});
  const variant = resolveBomVariant(root, options.variant);
  if (listProjectVariantIds(root).length === 0) ensureVariantCircuit(root, variant);
  else if (options.variant !== undefined && !listProjectVariantIds(root).includes(variant)) {
    throw new Error(`Variant not found: circuits/${variant}.yaml`);
  }
  const sourcePath = resolve(options.file);
  if (!existsSync(sourcePath)) throw new Error(`SBOM file not found: ${options.file}`);
  const sourceBytes = readFileSync(sourcePath);
  const { rawRows, warnings } = readSupplierRows(sourcePath);
  const items: BomItem[] = [];
  const seen = new Set<string>();
  rawRows.forEach(({ row, rowNo }) => {
    const ref = asTrimmedString(pickField(row, ['ref', 'designator', 'reference', 'customer reference']));
    const mpn = asTrimmedString(
      pickField(row, [
        'mpn',
        'manufacturer part',
        'manufacturer_part_number',
        'manufacturer part number',
        'part number',
      ]),
    );
    if (!ref || !mpn) {
      warnings.push({
        code: 'BOM_IMPORT_ROW_INVALID',
        severity: 'warning',
        row: rowNo,
        message: 'Row is missing ref or mpn; skipped',
      });
      return;
    }
    if (seen.has(ref)) {
      warnings.push({
        code: 'BOM_IMPORT_DUPLICATE_REF',
        severity: 'warning',
        row: rowNo,
        ref,
        message: `Duplicate ref ${ref}; first row kept`,
      });
      return;
    }
    seen.add(ref);
    const qtyRaw = asTrimmedString(pickField(row, ['quantity', 'qty', 'count']));
    let qty = 1;
    if (qtyRaw !== '') {
      const parsedQty = Number(qtyRaw);
      if (Number.isFinite(parsedQty) && parsedQty > 0) qty = parsedQty;
      else {
        warnings.push({
          code: 'BOM_IMPORT_QTY_DEFAULT',
          severity: 'warning',
          row: rowNo,
          ref,
          message: `Invalid quantity "${qtyRaw}"; defaulted to 1`,
        });
      }
    }
    const description = asTrimmedString(pickField(row, ['description', 'desc', 'comment']));
    const footprint = asTrimmedString(pickField(row, ['package', 'footprint', 'supplier footprint']));
    items.push({
      ref,
      mpn,
      qty,
      ...(description !== '' ? { description } : {}),
      ...(footprint !== '' ? { footprint } : {}),
    });
  });
  if (items.length === 0) throw new Error('BOM import produced no valid items');
  const circuitRefs = collectCircuitRefs(root, variant);
  if (circuitRefs !== null) {
    for (const item of items) {
      if (!circuitRefs.has(item.ref)) {
        warnings.push({
          code: 'BOM_IMPORT_UNKNOWN_REF',
          severity: 'warning',
          ref: item.ref,
          message: `Imported ref ${item.ref} is not present in circuits/${variant}.yaml parts`,
        });
      }
    }
    for (const ref of circuitRefs) {
      if (!seen.has(ref)) {
        warnings.push({
          code: 'BOM_IMPORT_CIRCUIT_REF_MISSING',
          severity: 'warning',
          ref,
          message: `Circuit ref ${ref} from ${variant} is missing from the imported BOM`,
        });
      }
    }
  }
  const sourceSha256 = sha256Hex(sourceBytes);
  const source = `file://${sourcePath}`;
  if (options.dryRun) {
    return {
      variant,
      revision: null,
      versionPath: null,
      currentPath: null,
      items,
      warnings,
      source,
      sourceSha256,
      dryRun: true,
    };
  }
  const revision = options.revision ?? nextRevisionId(root, variant);
  assertValidBomRevisionId(revision);
  const versionPath = bomVersionPath(root, variant, revision);
  if (existsSync(versionPath)) {
    throw new Error(`BOM revision already exists: bom/variants/${variant}/versions/${revision}.yaml`);
  }
  const since = options.since ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const previous = currentRevisionOf(root, variant);
  const ordered: Record<string, unknown> = {
    revision,
    variant,
    reason: options.reason,
    since,
    source: 'import',
    ...(previous !== null ? { previous_revision: previous } : {}),
    import_meta: {
      file: basename(sourcePath),
      sha256: sourceSha256,
      warnings: warnings.length,
    },
    items,
  };
  mkdirSync(join(root, 'bom/variants', variant, 'versions'), { recursive: true });
  writeFileSync(
    versionPath,
    `# Created by hwb bom import from ${basename(sourcePath)}\n${stringifyYaml(ordered)}`,
    'utf8',
  );
  const currentPath = bomCurrentPath(root, variant);
  writeFileSync(currentPath, stringifyYaml({ variant, revision, reason: options.reason, since }), 'utf8');
  return {
    variant,
    revision,
    versionPath: bomVariantVersionRel(variant, revision),
    currentPath: bomVariantCurrentRel(variant),
    items,
    warnings,
    source,
    sourceSha256,
    dryRun: false,
  };
};
