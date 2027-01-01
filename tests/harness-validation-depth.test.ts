import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject, validateProject } from '../src/harness/project';
import { buildStatus, formatStatusMarkdown } from '../src/harness/status';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PDF = Buffer.from('%PDF-1.4\n% validation-depth datasheet\n');
const SHA = createHash('sha256').update(PDF).digest('hex');

const seedSidecar = (
  project: string,
  mpn = 'PT2399',
  overrides: Record<string, unknown> = {},
  options: { writePdf?: boolean; pdf?: Buffer } = {},
): string => {
  const pdf = options.pdf ?? PDF;
  if (options.writePdf !== false) writeFileSync(join(project, `datasheets/${mpn}.pdf`), pdf);
  const body = {
    mpn,
    file: `datasheets/${mpn}.pdf`,
    sha256: SHA,
    bytes: pdf.byteLength,
    source: 'https://example.test/datasheet.pdf',
    fetched_at: '2026-12-18T09:00:00Z',
    ...overrides,
  };
  writeFileSync(join(project, `datasheets/${mpn}.sha256.json`), JSON.stringify(body), 'utf8');
  return typeof body.sha256 === 'string' ? body.sha256 : SHA;
};

const writeCircuit = (project: string, body: string): void => {
  writeFileSync(join(project, 'circuits/test.yaml'), body);
};

const standardCircuit = [
  'name: depth',
  'parts:',
  '  U2:',
  '    type: dip',
  '    part: PT2399',
  'nets:',
  '  N1: [U2.1]',
  '  N2: [U2.2]',
  '',
].join('\n');

const writeLockBody = (project: string, lines: string[]): void => {
  writeFileSync(join(project, 'locks/u2-pt2399.yaml'), [...lines, ''].join('\n'));
};

const lockBase = (
  opts: { status?: string; package?: string; evidence?: string[]; lockedAt?: string; lockedBy?: string } = {},
): string[] => [
  'ref: U2',
  'mpn: PT2399',
  ...(opts.package !== undefined ? [`package: ${opts.package}`] : []),
  `status: ${opts.status ?? 'locked'}`,
  'pinout:',
  '  "1": VCC',
  '  "2": REF',
  'evidence:',
  ...(opts.evidence ?? [
    '  - type: datasheet',
    '    mpn: PT2399',
    '    page: 3',
    '    sha256_file: datasheets/PT2399.sha256.json',
    `    sha256: "${SHA}"`,
  ]),
  ...(opts.status === 'draft'
    ? []
    : [`locked_at: "${opts.lockedAt ?? '2026-12-19T10:00:00Z'}"`, `locked_by: ${opts.lockedBy ?? 'human'}`]),
];

const lockCodes = (project: string): string[] => validateProject(project).findings.map((f) => f.code);

