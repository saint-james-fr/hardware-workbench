import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type { Finding } from './project';

export type BomItem = Record<string, unknown> & { ref: string };
export type BomVersion = Record<string, unknown> & { revision: string; items: BomItem[] };

export type BomRevisionOptions = {
  reason: string;
  from?: string;
  revision?: string;
  since?: string;
};

export type BomRevisionResult = {
  revision: string;
  from: string;
  versionPath: string;
  currentPath: string;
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

const REVISION_ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*$/;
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

const versionOf = (projectDir: string, revision: string): string =>
  join(projectDir, 'bom/versions', `${revision}.yaml`);

const readVersion = (projectDir: string, revision: string): BomVersion => {
  const path = versionOf(projectDir, revision);
  if (!existsSync(path)) throw new Error(`BOM revision file not found: bom/versions/${revision}.yaml`);
  return parseVersionFile(path, `bom/versions/${revision}.yaml`);
};

const nextRevisionId = (projectDir: string): string => {
  const date = new Date().toISOString().slice(0, 10);
  const dir = join(projectDir, 'bom/versions');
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

/** Create a new BOM revision copied from current/--from, update bom/current.yaml, never overwrite source. */
export const createBomRevision = (projectDir: string, options: BomRevisionOptions): BomRevisionResult => {
  const root = ensureProjectRoot(projectDir);
  if (!isNonEmptyString(options.reason)) throw new Error('A non-empty --reason is required for a BOM revision');
  const currentPath = join(root, 'bom/current.yaml');
  let fromId = options.from;
  if (fromId === undefined) {
    if (!existsSync(currentPath)) throw new Error('bom/current.yaml is missing; pass --from <revision>');
    const currentRaw: unknown = parseYaml(readFileSync(currentPath, 'utf8'));
    if (!isRecord(currentRaw) || !isNonEmptyString(currentRaw.revision)) {
      throw new Error('bom/current.yaml has no current revision; pass --from <revision>');
    }
    fromId = currentRaw.revision;
  }
  const source = readVersion(root, fromId);
  const revision = options.revision ?? nextRevisionId(root);
  if (!REVISION_ID.test(revision)) {
    throw new Error(`BOM revision id must look like YYYY-MM-DD-<suffix>: ${revision}`);
  }
  const versionPath = versionOf(root, revision);
  if (existsSync(versionPath)) throw new Error(`BOM revision already exists: bom/versions/${revision}.yaml`);
  if (revision === fromId) throw new Error('New BOM revision id must differ from its source revision');

  const since = options.since ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const ordered: Record<string, unknown> = {
    revision,
    reason: options.reason,
    since,
    ...(source.source !== undefined ? { source: source.source } : {}),
    previous_revision: fromId,
    ...(source.status !== undefined ? { status: source.status } : {}),
    ...(source.links !== undefined ? { links: source.links } : {}),
    items: source.items,
  };
  for (const [key, value] of Object.entries(source)) {
    if (!(key in ordered)) ordered[key] = value;
  }
  writeFileSync(versionPath, `# Created by hwb bom new-revision from ${fromId}\n${stringifyYaml(ordered)}`, 'utf8');
  writeFileSync(currentPath, stringifyYaml({ revision, reason: options.reason, since }), 'utf8');
  return {
    revision,
    from: fromId,
    versionPath: `bom/versions/${revision}.yaml`,
    currentPath: 'bom/current.yaml',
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
  const a = readVersion(root, from);
  const b = readVersion(root, to);
  const aByRef = new Map<string, BomItem>();
  for (const item of a.items) {
    if (aByRef.has(item.ref)) throw new Error(`Duplicate ref ${item.ref} in bom/versions/${from}.yaml`);
    aByRef.set(item.ref, item);
  }
  const bByRef = new Map<string, BomItem>();
  for (const item of b.items) {
    if (bByRef.has(item.ref)) throw new Error(`Duplicate ref ${item.ref} in bom/versions/${to}.yaml`);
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

/** Deeper checks across all bom/versions/*.yaml files. */
export const validateBomRevisions = (projectDir: string): Finding[] => {
  const findings: Finding[] = [];
  const root = resolve(projectDir);
  const dir = join(root, 'bom/versions');
  if (!existsSync(dir)) return findings;
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.yaml') && !name.startsWith('_'))
    .sort();
  for (const file of files) {
    const ref = `bom/versions/${file}`;
    const expectedId = file.slice(0, -5);
    let raw: unknown;
    try {
      raw = parseYaml(readFileSync(join(dir, file), 'utf8'));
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
    });
  }
  return findings;
};
