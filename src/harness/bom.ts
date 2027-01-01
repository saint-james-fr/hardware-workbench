import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { isValidVariantName } from '../shared/workspace-settings.js';
import { validateBomItemExtras } from './bom-extras.js';
import { resolveVariantBuildConfig } from './build-config.js';
import type { Finding } from './project';
import { isNonEmptyString, isRecord } from '../shared/guards.js';
import { ensureProjectRoot } from './safe-path.js';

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
  variant?: string;
  from: string;
  to: string;
  fromReason?: string;
  toReason?: string;
  entries: BomDiffEntry[];
};

const BOM_REVISION_ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*$/;
export const isValidBomRevisionId = (value: unknown): value is string =>
  typeof value === 'string' && BOM_REVISION_ID.test(value);
export const assertValidBomRevisionId = (revision: unknown): string => {
  if (!isValidBomRevisionId(revision)) {
    throw new Error(`BOM revision id must look like YYYY-MM-DD-<suffix>: ${String(revision)}`);
  }
  return revision;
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

/** Files of the BOM layout from before variants; nothing reads them any more. */
export const legacyBomFiles = (projectDir: string): string[] => {
  const bomDir = join(resolve(projectDir), 'bom');
  const inDir = (name: string): string[] => {
    const dir = join(bomDir, name);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((file) => !file.startsWith('.'))
      .map((file) => `bom/${name}/${file}`);
  };
  return [
    ...(existsSync(join(bomDir, 'current.yaml')) ? ['bom/current.yaml'] : []),
    ...inDir('versions'),
    ...inDir('exports'),
  ];
};

export const readBomVersion = (projectDir: string, revision: string, variant?: string | null): BomVersion => {
  const root = ensureProjectRoot(projectDir);
  const id = assertValidBomRevisionId(revision);
  const location = locateBomRevision(root, id, variant);
  if (location === null) {
    const target = variant ? `${assertValidBomVariant(variant)}` : 'any variant';
    throw new Error(`BOM revision file not found: ${id}.yaml (${target})`);
  }
  const version = parseVersionFile(location.abs, location.rel);
  return { ...version, variant: isNonEmptyString(version.variant) ? version.variant.trim() : location.variant };
};

const currentRevisionOf = (root: string, variant: string): string | null => {
  try {
    const parsed: unknown = parseYaml(readFileSync(bomCurrentPath(root, variant), 'utf8'));
    return isRecord(parsed) && isNonEmptyString(parsed.revision) ? parsed.revision.trim() : null;
  } catch {
    return null; // missing or unreadable pointer; `hwb validate` reports it
  }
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

/** Write a revision that does not exist yet and point the variant at it. */
const writeBomRevision = (
  root: string,
  variant: string,
  revision: string,
  header: string,
  content: Record<string, unknown>,
): { versionPath: string; currentPath: string } => {
  const path = bomVersionPath(root, variant, revision);
  const versionPath = bomVariantVersionRel(variant, revision);
  if (existsSync(path)) throw new Error(`BOM revision already exists: ${versionPath}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `# ${header}\n${stringifyYaml(content)}`, 'utf8');
  const { reason, since } = content;
  writeFileSync(bomCurrentPath(root, variant), stringifyYaml({ variant, revision, reason, since }), 'utf8');
  return { versionPath, currentPath: bomVariantCurrentRel(variant) };
};

/** Create a new BOM revision (variant-scoped) copied from current/--from, update the variant current pointer, never overwrite source. */
export const createBomRevision = (projectDir: string, options: BomRevisionOptions): BomRevisionResult => {
  const root = ensureProjectRoot(projectDir);
  if (!isNonEmptyString(options.reason)) throw new Error('A non-empty --reason is required for a BOM revision');
  const variant = resolveBomVariant(root, options.variant);
  if (listProjectVariantIds(root).length === 0) ensureVariantCircuit(root, variant);
  else if (options.variant !== undefined && !listProjectVariantIds(root).includes(variant)) {
    throw new Error(`Variant not found: circuits/${variant}.yaml`);
  }
  const fromId = options.from ?? currentRevisionOf(root, variant);
  const source: Record<string, unknown> & { items: BomItem[] } =
    fromId !== null ? readBomVersion(root, fromId, variant) : { items: [] };
  const revision = options.revision ?? nextRevisionId(root, variant);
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
  const header = `Created by hwb bom new-revision${fromId !== null ? ` from ${fromId}` : ' (initial revision)'}`;
  return { variant, revision, from: fromId, ...writeBomRevision(root, variant, revision, header, ordered) };
};

const stableValue = (value: unknown): string => JSON.stringify(value ?? null);

const describeItem = (item: Record<string, unknown>): string => {
  const parts: string[] = [];
  if (isNonEmptyString(item.mpn)) parts.push(item.mpn);
  if (item.qty !== undefined) parts.push(`qty ${String(item.qty)}`);
  if (isNonEmptyString(item.description)) parts.push(item.description);
  return parts.length > 0 ? parts.join(' — ') : '(no mpn/qty/description)';
};

/** Compare two BOM revisions by item ref and field values. Revision ids repeat across variants, so a clash needs one. */
export const diffBomRevisions = (
  projectDir: string,
  from: string,
  to: string,
  requestedVariant?: string | null,
): BomDiff => {
  const root = ensureProjectRoot(projectDir);
  const withBoth = listBomVariantIds(root).filter((id) => [from, to].every((rev) => locateBomRevision(root, rev, id)));
  if (!requestedVariant && withBoth.length > 1) {
    throw new Error(`Revisions ${from} and ${to} exist in several variants (${withBoth.join(', ')}); pass --variant`);
  }
  const variant = requestedVariant || withBoth[0] || null;
  const a = readBomVersion(root, from, variant);
  const b = readBomVersion(root, to, variant);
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
    ...(variant !== null ? { variant } : {}),
    from,
    to,
    ...(isNonEmptyString(a.reason) ? { fromReason: a.reason } : {}),
    ...(isNonEmptyString(b.reason) ? { toReason: b.reason } : {}),
    entries,
  };
};

/** Human/agent readable BOM diff. */
export const formatBomDiff = (diff: BomDiff): string => {
  const lines: string[] = [`BOM diff ${diff.from} → ${diff.to}${diff.variant ? ` (${diff.variant})` : ''}`];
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

/** Deeper checks across all BOM revision files of all variants. */
export const validateBomRevisions = (projectDir: string): Finding[] => {
  const findings: Finding[] = [];
  const root = resolve(projectDir);
  const legacy = legacyBomFiles(root);
  if (legacy.length > 0) {
    findings.push({
      code: 'BOM_LEGACY_LAYOUT',
      severity: 'error',
      ref: legacy[0]!,
      message: 'This BOM is in the old layout without variants; nothing reads it',
      actual: legacy.join(', '),
      next_action: 'Move the files to bom/variants/<variant>/ (current.yaml, versions/, exports/)',
    });
  }
  const targets: Array<{ abs: string; rel: string; variant: string; expectedId: string }> = [];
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
    const effective = resolveVariantBuildConfig(root, variant);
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
    if (raw.variant !== undefined && raw.variant !== variant) {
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
    const board = options.board ?? projectSlug(root);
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

/** Column names of supplier files, most exact first: DigiKey puts its own "Part Number" before the manufacturer's. */
export const SUPPLIER_COLUMNS = {
  ref: ['ref', 'designator', 'reference', 'customer reference'],
  mpn: ['mpn', 'manufacturer part number', 'manufacturer part', 'part number'],
  qty: ['quantity', 'qty', 'count'],
  description: ['description', 'desc', 'comment'],
  footprint: ['package', 'footprint', 'supplier footprint'],
  line: ['line', 'line no', 'line number', 'order line', 'item', 'index', '#'],
} as const;

const headerKey = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

/** Index of the column with the best matching name, or -1. */
export const findColumn = (header: readonly string[], column: keyof typeof SUPPLIER_COLUMNS): number => {
  const keys = header.map(headerKey);
  return SUPPLIER_COLUMNS[column].map((alias) => keys.indexOf(headerKey(alias))).find((index) => index >= 0) ?? -1;
};

const pickField = (record: Record<string, unknown>, column: keyof typeof SUPPLIER_COLUMNS): unknown =>
  Object.values(record)[findColumn(Object.keys(record), column)];

const asTrimmedString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

/** Refs from one variant netlist (`circuits/<variant>.yaml`), or null when absent/unparseable. */
const collectCircuitRefs = (root: string, variant: string): Set<string> | null => {
  const file = [`${variant}.yaml`, `${variant}.yml`].map((name) => join(root, 'circuits', name)).find(existsSync);
  if (file === undefined) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(file, 'utf8'));
    return isRecord(parsed) && isRecord(parsed.parts) ? new Set(Object.keys(parsed.parts)) : null;
  } catch {
    return null;
  }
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
  const header = rows[0]!;
  if (findColumn(header, 'ref') < 0 || findColumn(header, 'mpn') < 0) {
    throw new Error('SBOM CSV requires a ref/designator column and an mpn/manufacturer part column');
  }
  const rawRows = rows.slice(1).map((cells, i) => ({
    // A repeated header keeps its first column.
    row: Object.fromEntries(header.map((name, index) => [name, cells[index] ?? '']).reverse()),
    rowNo: i + 2,
  }));
  return { rawRows, warnings };
};

/** Normalize a supplier BOM/SBOM CSV or JSON into a new BOM revision with `source: import` and mapping warnings. */
export const importBom = (projectDir: string, options: BomImportOptions): BomImportResult => {
  const root = ensureProjectRoot(projectDir);
  if (!isNonEmptyString(options.reason)) throw new Error('A non-empty --reason is required for BOM import');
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
    const ref = asTrimmedString(pickField(row, 'ref'));
    const mpn = asTrimmedString(pickField(row, 'mpn'));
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
    const qtyRaw = asTrimmedString(pickField(row, 'qty'));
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
    const description = asTrimmedString(pickField(row, 'description'));
    const footprint = asTrimmedString(pickField(row, 'footprint'));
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
  return {
    variant,
    revision,
    ...writeBomRevision(root, variant, revision, `Created by hwb bom import from ${basename(sourcePath)}`, ordered),
    items,
    warnings,
    source,
    sourceSha256,
    dryRun: false,
  };
};