describe('lock evidence binding and timestamps', () => {
  it('detects a sidecar digest swap even when fetched_at predates locked_at', () => {
    const project = track(makeTempProject({ name: 'digest-swap' }));
    writeCircuit(project, standardCircuit);
    const oldSha = seedSidecar(project, 'PT2399', { fetched_at: '2026-12-18T09:00:00Z' });
    writeLockBody(project, lockBase({ package: 'DIP-16' }));
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);

    // Sidecar digest changes but fetched_at stays old; lock still references the old digest.
    const newSha = seedSidecar(project, 'PT2399', { fetched_at: '2026-12-18T09:00:00Z', sha256: 'b'.repeat(64) });
    expect(newSha).not.toBe(oldSha);
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_STALE_EVIDENCE' && f.expected === newSha && f.actual === oldSha)).toBe(
      true,
    );
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_UNBOUND')).toBe(false);
  });

  it('warns LOCK_EVIDENCE_UNBOUND when locked evidence has sha256_file but no sha256', () => {
    const project = track(makeTempProject({ name: 'unbound' }));
    writeCircuit(project, standardCircuit);
    seedSidecar(project);
    writeLockBody(
      project,
      lockBase({
        package: 'DIP-16',
        evidence: ['  - type: datasheet', '    page: 3', '    sha256_file: datasheets/PT2399.sha256.json'],
      }),
    );
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_UNBOUND' && f.severity === 'warning')).toBe(true);
  });

  it('fails closed on missing/invalid fetched_at and strict-ISO locked_at', () => {
    const project = track(makeTempProject({ name: 'timestamps' }));
    writeCircuit(project, standardCircuit);
    seedSidecar(project, 'PT2399', { fetched_at: 'not-a-date' });
    writeLockBody(project, lockBase({ package: 'DIP-16', lockedAt: '2026-02-30T00:00:00Z' }));
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_SIDECAR_FIELD')).toBe(true);
    expect(findings.some((f) => f.code === 'LOCK_AT_FORMAT')).toBe(true);
    expect(findings.some((f) => f.code === 'LOCK_STALE_DATASHEET')).toBe(true);

    // Lexicographic comparison must not save an invalid date ordering.
    seedSidecar(project, 'PT2399', { fetched_at: '2026-13-01T00:00:00Z' });
    writeLockBody(project, lockBase({ package: 'DIP-16', lockedAt: '2026-12-19T10:00:00Z' }));
    expect(lockCodes(project)).toContain('LOCK_STALE_DATASHEET');
  });

  it('validates sidecar shape, MPN match, path pattern and containment', () => {
    const project = track(makeTempProject({ name: 'evidence-path' }));
    writeCircuit(project, standardCircuit);
    seedSidecar(project, 'PT2399', { mpn: 'OTHER' });
    writeLockBody(project, lockBase({ package: 'DIP-16' }));
    let findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_MPN_MISMATCH')).toBe(true);

    writeLockBody(
      project,
      lockBase({
        package: 'DIP-16',
        evidence: ['  - type: datasheet', '    sha256_file: other/PT2399.sha256.json', `    sha256: "${SHA}"`],
      }),
    );
    expect(lockCodes(project)).toContain('LOCK_EVIDENCE_PATH');

    // A filename containing two dots is not a traversal; containment uses relative().
    writeFileSync(
      join(project, 'datasheets/PT2399..v2.sha256.json'),
      JSON.stringify({
        mpn: 'PT2399',
        file: 'datasheets/PT2399.pdf',
        sha256: SHA,
        bytes: PDF.byteLength,
        source: 'https://example.test/datasheet.pdf',
        fetched_at: '2026-12-18T09:00:00Z',
      }),
      'utf8',
    );
    writeLockBody(
      project,
      lockBase({
        package: 'DIP-16',
        evidence: ['  - type: datasheet', '    sha256_file: datasheets/PT2399..v2.sha256.json', `    sha256: "${SHA}"`],
      }),
    );
    findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_PATH')).toBe(false);

    // Invalid JSON sidecar shape is surfaced for lock evidence.
    writeFileSync(join(project, 'datasheets/PT2399.sha256.json'), '{not json', 'utf8');
    writeLockBody(project, lockBase({ package: 'DIP-16' }));
    expect(lockCodes(project)).toContain('LOCK_EVIDENCE_SIDECAR');
  });
});

describe('package derivation and grounding gap', () => {
  it('derives DIP package from known catalog parts and checks mismatch', () => {
    const project = track(makeTempProject({ name: 'package-catalog' }));
    writeCircuit(project, standardCircuit); // type: dip, part: PT2399, no pins/package
    seedSidecar(project);
    writeLockBody(project, lockBase({ package: 'DIP-8' }));
    const mismatch = validateProject(project).findings.find((f) => f.code === 'LOCK_PACKAGE_MISMATCH');
    expect(mismatch).toBeDefined();
    expect(mismatch?.actual).toBe('DIP-16');

    writeCircuit(project, standardCircuit.replace('part: PT2399', 'part: UNKNOWN-DIP'));
    writeLockBody(project, lockBase({ package: 'DIP-16' }));
    const unverified = validateProject(project).findings.find((f) => f.code === 'LOCK_PACKAGE_UNVERIFIED');
    expect(unverified?.severity).toBe('warning');
  });
});

describe('datasheet sidecar validation', () => {
  it('validates required fields, filename/MPN, containment, bytes and case-insensitive hash', () => {
    const project = track(makeTempProject({ name: 'datasheet-depth' }));
    seedSidecar(project, 'TEST-IC', { sha256: SHA.toUpperCase(), fetched_at: undefined, bytes: undefined });
    let findings = validateProject(project).findings;
    expect(findings.filter((f) => f.code === 'DATASHEET_SIDECAR_FIELD').length).toBeGreaterThanOrEqual(2);

    seedSidecar(project, 'TEST-IC', { sha256: SHA.toUpperCase() });
    findings = validateProject(project).findings;
    expect(findings.some((f) => f.code.startsWith('DATASHEET_'))).toBe(false);

    seedSidecar(project, 'TEST-IC', { mpn: 'WRONG' });
    expect(validateProject(project).findings.some((f) => f.code === 'DATASHEET_MPN_FILENAME_MISMATCH')).toBe(true);

    seedSidecar(project, 'TEST-IC', { file: '../outside.pdf' });
    expect(validateProject(project).findings.some((f) => f.code === 'DATASHEET_FILE_PATH')).toBe(true);

    seedSidecar(project, 'TEST-IC', { bytes: PDF.byteLength + 5 });
    expect(validateProject(project).findings.some((f) => f.code === 'DATASHEET_BYTES_MISMATCH')).toBe(true);

    seedSidecar(project, 'TEST-IC', { fetched_at: 'not-iso' });
    expect(validateProject(project).findings.some((f) => f.code === 'DATASHEET_FETCHED_AT_FORMAT')).toBe(true);
  });
});

