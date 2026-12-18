import { createHash } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importDatasheetFile } from '../src/harness/datasheet';
import { makeTempProject, validateProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PDF = Buffer.from('%PDF-1.4\n% hardening test datasheet\n');

const writeCircuit = (project: string): void => {
  writeFileSync(
    join(project, 'circuits/prototype.yaml'),
    ['name: hardening', 'parts:', '  U2:', '    type: dip', '    part: PT2399', 'nets: {}', ''].join('\n'),
  );
};

const writeLock = (project: string, overrides: Record<string, string> = {}): void => {
  const shaFile = overrides.shaFile ?? 'datasheets/PT2399.sha256.json';
  const ref = overrides.ref ?? 'U2';
  const body = overrides.body;
  writeFileSync(
    join(project, 'locks/u2-pt2399.yaml'),
    body ??
      [
        `ref: ${ref}`,
        'mpn: PT2399',
        'package: DIP-16',
        'status: locked',
        'pinout:',
        '  "1": VCC',
        '  "2": REF',
        'evidence:',
        '  - type: datasheet',
        '    page: 3',
        `    sha256_file: ${shaFile}`,
        'locked_at: "2026-12-18T00:00:00Z"',
        'locked_by: human',
        '',
      ].join('\n'),
  );
};

describe('hwb validation hardening', () => {
  it('accepts a locked ref with a real datasheet sidecar when the ref exists in a circuit', () => {
    const project = track(makeTempProject({ name: 'lock-ok' }));
    const src = join(project, '..', 'source.pdf');
    writeFileSync(src, PDF);
    importDatasheetFile(project, 'PT2399', src, { source: 'https://example.test/PT2399.pdf' });
    writeCircuit(project);
    writeLock(project);
    const findings = validateProject(project).findings;
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(findings.some((f) => f.code.startsWith('LOCK_') || f.code.startsWith('EDA_'))).toBe(false);
  });

  it('flags missing lock evidence sidecar, unhashed locked evidence, and refs absent from circuits', () => {
    const project = track(makeTempProject({ name: 'lock-bad' }));
    writeCircuit(project);
    writeLock(project, { shaFile: 'datasheets/NOPE.sha256.json', ref: 'U9' });
    let findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_MISSING')).toBe(true);
    expect(findings.some((f) => f.code === 'LOCK_REF_NOT_IN_CIRCUIT')).toBe(true);

    writeLock(project, {
      body: [
        'ref: U2',
        'mpn: PT2399',
        'status: locked',
        'pinout:',
        '  "1": VCC',
        'evidence:',
        '  - type: datasheet',
        '    page: 3',
        'locked_at: "2026-12-18T00:00:00Z"',
        'locked_by: human',
        '',
      ].join('\n'),
    });
    findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_UNHASHED' && f.severity === 'warning')).toBe(true);
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);

    writeLock(project, {
      body: [
        'ref: U2',
        'mpn: PT2399',
        'status: locked',
        'pinout:',
        '  "1": ""',
        'evidence:',
        '  - type: datasheet',
        '    sha256_file: ../escape.sha256.json',
        '    page: 3',
        'locked_at: "not-a-date"',
        'locked_by: human',
        '',
      ].join('\n'),
    });
    findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_PINOUT_FIELD')).toBe(true);
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_PATH')).toBe(true);
    expect(findings.some((f) => f.code === 'LOCK_AT_FORMAT')).toBe(true);
  });

  it('verifies EDA manifest export shape, path, existence warning, and sha256 match', () => {
    const project = track(makeTempProject({ name: 'eda-hardening' }));
    const artifact = join(project, 'pcb/versions/gerbers.zip');
    writeFileSync(artifact, Buffer.from('fake-gerber-zip'));
    const digest = createHash('sha256').update(Buffer.from('fake-gerber-zip')).digest('hex');
    const manifest = (sha256: string, path = 'pcb/versions/gerbers.zip') =>
      [
        'project_dir: eda/eda-hardening',
        'git_policy: ignore',
        'adapter: easyeda-mcp',
        'last_opened_session: null',
        'exports:',
        '  - ts: "2026-12-18T00:00:00Z"',
        '    kind: gerber',
        `    path: ${path}`,
        `    sha256: "${sha256}"`,
        'easyeda:',
        '  bridge_version: "4.1.128.eafc08c8"',
        '',
      ].join('\n');
    writeFileSync(join(project, 'eda/manifest.yaml'), manifest(digest));
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);

    writeFileSync(artifact, Buffer.from('tampered'));
    expect(validateProject(project).findings.some((f) => f.code === 'EDA_EXPORT_HASH_MISMATCH')).toBe(true);

    rmSync(artifact);
    expect(
      validateProject(project).findings.some((f) => f.code === 'EDA_EXPORT_MISSING' && f.severity === 'warning'),
    ).toBe(true);

    writeFileSync(join(project, 'eda/manifest.yaml'), manifest('not-a-hash', '../outside.zip'));
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'EDA_EXPORT_FIELD')).toBe(true);
    expect(findings.some((f) => f.code === 'EDA_EXPORT_PATH')).toBe(true);
  });
});
