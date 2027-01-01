import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { importBom } from '../src/harness/bom';
import { attachOrder } from '../src/harness/orders';
import { makeTempProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const seedProject = (name: string): string => {
  const project = makeTempProject({ name });
  track(join(project, '..'));
  mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
  writeFileSync(
    join(project, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'),
    [
      'revision: 2026-12-18-a',
      'reason: "initial proof BOM"',
      'since: "2026-12-18T00:00:00Z"',
      'items:',
      '  - { ref: U1, mpn: TL072CP, qty: 1, description: "op-amp", footprint: DIP-8 }',
      '  - { ref: R1, mpn: MFR-25FBF52-1M, qty: 2, description: "1M resistor", footprint: axial }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(project, 'bom/variants/prototype-v1/current.yaml'),
    'revision: 2026-12-18-a\nreason: "initial proof BOM"\nsince: "2026-12-18T00:00:00Z"\n',
  );
  return project;
};

const sourceFile = (project: string, rel: string, content: string): string => {
  const path = join(project, 'sources', rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return path;
};

const base = (files: string[], orderId: string) => ({
  files,
  vendor: 'digikey',
  bomRevision: '2026-12-18-a',
  orderId,
  placed: '2026-12-18T00:32:00Z',
});

describe('order attach hardening', () => {
  it('preflights duplicate basenames and missing files without creating a partial order directory', () => {
    const project = seedProject('order-preflight');
    const first = sourceFile(project, 'a/order.csv', 'ref,mpn,quantity\nU1,TL072CP,1\n');
    const second = sourceFile(project, 'b/order.csv', 'ref,mpn,quantity\nU1,TL072CP,1\n');

    expect(() => attachOrder(project, base([first, second], 'dup-case'))).toThrow(/Duplicate order file name/);
    expect(existsSync(join(project, 'orders/dup-case'))).toBe(false);

    expect(() => attachOrder(project, base([join(project, 'missing.pdf')], 'missing-case'))).toThrow(
      /Order file not found/,
    );
    expect(existsSync(join(project, 'orders/missing-case'))).toBe(false);
  });

  it('validates kind, revision shape, revision existence, and order id paths before writing', () => {
    const project = seedProject('order-validation');
    const pdf = sourceFile(project, 'Invoice-1.pdf', '%PDF-1.4 test\n');
    mkdirSync(join(project, 'bom'), { recursive: true });
    writeFileSync(
      join(project, 'bom/outside.yaml'),
      'revision: 2026-12-18-a\nreason: "sentinel"\nsince: "2026-12-18T00:00:00Z"\nitems: []\n',
    );

    expect(() => attachOrder(project, { ...base([pdf], 'bad-kind'), kind: 'assembly' })).toThrow(
      /Unsupported order kind/,
    );
    expect(existsSync(join(project, 'orders/bad-kind'))).toBe(false);

    for (const badRevision of ['../outside', '2026-12-18-a/../../outside', 'not-a-revision', '2026-12-18-A']) {
      expect(() => attachOrder(project, { ...base([pdf], 'bad-revision'), bomRevision: badRevision })).toThrow(
        /YYYY-MM-DD/,
      );
    }
    expect(existsSync(join(project, 'orders/bad-revision'))).toBe(false);

    expect(() => attachOrder(project, { ...base([pdf], 'missing-revision'), bomRevision: '2099-01-01-a' })).toThrow(
      /BOM revision file not found/,
    );
    expect(existsSync(join(project, 'orders/missing-revision'))).toBe(false);

    expect(() => attachOrder(project, base([pdf], '../escape'))).toThrow(/simple slug/);
    expect(existsSync(join(project, '..', 'escape'))).toBe(false);

    const ok = attachOrder(project, { ...base([pdf], 'pcb-fab-case'), kind: 'pcb-fab' });
    expect(ok.mappingStatus).toBe('needs-human-check');
    expect(parseYaml(readFileSync(join(project, ok.indexPath), 'utf8')).kind).toBe('pcb-fab');
  });

  it('derives in_git from gitignored blob extensions and records roles', () => {
    const project = seedProject('order-in-git');
    const pdf = sourceFile(project, 'Invoice-99.pdf', '%PDF-1.4 test\n');
    const json = sourceFile(project, 'manifest.json', '{"ok":true}\n');
    const csv = sourceFile(project, 'order.csv', 'ref,mpn,quantity\nU1,TL072CP,1\n');

    const result = attachOrder(project, base([pdf, json, csv], 'roles-case'));
    expect(result.files).toEqual([
      { path: 'orders/roles-case/Invoice-99.pdf', role: 'invoice', in_git: false },
      { path: 'orders/roles-case/manifest.json', role: 'vendor-json', in_git: true },
      { path: 'orders/roles-case/order.csv', role: 'vendor-csv', in_git: false },
    ]);
    const index = parseYaml(readFileSync(join(project, result.indexPath), 'utf8'));
    expect(index.files).toEqual(result.files);
  });

  it('auto-maps a vendor CSV to all BOM lines and marks mapping matched', () => {
    const project = seedProject('order-csv-matched');
    const csv = sourceFile(
      project,
      'digikey-order.csv',
      ['Customer Reference,Manufacturer Part Number,Quantity', 'U1,TL072CP,1', ',MFR-25FBF52-1M,2', ''].join('\n'),
    );
    const result = attachOrder(project, base([csv], 'csv-matched'));
    expect(result.mappingStatus).toBe('matched');
    expect(result.warnings).toEqual([]);
    expect(result.lines).toEqual([
      { order_line: 2, bom_ref: 'U1', mpn: 'TL072CP', qty: 1 },
      { order_line: 3, bom_ref: 'R1', mpn: 'MFR-25FBF52-1M', qty: 2 },
    ]);
    const index = parseYaml(readFileSync(join(project, result.indexPath), 'utf8'));
    expect(index.lines).toEqual(result.lines);
    expect(index.mapping).toMatchObject({
      status: 'matched',
      source_file: 'orders/csv-matched/digikey-order.csv',
      lines_total: 2,
      lines_matched: 2,
    });
    expect(index.mapping.unresolved).toBeUndefined();
  });

  it('keeps needs-human-check with explicit unresolved/mismatch reasons', () => {
    const project = seedProject('order-csv-mismatch');
    const csv = sourceFile(
      project,
      'order.csv',
      [
        'ref,mpn,quantity',
        'U1,TL072CP,1',
        'R1,WRONG-MPN,2',
        'U9,TL072CP,1',
        'R1,MFR-25FBF52-1M,5',
        ',NO-SUCH,1',
        '',
      ].join('\n'),
    );
    const result = attachOrder(project, base([csv], 'csv-mismatch'));
    expect(result.mappingStatus).toBe('needs-human-check');
    expect(result.lines).toHaveLength(5);
    expect(result.lines[0]).toEqual({ order_line: 2, bom_ref: 'U1', mpn: 'TL072CP', qty: 1 });
    expect(result.lines.slice(1).every((line) => line.bom_ref === null)).toBe(true);
    const index = parseYaml(readFileSync(join(project, result.indexPath), 'utf8'));
    expect(index.lines).toEqual(result.lines);
    expect(index.mapping).toMatchObject({
      status: 'needs-human-check',
      lines_total: 5,
      lines_matched: 1,
    });
    const unresolved = index.mapping.unresolved as { order_line: number; reason: string }[];
    expect(unresolved.map((entry) => entry.order_line)).toEqual([3, 4, 5, 6]);
    expect(unresolved.find((entry) => entry.order_line === 3)?.reason).toMatch(/MPN mismatch/);
    expect(unresolved.find((entry) => entry.order_line === 4)?.reason).toMatch(/Ref U9 is not in BOM/);
    expect(unresolved.find((entry) => entry.order_line === 5)?.reason).toMatch(/Quantity mismatch/);
    expect(unresolved.find((entry) => entry.order_line === 6)?.reason).toMatch(/MPN NO-SUCH is not in BOM/);
  });

  it('keeps minimal ref/mpn CSV (no quantity column) as needs-human-check', () => {
    const project = seedProject('order-csv-no-qty');
    const csv = sourceFile(project, 'order.csv', 'ref,mpn\nU1,TL072CP\n');
    const result = attachOrder(project, base([csv], 'csv-no-qty'));
    expect(result.mappingStatus).toBe('needs-human-check');
    expect(result.lines).toEqual([{ order_line: 2, bom_ref: null, mpn: 'TL072CP', qty: null }]);
    const index = parseYaml(readFileSync(join(project, result.indexPath), 'utf8'));
    expect(index.mapping.unresolved[0].reason).toMatch(/no quantity column/);
  });

  it('warns and leaves lines empty for an unrecognized vendor CSV header', () => {
    const project = seedProject('order-csv-unrecognized');
    const csv = sourceFile(project, 'order.csv', 'foo,bar\n1,2\n');
    const result = attachOrder(project, base([csv], 'csv-unrecognized'));
    expect(result.mappingStatus).toBe('needs-human-check');
    expect(result.lines).toEqual([]);
    expect(result.warnings.some((warning) => /No vendor CSV order lines auto-mapped/.test(warning))).toBe(true);
    const index = parseYaml(readFileSync(join(project, result.indexPath), 'utf8'));
    expect(index.lines).toEqual([]);
    expect(index.mapping.status).toBe('needs-human-check');
  });

  it('cleans up copied files and index when a copy fails', () => {
    const project = seedProject('order-copy-cleanup');
    const pdf = sourceFile(project, 'Invoice-cleanup.pdf', '%PDF-1.4 test\n');
    const csv = sourceFile(project, 'conflict.csv', 'ref,mpn,quantity\nU1,TL072CP,1\n');
    const orderDir = join(project, 'orders/cleanup-case');
    mkdirSync(join(orderDir, 'conflict.csv'), { recursive: true });

    expect(() => attachOrder(project, base([pdf, csv], 'cleanup-case'))).toThrow();
    expect(existsSync(join(orderDir, 'Invoice-cleanup.pdf'))).toBe(false);
    expect(existsSync(join(orderDir, 'index.yaml'))).toBe(false);
    expect(existsSync(join(orderDir, 'conflict.csv'))).toBe(true);
  });

  it('reads the manufacturer part number, not the "Part Number" of the shop before it', () => {
    const project = seedProject('order-columns');
    const csv = sourceFile(
      project,
      'shop.csv',
      'Part Number,Manufacturer Part Number,Customer Reference,Quantity\n296-1775-5-ND,TL072CP,U1,1\n1.0MXBK-ND,MFR-25FBF52-1M,R1,2\n',
    );
    expect(attachOrder(project, base([csv], 'columns')).mappingStatus).toBe('matched');
    const imported = importBom(project, { file: csv, reason: 'shop', dryRun: true });
    expect(imported.items.map((item) => item.mpn)).toEqual(['TL072CP', 'MFR-25FBF52-1M']);
  });

  it('names parts ordered twice or not at all', () => {
    const project = seedProject('order-gaps');
    const csv = sourceFile(project, 'order.csv', 'ref,mpn,quantity\nU1,TL072CP,1\nU1,TL072CP,1\n');
    expect(attachOrder(project, base([csv], 'gaps')).warnings).toEqual([
      'order.csv: ordered more than once: U1',
      'order.csv: BOM 2026-12-18-a parts not in this order: R1',
    ]);
  });

  it('never overwrites a file that is already in the order folder', () => {
    const project = seedProject('order-overwrite');
    mkdirSync(join(project, 'orders/o1'), { recursive: true });
    writeFileSync(join(project, 'orders/o1/invoice.pdf'), 'OLD');
    const pdf = sourceFile(project, 'invoice.pdf', 'NEW');
    expect(() => attachOrder(project, base([pdf], 'o1'))).toThrow(/already exists: orders\/o1\/invoice\.pdf/);
    expect(readFileSync(join(project, 'orders/o1/invoice.pdf'), 'utf8')).toBe('OLD');
  });
});
