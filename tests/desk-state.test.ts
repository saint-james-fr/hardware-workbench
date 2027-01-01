import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyDoc } from '../src/engine/circuit';
import {
  COALESCE_MS,
  DeskStateError,
  listVersionsFor,
  variantFiles,
  commitAgentVersion,
  labelVersion,
  pruneVersions,
  listVersions,
  readDeskState,
  readVersion,
  restoreVersion,
  saveDeskState,
  sha256,
  sidecarStale,
  summarizeChange,
} from '../src/harness/desk-state';

const YAML = `# comment kept
name: t
parts:
  R1: { type: resistor, value: 1k }
nets:
  A: [R1.1]
  B: [R1.2]
`;
const REL = 'circuits/v1.yaml';
const withLayout = (at: string) => `${YAML}meta:\n  layout: desk\nplacement:\n  R1: [${at}]\nwires: []\n`;

let dir: string;
const t0 = new Date('2026-12-18T10:00:00Z');
const later = (ms: number) => new Date(t0.getTime() + ms);

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'desk-state-'));
  mkdirSync(path.join(dir, 'circuits'));
  writeFileSync(path.join(dir, REL), YAML);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('desk state', () => {
  it('records the file as the first version and has no sidecar yet', () => {
    const state = readDeskState(dir, 'v1', REL);
    expect(state.yamlHash).toBe(sha256(YAML));
    expect(state.sidecar).toBeNull();
    expect(listVersions(dir, 'v1', REL)).toHaveLength(1);
    expect(listVersions(dir, 'v1', REL)[0]!.summary).toBe('First version');
  });

  it('saves layout + sidecar, refuses a stale base (409) and netlist edits without permission (422)', () => {
    const state = readDeskState(dir, 'v1', REL);
    const doc = { ...emptyDoc(), name: 'desk' };
    const saved = saveDeskState(dir, 'v1', REL, {
      yaml: withLayout('10a, 15a'),
      doc,
      baseHash: state.yamlHash,
      now: t0,
    });
    expect(readFileSync(path.join(dir, REL), 'utf8')).toContain('placement');
    const again = readDeskState(dir, 'v1', REL);
    expect(again.sidecar?.doc.name).toBe('desk');
    expect(again.sidecar?.yamlParts).toEqual(['R1']);
    expect(() =>
      saveDeskState(dir, 'v1', REL, { yaml: withLayout('11a, 16a'), doc, baseHash: state.yamlHash }),
    ).toThrow(expect.objectContaining({ status: 409 }) as DeskStateError);
    const netEdit = withLayout('10a, 15a').replace('B: [R1.2]', 'B: [R1.2]\n  C: []');
    expect(() => saveDeskState(dir, 'v1', REL, { yaml: netEdit, doc, baseHash: saved.yamlHash })).toThrow(
      expect.objectContaining({ status: 422 }) as DeskStateError,
    );
    expect(() =>
      saveDeskState(dir, 'v1', REL, { yaml: netEdit, doc, baseHash: saved.yamlHash, allowIntent: true }),
    ).not.toThrow();
  });

  it('folds quick human autosaves into one version, keeps separate ones apart', () => {
    let hash = readDeskState(dir, 'v1', REL).yamlHash;
    const doc = emptyDoc();
    hash = saveDeskState(dir, 'v1', REL, { yaml: withLayout('10a, 15a'), doc, baseHash: hash, now: t0 }).yamlHash;
    hash = saveDeskState(dir, 'v1', REL, {
      yaml: withLayout('11a, 16a'),
      doc,
      baseHash: hash,
      now: later(5_000),
    }).yamlHash;
    expect(listVersions(dir, 'v1', REL)).toHaveLength(2);
    saveDeskState(dir, 'v1', REL, {
      yaml: withLayout('12a, 17a'),
      doc,
      baseHash: hash,
      now: later(COALESCE_MS + 10_000),
    });
    const versions = listVersions(dir, 'v1', REL);
    expect(versions).toHaveLength(3);
    expect(versions[0]!.summary).toMatch(/Moved R1/);
  });

  it('never folds an autosave into a version somebody named', () => {
    let hash = readDeskState(dir, 'v1', REL).yamlHash;
    const save = (at: string, now: Date) =>
      (hash = saveDeskState(dir, 'v1', REL, { yaml: withLayout(at), doc: emptyDoc(), baseHash: hash, now }).yamlHash);
    save('10a, 15a', t0);
    const named = labelVersion(dir, 'v1', REL, listVersions(dir, 'v1', REL)[0]!.id, 'Works');
    save('11a, 16a', later(5_000));
    expect(listVersions(dir, 'v1', REL)).toHaveLength(3);
    expect(readVersion(dir, 'v1', REL, named.id).yaml).toBe(withLayout('10a, 15a'));
  });

  it('refuses a changed part or unconnected pin from the desk', () => {
    const { yamlHash } = readDeskState(dir, 'v1', REL);
    for (const yaml of [YAML.replace('1k', '2k'), `${YAML}unconnected: [R1.2]\n`])
      expect(() => saveDeskState(dir, 'v1', REL, { yaml, doc: emptyDoc(), baseHash: yamlHash })).toThrow(
        expect.objectContaining({ status: 422 }) as DeskStateError,
      );
    expect(readFileSync(path.join(dir, REL), 'utf8')).toBe(YAML);
  });

  it('keeps an edit made outside the desk in History when a version is restored over it', () => {
    readDeskState(dir, 'v1', REL);
    const first = listVersions(dir, 'v1', REL)[0]!;
    const edited = YAML.replace('1k', '2.2k');
    writeFileSync(path.join(dir, REL), edited);
    restoreVersion(dir, 'v1', REL, first.id);
    const versions = listVersions(dir, 'v1', REL);
    expect(versions.map((v) => v.author)).toEqual(['restore', 'external', 'external']);
    expect(readVersion(dir, 'v1', REL, versions[1]!.id).yaml).toBe(edited);
  });

  it('records edits made straight to the file as external versions, and an agent can claim them', () => {
    readDeskState(dir, 'v1', REL);
    writeFileSync(path.join(dir, REL), YAML.replace('1k', '2.2k'));
    const versions = listVersions(dir, 'v1', REL);
    expect(versions[0]!.author).toBe('external');
    expect(versions[0]!.summary).toMatch(/Changed R1/);
    const claimed = commitAgentVersion(dir, 'v1', REL, 'Raised R1 to 2.2k');
    expect(claimed.author).toBe('agent');
    expect(claimed.message).toBe('Raised R1 to 2.2k');
    expect(listVersions(dir, 'v1', REL)).toHaveLength(2);
  });

  it('restores a version as a new one (nothing lost) and names versions', () => {
    const first = readDeskState(dir, 'v1', REL);
    const doc = { ...emptyDoc(), name: 'v-a' };
    saveDeskState(dir, 'v1', REL, { yaml: withLayout('10a, 15a'), doc, baseHash: first.yamlHash, now: t0 });
    const original = listVersions(dir, 'v1', REL).at(-1)!;
    const restored = restoreVersion(dir, 'v1', REL, original.id, { now: later(60_000) });
    expect(readFileSync(path.join(dir, REL), 'utf8')).toBe(YAML);
    expect(restored.version.author).toBe('restore');
    expect(listVersions(dir, 'v1', REL)).toHaveLength(3);
    const named = labelVersion(dir, 'v1', REL, original.id, 'Before the desk');
    expect(named.label).toBe('Before the desk');
    expect(readVersion(dir, 'v1', REL, original.id).yaml).toBe(YAML);
  });

  it('flags a sidecar older than its YAML', () => {
    const state = readDeskState(dir, 'v1', REL);
    saveDeskState(dir, 'v1', REL, { yaml: withLayout('10a, 15a'), doc: emptyDoc(), baseHash: state.yamlHash });
    expect(sidecarStale(dir, REL)).toBe(false);
    writeFileSync(path.join(dir, REL), withLayout('10a, 15a').replace('1k', '4.7k'));
    expect(sidecarStale(dir, REL)).toBe(true);
    expect(readDeskState(dir, 'v1', REL).staleSidecar).not.toBeNull();
  });

  it('prunes old unlabeled versions beyond retention limits and keeps newest + named', () => {
    const base = Date.now() + 60_000;
    const state = readDeskState(dir, 'v1', REL);
    let hash = state.yamlHash;
    for (let i = 1; i <= 5; i++) {
      hash = saveDeskState(dir, 'v1', REL, {
        yaml: `${withLayout(`${10 + i}a, 15a`)}# edit ${i}\n`,
        doc: emptyDoc(),
        baseHash: hash,
        now: new Date(base + i * 60_000),
        retention: { maxVersions: 3 },
      }).yamlHash;
    }
    expect(listVersions(dir, 'v1', REL)).toHaveLength(3);
    const named = listVersions(dir, 'v1', REL).at(-1)!;
    labelVersion(dir, 'v1', REL, named.id, 'Named snapshot');
    for (let i = 6; i <= 8; i++) {
      hash = saveDeskState(dir, 'v1', REL, {
        yaml: `${withLayout(`${10 + i}a, 15a`)}# edit ${i}\n`,
        doc: emptyDoc(),
        baseHash: hash,
        now: new Date(base + i * 60_000),
        retention: { maxVersions: 2 },
      }).yamlHash;
    }
    const versions = listVersions(dir, 'v1', REL);
    expect(versions.length).toBeLessThanOrEqual(3);
    expect(versions.some((v) => v.label === 'Named snapshot')).toBe(true);
    expect(versions[0]!.yamlHash).toBe(hash);
    for (const version of versions) expect(readVersion(dir, 'v1', REL, version.id).yaml).toContain('R1');
    const files = variantFiles(dir, 'v1', REL);
    const pruned = pruneVersions(files, listVersionsFor(files), { maxVersions: 1 }, new Date(base + 9 * 60_000));
    expect(pruned.every((v) => v.label !== undefined || v.id === pruned.at(-1)?.id)).toBe(true);
  });

  it('age retention prunes old unlabeled versions', () => {
    const state = readDeskState(dir, 'v1', REL);
    const future = new Date(Date.now() + 20 * 86_400_000);
    saveDeskState(dir, 'v1', REL, {
      yaml: `${withLayout('10a, 15a')}# aged\n`,
      doc: emptyDoc(),
      baseHash: state.yamlHash,
      now: future,
      retention: { maxAgeDays: 7 },
    });
    const versions = listVersions(dir, 'v1', REL);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.ts).toBe(future.toISOString());
  });

  it('keeps history under .hwb (gitignored), content-addressed', () => {
    readDeskState(dir, 'v1', REL);
    expect(existsSync(path.join(dir, '.hwb/desk-history/v1/index.jsonl'))).toBe(true);
    expect(existsSync(path.join(dir, '.hwb/desk-history/v1/objects', sha256(YAML)))).toBe(true);
  });

  it('summarises wires and nets', () => {
    expect(
      summarizeChange(withLayout('10a, 15a'), `${withLayout('10a, 15a')}`.replace('wires: []', 'wires:\n  - [1a, 2a]')),
    ).toBe('1 wire added');
    expect(summarizeChange(YAML, YAML.replace('A: [R1.1]', 'A: [R1.1]\n  Z: []'))).toBe('1 net changed');
  });
});
