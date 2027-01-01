import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalizePdfPageText, pdfPageTextSha256, readPdfPageText } from '../src/harness/datasheet';
import { extractDatasheet, parsePdfPageCount, parsePinTableText } from '../src/harness/datasheet-extract';
import { canonicalEvidenceJson, canonicalPinoutJson, evidenceSha256, pinoutSha256 } from '../src/harness/lock-hashes';
import { importDatasheetFile } from '../src/harness/datasheet';
import { makeTempProject, validateProject } from '../src/harness/project';
import { discoverProjects, readProjectLocks, setProjectLock } from '../src/harness/project-registry';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** What `pdftotext -layout` prints for a pin table. */
const PIN_PAGE = [
  'PIN DESCRIPTION',
  '  Pin Name    I/O            Description                  Pin No.',
  '     VCC        -     Analog supply voltage input               1',
  '     REF        -     Analog reference voltage                 2',
].join('\n');

/** Puts a `pdftotext` first on PATH that prints PIN_PAGE for page 3, and imports a PDF for it to read. */
const importFakeDatasheet = (project: string): ReturnType<typeof importDatasheetFile> => {
  const bin = join(project, '../bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'pdftotext'), `#!/bin/sh\n[ "$3" = 3 ] && cat <<'PAGE'\n${PIN_PAGE}\nPAGE\nexit 0\n`);
  chmodSync(join(bin, 'pdftotext'), 0o755);
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`);
  const pdf = join(project, '../source.pdf');
  writeFileSync(pdf, '%PDF-1.4\n% a fake datasheet\n');
  return importDatasheetFile(project, 'PT2399', pdf, { source: 'https://example.test/PT2399.pdf' });
};

const seedDatasheet = (project: string, mpn = 'PT2399'): string => {
  const pdf = Buffer.from('%PDF-1.4\n% lock/datasheet tests\n');
  const sha = createHash('sha256').update(pdf).digest('hex');
  mkdirSync(join(project, 'datasheets'), { recursive: true });
  writeFileSync(join(project, `datasheets/${mpn}.pdf`), pdf);
  writeFileSync(
    join(project, `datasheets/${mpn}.sha256.json`),
    JSON.stringify({
      mpn,
      file: `datasheets/${mpn}.pdf`,
      sha256: sha,
      bytes: pdf.byteLength,
      source: 'https://example.test/datasheet.pdf',
      fetched_at: '2026-12-18T09:00:00Z',
    }),
    'utf8',
  );
  return sha;
};

const writeDraftLock = (project: string, sha: string): void => {
  writeFileSync(
    join(project, 'locks/u2-pt2399.yaml'),
    [
      'ref: U2',
      'mpn: PT2399',
      'package: DIP-16',
      'status: draft',
      'pinout:',
      '  "1": VCC',
      '  "2": REF',
      'evidence:',
      '  - type: datasheet',
      '    mpn: PT2399',
      '    page: 3',
      '    section: PIN DESCRIPTION',
      '    sha256_file: datasheets/PT2399.sha256.json',
      `    sha256: "${sha}"`,
      '',
    ].join('\n'),
    'utf8',
  );
};

describe('canonical lock hashes', () => {
  it('hashes pinout deterministically with sorted keys and string values', () => {
    const a = pinoutSha256({ '2': 'REF', '1': 'VCC', '10': 'OP1-IN' });
    const b = pinoutSha256({ '10': 'OP1-IN', '1': 'VCC', '2': 'REF' });
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalPinoutJson({ '2': 'REF', '1': 'VCC' })).toBe('{"1":"VCC","2":"REF"}');
    expect(pinoutSha256({ '1': 'VCC', '2': 'REF' })).not.toBe(a);
  });

  it('hashes evidence entries order-independently with normalized citation fields', () => {
    const entryA = {
      type: ' datasheet ',
      mpn: 'PT2399',
      page: 3,
      section: 'PIN DESCRIPTION',
      sha256_file: 'datasheets/PT2399.sha256.json',
      sha256: 'A'.repeat(64),
      quote: 'Analog   supply voltage input',
    };
    const entryB = {
      ...entryA,
      page: '3',
      sha256: 'a'.repeat(64),
      quote: 'Analog supply voltage input',
    };
    const other = {
      type: 'datasheet',
      mpn: 'PT2399',
      page: 3,
      section: 'ORDER INFORMATION',
      sha256_file: 'datasheets/PT2399.sha256.json',
      sha256: 'a'.repeat(64),
    };
    const h1 = evidenceSha256([entryA, other]);
    const h2 = evidenceSha256([other, entryB]);
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[0-9a-f]{64}$/);
    expect(canonicalEvidenceJson([other, entryB])).toContain('"page":"3"');
    // Optional page-text hash is part of the canonical evidence binding too.
    expect(evidenceSha256([{ ...other, pdf_page_text_sha256: 'b'.repeat(64) }])).not.toBe(evidenceSha256([other]));
    expect(evidenceSha256([{ ...other, quote: 'different quote' }])).not.toBe(evidenceSha256([other]));
  });
});

describe('human lock/unlock hashes and append-only lock events', () => {
  it('keeps reporting a draft when the lock file cannot be written', () => {
    const project = track(makeTempProject({ name: 'lock-readonly' }));
    writeDraftLock(project, seedDatasheet(project));
    const file = join(project, 'locks/u2-pt2399.yaml');
    chmodSync(file, 0o444);
    expect(() => setProjectLock(project, 'locks/u2-pt2399.yaml', { locked: true, actor: 'human' })).toThrow();
    expect(readProjectLocks(project)[0]!.status).toBe('draft');
  });

  it('writes canonical hashes on lock and appends lock/unlock history', () => {
    const project = track(makeTempProject({ name: 'lock-events' }));
    const sha = seedDatasheet(project);
    writeDraftLock(project, sha);
    rmSync(join(project, 'events'), { recursive: true, force: true });

    expect(() => setProjectLock(project, 'locks/u2-pt2399.yaml', { locked: true, actor: 'agent' })).toThrow(
      /Only a human/,
    );
    const expectedPinout = pinoutSha256({ '1': 'VCC', '2': 'REF' });
    const expectedEvidence = evidenceSha256([
      {
        type: 'datasheet',
        mpn: 'PT2399',
        page: 3,
        section: 'PIN DESCRIPTION',
        sha256_file: 'datasheets/PT2399.sha256.json',
        sha256: sha,
      },
    ]);

    const locked = setProjectLock(project, 'locks/u2-pt2399.yaml', {
      locked: true,
      actor: 'human',
      now: '2026-12-19T10:00:00Z',
      note: 'datasheet p.3 verified',
    });
    expect(locked.status).toBe('locked');
    expect(locked.locked_by).toBe('human');
    expect(locked.pinout_sha256).toBe(expectedPinout);
    expect(locked.evidence_sha256).toBe(expectedEvidence);
    const yamlText = readFileSync(join(project, 'locks/u2-pt2399.yaml'), 'utf8');
    expect(yamlText).toContain(`pinout_sha256: ${expectedPinout}`);
    expect(yamlText).toContain(`evidence_sha256: ${expectedEvidence}`);

    const eventsPath = join(project, 'events/locks.jsonl');
    const linesAfterLock = readFileSync(eventsPath, 'utf8').trim().split('\n');
    expect(linesAfterLock).toHaveLength(1);
    expect(JSON.parse(linesAfterLock[0]!)).toMatchObject({
      ts: '2026-12-19T10:00:00Z',
      kind: 'lock',
      ref: 'U2',
      mpn: 'PT2399',
      locked: true,
      pinout_sha256: expectedPinout,
      evidence_sha256: expectedEvidence,
      by: 'human',
      note: 'datasheet p.3 verified',
    });

    const findings = validateProject(project).findings;
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(findings.some((f) => f.code === 'LOCK_HASH_UNBOUND')).toBe(false);
    expect(findings.some((f) => f.ref.startsWith('events/locks.jsonl'))).toBe(false);

    const unlocked = setProjectLock(project, 'locks/u2-pt2399.yaml', {
      locked: false,
      actor: 'human',
      now: '2026-12-19T10:05:00Z',
      reason: 'reviewing pinout again',
    });
    expect(unlocked.status).toBe('draft');
    expect(unlocked.locked_by).toBeNull();
    expect(unlocked.pinout_sha256).toBeNull();
    expect(unlocked.evidence_sha256).toBeNull();
    expect(readProjectLocks(project)[0]!.status).toBe('draft');
    expect(findings.some((f) => f.code === 'LOCK_PINOUT_HASH_MISMATCH')).toBe(false);

    const linesAfterUnlock = readFileSync(eventsPath, 'utf8').trim().split('\n');
    expect(linesAfterUnlock).toHaveLength(2);
    expect(JSON.parse(linesAfterUnlock[1]!)).toMatchObject({
      ts: '2026-12-19T10:05:00Z',
      kind: 'unlock',
      ref: 'U2',
      mpn: 'PT2399',
      locked: false,
      pinout_sha256: expectedPinout,
      evidence_sha256: expectedEvidence,
      by: 'human',
      reason: 'reviewing pinout again',
    });

    // Locking again appends a third event rather than rewriting history.
    setProjectLock(project, 'locks/u2-pt2399.yaml', {
      locked: true,
      actor: 'human',
      now: '2026-12-19T10:10:00Z',
    });
    expect(readFileSync(eventsPath, 'utf8').trim().split('\n')).toHaveLength(3);
    expect(discoverProjects([join(project, '..')], null)[0]!.locks[0]!.effectiveStatus).toBe('locked');
  });

  it('warns LOCK_HASH_UNBOUND for legacy locked locks and errors on mismatched hashes', () => {
    const project = track(makeTempProject({ name: 'lock-hash-validate' }));
    const sha = seedDatasheet(project);
    const evidence = [
      {
        type: 'datasheet',
        mpn: 'PT2399',
        page: 3,
        section: 'PIN DESCRIPTION',
        sha256_file: 'datasheets/PT2399.sha256.json',
        sha256: sha,
      },
    ];
    const pinout = { '1': 'VCC', '2': 'REF' };
    writeFileSync(
      join(project, 'locks/u2-pt2399.yaml'),
      [
        'ref: U2',
        'mpn: PT2399',
        'status: locked',
        'pinout:',
        '  "1": VCC',
        '  "2": REF',
        'evidence:',
        '  - type: datasheet',
        '    mpn: PT2399',
        '    page: 3',
        '    section: PIN DESCRIPTION',
        '    sha256_file: datasheets/PT2399.sha256.json',
        `    sha256: "${sha}"`,
        'locked_at: "2026-12-19T10:00:00Z"',
        'locked_by: human',
        '',
      ].join('\n'),
    );
    let findings = validateProject(project).findings;
    const unbound = findings.find((f) => f.code === 'LOCK_HASH_UNBOUND');
    expect(unbound?.severity).toBe('warning');
    expect(unbound?.expected).toContain(`pinout_sha256: ${pinoutSha256(pinout)}`);
    expect(unbound?.expected).toContain(`evidence_sha256: ${evidenceSha256(evidence)}`);
    expect(findings.some((f) => f.code === 'LOCK_PINOUT_HASH_MISMATCH')).toBe(false);

    writeFileSync(
      join(project, 'locks/u2-pt2399.yaml'),
      [
        'ref: U2',
        'mpn: PT2399',
        'status: locked',
        'pinout:',
        '  "1": VCC',
        '  "2": REF',
        'evidence:',
        '  - type: datasheet',
        '    mpn: PT2399',
        '    page: 3',
        '    section: PIN DESCRIPTION',
        '    sha256_file: datasheets/PT2399.sha256.json',
        `    sha256: "${sha}"`,
        `pinout_sha256: "${'0'.repeat(64)}"`,
        `evidence_sha256: "${'1'.repeat(64)}"`,
        'locked_at: "2026-12-19T10:00:00Z"',
        'locked_by: human',
        '',
      ].join('\n'),
    );
    findings = validateProject(project).findings;
    const pinMismatch = findings.find((f) => f.code === 'LOCK_PINOUT_HASH_MISMATCH');
    expect(pinMismatch?.severity).toBe('error');
    expect(pinMismatch?.expected).toBe(pinoutSha256(pinout));
    expect(pinMismatch?.actual).toBe('0'.repeat(64));
    const evMismatch = findings.find((f) => f.code === 'LOCK_EVIDENCE_HASH_MISMATCH');
    expect(evMismatch?.severity).toBe('error');
    expect(evMismatch?.expected).toBe(evidenceSha256(evidence));
    expect(evMismatch?.actual).toBe('1'.repeat(64));
  });

  it('validates events/locks.jsonl when present and allows it to be absent', () => {
    const project = track(makeTempProject({ name: 'lock-stream-validate' }));
    expect(validateProject(project).findings.some((f) => f.code.startsWith('JSONL_'))).toBe(false);

    const valid = {
      ts: '2026-12-19T10:00:00Z',
      kind: 'lock',
      ref: 'U2',
      mpn: 'PT2399',
      locked: true,
      pinout_sha256: 'a'.repeat(64),
      evidence_sha256: 'b'.repeat(64),
      by: 'human',
      reason: 'reviewed',
      note: 'p.3',
    };
    writeFileSync(join(project, 'events/locks.jsonl'), `${JSON.stringify(valid)}\n`);
    expect(validateProject(project).findings.some((f) => f.code.startsWith('JSONL_'))).toBe(false);

    writeFileSync(
      join(project, 'events/locks.jsonl'),
      [
        JSON.stringify({ ...valid, kind: 'unlock', locked: true }),
        JSON.stringify({ ...valid, by: 'agent' }),
        JSON.stringify({ ...valid, ts: 'not-a-date', pinout_sha256: 'nope' }),
        JSON.stringify({ ...valid, ref: '', mpn: undefined }),
      ].join('\n') + '\n',
    );
    const findings = validateProject(project).findings.filter((f) => f.ref.startsWith('events/locks.jsonl'));
    expect(findings.some((f) => f.code === 'JSONL_FIELD_VALUE' && f.ref === 'events/locks.jsonl:1')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_FIELD_VALUE' && f.ref === 'events/locks.jsonl:2')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_TS_FORMAT' && f.ref === 'events/locks.jsonl:3')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_FIELD_TYPE' && f.ref === 'events/locks.jsonl:3')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_FIELD_MISSING' && f.ref === 'events/locks.jsonl:4')).toBe(true);
  });
});

describe('evidence quote and page-text hash validation', () => {
  it('warns LOCK_EVIDENCE_QUOTE_UNVERIFIED when PDF/tool text is unavailable', () => {
    const project = track(makeTempProject({ name: 'quote-unverified' }));
    const sha = seedDatasheet(project);
    // Remove the on-disk PDF so the quote cannot be verified while the sidecar remains valid.
    rmSync(join(project, 'datasheets/PT2399.pdf'));
    writeFileSync(
      join(project, 'locks/u2-pt2399.yaml'),
      [
        'ref: U2',
        'mpn: PT2399',
        'status: locked',
        'pinout:',
        '  "1": VCC',
        'evidence:',
        '  - type: datasheet',
        '    mpn: PT2399',
        '    page: 3',
        '    quote: Analog supply voltage input',
        '    sha256_file: datasheets/PT2399.sha256.json',
        `    sha256: "${sha}"`,
        'locked_at: "2026-12-19T10:00:00Z"',
        'locked_by: human',
        '',
      ].join('\n'),
    );
    const findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_QUOTE_UNVERIFIED' && f.severity === 'warning')).toBe(true);
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_QUOTE_MISMATCH')).toBe(false);
  });

  it('validates quote substring and canonical page hash against the PDF page', () => {
    const project = track(makeTempProject({ name: 'quote-real' }));
    mkdirSync(join(project, 'datasheets'), { recursive: true });
    const imported = importFakeDatasheet(project);
    const pageText = readPdfPageText(join(project, 'datasheets/PT2399.pdf'), 3);
    expect(pageText.ok).toBe(true);
    if (!pageText.ok) return;
    const pageSha = pdfPageTextSha256(pageText.text);
    expect(canonicalizePdfPageText(pageText.text)).toContain('PIN DESCRIPTION');

    const writeQuoteLock = (quote: string, pageHash: string): void => {
      writeFileSync(
        join(project, 'locks/u2-pt2399.yaml'),
        [
          'ref: U2',
          'mpn: PT2399',
          'status: locked',
          'pinout:',
          '  "1": VCC',
          'evidence:',
          '  - type: datasheet',
          '    mpn: PT2399',
          '    page: 3',
          `    quote: ${JSON.stringify(quote)}`,
          `    pdf_page_text_sha256: "${pageHash}"`,
          '    sha256_file: datasheets/PT2399.sha256.json',
          `    sha256: "${imported.sha256}"`,
          'locked_at: "2026-12-19T10:00:00Z"',
          'locked_by: human',
          '',
        ].join('\n'),
      );
    };

    writeQuoteLock('Analog   supply\nvoltage INPUT', pageSha);
    let findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_QUOTE_MISMATCH')).toBe(false);
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_PAGE_HASH_MISMATCH')).toBe(false);
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_QUOTE_UNVERIFIED')).toBe(false);

    writeQuoteLock('this quote is not on page three', pageSha.toUpperCase());
    findings = validateProject(project).findings;
    const quoteMismatch = findings.find((f) => f.code === 'LOCK_EVIDENCE_QUOTE_MISMATCH');
    expect(quoteMismatch?.severity).toBe('error');
    expect(quoteMismatch?.ref).toBe('locks/u2-pt2399.yaml#evidence[0]');
    expect(quoteMismatch?.message).toContain('page 3');
    expect(quoteMismatch?.next_action).toContain('pdftotext');
    expect(findings.some((f) => f.code === 'LOCK_EVIDENCE_PAGE_HASH_MISMATCH')).toBe(false);

    writeQuoteLock('Analog supply voltage input', 'f'.repeat(64));
    findings = validateProject(project).findings;
    const hashMismatch = findings.find((f) => f.code === 'LOCK_EVIDENCE_PAGE_HASH_MISMATCH');
    expect(hashMismatch?.severity).toBe('error');
    expect(hashMismatch?.expected).toBe(pageSha);
    expect(hashMismatch?.actual).toBe('f'.repeat(64));
  });
});

describe('datasheet pin-table extraction', () => {
  it('parses PT2399-style, generic pin-first, and pipe tables from pdftotext text', () => {
    const pt2399Text = [
      'PIN DESCRIPTION',
      '  Pin Name    I/O            Description                  Pin No.',
      '     VCC        -     Analog supply voltage input               1',
      '     REF        -     Analog reference voltage                 2',
      '  LPF2-IN      I                                               3',
      '                     Low pass filter input/output pin',
      '  LPF2-OUT     O                                               4',
      '',
      ' V1.9                     3                    March 2022',
    ].join('\n');
    expect(parsePinTableText(pt2399Text, 3)).toEqual([
      { page: 3, pin: '1', name: 'VCC', description: 'Analog supply voltage input' },
      { page: 3, pin: '2', name: 'REF', description: 'Analog reference voltage' },
      { page: 3, pin: '3', name: 'LPF2-IN', description: 'Low pass filter input/output pin' },
      { page: 3, pin: '4', name: 'LPF2-OUT' },
    ]);

    const generic = ['Pin | Name | Description', '1 | VCC | Supply voltage', '2 | GND | Ground'].join('\n');
    expect(parsePinTableText(generic, 1)).toEqual([
      { page: 1, pin: '1', name: 'VCC', description: 'Supply voltage' },
      { page: 1, pin: '2', name: 'GND', description: 'Ground' },
    ]);

    const pinFirst = ['1   VCC   Supply voltage', '2   GND   Ground'].join('\n');
    expect(parsePinTableText(pinFirst, 2)).toEqual([
      { page: 2, pin: '1', name: 'VCC', description: 'Supply voltage' },
      { page: 2, pin: '2', name: 'GND', description: 'Ground' },
    ]);
    expect(parsePdfPageCount('Title: x\nPages:          9\nEncrypted: no\n')).toBe(9);
    expect(parsePdfPageCount('no pages line')).toBeNull();
  });

  it('fails clearly for missing sidecar/PDF and rejects unsafe MPN/path', () => {
    const project = track(makeTempProject({ name: 'extract-missing' }));
    expect(() => extractDatasheet(project, 'PT2399')).toThrow(/Missing datasheet sidecar/);
    expect(() => extractDatasheet(project, '../escape')).toThrow(/MPN/);

    const sha = seedDatasheet(project);
    rmSync(join(project, 'datasheets/PT2399.pdf'));
    expect(() => extractDatasheet(project, 'PT2399')).toThrow(/Missing datasheet PDF/);

    writeFileSync(
      join(project, 'datasheets/PT2399.sha256.json'),
      JSON.stringify({
        mpn: 'PT2399',
        file: '../outside.pdf',
        sha256: sha,
        bytes: 10,
        source: 'https://example.test/PT2399.pdf',
        fetched_at: '2026-12-18T09:00:00Z',
      }),
    );
    expect(() => extractDatasheet(project, 'PT2399')).toThrow(/inside the project/);
  });

  it('extracts a PDF page and writes JSON only when requested', () => {
    const project = track(makeTempProject({ name: 'extract-real' }));
    mkdirSync(join(project, 'datasheets'), { recursive: true });
    const imported = importFakeDatasheet(project);

    const dry = extractDatasheet(project, 'PT2399', { pages: [3], write: false });
    expect(dry).toMatchObject({
      mpn: 'PT2399',
      pdf: 'datasheets/PT2399.pdf',
      sidecar: 'datasheets/PT2399.sha256.json',
      pages: [3],
      output: 'datasheets/extracted/PT2399.json',
    });
    expect(dry.rows).toEqual([
      { page: 3, pin: '1', name: 'VCC', description: 'Analog supply voltage input' },
      { page: 3, pin: '2', name: 'REF', description: 'Analog reference voltage' },
    ]);
    expect(existsSync(join(project, 'datasheets/extracted/PT2399.json'))).toBe(false);

    const written = extractDatasheet(project, 'PT2399', { pages: [3] });
    expect(written.rows).toEqual(dry.rows);
    const outputPath = join(project, 'datasheets/extracted/PT2399.json');
    expect(existsSync(outputPath)).toBe(true);
    const payload = JSON.parse(readFileSync(outputPath, 'utf8')) as Record<string, unknown>;
    expect(payload.mpn).toBe('PT2399');
    expect(payload.source).toEqual({
      pdf: 'datasheets/PT2399.pdf',
      sidecar: 'datasheets/PT2399.sha256.json',
      sha256: imported.sha256.toLowerCase(),
    });
    expect(payload.pages).toEqual([3]);
    expect(payload.rows).toEqual(dry.rows);
    expect(payload.warnings).toEqual(dry.warnings);
    expect(typeof payload.extracted_at).toBe('string');
  });
});
