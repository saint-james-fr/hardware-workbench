import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import {
  assertValidBomRevisionId,
  locateBomRevision,
  migrateLegacyBom,
  parseCsvRows,
  readBomVersion,
  resolveBomVariant,
  type BomItem,
  type BomVersion,
} from './bom';

export type OrderAttachOptions = {
  files: string[];
  vendor: string;
  bomRevision: string;
  variant?: string;
  kind?: string;
  orderId?: string;
  placed?: string;
  note?: string;
};

export type OrderAttachedFile = {
  path: string;
  role: string;
  in_git: boolean;
};

export type OrderLine = {
  order_line: number;
  bom_ref: string | null;
  mpn: string;
  qty: number | null;
};

export type OrderUnresolvedLine = {
  order_line: number;
  ref: string | null;
  mpn: string;
  qty: number | null;
  reason: string;
};

export type OrderAttachResult = {
  variant: string;
  orderId: string;
  orderDir: string;
  indexPath: string;
  files: OrderAttachedFile[];
  mappingStatus: string;
  lines: OrderLine[];
  warnings: string[];
};

const ORDER_KINDS = new Set(['parts', 'pcb-fab']);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const ensureProjectRoot = (projectDir: string): string => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) {
    throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  }
  return root;
};

const roleForFile = (fileName: string): string => {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return /invoice|receipt/.test(lower) ? 'invoice' : 'pdf';
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) return 'vendor-csv';
  if (lower.endsWith('.json')) return 'vendor-json';
  return 'file';
};

// Project template .gitignore ignores order PDFs and CSVs as downloadable blobs; other
// attachment types are small metadata/manifests that can be tracked.
const isGitIgnoredOrderBlob = (fileName: string): boolean => {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.pdf') || lower.endsWith('.csv');
};

const asTrimmedString = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';

const headerKey = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

const normalizePartKey = (value: unknown): string => {
  if (typeof value === 'string') return value.trim().toUpperCase();
  if (typeof value === 'number') return String(value).trim().toUpperCase();
  return '';
};

const bomQtyOf = (item: BomItem): number | null => {
  if (item.qty === undefined) return 1;
  return typeof item.qty === 'number' && Number.isFinite(item.qty) && item.qty > 0 ? item.qty : null;
};

const findColumn = (rawHeader: string[], aliases: string[]): number => {
  const normalizedAliases = aliases.map(headerKey);
  return rawHeader.findIndex((cell) => normalizedAliases.includes(headerKey(cell)));
};

const parseOrderQty = (raw: string): { qty: number | null; reason: string | null } => {
  const trimmed = raw.trim();
  if (trimmed === '') return { qty: null, reason: 'Missing quantity' };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { qty: null, reason: `Invalid quantity "${trimmed}"` };
  }
  return { qty: parsed, reason: null };
};

