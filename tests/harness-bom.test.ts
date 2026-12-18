import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { createBomRevision, diffBomRevisions, formatBomDiff } from '../src/harness/bom';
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
  writeFileSync(
    join(project, 'bom/versions/2026-12-18-a.yaml'),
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
    join(project, 'bom/current.yaml'),
    'revision: 2026-12-18-a\nreason: "initial proof BOM"\nsince: "2026-12-18T00:00:00Z"\n',
  );
  return project;
};

describe('hwb bom slice', () => {
  it('creates a new revision from current without touching the source, then validates cleanly', () => {
    const project = seedProject('bom-new');
    const sourceBefore = readFileSync(join(project, 'bom/versions/2026-12-18-a.yaml'), 'utf8');
    const result = createBomRevision(project, {
      reason: 'swap op-amp',
      revision: '2026-12-18-b',
      since: '2026-12-18T03:00:00Z',
    });
    expect(result).toEqual({
      revision: '2026-12-18-b',
      from: '2026-12-18-a',
      versionPath: 'bom/versions/2026-12-18-b.yaml',
      currentPath: 'bom/current.yaml',
    });
    expect(readFileSync(join(project, 'bom/versions/2026-12-18-a.yaml'), 'utf8')).toBe(sourceBefore);
    const version = parseYaml(readFileSync(join(project, 'bom/versions/2026-12-18-b.yaml'), 'utf8'));
    expect(version.revision).toBe('2026-12-18-b');
    expect(version.reason).toBe('swap op-amp');
    expect(version.since).toBe('2026-12-18T03:00:00Z');
    expect(version.previous_revision).toBe('2026-12-18-a');
    expect(version.items).toHaveLength(2);
    const current = parseYaml(readFileSync(join(project, 'bom/current.yaml'), 'utf8'));
    expect(current).toMatchObject({ revision: '2026-12-18-b', reason: 'swap op-amp' });
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('auto-generates a date-prefixed next suffix and rejects duplicate/missing/unsafe revisions', () => {
    const project = seedProject('bom-auto');
    const auto = createBomRevision(project, { reason: 'auto id' });
    expect(auto.revision).toMatch(/^\d{4}-\d{2}-\d{2}-[a-z]$/);
    expect(existsSync(join(project, `bom/versions/${auto.revision}.yaml`))).toBe(true);
    expect(() => createBomRevision(project, { reason: 'again', revision: auto.revision })).toThrow(/already exists/);
    expect(() => createBomRevision(project, { reason: 'x', revision: '../bad' })).toThrow(/YYYY-MM-DD/);
    expect(() => createBomRevision(project, { reason: 'x', from: '2099-01-01-a' })).toThrow(/not found/);
    expect(() => createBomRevision(project, { reason: '   ' })).toThrow(/reason/);
  });

  it('diffs revisions by ref and formats added/removed/changed items', () => {
    const project = seedProject('bom-diff');
    writeFileSync(
      join(project, 'bom/versions/2026-12-18-b.yaml'),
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

  it('validates revision filename, duplicate refs, and item fields', () => {
    const project = seedProject('bom-validate');
    writeFileSync(
      join(project, 'bom/versions/2026-12-18-z.yaml'),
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

    writeFileSync(join(project, 'bom/versions/2026-12-18-y.yaml'), '- not-an-object\n');
    expect(validateProject(project).findings.some((f) => f.code === 'BOM_VERSION_INVALID')).toBe(true);
  });
});
