import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

export type OrderAttachOptions = {
  files: string[];
  vendor: string;
  bomRevision: string;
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

export type OrderAttachResult = {
  orderId: string;
  orderDir: string;
  indexPath: string;
  files: OrderAttachedFile[];
  mappingStatus: string;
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

const roleForFile = (fileName: string): string => {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return /invoice|receipt/.test(lower) ? 'invoice' : 'pdf';
  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) return 'vendor-csv';
  if (lower.endsWith('.json')) return 'vendor-json';
  return 'file';
};

const readOrderIndexIfExists = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

/** Attach order blobs under orders/<order-id>/ and write a traceable index.yaml (BOM revision + refs). */
export const attachOrder = (projectDir: string, options: OrderAttachOptions): OrderAttachResult => {
  const root = ensureProjectRoot(projectDir);
  if (!isNonEmptyString(options.vendor)) throw new Error('A non-empty --vendor is required for order attach');
  if (!isNonEmptyString(options.bomRevision)) {
    throw new Error('A non-empty --bom-revision is required for order attach');
  }
  if (!existsSync(join(root, `bom/versions/${options.bomRevision}.yaml`))) {
    throw new Error(`BOM revision file not found: bom/versions/${options.bomRevision}.yaml`);
  }
  if (options.files.length === 0) throw new Error('At least one order file is required');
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
  const sources = options.files.map((file) => resolve(file));
  for (const source of sources) {
    if (!existsSync(source)) throw new Error(`Order file not found: ${source}`);
  }
  mkdirSync(orderDirAbs, { recursive: true });
  const attached: OrderAttachedFile[] = [];
  const seenNames = new Set<string>();
  for (const source of sources) {
    const name = basename(source);
    if (seenNames.has(name)) throw new Error(`Duplicate order file name: ${name}`);
    seenNames.add(name);
    const dest = join(orderDirAbs, name);
    if (resolve(dest) !== source) copyFileSync(source, dest);
    attached.push({ path: `${orderDirRel}/${name}`, role: roleForFile(name), in_git: false });
  }
  const existing = readOrderIndexIfExists(indexAbs);
  const index: Record<string, unknown> = {
    order_id: orderId,
    vendor: options.vendor,
    kind: options.kind ?? 'parts',
    placed,
    bom_revision: options.bomRevision,
    ...(existing ?? {}),
    files: [...(Array.isArray(existing?.files) ? existing.files : []), ...attached],
    lines: Array.isArray(existing?.lines) ? existing.lines : [],
    mapping: {
      status: 'needs-human-check',
      note:
        options.note ??
        'Order attached; map vendor lines to BOM refs and confirm mapping before treating as PROOF evidence.',
    },
  };
  writeFileSync(indexAbs, stringifyYaml(index), 'utf8');
  return {
    orderId,
    orderDir: orderDirRel,
    indexPath: indexRel,
    files: attached,
    mappingStatus: 'needs-human-check',
  };
};
