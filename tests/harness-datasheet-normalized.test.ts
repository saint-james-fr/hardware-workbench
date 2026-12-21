import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkNormalizedDatasheets,
  normalizeDatasheet,
  validateNormalizedDatasheetFile,
  validateNormalizedDatasheets,
  type NormalizedPageReader,
} from '../src/harness/datasheet-normalized';
import { DATASHEET_TEMPLATES } from '../src/harness/datasheet-templates';
import { buildContext, formatContextMarkdown, makeTempProject, validateProject } from '../src/harness/project';
import { explainSchematic } from '../src/harness/schematic';

const ROOT = join(import.meta.dirname, '..');
const TSX = join(ROOT, 'node_modules/.bin/tsx');
const HWB = join(ROOT, 'scripts/hwb.ts');

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const seedDatasheet = (project: string, mpn = 'PT2399'): { sha: string; sidecarRel: string; pdfRel: string } => {
  const pdf = Buffer.from('%PDF-1.4\n% normalized datasheet tests\n');
  const sha = createHash('sha256').update(pdf).digest('hex');
  mkdirSync(join(project, 'datasheets'), { recursive: true });
  const pdfRel = `datasheets/${mpn}.pdf`;
  const sidecarRel = `datasheets/${mpn}.sha256.json`;
  writeFileSync(join(project, pdfRel), pdf);
  writeFileSync(
    join(project, sidecarRel),
    JSON.stringify({
      mpn,
      file: pdfRel,
      sha256: sha,
      bytes: pdf.byteLength,
      source: 'https://example.test/datasheet.pdf',
      fetched_at: '2026-12-21T10:00:00Z',
    }),
    'utf8',
  );
  return { sha, sidecarRel, pdfRel };
};

const PAGES: Record<number, string> = {
  1: [
    'PT2399 Echo Processor IC',
    'Low noise, SNR better than 90dB (typical)',
    'Low distortion, THD= 0.5%(typical)',
    'Supply voltage 6 V Supply voltage 4.5 V 5 V 5.5 V',
  ].join('\n'),
  2: [
    'APPLICATION CIRCUIT',
    'External Resistor having a value of 10 KΩ to 50 KΩ may be used.',
    'The recommended Resistor Value(R) is 10 KΩ.',
  ].join('\n'),
  3: [
    'ORDER INFORMATION',
    'PIN DESCRIPTION',
    'Pin Name I/O Description Pin No.',
    'VCC - Analog supply voltage input 1',
    'REF - Analog reference voltage (1/2VCC) 2',
  ].join('\n'),
};

const pageReader =
  (pages: Record<number, string> = PAGES): NormalizedPageReader =>
  (page) => ({
    ok: true,
    text: pages[page] ?? '',
  });

const baseDraft = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  schema_version: 1,
  mpn: 'PT2399',
  identity: { manufacturer: 'Princeton Technology Corp.', category: 'audio-delay', package: 'DIP-16' },
  pins: {
    source: { page: 3, section: 'PIN DESCRIPTION', quote: 'Pin Name I/O Description Pin No.' },
    entries: [
      { pin: '1', name: 'VCC', io: '-', description: 'Analog supply voltage input' },
      { pin: '2', name: 'REF', io: '-', description: 'Analog reference voltage (1/2VCC)' },
    ],
  },
  absolute_maximum: [
    {
      parameter: 'Supply voltage',
      symbol: 'VCC',
      min: null,
      typ: null,
      max: 6,
      unit: 'V',
      conditions: 'TA = 25°C',
      source: { page: 1, quote: 'Supply voltage 6 V' },
    },
  ],
  recommended_operating: [
    {
      parameter: 'Supply voltage',
      symbol: 'VCC',
      min: 4.5,
      typ: 5,
      max: 5.5,
      unit: 'V',
      conditions: 'TA = 25°C',
      source: { page: 1, quote: 'Supply voltage 4.5 V 5 V 5.5 V' },
    },
  ],
  electrical: [
    {
      parameter: 'Signal-to-noise ratio',
      symbol: 'SNR',
      typ: '90',
      unit: 'dB',
      conditions: 'typical',
      source: { page: 1, quote: 'SNR better than 90dB' },
    },
    {
      parameter: 'Total harmonic distortion',
      symbol: 'THD',
      typ: 0.5,
      unit: '%',
      conditions: 'typical',
      source: { page: 1, quote: 'THD= 0.5%(typical)' },
    },
    {
      parameter: 'External VCO resistor',
      min: 10,
      max: 50,
      unit: 'kΩ',
      conditions: 'application circuit',
      source: { page: 2, quote: 'External Resistor having a value of 10 KΩ to 50 KΩ may be used.' },
    },
  ],
  mechanical: [],
  gaps: [
    { parameter: 'Supply voltage / operating range', reason: 'test fixture has no ratings table' },
    { parameter: 'Delay time / delay range', reason: 'test fixture has no delay table' },
    { parameter: 'Supply current', reason: 'test fixture has no ratings table' },
  ],
  ...overrides,
});

