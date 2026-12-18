import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const PDF_BYTES = Buffer.from('%PDF-1.4\n% test datasheet\n1 0 obj\n<<>>\nendobj\n');

describe('hwb datasheet fetch sidecar', () => {
  it('imports a PDF, writes sidecar with real sha256, and validates cleanly', () => {
    const project = track(makeTempProject({ name: 'datasheet-ok' }));
    const source = join(project, '..', 'source.pdf');
    writeFileSync(source, PDF_BYTES);
    const sidecar = importDatasheetFile(project, 'TEST-IC', source, {
      source: 'https://example.test/TEST-IC.pdf',
      note: 'unit test datasheet',
    });
    const expected = createHash('sha256').update(PDF_BYTES).digest('hex');
    expect(sidecar.sha256).toBe(expected);
    expect(sidecar.bytes).toBe(PDF_BYTES.byteLength);
    expect(sidecar.source).toBe('https://example.test/TEST-IC.pdf');
    expect(existsSync(join(project, 'datasheets/TEST-IC.pdf'))).toBe(true);
    const written = JSON.parse(readFileSync(join(project, 'datasheets/TEST-IC.sha256.json'), 'utf8'));
    expect(written.sha256).toBe(expected);
    expect(written.note).toBe('unit test datasheet');

    const findings = validateProject(project).findings;
    expect(findings.filter((f) => f.severity === 'error')).toEqual([]);
    expect(findings.some((f) => f.code.startsWith('DATASHEET_'))).toBe(false);
  });

  it('rejects non-PDF input and unsafe MPN names', () => {
    const project = track(makeTempProject({ name: 'datasheet-bad' }));
    const txt = join(project, '..', 'not-a.pdf');
    writeFileSync(txt, 'hello');
    expect(() => importDatasheetFile(project, 'BAD', txt)).toThrow(/not a PDF/);
    const pdf = join(project, '..', 'ok.pdf');
    writeFileSync(pdf, PDF_BYTES);
    expect(() => importDatasheetFile(project, '../escape', pdf)).toThrow(/MPN/);
  });

  it('flags tampered PDF hash and malformed sidecars', () => {
    const project = track(makeTempProject({ name: 'datasheet-tampered' }));
    const pdf = join(project, '..', 'source.pdf');
    writeFileSync(pdf, PDF_BYTES);
    importDatasheetFile(project, 'TEST-IC', pdf, { source: 'https://example.test/TEST-IC.pdf' });
    writeFileSync(join(project, 'datasheets/TEST-IC.pdf'), Buffer.concat([PDF_BYTES, Buffer.from('\n% tampered')]));
    let findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'DATASHEET_HASH_MISMATCH')).toBe(true);

    writeFileSync(join(project, 'datasheets/BROKEN.sha256.json'), '{"mpn":"BROKEN","sha256":"nope"}');
    findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'DATASHEET_SIDECAR_FIELD')).toBe(true);
    expect(findings.some((f) => f.code === 'DATASHEET_SHA_FORMAT')).toBe(true);

    writeFileSync(join(project, 'datasheets/BADJSON.sha256.json'), '{not json');
    findings = validateProject(project).findings;
    expect(findings.some((f) => f.code === 'DATASHEET_SIDECAR_PARSE')).toBe(true);
  });
});
