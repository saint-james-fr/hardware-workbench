import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  createBomRevision,
  diffBomRevisions,
  exportBom,
  formatBomDiff,
  importBom,
  isValidBomRevisionId,
  validateBomRevisions,
} from '../src/harness/bom';
import { makeTempProject, validateProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const seedProject = (name: string): string => {
  const project = track(makeTempProject({ name }));
  mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
  writeFileSync(
    join(project, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'),
    [
      'revision: 2026-12-18-a',
      'reason: "initial proof BOM"',
      'since: "2026-12-18T00:00:00Z"',
      'items:',
      '  - { ref: U1, mpn: TL072CP, qty: 1, description: "op-amp", footprint: DIP-8 }',
      '  - { ref: R1, mpn: RES-1K, qty: 1, description: "1k resistor", footprint: axial }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(project, 'bom/variants/prototype-v1/current.yaml'),
    'revision: 2026-12-18-a\nreason: "initial proof BOM"\nsince: "2026-12-18T00:00:00Z"\n',
  );
  return project;
};

describe('hwb bom slice', () => {
  it('creates a new revision from current without touching the source, then validates cleanly', () => {
    const project = seedProject('bom-new');
    const source = join(project, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml');
    const sourceBefore = readFileSync(source, 'utf8');
    const result = createBomRevision(project, {
      reason: 'swap op-amp',
      revision: '2026-12-18-b',
      since: '2026-12-18T03:00:00Z',
    });
    expect(result).toEqual({
      variant: 'prototype-v1',
      revision: '2026-12-18-b',
      from: '2026-12-18-a',
      versionPath: 'bom/variants/prototype-v1/versions/2026-12-18-b.yaml',
      currentPath: 'bom/variants/prototype-v1/current.yaml',
    });
    expect(readFileSync(source, 'utf8')).toBe(sourceBefore);
    const version = parseYaml(
      readFileSync(join(project, 'bom/variants/prototype-v1/versions/2026-12-18-b.yaml'), 'utf8'),
    );
    expect(version.revision).toBe('2026-12-18-b');
    expect(version.variant).toBe('prototype-v1');
    expect(version.reason).toBe('swap op-amp');
    expect(version.since).toBe('2026-12-18T03:00:00Z');
    expect(version.previous_revision).toBe('2026-12-18-a');
    expect(version.items).toHaveLength(2);
    const current = parseYaml(readFileSync(join(project, 'bom/variants/prototype-v1/current.yaml'), 'utf8'));
    expect(current).toMatchObject({
      variant: 'prototype-v1',
      revision: '2026-12-18-b',
      reason: 'swap op-amp',
    });
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('creates the first revision on a fresh project with empty items and validates cleanly', () => {
    const project = track(makeTempProject({ name: 'bom-first' }));
    const initial = createBomRevision(project, {
      reason: 'initial BOM',
      revision: '2026-12-18-a',
      since: '2026-12-18T00:00:00Z',
    });
    expect(initial).toEqual({
      variant: 'prototype-v1',
      revision: '2026-12-18-a',
      from: null,
      versionPath: 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml',
      currentPath: 'bom/variants/prototype-v1/current.yaml',
    });
    const version = parseYaml(
      readFileSync(join(project, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'), 'utf8'),
    );
    expect(version).toMatchObject({
      revision: '2026-12-18-a',
      variant: 'prototype-v1',
      reason: 'initial BOM',
      since: '2026-12-18T00:00:00Z',
      items: [],
    });
    expect(version.previous_revision).toBeUndefined();
    expect(existsSync(join(project, 'circuits/prototype-v1.yaml'))).toBe(true);
    expect(parseYaml(readFileSync(join(project, 'bom/variants/prototype-v1/current.yaml'), 'utf8'))).toMatchObject({
      variant: 'prototype-v1',
      revision: '2026-12-18-a',
      reason: 'initial BOM',
    });
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(validateProject(project).findings.some((f) => f.code === 'BOM_NOT_INITIALIZED')).toBe(false);

    // A fresh project without any BOM pointer still creates its first revision.
    const fresh = track(makeTempProject({ name: 'bom-first-missing-current' }));
    const auto = createBomRevision(fresh, { reason: 'first auto revision' });
    expect(auto.from).toBeNull();
    expect(auto.revision).toMatch(/^\d{4}-\d{2}-\d{2}-a$/);
    expect(
      parseYaml(readFileSync(join(fresh, `bom/variants/prototype-v1/versions/${auto.revision}.yaml`), 'utf8')).items,
    ).toEqual([]);
    expect(validateProject(fresh).findings.filter((f) => f.severity === 'error')).toEqual([]);

    // Subsequent revisions copy from current as before.
    const second = createBomRevision(project, { reason: 'second', revision: '2026-12-18-b' });
    expect(second.from).toBe('2026-12-18-a');
    expect(
      parseYaml(readFileSync(join(project, 'bom/variants/prototype-v1/versions/2026-12-18-b.yaml'), 'utf8'))
        .previous_revision,
    ).toBe('2026-12-18-a');
  });

  it('auto-generates a date-prefixed next suffix and rejects duplicate/missing/unsafe revisions', () => {
    const project = seedProject('bom-auto');
    const auto = createBomRevision(project, { reason: 'auto id' });
    expect(auto.revision).toMatch(/^\d{4}-\d{2}-\d{2}-[a-z]$/);
    expect(existsSync(join(project, `bom/variants/prototype-v1/versions/${auto.revision}.yaml`))).toBe(true);
    expect(() => createBomRevision(project, { reason: 'again', revision: auto.revision })).toThrow(/already exists/);
    expect(() => createBomRevision(project, { reason: 'x', revision: '../bad' })).toThrow(/YYYY-MM-DD/);
    expect(() => createBomRevision(project, { reason: 'x', from: '2099-01-01-a' })).toThrow(/not found/);
    expect(() => createBomRevision(project, { reason: '   ' })).toThrow(/reason/);
  });

  it('diffs revisions by ref and formats added/removed/changed items', () => {
    const project = seedProject('bom-diff');
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-18-b.yaml'),
      [
        'revision: 2026-12-18-b',
        'reason: "rev b changes"',
        'since: "2026-12-18T03:00:00Z"',
        'items:',
        '  - { ref: U1, mpn: OPA2134PA, qty: 1, description: "low-noise op-amp", footprint: DIP-8 }',
        '  - { ref: C1, mpn: FILM-1N, qty: 1, description: "1n film", footprint: THT }',
        '',
      ].join('\n'),
    );
    const diff = diffBomRevisions(project, '2026-12-18-a', '2026-12-18-b');
    expect(diff.entries.map((e) => `${e.status}:${e.ref}`)).toEqual(['added:C1', 'removed:R1', 'changed:U1']);
    const changed = diff.entries.find((e) => e.ref === 'U1')!;
    expect(changed.changes?.map((c) => c.field)).toEqual(['description', 'mpn']);
    const text = formatBomDiff(diff);
    expect(text).toContain('+ C1: FILM-1N');
    expect(text).toContain('- R1: RES-1K');
    expect(text).toContain('~ U1: description:');
    expect(formatBomDiff(diffBomRevisions(project, '2026-12-18-a', '2026-12-18-a'))).toContain('No item changes.');
    expect(() => diffBomRevisions(project, '2026-12-18-a', '2099-01-01-a')).toThrow(/not found/);
  });

  it('compares the revisions of the variant that was asked for', () => {
    const project = seedProject('bom-diff-variant');
    for (const [variant, mpn] of [
      ['main', 'MAIN'],
      ['lite', 'LITE'],
    ]) {
      mkdirSync(join(project, `bom/variants/${variant}/versions`), { recursive: true });
      for (const id of ['2026-12-20-a', '2026-12-20-b']) {
        writeFileSync(
          join(project, `bom/variants/${variant}/versions/${id}.yaml`),
          `revision: ${id}\nreason: ${variant}\nitems:\n  - { ref: U1, mpn: ${mpn}-${id.slice(-1)} }\n`,
        );
      }
    }
    const main = diffBomRevisions(project, '2026-12-20-a', '2026-12-20-b', 'main');
    expect(main).toMatchObject({ variant: 'main', toReason: 'main', entries: [{ changes: [{ to: 'MAIN-b' }] }] });
    expect(formatBomDiff(main)).toContain('(main)');
    expect(() => diffBomRevisions(project, '2026-12-20-a', '2026-12-20-b')).toThrow(/lite, main\); pass --variant/);
    expect(() => diffBomRevisions(project, '2026-12-20-a', '2026-12-20-b', 'prototype-v1')).toThrow(/not found/);
  });

  it('validates revision filename, duplicate refs, and item fields', () => {
    const project = seedProject('bom-validate');
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-18-z.yaml'),
      [
        'revision: wrong-id',
        'reason: "bad rev"',
        'items:',
        '  - { ref: U1, mpn: TL072CP, qty: 1 }',
        '  - { ref: U1, mpn: TL072CP, qty: 1 }',
        '  - { ref: R1, qty: -2 }',
        '',
      ].join('\n'),
    );
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'BOM_REVISION_MISMATCH')).toBe(true);
    expect(findings.some((f) => f.code === 'BOM_DUPLICATE_REF')).toBe(true);
    expect(findings.some((f) => f.code === 'BOM_ITEM_FIELD')).toBe(true);
    expect(findings.some((f) => f.code === 'BOM_ITEM_QTY')).toBe(true);

    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(join(project, 'bom/variants/prototype-v1/versions/2026-12-18-y.yaml'), '- not-an-object\n');
    expect(validateProject(project).findings.some((f) => f.code === 'BOM_VERSION_INVALID')).toBe(true);
  });

  it('rejects malformed/traversal revision ids on every path and keeps valid ids working', () => {
    const project = seedProject('bom-revision-ids');
    expect(isValidBomRevisionId('2026-12-18-a')).toBe(true);
    expect(isValidBomRevisionId('2026-12-18-a2')).toBe(true);
    expect(isValidBomRevisionId('../2026-12-18-a')).toBe(false);
    expect(isValidBomRevisionId('2026-12-18-a/../../x')).toBe(false);
    expect(isValidBomRevisionId('2026-12-18-a\\..\\x')).toBe(false);
    expect(isValidBomRevisionId('not-a-revision')).toBe(false);
    // A valid-looking file outside versions/ must never be reached by a traversal id.
    writeFileSync(
      join(project, 'bom/outside.yaml'),
      'revision: outside\nreason: "sentinel"\nsince: "2026-12-18T00:00:00Z"\nitems: []\n',
    );
    const supplier = join(project, 'supplier.csv');
    writeFileSync(supplier, 'ref,mpn,quantity\nU1,TL072CP,1\n');
    const badIds = ['../outside', '2026-12-18-a/../../outside', 'not-a-revision', '2026-12-18-A'];
    for (const bad of badIds) {
      expect(() => exportBom(project, { vendor: 'digikey', revision: bad })).toThrow(/YYYY-MM-DD/);
      expect(() => diffBomRevisions(project, bad, '2026-12-18-a')).toThrow(/YYYY-MM-DD/);
      expect(() => diffBomRevisions(project, '2026-12-18-a', bad)).toThrow(/YYYY-MM-DD/);
      expect(() => createBomRevision(project, { reason: 'x', from: bad, revision: '2026-12-18-b' })).toThrow(
        /YYYY-MM-DD/,
      );
      expect(() => importBom(project, { file: supplier, reason: 'x', revision: bad })).toThrow(/YYYY-MM-DD/);
    }
    expect(existsSync(join(project, 'bom/outside.yaml'))).toBe(true);
    expect(existsSync(join(project, 'bom/variants/prototype-v1/versions/2026-12-18-b.yaml'))).toBe(false);
    const exportsDir = join(project, 'bom/variants/prototype-v1/exports');
    expect(existsSync(exportsDir) ? readdirSync(exportsDir).filter((name) => name.endsWith('.csv')) : []).toEqual([]);
  });

  it('validates every version file and filename shape even when current is null or missing', () => {
    const project = seedProject('bom-validate-all');
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/not-a-revision.yaml'),
      'revision: not-a-revision\nreason: "bad filename"\nsince: "2026-12-18T00:00:00Z"\nitems: []\n',
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-18-b.yaml'),
      [
        'revision: 2026-12-18-b',
        'reason: "duplicate refs"',
        'since: "2026-12-18T03:00:00Z"',
        'items:',
        '  - { ref: U1, mpn: TL072CP, qty: 1 }',
        '  - { ref: U1, mpn: TL072CP, qty: 1 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'revision: null\nreason: "not initialized"\nsince: null\n',
    );
    let findings = validateBomRevisions(project);
    expect(
      findings.some(
        (finding) =>
          finding.code === 'BOM_REVISION_ID' &&
          finding.ref === 'bom/variants/prototype-v1/versions/not-a-revision.yaml',
      ),
    ).toBe(true);
    expect(
      findings.some(
        (finding) =>
          finding.code === 'BOM_DUPLICATE_REF' &&
          finding.ref === 'bom/variants/prototype-v1/versions/2026-12-18-b.yaml',
      ),
    ).toBe(true);

    rmSync(join(project, 'bom/variants/prototype-v1/current.yaml'));
    findings = validateBomRevisions(project);
    expect(findings.some((finding) => finding.code === 'BOM_REVISION_ID')).toBe(true);
    expect(findings.some((finding) => finding.code === 'BOM_DUPLICATE_REF')).toBe(true);
  });

  it('rejects non-positive/non-finite/non-integer JLC export numeric options before writing', () => {
    const project = seedProject('bom-jlc-numeric');
    const base = { vendor: 'jlcpcb', revision: '2026-12-18-a', now: '2026-12-18T09:00:00Z' };
    const badOptions: Record<string, number>[] = [
      { quantity: 0 },
      { quantity: -1 },
      { quantity: 1.5 },
      { quantity: Number.NaN },
      { quantity: Number.POSITIVE_INFINITY },
      { layers: 0 },
      { layers: 2.5 },
      { layers: Number.NaN },
      { thicknessMm: 0 },
      { thicknessMm: -1.6 },
      { thicknessMm: Number.POSITIVE_INFINITY },
      { thicknessMm: Number.NaN },
      { copperOz: 0 },
      { copperOz: -1 },
      { copperOz: Number.NaN },
      { copperOz: Number.POSITIVE_INFINITY },
    ];
    for (const option of badOptions) {
      expect(() => exportBom(project, { ...base, ...option })).toThrow(/JLC export/);
    }
    const exportsDir = join(project, 'bom/variants/prototype-v1/exports');
    const artifacts = existsSync(exportsDir) ? readdirSync(exportsDir).filter((name) => name.includes('jlcpcb')) : [];
    expect(artifacts).toEqual([]);

    const valid = exportBom(project, { ...base, quantity: 5, layers: 4, thicknessMm: 1.6, copperOz: 2 });
    expect(valid.rows).toBe(1);
    expect(readFileSync(join(project, valid.artifact), 'utf8')).toContain('2026-12-18-a,5,4,1.6,2,green,HASL,off');
  });

  it('numbers JSON import rows from 1 and warns instead of dropping non-object rows', () => {
    const project = seedProject('bom-import-rows');
    const jsonFile = join(project, 'supplier.json');
    writeFileSync(
      jsonFile,
      JSON.stringify([
        { ref: 'U1', mpn: 'TL072CP', quantity: 1 },
        null,
        'not-an-object',
        { ref: 'U1', mpn: 'TL072CP', quantity: 1 },
        { mpn: 'NO-REF', quantity: 1 },
      ]),
    );
    const result = importBom(project, { file: jsonFile, reason: 'json rows', revision: '2026-12-18-b', dryRun: true });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ ref: 'U1', mpn: 'TL072CP', qty: 1 });
    expect(
      result.warnings
        .filter((warning) => warning.code === 'BOM_IMPORT_ROW_INVALID' && /not an object/.test(warning.message))
        .map((warning) => warning.row),
    ).toEqual([2, 3]);
    expect(result.warnings.find((warning) => warning.code === 'BOM_IMPORT_DUPLICATE_REF')?.row).toBe(4);
    expect(
      result.warnings.find(
        (warning) => warning.code === 'BOM_IMPORT_ROW_INVALID' && /missing ref or mpn/.test(warning.message),
      )?.row,
    ).toBe(5);

    const csvFile = join(project, 'supplier.csv');
    writeFileSync(csvFile, 'ref,mpn,quantity\nU1,TL072CP,1\nR2,,1\n');
    const csvResult = importBom(project, {
      file: csvFile,
      reason: 'csv rows',
      revision: '2026-12-18-c',
      dryRun: true,
    });
    expect(csvResult.warnings.find((warning) => warning.code === 'BOM_IMPORT_ROW_INVALID')?.row).toBe(3);

    const objectFile = join(project, 'supplier-object.json');
    writeFileSync(objectFile, JSON.stringify({ items: [null, { ref: 'U1', mpn: 'TL072CP', quantity: 1 }] }));
    const objectResult = importBom(project, {
      file: objectFile,
      reason: 'json items rows',
      revision: '2026-12-18-d',
      dryRun: true,
    });
    expect(objectResult.items).toHaveLength(1);
    expect(objectResult.warnings.find((warning) => warning.code === 'BOM_IMPORT_ROW_INVALID')?.row).toBe(1);
  });
});
