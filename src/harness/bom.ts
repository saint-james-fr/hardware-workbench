import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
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

export type BomExportVendor = 'digikey' | 'jlcpcb';

export type BomExportOptions = {
  vendor: string;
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
  file: string;
  reason: string;
  revision?: string;
  since?: string;
  dryRun?: boolean;
};

export type BomImportResult = {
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

/** Safe path for a BOM revision file: rejects malformed ids and path escapes. */
export const bomVersionPath = (projectDir: string, revision: string): string => {
  const id = assertValidBomRevisionId(revision);
  const dir = resolve(projectDir, 'bom/versions');
  const path = resolve(dir, `${id}.yaml`);
  if (!path.startsWith(`${dir}${sep}`)) {
    throw new Error(`BOM revision path escapes bom/versions: ${String(revision)}`);
  }
  return path;
};

const versionOf = (projectDir: string, revision: string): string => bomVersionPath(projectDir, revision);

export const readBomVersion = (projectDir: string, revision: string): BomVersion => {
  const id = assertValidBomRevisionId(revision);
  const path = versionOf(projectDir, id);
  if (!existsSync(path)) throw new Error(`BOM revision file not found: bom/versions/${id}.yaml`);
  return parseVersionFile(path, `bom/versions/${id}.yaml`);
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
  const source = readBomVersion(root, fromId);
  const revision = options.revision ?? nextRevisionId(root);
  assertValidBomRevisionId(revision);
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
  const a = readBomVersion(root, from);
  const b = readBomVersion(root, to);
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

const currentRevisionOf = (root: string): string | null => {
  const currentPath = join(root, 'bom/current.yaml');
  if (!existsSync(currentPath)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(currentPath, 'utf8'));
    return isRecord(parsed) && isNonEmptyString(parsed.revision) ? parsed.revision : null;
  } catch {
    return null;
  }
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
  const revision = options.revision ?? currentRevisionOf(root);
  if (!isNonEmptyString(revision)) {
    throw new Error('No BOM revision selected; pass --revision <rev> or initialize bom/current.yaml');
  }
  if (vendor === 'jlcpcb') {
    assertPositiveInteger('quantity', options.quantity ?? 1);
    assertPositiveInteger('layers', options.layers ?? 2);
    assertPositiveNumber('thicknessMm', options.thicknessMm ?? 1.6);
    assertPositiveNumber('copperOz', options.copperOz ?? 1);
  }
  const version = readBomVersion(root, revision);
  const now = normalizeIso(options.now);
  const stamp = fileStampOf(now);
  let relPath: string;
  let content: string;
  let rows: number;
  if (vendor === 'digikey') {
    relPath = `bom/exports/digikey-${revision}-${stamp}.csv`;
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
    relPath = `bom/exports/jlcpcb-pcb-fab-only-${revision}-${stamp}.csv`;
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
  mkdirSync(join(root, 'bom/exports'), { recursive: true });
  writeFileSync(abs, content, 'utf8');
  return {
    vendor,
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

const collectCircuitRefs = (root: string): Set<string> | null => {
  const circuitsDir = join(root, 'circuits');
  if (!existsSync(circuitsDir)) return null;
  const refs = new Set<string>();
  let sawParts = false;
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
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
  const circuitRefs = collectCircuitRefs(root);
  if (circuitRefs !== null) {
    for (const item of items) {
      if (!circuitRefs.has(item.ref)) {
        warnings.push({
          code: 'BOM_IMPORT_UNKNOWN_REF',
          severity: 'warning',
          ref: item.ref,
          message: `Imported ref ${item.ref} is not present in circuits/**/*.yaml parts`,
        });
      }
    }
    for (const ref of circuitRefs) {
      if (!seen.has(ref)) {
        warnings.push({
          code: 'BOM_IMPORT_CIRCUIT_REF_MISSING',
          severity: 'warning',
          ref,
          message: `Circuit ref ${ref} is missing from the imported BOM`,
        });
      }
    }
  }
  const sourceSha256 = sha256Hex(sourceBytes);
  const source = `file://${sourcePath}`;
  if (options.dryRun) {
    return {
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
  const revision = options.revision ?? nextRevisionId(root);
  assertValidBomRevisionId(revision);
  const versionPath = versionOf(root, revision);
  if (existsSync(versionPath)) throw new Error(`BOM revision already exists: bom/versions/${revision}.yaml`);
  const since = options.since ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const previous = currentRevisionOf(root);
  const ordered: Record<string, unknown> = {
    revision,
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
  mkdirSync(join(root, 'bom/versions'), { recursive: true });
  writeFileSync(
    versionPath,
    `# Created by hwb bom import from ${basename(sourcePath)}\n${stringifyYaml(ordered)}`,
    'utf8',
  );
  const currentPath = join(root, 'bom/current.yaml');
  writeFileSync(currentPath, stringifyYaml({ revision, reason: options.reason, since }), 'utf8');
  return {
    revision,
    versionPath: `bom/versions/${revision}.yaml`,
    currentPath: 'bom/current.yaml',
    items,
    warnings,
    source,
    sourceSha256,
    dryRun: false,
  };
};
