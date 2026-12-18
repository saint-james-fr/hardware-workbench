import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runBredbordAudit } from '../src/harness/audit';
import { createProject, makeTempProject, validateProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const VARIANT = 'prototype-v1';

const makeProject = (
  name: string,
  options: { buildMedium?: 'breadboard' | 'perfboard' | 'pcb' } = {},
): string =>
  track(
    makeTempProject({
      name,
      variantName: VARIANT,
      ...(options.buildMedium !== undefined ? { buildMedium: options.buildMedium } : {}),
    }),
  );

const seedBom = (project: string, itemsYaml: string, revision = '2026-12-18-a'): void => {
  const dir = join(project, `bom/variants/${VARIANT}/versions`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${revision}.yaml`),
    [
      `revision: ${revision}`,
      `variant: ${VARIANT}`,
      'reason: "extras test BOM"',
      'since: "2026-12-18T00:00:00Z"',
      'items:',
      itemsYaml,
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(project, `bom/variants/${VARIANT}/current.yaml`),
    [
      `variant: ${VARIANT}`,
      `revision: ${revision}`,
      'reason: "extras test BOM"',
      'since: "2026-12-18T00:00:00Z"',
      '',
    ].join('\n'),
  );
};

const codesOf = (project: string): string[] => validateProject(project).findings.map((f) => f.code);
const findingsOf = (project: string, prefix: string) =>
  validateProject(project).findings.filter((f) => f.code.startsWith(prefix));

describe('build medium + extra BOM metadata + module records', () => {
  it('scaffolds and validates build_medium, rejects invalid values and manifest edits', () => {
    const project = makeProject('build-medium', { buildMedium: 'perfboard' });
    const result = validateProject(project);
    expect(result.manifest?.build_medium).toBe('perfboard');
    expect(readFileSync(join(project, 'hwb.yaml'), 'utf8')).toContain('build_medium: perfboard');
    expect(result.findings.some((f) => f.code === 'HWB_BUILD_MEDIUM_INVALID')).toBe(false);
    expect(() =>
      createProject(join(project, 'nested'), { name: 'bad-bm', buildMedium: 'toaster' as never }),
    ).toThrow(/buildMedium must be one of/);

    const manifestPath = join(project, 'hwb.yaml');
    writeFileSync(manifestPath, readFileSync(manifestPath, 'utf8').replace('perfboard', 'toaster'));
    const bad = validateProject(project);
    expect(bad.findings.some((f) => f.code === 'HWB_BUILD_MEDIUM_INVALID' && f.severity === 'error')).toBe(true);
    expect(bad.manifest?.build_medium).toBeUndefined();
  });

  it('accepts labeled extra rows and enforces pack math and metadata shapes', () => {
    const project = makeProject('bom-extras', { buildMedium: 'perfboard' });
    seedBom(
      project,
      [
        '  - { ref: U1, mpn: TL072CP, qty: 1, description: "op-amp" }',
        '  - { ref: BOB1, mpn: BOB-13655, qty: 2, kind: breakout, needed_qty: 6, order_qty: 2, pack_size: 4, used_by: [U1], note: "4 boards per pack" }',
        '  - { ref: A1, mpn: SC0917, qty: 1, kind: module, description: "Pico H" }',
        '  - { ref: R1, mpn: RES-1K, qty: 1, included_on: A1, note: "onboard module part" }',
      ].join('\n'),
    );
    expect(findingsOf(project, 'BOM_')).toEqual([]);

    // 1 pack × 4 boards = 4 supplied vs 6 needed → shortage warning.
    seedBom(
      project,
      [
        '  - { ref: U1, mpn: TL072CP, qty: 1, description: "op-amp" }',
        '  - { ref: BOB1, mpn: BOB-13655, qty: 1, order_qty: 1, kind: breakout, needed_qty: 6, pack_size: 4, used_by: U1 }',
      ].join('\n'),
    );
    const short = findingsOf(project, 'BOM_');
    expect(short.some((f) => f.code === 'BOM_PACK_QTY_SHORT' && f.severity === 'warning')).toBe(true);
    expect(short.some((f) => f.code === 'BOM_ITEM_USED_BY')).toBe(false);

    // Invalid metadata shapes.
    seedBom(
      project,
      [
        '  - { ref: X1, mpn: X1, qty: 1, kind: widget, needed_qty: 0, order_qty: 2, pack_size: -1, used_by: [], included_on: 5, note: 7 }',
        '  - { ref: X2, mpn: X2, order_qty: 1 }',
      ].join('\n'),
    );
    const codes = codesOf(project);
    for (const expected of [
      'BOM_ITEM_KIND',
      'BOM_ITEM_NEEDED_QTY',
      'BOM_ITEM_ORDER_QTY',
      'BOM_ITEM_ORDER_QTY_MISMATCH',
      'BOM_ITEM_PACK_SIZE',
      'BOM_ITEM_USED_BY',
      'BOM_ITEM_INCLUDED_ON',
      'BOM_ITEM_NOTE',
    ]) {
      expect(codes, expected).toContain(expected);
    }
  });

  it('warns when a breakout BOM row is used on a pcb build medium', () => {
    const pcb = makeProject('bom-pcb', { buildMedium: 'pcb' });
    seedBom(pcb, '  - { ref: BOB1, mpn: BOB-13655, qty: 1, kind: breakout, needed_qty: 1 }');
    const finding = findingsOf(pcb, 'BOM_').find((f) => f.code === 'BOM_BREAKOUT_ON_PCB');
    expect(finding?.severity).toBe('warning');

    const perf = makeProject('bom-perf', { buildMedium: 'perfboard' });
    seedBom(perf, '  - { ref: BOB1, mpn: BOB-13655, qty: 1, kind: breakout, needed_qty: 1 }');
    expect(codesOf(perf)).not.toContain('BOM_BREAKOUT_ON_PCB');
  });

  it('validates optional modules/<id>.yaml breakout records', () => {
    const project = makeProject('modules-valid', { buildMedium: 'perfboard' });
    seedBom(project, '  - { ref: BOB1, mpn: BOB-13655, qty: 1, kind: breakout }');
    expect(findingsOf(project, 'MODULE_')).toEqual([]);

    mkdirSync(join(project, 'modules'), { recursive: true });
    mkdirSync(join(project, 'hardware/perfboard'), { recursive: true });
    writeFileSync(join(project, 'hardware/perfboard/composants.md'), '# BOB notes\n');
    writeFileSync(
      join(project, 'modules/bob-13655.yaml'),
      [
        'id: bob-13655',
        'name: SparkFun BOB-13655 SOIC-8 to DIP-8 adapter',
        'mpn: BOB-13655',
        'package: DIP-8',
        'footprint: BOB-13655',
        'bom_ref: BOB1',
        'pads:',
        '  "1": { leg: 1 }',
        '  "2": { leg: 2 }',
        '  "3": { nc: true }',
        'dimensions_mm:',
        '  length: 10.4',
        '  width: 9.8',
        '  pcb_thickness: 1.2',
        'source:',
        '  - type: vendor-schematic',
        '    url: https://example.test/bob-13655.pdf',
        '  - type: project-note',
        '    path: hardware/perfboard/composants.md',
        '',
      ].join('\n'),
    );
    expect(findingsOf(project, 'MODULE_')).toEqual([]);

    writeFileSync(
      join(project, 'modules/broken.yaml'),
      [
        'id: wrong-id',
        'name: Broken record',
        'package: DIP-8',
        'bom_ref: NOPE',
        'pads:',
        '  "1": { leg: 1 }',
        '  "2": { leg: 1 }',
        '  "3": {}',
        'dimensions_mm:',
        '  length: -1',
        '  width: 2',
        'source:',
        '  - type: project-note',
        '    path: hardware/missing.md',
        'lock: locks/missing.yaml',
        '',
      ].join('\n'),
    );
    writeFileSync(join(project, 'modules/nopads.yaml'), 'id: nopads\nname: No pads\npackage: DIP-8\n');
    const moduleFindings = findingsOf(project, 'MODULE_');
    const moduleCodes = moduleFindings.map((f) => f.code);
    for (const expected of [
      'MODULE_ID_MISMATCH',
      'MODULE_BOM_REF_MISSING',
      'MODULE_PAD_DUPLICATE_LEG',
      'MODULE_PAD_INVALID',
      'MODULE_DIMENSIONS_INVALID',
      'MODULE_SOURCE_FILE_MISSING',
      'MODULE_LOCK_MISSING',
      'MODULE_PADS_MISSING',
      'MODULE_SOURCE_MISSING',
    ]) {
      expect(moduleCodes, expected).toContain(expected);
    }
    expect(moduleFindings.find((f) => f.code === 'MODULE_PAD_DUPLICATE_LEG')?.severity).toBe('warning');
    expect(moduleFindings.find((f) => f.code === 'MODULE_SOURCE_MISSING')?.severity).toBe('warning');
  });

  it('audit reports labeled BOM-only extras separately and surfaces build medium', () => {
    const project = makeProject('audit-extras', { buildMedium: 'perfboard' });
    writeFileSync(
      join(project, `circuits/${VARIANT}.yaml`),
      [
        'name: extras circuit',
        'parts:',
        '  U1: { type: dip, part: NE555 }',
        'nets:',
        '  GND: [U1.1]',
        'unconnected: [U1.2, U1.3, U1.4, U1.5, U1.6, U1.7, U1.8]',
        '',
      ].join('\n'),
    );
    seedBom(
      project,
      [
        '  - { ref: U1, mpn: NE555, qty: 1, description: "timer" }',
        '  - { ref: BOB1, mpn: BOB-13655, qty: 1, pack_size: 4, needed_qty: 2, kind: breakout, used_by: [U1] }',
        '  - { ref: BRD1, mpn: "1606", qty: 1, kind: board, needed_qty: 1 }',
        '  - { ref: X9, mpn: EXTRA, qty: 1, description: "unlabeled extra" }',
      ].join('\n'),
    );
    const audit = runBredbordAudit(project, { now: '2026-12-18T10:00:00Z', write: false });
    const byCode = (code: string) => audit.report.findings.filter((f) => f.code === code);
    expect(byCode('BUILD_MEDIUM')[0]?.actual).toContain('perfboard');
    const labeled = byCode('BOM_EXTRA_LABELED')[0];
    expect(labeled?.severity).toBe('info');
    expect(labeled?.ref.split(',')).toEqual(['BOB1', 'BRD1']);
    expect(labeled?.actual).toContain('BOB1(breakout)');
    expect(labeled?.actual).toContain('BRD1(board)');
    const unlabeled = byCode('BOM_REF_NOT_IN_NETLIST')[0];
    expect(unlabeled?.ref).toBe('X9');
    expect(byCode('BOM_ONLY_NOT_IN_PROOF_NETLIST')[0]?.ref).toBe('X9');
    expect(audit.report.summary.error).toBe(0);

    const unset = makeProject('audit-extras-unset');
    seedBom(unset, '  - { ref: U1, mpn: NE555, qty: 1 }');
    const unsetAudit = runBredbordAudit(unset, { now: '2026-12-18T10:00:00Z', write: false });
    expect(unsetAudit.report.findings.some((f) => f.code === 'BUILD_MEDIUM_UNSET')).toBe(true);
  });
});