const runHwb = (args: string[]) => spawnSync(TSX, [HWB, ...args], { cwd: ROOT, encoding: 'utf8' });

describe('normalized datasheet export', () => {
  it('validates a draft, binds source digest + timestamp, writes canonical JSON, and passes project validation', () => {
    const project = track(makeTempProject({ name: 'norm-ok' }));
    const { sha, sidecarRel, pdfRel } = seedDatasheet(project);
    const result = normalizeDatasheet(project, 'PT2399', baseDraft(), {
      now: '2026-12-21T12:00:00Z',
      pageReader: pageReader(),
    });
    expect(result.findings).toEqual([]);
    expect(result.written).toBe(true);
    expect(result.output).toBe('datasheets/normalized/PT2399.json');
    expect(result.source).toEqual({ pdf: pdfRel, sidecar: sidecarRel, sha256: sha });
    expect(result.counts).toEqual({
      pins: 2,
      absolute_maximum: 1,
      recommended_operating: 1,
      electrical: 3,
      mechanical: 0,
      custom_sections: 0,
      gaps: 3,
    });
    const written = JSON.parse(readFileSync(join(project, result.output), 'utf8')) as Record<string, unknown>;
    expect(written.source).toEqual({ pdf: pdfRel, sidecar: sidecarRel, sha256: sha });
    expect(written.generated_at).toBe('2026-12-21T12:00:00Z');
    expect((written.electrical as Array<Record<string, unknown>>)[0]).toMatchObject({
      parameter: 'Signal-to-noise ratio',
      min: null,
      typ: 90,
      max: null,
      unit: 'dB',
    });
    expect(validateNormalizedDatasheetFile(project, 'PT2399', { pageReader: pageReader() }).findings).toEqual([]);
    expect(validateNormalizedDatasheets(project).filter((f) => f.severity === 'error')).toEqual([]);
    expect(validateNormalizedDatasheets(project).every((f) => f.code === 'DATASHEET_NORMALIZED_QUOTE_UNVERIFIED')).toBe(
      true,
    );
    expect(
      validateProject(project).findings.filter(
        (f) => f.code.startsWith('DATASHEET_NORMALIZED_') && f.severity === 'error',
      ),
    ).toEqual([]);
  });

  it('rejects out-of-order bounds, duplicate pins, unknown fields, and recommended limits beyond absolute maximum', () => {
    const project = track(makeTempProject({ name: 'norm-errors' }));
    seedDatasheet(project);
    const bad = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        Mystery: true,
        electrical: [
          {
            parameter: 'Signal-to-noise ratio',
            min: 95,
            typ: 90,
            max: 90,
            unit: 'dB',
            source: { page: 1, quote: 'SNR better than 90dB' },
          },
        ],
        pins: {
          source: { page: 3, quote: 'Pin Name I/O Description Pin No.' },
          entries: [
            { pin: '1', name: 'VCC' },
            { pin: '1', name: 'VCC-ALT' },
          ],
        },
        absolute_maximum: [
          {
            parameter: 'Supply voltage',
            symbol: 'VCC',
            max: 5,
            unit: 'V',
            conditions: 'TA = 25°C',
            source: { page: 1, quote: 'Supply voltage 6 V' },
          },
        ],
      }),
      { pageReader: pageReader() },
    );
    expect(bad.written).toBe(false);
    expect(existsSync(join(project, bad.output))).toBe(false);
    const codes = bad.findings.map((f) => f.code);
    expect(codes).toContain('DATASHEET_NORMALIZED_INVALID');
    expect(codes).toContain('DATASHEET_NORMALIZED_ORDER');
    expect(codes).toContain('DATASHEET_NORMALIZED_PIN_DUPLICATE');
    expect(codes).toContain('DATASHEET_NORMALIZED_RECOMMENDED_EXCEEDS_ABS_MAX');
    expect(bad.findings.some((f) => f.message.includes('Unknown field'))).toBe(true);
  });

  it('flags stale source digests and mismatched MPNs without overwriting a prior export', () => {
    const project = track(makeTempProject({ name: 'norm-stale' }));
    const { sha, sidecarRel, pdfRel } = seedDatasheet(project);
    normalizeDatasheet(project, 'PT2399', baseDraft(), {
      now: '2026-12-21T12:00:00Z',
      pageReader: pageReader(),
    });
    const before = readFileSync(join(project, 'datasheets/normalized/PT2399.json'), 'utf8');

    const stale = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({ source: { pdf: pdfRel, sidecar: sidecarRel, sha256: 'f'.repeat(64) } }),
      { pageReader: pageReader() },
    );
    expect(stale.written).toBe(false);
    expect(stale.findings.find((f) => f.code === 'DATASHEET_NORMALIZED_STALE')?.severity).toBe('error');
    expect(readFileSync(join(project, 'datasheets/normalized/PT2399.json'), 'utf8')).toBe(before);

    const wrongMpn = normalizeDatasheet(project, 'PT2399', baseDraft({ mpn: 'OTHER' }), {
      pageReader: pageReader(),
    });
    expect(wrongMpn.written).toBe(false);
    expect(wrongMpn.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_MPN_MISMATCH')).toBe(true);

    // On-disk verification also catches a tampered digest.
    const tampered = JSON.parse(before) as Record<string, unknown>;
    tampered.source = { pdf: pdfRel, sidecar: sidecarRel, sha256: 'e'.repeat(64) };
    writeFileSync(join(project, 'datasheets/normalized/PT2399.json'), JSON.stringify(tampered), 'utf8');
    const check = validateNormalizedDatasheetFile(project, 'PT2399', { pageReader: pageReader() });
    expect(check.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_STALE' && f.severity === 'error')).toBe(true);
    expect(validateProject(project).findings.some((f) => f.code === 'DATASHEET_NORMALIZED_STALE')).toBe(true);
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
  });

  it('verifies quotes against page text; missing PDF pages warn once and stay advisory', () => {
    const project = track(makeTempProject({ name: 'norm-quotes' }));
    seedDatasheet(project);
    const mismatch = normalizeDatasheet(project, 'PT2399', baseDraft(), {
      pageReader: pageReader({ 1: 'nothing matching here', 3: PAGES[3]! }),
    });
    expect(mismatch.written).toBe(false);
    const quoteMismatch = mismatch.findings.filter((f) => f.code === 'DATASHEET_NORMALIZED_QUOTE_MISMATCH');
    expect(quoteMismatch.length).toBeGreaterThan(0);
    expect(quoteMismatch.every((f) => f.severity === 'error')).toBe(true);
    expect(quoteMismatch[0]?.ref).toContain('datasheets/normalized/PT2399.json#');

    const unverified = normalizeDatasheet(project, 'PT2399', baseDraft(), {
      pageReader: () => ({ ok: false, code: 'PDF_MISSING', message: 'not on disk' }),
    });
    expect(unverified.written).toBe(true);
    const warnings = unverified.findings.filter((f) => f.code === 'DATASHEET_NORMALIZED_QUOTE_UNVERIFIED');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.severity).toBe('warning');
    expect(unverified.findings.some((f) => f.severity === 'error')).toBe(false);
    const findings = validateNormalizedDatasheetFile(project, 'PT2399', {
      pageReader: () => ({ ok: false, code: 'PDFTOTEXT_UNAVAILABLE', message: 'missing pdftotext' }),
    }).findings;
    expect(findings.filter((f) => f.code === 'DATASHEET_NORMALIZED_QUOTE_UNVERIFIED')).toHaveLength(1);
    expect(validateProject(project).findings.filter((f) => f.severity === 'error')).toEqual([]);

    // Image-only/scanned pages have no extractable text layer: cannot verify quotes, warn once (advisory)
    // instead of emitting misleading quote-mismatch errors.
    const imageOnlyPages = pageReader({ 1: '', 3: '' });
    const imageOnly = normalizeDatasheet(project, 'PT2399', baseDraft(), { pageReader: imageOnlyPages });
    expect(imageOnly.written).toBe(true);
    expect(imageOnly.findings.filter((f) => f.code === 'DATASHEET_NORMALIZED_QUOTE_MISMATCH')).toEqual([]);
    const imageWarnings = imageOnly.findings.filter((f) => f.code === 'DATASHEET_NORMALIZED_QUOTE_UNVERIFIED');
    expect(imageWarnings).toHaveLength(1);
    expect(imageWarnings[0]?.severity).toBe('warning');
    expect(imageWarnings[0]?.message).toContain('no extractable text layer');
  });

  it('checks malformed/missing normalized files through check helpers', () => {
    const project = track(makeTempProject({ name: 'norm-check' }));
    seedDatasheet(project);
    const missing = checkNormalizedDatasheets(project, 'PT2399');
    expect(missing.results[0]?.exists).toBe(false);
    expect(missing.results[0]?.findings[0]?.code).toBe('DATASHEET_NORMALIZED_MISSING');
    mkdirSync(join(project, 'datasheets/normalized'), { recursive: true });
    writeFileSync(join(project, 'datasheets/normalized/PT2399.json'), '{not json', 'utf8');
    const bad = checkNormalizedDatasheets(project, 'PT2399');
    expect(bad.results[0]?.findings[0]?.code).toBe('DATASHEET_NORMALIZED_PARSE');
    expect(validateProject(project).findings.some((f) => f.code === 'DATASHEET_NORMALIZED_PARSE')).toBe(true);
  });

  it('CLI normalize writes + logs, check is read-only, and dry-run writes nothing', () => {
    const project = track(makeTempProject({ name: 'norm-cli' }));
    seedDatasheet(project);
    const draftPath = join(project, 'draft.json');
    writeFileSync(draftPath, JSON.stringify(baseDraft()), 'utf8');

    const dry = runHwb([
      'datasheet',
      'normalize',
      'PT2399',
      '--file',
      draftPath,
      '--dry-run',
      '--json',
      '--project',
      project,
    ]);
    expect(dry.status, dry.stderr).toBe(0);
    const dryJson = JSON.parse(dry.stdout) as { ok: boolean; written: boolean };
    expect(dryJson.ok).toBe(true);
    expect(dryJson.written).toBe(false);
    expect(existsSync(join(project, 'datasheets/normalized/PT2399.json'))).toBe(false);
    expect(existsSync(join(project, 'events/tool.jsonl'))).toBe(false);

    const write = runHwb(['datasheet', 'normalize', 'PT2399', '--file', draftPath, '--json', '--project', project]);
    expect(write.status, write.stderr).toBe(0);
    expect(existsSync(join(project, 'datasheets/normalized/PT2399.json'))).toBe(true);
    const events = readFileSync(join(project, 'events/tool.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: 'tool.run', tool: 'hwb datasheet normalize', exit: 0 });
    expect((events[0]?.outputs as Record<string, unknown>).artifact).toBe('datasheets/normalized/PT2399.json');

    const check = runHwb(['datasheet', 'check', 'PT2399', '--json', '--project', project]);
    expect(check.status, check.stderr).toBe(0);
    expect((JSON.parse(check.stdout) as { ok: boolean }).ok).toBe(true);
    expect(existsSync(join(project, 'events/tool.jsonl'))).toBe(true);
    expect(readFileSync(join(project, 'events/tool.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);

    const broken = JSON.parse(readFileSync(join(project, 'datasheets/normalized/PT2399.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    broken.source = { pdf: 'datasheets/PT2399.pdf', sidecar: 'datasheets/PT2399.sha256.json', sha256: '0'.repeat(64) };
    writeFileSync(join(project, 'datasheets/normalized/PT2399.json'), JSON.stringify(broken), 'utf8');
    const failedCheck = runHwb(['datasheet', 'check', 'PT2399', '--json', '--project', project]);
    expect(failedCheck.status).toBe(1);
    const failedJson = JSON.parse(failedCheck.stdout) as { ok: boolean; findings: { code: string }[] };
    expect(failedJson.ok).toBe(false);
    expect(failedJson.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_STALE')).toBe(true);
  }, 20_000);

  it('verifies numeric bounds against the cited quote unless derived with a note', () => {
    const project = track(makeTempProject({ name: 'norm-values' }));
    seedDatasheet(project);
    const customIdentity = { manufacturer: 'Test', category: 'custom-test', package: 'DIP-16' };
    const wrongValue = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        identity: customIdentity,
        electrical: [
          {
            parameter: 'Noise',
            typ: 95,
            unit: 'dB',
            source: { page: 1, quote: 'SNR better than 90dB' },
          },
        ],
      }),
      { pageReader: pageReader() },
    );
    expect(wrongValue.written).toBe(false);
    const valueFinding = wrongValue.findings.find((f) => f.code === 'DATASHEET_NORMALIZED_VALUE_UNVERIFIED');
    expect(valueFinding?.severity).toBe('error');
    expect(valueFinding?.message).toContain('typ value 95');
    expect(wrongValue.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_CATEGORY_UNTEMPLATED')).toBe(true);

    const derived = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        identity: customIdentity,
        electrical: [
          {
            parameter: 'Derived range',
            min: 4.75,
            max: 5.25,
            derived: true,
            note: 'nominal 5 V ±5%',
            unit: 'V',
            source: { page: 1, quote: 'Supply voltage 4.5 V 5 V 5.5 V' },
          },
        ],
      }),
      { pageReader: pageReader() },
    );
    expect(derived.written).toBe(true);
    expect(derived.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_VALUE_UNVERIFIED')).toBe(false);

    const derivedWithoutNote = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        identity: customIdentity,
        electrical: [
          {
            parameter: 'Derived range',
            typ: 5,
            derived: true,
            unit: 'V',
            source: { page: 1, quote: 'Supply voltage 4.5 V 5 V 5.5 V' },
          },
        ],
      }),
      { pageReader: pageReader() },
    );
    expect(derivedWithoutNote.written).toBe(false);
    expect(derivedWithoutNote.findings.some((f) => f.message.includes('Derived values must include a `note`'))).toBe(
      true,
    );
  });

  it('enforces template completeness with explicit gaps and accepts open custom sections/extra fields', () => {
    const project = track(makeTempProject({ name: 'norm-template' }));
    seedDatasheet(project);
    const incomplete = normalizeDatasheet(project, 'PT2399', baseDraft({ gaps: [] }), { pageReader: pageReader() });
    expect(incomplete.written).toBe(false);
    const missing = incomplete.findings.filter((f) => f.code === 'DATASHEET_NORMALIZED_INCOMPLETE');
    expect(missing).toHaveLength(2);
    expect(missing.some((f) => f.message.includes('Delay time / delay range'))).toBe(true);
    expect(missing.some((f) => f.message.includes('Supply current'))).toBe(true);

    const open = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        timing: [
          {
            parameter: 'Internal startup',
            typ: 6,
            unit: 'ms',
            extra: { measured: true, bench: 'fixture' },
            source: { page: 1, quote: 'Supply voltage 6 V' },
          },
        ],
        gaps: [
          { parameter: 'Supply voltage / operating range', reason: 'no ratings table' },
          { parameter: 'Delay time / delay range', reason: 'no delay table' },
          { parameter: 'Supply current', reason: 'no ratings table' },
          { parameter: 'Unknown field gone', reason: 'should warn only' },
        ],
        pins: {
          source: { page: 3, section: 'PIN DESCRIPTION', quote: 'Pin Name I/O Description Pin No.' },
          entries: [
            { pin: '1', name: 'VCC', extra: { power: true } },
            { pin: '2', name: 'REF' },
          ],
        },
      }),
      { pageReader: pageReader() },
    );
    expect(open.written).toBe(true);
    expect(open.counts.custom_sections).toBe(1);
    expect(open.counts.gaps).toBe(4);
    const written = JSON.parse(readFileSync(join(project, open.output), 'utf8')) as Record<string, unknown>;
    const timing = written.timing as Array<Record<string, unknown>>;
    expect(timing[0]?.extra).toEqual({ bench: 'fixture', measured: true });
    expect((written.pins as { entries: Array<Record<string, unknown>> }).entries[0]?.extra).toEqual({
      power: true,
    });
    expect(open.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_GAP_UNMATCHED')).toBe(true);

    const untemplated = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({ identity: { manufacturer: 'Test', category: 'mystery-part', package: 'DIP-16' } }),
      { pageReader: pageReader() },
    );
    expect(untemplated.written).toBe(true);
    expect(untemplated.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_CATEGORY_UNTEMPLATED')).toBe(true);
  });

  it('warns on weak one-token quotes while still verifying them', () => {
    const project = track(makeTempProject({ name: 'norm-weak' }));
    seedDatasheet(project);
    const result = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        pins: {
          source: { page: 3, quote: 'Pin' },
          entries: [
            { pin: '1', name: 'VCC' },
            { pin: '2', name: 'REF' },
          ],
        },
      }),
      { pageReader: pageReader() },
    );
    expect(result.written).toBe(true);
    expect(result.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_QUOTE_WEAK')).toBe(true);
  });

  it('exposes category templates and wires normalized exports into context and schematic explain', () => {
    expect(DATASHEET_TEMPLATES.length).toBeGreaterThanOrEqual(24);
    expect(new Set(DATASHEET_TEMPLATES.map((template) => template.category)).size).toBe(DATASHEET_TEMPLATES.length);
    for (const template of DATASHEET_TEMPLATES) {
      const keys = template.parameters.map((param) => param.key);
      expect(new Set(keys).size, `${template.category} duplicate parameter keys`).toBe(keys.length);
    }
    for (const category of [
      'mosfet',
      'bjt',
      'diode',
      'timer-ic',
      'voltage-reference',
      'switching-regulator',
      'adc',
      'logic-ic',
      'microcontroller',
      'audio-amplifier',
      'optocoupler',
      'relay',
      'sensor',
      'connector',
      'capacitor',
      'resistor',
      'inductor',
      'led',
    ]) {
      expect(
        DATASHEET_TEMPLATES.some((template) => template.category === category),
        category,
      ).toBe(true);
    }
    const template = runHwb(['datasheet', 'template', 'op-amp', '--json']);
    expect(template.status, template.stderr).toBe(0);
    const templateJson = JSON.parse(template.stdout) as {
      ok: boolean;
      template: { category: string; parameters: Array<{ key: string }> };
      skeleton: { identity: { category: string } };
    };
    expect(templateJson.template.category).toBe('op-amp');
    expect(templateJson.template.parameters.some((p) => p.key === 'input_offset_voltage')).toBe(true);
    expect(templateJson.skeleton.identity.category).toBe('op-amp');
    const unknown = runHwb(['datasheet', 'template', 'nope', '--json']);
    expect(unknown.status).toBe(1);

    const project = track(makeTempProject({ name: 'norm-consumers' }));
    seedDatasheet(project);
    const written = normalizeDatasheet(project, 'PT2399', baseDraft(), { pageReader: pageReader() });
    expect(written.written).toBe(true);
    writeFileSync(
      join(project, 'circuits/test.yaml'),
      'name: test\nparts:\n  U1: { type: dip, part: PT2399 }\nnets:\n  A: [U1.1]\n',
    );
    writeFileSync(
      join(project, 'locks/u1-pt2399.yaml'),
      'ref: U1\nmpn: PT2399\nstatus: draft\npinout:\n  "1": VCC\nevidence: []\n',
    );
    const context = buildContext(project);
    expect(context.normalizedDatasheets).toHaveLength(1);
    expect(context.normalizedDatasheets[0]).toMatchObject({
      mpn: 'PT2399',
      path: 'datasheets/normalized/PT2399.json',
      gaps: expect.arrayContaining([expect.objectContaining({ parameter: 'Supply voltage / operating range' })]),
    });
    const markdown = formatContextMarkdown(context);
    expect(markdown).toContain('## Normalized datasheets');
    expect(markdown).toContain('`datasheets/normalized/PT2399.json`');
    expect(markdown).toContain('Supply voltage / operating range');

    const explained = explainSchematic(project, { ref: 'U1' });
    expect(explained.normalized).toHaveLength(1);
    expect(explained.normalized[0]?.mpn).toBe('PT2399');
    expect(explained.normalized[0]?.entries.some((entry) => entry.parameter === 'Signal-to-noise ratio')).toBe(true);
    expect(explained.markdown).toContain('Normalized datasheets (advisory');
    expect(explained.markdown).toContain('Signal-to-noise ratio');
  });

  it('treats optional template fields as optional while required fields still need extraction or gaps', () => {
    const project = track(makeTempProject({ name: 'norm-optional' }));
    seedDatasheet(project);
    const identity = { manufacturer: 'Test', category: 'led', package: '5mm' };
    const quote = { page: 1, quote: 'Supply voltage 6 V' };
    const requiredOnly = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        identity,
        electrical: [
          { parameter: 'Forward voltage (VF)', typ: 6, unit: 'V', source: quote },
          { parameter: 'Forward current (IF)', max: 6, unit: 'A', source: quote },
          { parameter: 'Reverse voltage (VR)', max: 6, unit: 'V', source: quote },
        ],
        mechanical: [],
        gaps: [],
      }),
      { pageReader: pageReader() },
    );
    expect(requiredOnly.written).toBe(true);
    expect(requiredOnly.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_INCOMPLETE')).toBe(false);

    const missingRequired = normalizeDatasheet(
      project,
      'PT2399',
      baseDraft({
        identity,
        electrical: [{ parameter: 'Forward voltage (VF)', typ: 6, unit: 'V', source: quote }],
        mechanical: [],
        gaps: [],
      }),
      { pageReader: pageReader() },
    );
    expect(missingRequired.written).toBe(false);
    expect(missingRequired.findings.some((f) => f.code === 'DATASHEET_NORMALIZED_INCOMPLETE')).toBe(true);

    const mosfet = runHwb(['datasheet', 'template', 'mosfet', '--json']);
    expect(mosfet.status, mosfet.stderr).toBe(0);
    const mosfetJson = JSON.parse(mosfet.stdout) as {
      template: { category: string; parameters: Array<{ key: string; required?: boolean }> };
      skeleton: { identity: { category: string } };
    };
    expect(mosfetJson.template.category).toBe('mosfet');
    expect(mosfetJson.template.parameters.some((param) => param.key === 'rds_on')).toBe(true);
    expect(
      mosfetJson.template.parameters.some((param) => param.key === 'gate_charge' && param.required === false),
    ).toBe(true);
    expect(mosfetJson.skeleton.identity.category).toBe('mosfet');
  });
});
