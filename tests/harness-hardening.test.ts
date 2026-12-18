import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { importDatasheetFile } from '../src/harness/datasheet';
import { evidenceSha256, pinoutSha256 } from '../src/harness/lock-hashes';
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

const writeCircuit = (project: string, partLines: string[] = ['    type: dip', '    part: PT2399']): void => {
  writeFileSync(
    join(project, 'circuits/prototype.yaml'),
    [
      'name: hardening',
      'parts:',
      '  U2:',
      ...partLines,
      'nets:',
      '  N1: [U2.1]',
      '  N2: [U2.2]',
      '',
    ].join('\n'),
  );
};

const writeLock = (project: string, overrides: Record<string, string> = {}): void => {
  const shaFile = overrides.shaFile ?? 'datasheets/PT2399.sha256.json';
  const ref = overrides.ref ?? 'U2';
  const body = overrides.body;
  let sidecarSha = '0'.repeat(64);
  try {
    const sidecar = JSON.parse(
      readFileSync(join(project, 'datasheets/PT2399.sha256.json'), 'utf8'),
    ) as { sha256?: string };
    if (typeof sidecar.sha256 === 'string') sidecarSha = sidecar.sha256;
  } catch {
    /* missing sidecar case keeps a placeholder digest */
  }
  const defaultPinout = { '1': 'VCC', '2': 'REF' };
  const defaultEvidence = [
    { type: 'datasheet', page: 3, sha256_file: shaFile, sha256: sidecarSha },
  ];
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
        `    sha256: "${sidecarSha}"`,
        `pinout_sha256: ${pinoutSha256(defaultPinout)}`,
        `evidence_sha256: ${evidenceSha256(defaultEvidence)}`,
        'locked_at: "2099-01-01T00:00:00Z"',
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
        '  "2": REF',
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
        '  "2": REF',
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

  it('checks lock pinout coverage/extra pins and MPN/package match against circuit parts', () => {
    const project = track(makeTempProject({ name: 'lock-circuit' }));
    const writeCircuitDoc = (nets: string, unconnected = ''): void => {
      writeFileSync(
        join(project, 'circuits/prototype.yaml'),
        [
          'name: lock-circuit',
          'parts:',
          '  U2:',
          '    type: dip',
          '    part: PT2399',
          '    package: DIP-16',
          'nets:',
          ...nets.split('\n'),
          ...(unconnected === '' ? [] : ['unconnected:', ...unconnected.split('\n')]),
          '',
        ].join('\n'),
      );
    };
    const writeLockDoc = (lines: string[]): void => {
      writeFileSync(join(project, 'locks/u2-pt2399.yaml'), [...lines, ''].join('\n'));
    };
    const baseLock = (pinout: string[], mpn = 'PT2399', pkg = 'DIP-16', status = 'draft'): string[] => [
      'ref: U2',
      `mpn: ${mpn}`,
      `package: ${pkg}`,
      `status: ${status}`,
      'pinout:',
      ...pinout,
      'evidence:',
      '  - type: datasheet',
      '    page: 3',
    ];
    const lockErrors = () =>
      validateProject(project)
        .findings.filter((f) => f.code.startsWith('LOCK_') && f.severity === 'error');

    writeCircuitDoc('  N1: [U2.1]\n  N2: [U2.2]');

    // Matching pinout/MPN/package passes; pin function names are never inferred from net names.
    writeLockDoc(baseLock(['  "1": WRONG_FOR_TEST', '  "2": STILL_FINE']));
    expect(lockErrors()).toEqual([]);

    // Missing pin used in nets.
    writeLockDoc(baseLock(['  "1": VCC']));
    let errors = lockErrors();
    expect(errors.some((f) => f.code === 'LOCK_PINOUT_MISSING' && f.expected === '2')).toBe(true);

    // Extra pin in lock not used in nets/unconnected.
    writeLockDoc(baseLock(['  "1": VCC', '  "2": REF', '  "3": AGND']));
    errors = lockErrors();
    expect(errors.some((f) => f.code === 'LOCK_PINOUT_EXTRA' && f.actual === '3')).toBe(true);

    // Unconnected pins count as declared; wildcard accepts remaining lock pins.
    writeCircuitDoc('  N1: [U2.1]', '  - U2.2\n  - U2.*');
    writeLockDoc(baseLock(['  "1": VCC', '  "2": REF', '  "3": AGND']));
    expect(lockErrors()).toEqual([]);

    // Explicit net pin must still be covered even with wildcard unconnected.
    writeCircuitDoc('  N1: [U2.1]\n  N3: [U2.3]', '  - U2.*');
    writeLockDoc(baseLock(['  "1": VCC', '  "2": REF']));
    expect(lockErrors().some((f) => f.code === 'LOCK_PINOUT_MISSING' && f.expected === '3')).toBe(true);

    // MPN mismatch when circuit part is derivable.
    writeFileSync(
      join(project, 'circuits/prototype.yaml'),
      [
        'name: lock-circuit',
        'parts:',
        '  U2:',
        '    type: dip',
        '    part: TL072CP',
        '    package: DIP-16',
        'nets:',
        '  N1: [U2.1]',
        '  N2: [U2.2]',
        '',
      ].join('\n'),
    );
    writeLockDoc(baseLock(['  "1": VCC', '  "2": REF']));
    errors = lockErrors();
    expect(errors.some((f) => f.code === 'LOCK_MPN_MISMATCH' && f.actual === 'TL072CP')).toBe(true);

    // Package mismatch when circuit part declares/derives one.
    writeFileSync(
      join(project, 'circuits/prototype.yaml'),
      [
        'name: lock-circuit',
        'parts:',
        '  U2:',
        '    type: dip',
        '    part: PT2399',
        '    pins: 8',
        'nets:',
        '  N1: [U2.1]',
        '  N2: [U2.2]',
        '',
      ].join('\n'),
    );
    writeLockDoc(baseLock(['  "1": VCC', '  "2": REF']));
    errors = lockErrors();
    expect(errors.some((f) => f.code === 'LOCK_PACKAGE_MISMATCH' && f.actual === 'DIP-8')).toBe(true);
  });

  it('warns when lock evidence is stale against a newer datasheet sidecar or digest', () => {
    const project = track(makeTempProject({ name: 'lock-stale' }));
    const src = join(project, '..', 'source.pdf');
    writeFileSync(src, PDF);
    importDatasheetFile(project, 'PT2399', src, { source: 'https://example.test/PT2399.pdf' });
    writeCircuit(project);
    writeLock(project, {
      body: [
        'ref: U2',
        'mpn: PT2399',
        'package: DIP-16',
        'status: locked',
        'pinout:',
        '  "1": VCC',
        '  "2": REF',
        'evidence:',
        '  - type: datasheet',
        '    page: 3',
        '    sha256_file: datasheets/PT2399.sha256.json',
        '    sha256: deadbeef',
        'locked_at: "2020-01-01T00:00:00Z"',
        'locked_by: human',
        '',
      ].join('\n'),
    });
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_STALE_DATASHEET' && f.severity === 'warning')).toBe(true);
    expect(findings.some((f) => f.code === 'LOCK_STALE_EVIDENCE' && f.severity === 'warning')).toBe(true);
  });

  it('flags circuit netlist sanity issues without crashing on unknown parts or duplicate pins', () => {
    const project = track(makeTempProject({ name: 'circuit-sanity' }));
    writeFileSync(
      join(project, 'circuits/sanity.yaml'),
      [
        'name: sanity',
        'parts:',
        '  U2: { type: dip, part: PT2399 }',
        'nets:',
        '  N1: [U2.1, C9.1]',
        '  N2: [U2.1]',
        '  N3: [U2.2]',
        'unconnected:',
        '  - U2.2',
        '  - U9.*',
        '',
      ].join('\n'),
    );
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'CIRCUIT_PIN_UNKNOWN_PART')).toBe(true);
    expect(findings.some((f) => f.code === 'CIRCUIT_PIN_MULTI_NET')).toBe(true);
    expect(findings.some((f) => f.code === 'CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED')).toBe(true);
    expect(findings.some((f) => f.code === 'CIRCUIT_UNCONNECTED_UNKNOWN_PART')).toBe(true);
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