const parseVendorOrderLines = (
  text: string,
  delimiter: string,
  fileName: string,
  version: BomVersion,
  revision: string,
): { lines: OrderLine[]; unresolved: OrderUnresolvedLine[]; warnings: string[] } | null => {
  const rows = parseCsvRows(text, delimiter);
  if (rows.length === 0) return null;
  const rawHeader = rows[0]!;
  const refIdx = findColumn(rawHeader, ['ref', 'designator', 'reference', 'customer reference']);
  const mpnIdx = findColumn(rawHeader, [
    'mpn',
    'manufacturer part',
    'manufacturer_part_number',
    'manufacturer part number',
    'part number',
  ]);
  if (refIdx < 0 && mpnIdx < 0) return null;
  const qtyIdx = findColumn(rawHeader, ['quantity', 'qty', 'count']);
  const lineIdx = findColumn(rawHeader, ['line', 'line no', 'line number', 'order line', 'item', 'index', '#']);
  const warnings: string[] = [];
  if (rows.length <= 1) {
    warnings.push(`Vendor CSV ${fileName} has a header but no data rows`);
    return { lines: [], unresolved: [], warnings };
  }

  const byRef = new Map<string, BomItem>();
  const byMpn = new Map<string, BomItem[]>();
  for (const item of version.items) {
    const refKey = normalizePartKey(item.ref);
    if (refKey) byRef.set(refKey, item);
    const mpnKey = normalizePartKey(item.mpn);
    if (mpnKey) {
      const list = byMpn.get(mpnKey) ?? [];
      list.push(item);
      byMpn.set(mpnKey, list);
    }
  }

  const lines: OrderLine[] = [];
  const unresolved: OrderUnresolvedLine[] = [];
  for (let i = 1; i < rows.length; i++) {
    const cells = rows[i]!;
    const fallbackLineNo = i + 1;
    let orderLineNo = fallbackLineNo;
    if (lineIdx >= 0) {
      const rawLine = asTrimmedString(cells[lineIdx]);
      if (rawLine !== '') {
        const parsedLine = Number(rawLine);
        if (Number.isInteger(parsedLine) && parsedLine > 0) orderLineNo = parsedLine;
        else
          warnings.push(
            `${fileName}: invalid line number "${rawLine}" on row ${fallbackLineNo}; using ${fallbackLineNo}`,
          );
      }
    }
    const refRaw = refIdx >= 0 ? asTrimmedString(cells[refIdx]) : '';
    const mpnRaw = mpnIdx >= 0 ? asTrimmedString(cells[mpnIdx]) : '';
    const qtyRaw = qtyIdx >= 0 ? asTrimmedString(cells[qtyIdx]) : '';
    const qtyParsed = qtyIdx >= 0 ? parseOrderQty(qtyRaw) : { qty: null, reason: 'Order CSV has no quantity column' };
    const qty = qtyParsed.qty;
    const refKey = normalizePartKey(refRaw);
    const mpnKey = normalizePartKey(mpnRaw);

    let candidate: BomItem | null = null;
    let reason: string | null = null;
    if (!refKey && !mpnKey) {
      reason = 'Row is missing both ref and MPN';
    } else if (refKey) {
      const byRefItem = byRef.get(refKey);
      if (!byRefItem) {
        reason = `Ref ${refRaw} is not in BOM ${revision}`;
      } else if (mpnKey && normalizePartKey(byRefItem.mpn) !== mpnKey) {
        reason = `MPN mismatch for ${byRefItem.ref}: order ${mpnRaw} != BOM ${asTrimmedString(byRefItem.mpn)}`;
      } else {
        candidate = byRefItem;
      }
    } else {
      const matches = byMpn.get(mpnKey) ?? [];
      if (matches.length === 0) {
        reason = `MPN ${mpnRaw} is not in BOM ${revision}`;
      } else if (matches.length > 1) {
        reason = `MPN ${mpnRaw} matches multiple BOM refs: ${matches.map((item) => item.ref).join(', ')}`;
      } else {
        candidate = matches[0]!;
      }
    }

    if (candidate !== null && reason === null) {
      if (qtyParsed.reason !== null) {
        reason = qtyParsed.reason;
      } else {
        const bomQty = bomQtyOf(candidate);
        if (bomQty === null) {
          reason = `BOM item ${candidate.ref} has an invalid quantity`;
        } else if (bomQty !== qty) {
          reason = `Quantity mismatch for ${candidate.ref}: order ${String(qty)} != BOM ${String(bomQty)}`;
        }
      }
    }

    if (reason !== null || candidate === null) {
      const finalReason = reason ?? 'Unresolved order line';
      unresolved.push({
        order_line: orderLineNo,
        ref: refRaw !== '' ? refRaw : null,
        mpn: mpnRaw,
        qty,
        reason: finalReason,
      });
      lines.push({ order_line: orderLineNo, bom_ref: null, mpn: mpnRaw, qty });
      continue;
    }
    lines.push({
      order_line: orderLineNo,
      bom_ref: candidate.ref,
      mpn: mpnRaw !== '' ? mpnRaw : asTrimmedString(candidate.mpn),
      qty,
    });
  }
  return { lines, unresolved, warnings };
};