describe('circuit YAML and sanity edges', () => {
  it('reports CIRCUIT_YAML_PARSE instead of silently passing malformed YAML', () => {
    const project = track(makeTempProject({ name: 'circuit-parse' }));
    writeCircuit(project, 'parts:\n  U2: [unterminated\n');
    expect(lockCodes(project)).toContain('CIRCUIT_YAML_PARSE');
  });

  it('dedupes duplicate same-pin-in-same-net and aligns wildcard semantics with the compiler', () => {
    const project = track(makeTempProject({ name: 'circuit-edges' }));
    writeCircuit(
      project,
      [
        'name: edges',
        'parts:',
        '  U2: { type: dip, part: PT2399 }',
        'nets:',
        '  N1: [U2.1, U2.1]',
        'unconnected:',
        '  - U2.*',
        '',
      ].join('\n'),
    );
    let findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'CIRCUIT_PIN_MULTI_NET')).toBe(false);
    // `U2.*` covers only remaining pins (compiler semantics); connected U2.1 is NOT a conflict.
    expect(findings.some((f) => f.code === 'CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED')).toBe(false);
    expect(findings.some((f) => f.code === 'CIRCUIT_UNCONNECTED_UNKNOWN_PART')).toBe(false);

    // An explicit unconnected pin that is also in a net is still a contradiction.
    writeCircuit(
      project,
      [
        'name: edges',
        'parts:',
        '  U2: { type: dip, part: PT2399 }',
        'nets:',
        '  N1: [U2.1]',
        'unconnected:',
        '  - U2.1',
        '  - U9.*',
        '',
      ].join('\n'),
    );
    findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'CIRCUIT_PIN_CONNECTED_AND_UNCONNECTED')).toBe(true);
    expect(findings.some((f) => f.code === 'CIRCUIT_UNCONNECTED_UNKNOWN_PART')).toBe(true);
  });
});

describe('JSONL schema enforcement', () => {
  it('rejects enum/type/ts drift but accepts bench selection and existing event shapes', () => {
    const project = track(makeTempProject({ name: 'jsonl-depth' }));
    writeFileSync(
      join(project, 'decisions/log.jsonl'),
      [
        '{"ts":"2026-12-18T00:00:00Z","kind":"decision","topic":"ok","decision":"yes","by":"human","scene":1,"seeded":false,"refs":["spec/goals.md"]}',
        '{"ts":"2026-12-18T00:00:00Z","kind":"decision","topic":"bad","decision":"yes","by":"robot","scene":8,"seeded":"yes","refs":"nope"}',
        '{"ts":"2026-02-30T00:00:00Z","kind":"decision","topic":"badts","decision":"yes"}',
      ].join('\n') + '\n',
    );
    writeFileSync(
      join(project, 'events/tool.jsonl'),
      '{"ts":"2026-12-18T00:00:00Z","kind":"tool.run","tool":"x","inputs":[],"outputs":[],"exit":1.5,"duration_ms":"slow"}\n',
    );
    writeFileSync(
      join(project, 'events/bench.jsonl'),
      [
        '{"ts":"2026-12-18T00:00:00Z","kind":"bench.step","step":1,"result":"pass","scene":5,"by":"human","seeded":false,"measurement":{"net":"A"},"selection":["U2"],"note":"ok"}',
        '{"ts":"2026-12-18T00:01:00Z","kind":"bench.step","step":2,"result":"maybe"}',
      ].join('\n') + '\n',
    );
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'JSONL_FIELD_VALUE' && f.ref === 'decisions/log.jsonl:2')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_FIELD_TYPE' && f.ref === 'decisions/log.jsonl:2')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_TS_FORMAT' && f.ref === 'decisions/log.jsonl:3')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_FIELD_TYPE' && f.ref === 'events/tool.jsonl:1')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_FIELD_VALUE' && f.ref === 'events/bench.jsonl:2')).toBe(true);
    expect(findings.some((f) => f.ref === 'events/bench.jsonl:1')).toBe(false);
  });
});

describe('orders validation', () => {
  const seedBom = (project: string): void => {
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'),
      [
        'revision: 2026-12-18-a',
        'reason: "order test BOM"',
        'since: "2026-12-18T00:00:00Z"',
        'items:',
        '  - { ref: U1, mpn: TL072CP, qty: 1 }',
        '  - { ref: U2, mpn: PT2399, qty: 1 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'revision: 2026-12-18-a\nreason: "order test BOM"\nsince: "2026-12-18T00:00:00Z"\n',
    );
  };

  const writeOrder = (project: string, lines: string[]): void => {
    mkdirSync(join(project, 'orders/2026-12-18-digikey'), { recursive: true });
    writeFileSync(join(project, 'orders/2026-12-18-digikey/index.yaml'), [...lines, ''].join('\n'));
  };

  it('validates required fields, BOM revision, line refs/MPNs, mapping status, and ignores missing blobs', () => {
    const project = track(makeTempProject({ name: 'orders-depth' }));
    seedBom(project);
    writeOrder(project, [
      'order_id: 2026-12-18-digikey',
      'vendor: digikey',
      'placed: "2026-12-18T00:32:00Z"',
      'bom_revision: 2026-12-18-a',
      'files:',
      '  - { path: orders/2026-12-18-digikey/Invoice-1.pdf, role: invoice, in_git: false }',
      'lines:',
      '  - { order_line: 1, bom_ref: U1, mpn: TL072CP, qty: 1 }',
      '  - { order_line: 2, bom_ref: U2, mpn: PT2399, qty: 1 }',
      'mapping:',
      '  status: matched',
    ]);
    expect(validateProject(project).findings.filter((f) => f.code.startsWith('ORDER_'))).toEqual([]);

    writeOrder(project, [
      'order_id: 2026-12-18-digikey',
      'vendor: digikey',
      'bom_revision: 2099-01-01-a',
      'lines:',
      '  - { order_line: 1, bom_ref: U9, mpn: WRONG, qty: 0 }',
      'mapping:',
      '  status: bogus',
    ]);
    const codes = validateProject(project).findings.map((f) => f.code);
    expect(codes).toContain('ORDER_BOM_REVISION_MISSING');
    expect(codes).toContain('ORDER_MAPPING_STATUS_INVALID');
    expect(codes).toContain('ORDER_LINE_FIELD');

    writeOrder(project, [
      'order_id: 2026-12-18-digikey',
      'vendor: digikey',
      'bom_revision: 2026-12-18-a',
      'lines:',
      '  - { order_line: 1, bom_ref: U9, mpn: TL072CP, qty: 1 }',
      '  - { order_line: 2, bom_ref: U2, mpn: TL072CP, qty: 1 }',
      'mapping:',
      '  status: matched',
    ]);
    const mismatchCodes = validateProject(project).findings.map((f) => f.code);
    expect(mismatchCodes).toContain('ORDER_LINE_REF_MISMATCH');
    expect(mismatchCodes).toContain('ORDER_LINE_MPN_MISMATCH');
  });
});

describe('status gate detail labels seeds and waivers', () => {
  it('labels seeded/waived order and bench details while keeping gates PASS', () => {
    const project = track(makeTempProject({ name: 'status-labels' }));
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'),
      'revision: 2026-12-18-a\nreason: "status test"\nsince: "2026-12-18T00:00:00Z"\nitems: []\n',
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'revision: 2026-12-18-a\nreason: "status test"\nsince: "2026-12-18T00:00:00Z"\n',
    );
    mkdirSync(join(project, 'orders/2026-12-18-digikey'), { recursive: true });
    writeFileSync(
      join(project, 'orders/2026-12-18-digikey/index.yaml'),
      [
        'order_id: 2026-12-18-digikey',
        'vendor: digikey',
        'placed: "2026-12-18T00:32:00Z"',
        'bom_revision: 2026-12-18-a',
        'lines: []',
        'mapping:',
        '  status: matched',
        '  live_physical_order: waived',
        '  note: "Seeded historical role-play order; live physical order waived."',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'events/bench.jsonl'),
      '{"ts":"2026-12-18T00:40:00Z","kind":"bench.step","scene":5,"step":1,"result":"pass","seeded":true}\n',
    );
    const status = buildStatus(project);
    const ordersGate = status.gates.find((g) => g.id === 'orders')!;
    const benchGate = status.gates.find((g) => g.id === 'bench')!;
    expect(ordersGate.done).toBe(true);
    expect(ordersGate.detail).toMatch(/seeded/i);
    expect(ordersGate.detail).toMatch(/waived/i);
    expect(benchGate.done).toBe(true);
    expect(benchGate.detail).toMatch(/seeded/i);
    expect(benchGate.detail).toMatch(/waived/i);
    expect(formatStatusMarkdown(status)).toContain('seeded');
  });
});