/** Attach order blobs under orders/<order-id>/ and write a traceable index.yaml (BOM revision + refs). */
export const attachOrder = (projectDir: string, options: OrderAttachOptions): OrderAttachResult => {
  const root = ensureProjectRoot(projectDir);
  if (!isNonEmptyString(options.vendor)) throw new Error('A non-empty --vendor is required for order attach');
  if (!isNonEmptyString(options.bomRevision)) {
    throw new Error('A non-empty --bom-revision is required for order attach');
  }
  assertValidBomRevisionId(options.bomRevision);
  migrateLegacyBom(root, options.variant ? { variant: options.variant } : {});
  const resolvedLocation = locateBomRevision(root, options.bomRevision, options.variant ?? null);
  const variant =
    options.variant !== undefined && options.variant.trim()
      ? options.variant.trim()
      : (resolvedLocation?.variant ?? resolveBomVariant(root));
  const bomVersion = readBomVersion(root, options.bomRevision, variant);
  if (options.files.length === 0) throw new Error('At least one order file is required');
  const kind = options.kind ?? 'parts';
  if (!isNonEmptyString(kind) || !ORDER_KINDS.has(kind.trim())) {
    throw new Error(`Unsupported order kind: ${String(kind)} (use parts or pcb-fab)`);
  }
  const normalizedKind = kind.trim();
  const placed = (options.placed ?? new Date().toISOString()).replace(/\.\d{3}Z$/, 'Z');
  if (!/^\d{4}-\d{2}-\d{2}T/.test(placed)) {
    throw new Error(`placed must be an ISO-8601 timestamp: ${placed}`);
  }
  const orderId = options.orderId ?? `${placed.slice(0, 10)}-${options.vendor}`;
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(orderId)) {
    throw new Error(`Order id must be a simple slug (got: ${orderId})`);
  }
  const orderDirRel = `orders/${orderId}`;
  const orderDirAbs = join(root, orderDirRel);
  const indexRel = `${orderDirRel}/index.yaml`;
  const indexAbs = join(root, indexRel);
  if (existsSync(indexAbs)) {
    throw new Error(`Order index already exists: ${indexRel}`);
  }

  // Preflight every attachment before creating the order directory or copying anything.
  const fileEntries = options.files.map((file) => {
    const source = resolve(file);
    if (!existsSync(source)) throw new Error(`Order file not found: ${source}`);
    if (!statSync(source).isFile()) throw new Error(`Order file is not a regular file: ${source}`);
    const name = basename(source);
    if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
      throw new Error(`Invalid order file name: ${name}`);
    }
    return { source, name, role: roleForFile(name), in_git: !isGitIgnoredOrderBlob(name) };
  });
  const seenNames = new Set<string>();
  for (const entry of fileEntries) {
    if (seenNames.has(entry.name)) throw new Error(`Duplicate order file name: ${entry.name}`);
    seenNames.add(entry.name);
  }

  const warnings: string[] = [];
  let parsedLines: OrderLine[] = [];
  let unresolvedLines: OrderUnresolvedLine[] = [];
  let parsedCsvPath: string | null = null;
  const vendorCsvEntries = fileEntries.filter((entry) => entry.role === 'vendor-csv');
  for (const entry of vendorCsvEntries) {
    const delimiter = entry.name.toLowerCase().endsWith('.tsv') ? '\t' : ',';
    const result = parseVendorOrderLines(
      readFileSync(entry.source, 'utf8'),
      delimiter,
      entry.name,
      bomVersion,
      options.bomRevision,
    );
    if (result === null) continue;
    if (parsedCsvPath !== null) {
      warnings.push(
        `Multiple vendor CSV files recognized; mapped lines from ${parsedCsvPath}, ignoring ${orderDirRel}/${entry.name}`,
      );
      continue;
    }
    parsedCsvPath = `${orderDirRel}/${entry.name}`;
    parsedLines = result.lines;
    unresolvedLines = result.unresolved;
    warnings.push(...result.warnings);
  }
  if (vendorCsvEntries.length > 0 && parsedCsvPath === null) {
    warnings.push(
      'No vendor CSV order lines auto-mapped (expected a header with ref/designator and/or MPN plus quantity); left for human mapping.',
    );
  }

  const matched = parsedCsvPath !== null && parsedLines.length > 0 && unresolvedLines.length === 0;
  const mappingStatus = matched ? 'matched' : 'needs-human-check';
  const defaultNote = matched
    ? `All ${parsedLines.length} vendor CSV line(s) matched BOM revision ${options.bomRevision}.`
    : parsedCsvPath !== null
      ? `Order lines need human review against BOM revision ${options.bomRevision}: ${parsedLines.filter((line) => line.bom_ref !== null).length}/${parsedLines.length} line(s) matched, ${unresolvedLines.length} unresolved.`
      : 'Order attached; map vendor lines to BOM refs and confirm mapping before treating as PROOF evidence.';
  const mapping: Record<string, unknown> = {
    status: mappingStatus,
    note: options.note ?? defaultNote,
  };
  if (parsedCsvPath !== null) {
    mapping.source_file = parsedCsvPath;
    mapping.lines_total = parsedLines.length;
    mapping.lines_matched = parsedLines.filter((line) => line.bom_ref !== null).length;
    if (unresolvedLines.length > 0) mapping.unresolved = unresolvedLines;
  }
  if (warnings.length > 0) mapping.warnings = warnings;

  const attached: OrderAttachedFile[] = fileEntries.map((entry) => ({
    path: `${orderDirRel}/${entry.name}`,
    role: entry.role,
    in_git: entry.in_git,
  }));
  const index: Record<string, unknown> = {
    order_id: orderId,
    vendor: options.vendor,
    variant,
    kind: normalizedKind,
    placed,
    bom_revision: options.bomRevision,
    files: attached,
    lines: parsedLines,
    mapping,
  };

  const dirExisted = existsSync(orderDirAbs);
  const copiedPaths: string[] = [];
  try {
    mkdirSync(orderDirAbs, { recursive: true });
    for (const entry of fileEntries) {
      const dest = join(orderDirAbs, entry.name);
      if (resolve(dest) !== entry.source) {
        copyFileSync(entry.source, dest);
        copiedPaths.push(dest);
      }
    }
    writeFileSync(indexAbs, stringifyYaml(index), 'utf8');
  } catch (error) {
    for (const path of copiedPaths) rmSync(path, { force: true });
    rmSync(indexAbs, { force: true });
    if (!dirExisted) rmSync(orderDirAbs, { recursive: true, force: true });
    throw error;
  }

  return {
    variant,
    orderId,
    orderDir: orderDirRel,
    indexPath: indexRel,
    files: attached,
    mappingStatus,
    lines: parsedLines,
    warnings,
  };
};
