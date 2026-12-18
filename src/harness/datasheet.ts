import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Finding } from './project';

export type DatasheetSidecar = {
  mpn: string;
  file: string;
  sha256: string;
  bytes: number;
  source: string;
  fetched_at: string;
  note?: string;
};

export type DatasheetImportOptions = {
  source?: string;
  note?: string;
};

const MPN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const ensureProjectRoot = (projectDir: string): string => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) {
    throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  }
  return root;
};

const writeSidecarAndPdf = (
  projectDir: string,
  mpn: string,
  pdfBytes: Uint8Array,
  source: string,
  note?: string,
): DatasheetSidecar => {
  if (!MPN_PATTERN.test(mpn)) {
    throw new Error(`MPN must be a simple part id (letters, digits, . _ -): ${mpn}`);
  }
  const root = ensureProjectRoot(projectDir);
  const datasheetsDir = join(root, 'datasheets');
  mkdirSync(datasheetsDir, { recursive: true });
  const relFile = `datasheets/${mpn}.pdf`;
  writeFileSync(join(root, relFile), pdfBytes);
  const sidecar: DatasheetSidecar = {
    mpn,
    file: relFile,
    sha256: sha256Hex(pdfBytes),
    bytes: pdfBytes.byteLength,
    source,
    fetched_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
  if (note !== undefined && note.trim().length > 0) sidecar.note = note;
  writeFileSync(join(datasheetsDir, `${mpn}.sha256.json`), `${JSON.stringify(sidecar, null, 2)}\n`, 'utf8');
  return sidecar;
};

/** Copy an already-downloaded PDF into a project's datasheets/ and write its sha256 sidecar. */
export const importDatasheetFile = (
  projectDir: string,
  mpn: string,
  filePath: string,
  options: DatasheetImportOptions = {},
): DatasheetSidecar => {
  const bytes = readFileSync(resolve(filePath));
  if (!bytes.subarray(0, 5).toString('latin1').startsWith('%PDF-')) {
    throw new Error(`File is not a PDF (missing %PDF- header): ${filePath}`);
  }
  const source = options.source ?? `file://${resolve(filePath)}`;
  return writeSidecarAndPdf(projectDir, mpn, bytes, source, options.note);
};

/** Download a datasheet over HTTPS/HTTP and write the PDF (gitignored) + sha256 sidecar (in git). */
export const fetchDatasheetUrl = async (
  projectDir: string,
  mpn: string,
  url: string,
  options: DatasheetImportOptions = {},
): Promise<DatasheetSidecar> => {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) {
    throw new Error(`Datasheet fetch failed for ${mpn}: HTTP ${response.status} ${url}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!Buffer.from(bytes.subarray(0, 5)).toString('latin1').startsWith('%PDF-')) {
    throw new Error(`Datasheet URL did not return a PDF (missing %PDF- header): ${url}`);
  }
  return writeSidecarAndPdf(projectDir, mpn, bytes, options.source ?? url, options.note);
};

/** Validate datasheet sidecars (shape + optional on-disk PDF hash match). */
export const validateDatasheets = (projectDir: string): Finding[] => {
  const findings: Finding[] = [];
  const root = resolve(projectDir);
  const dir = join(root, 'datasheets');
  if (!existsSync(dir)) return findings;
  const sidecars = readdirSync(dir)
    .filter((name) => name.endsWith('.sha256.json'))
    .sort();
  for (const name of sidecars) {
    const ref = `datasheets/${name}`;
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch (error) {
      findings.push({
        code: 'DATASHEET_SIDECAR_PARSE',
        severity: 'error',
        ref,
        message: error instanceof Error ? error.message : String(error),
        next_action: 'Write valid JSON sidecar (mpn, file, sha256, source, fetched_at)',
      });
      continue;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      findings.push({
        code: 'DATASHEET_SIDECAR_INVALID',
        severity: 'error',
        ref,
        message: 'Datasheet sidecar must be a JSON object',
      });
      continue;
    }
    const record = parsed as Record<string, unknown>;
    for (const key of ['mpn', 'file', 'sha256', 'source'] as const) {
      if (!isNonEmptyString(record[key])) {
        findings.push({
          code: 'DATASHEET_SIDECAR_FIELD',
          severity: 'error',
          ref,
          message: `Datasheet sidecar requires non-empty \`${key}\``,
          next_action: 'See docs/conventions/hwb-yaml.md / hwb datasheet fetch',
        });
      }
    }
    if (typeof record.sha256 === 'string' && !/^[0-9a-f]{64}$/i.test(record.sha256)) {
      findings.push({
        code: 'DATASHEET_SHA_FORMAT',
        severity: 'error',
        ref,
        message: '`sha256` must be a 64-character hex digest',
        actual: record.sha256,
      });
    }
    if (typeof record.file === 'string' && isNonEmptyString(record.file)) {
      const pdfPath = join(root, record.file);
      if (existsSync(pdfPath)) {
        const actual = sha256Hex(readFileSync(pdfPath));
        if (typeof record.sha256 === 'string' && actual.toLowerCase() !== record.sha256.toLowerCase()) {
          findings.push({
            code: 'DATASHEET_HASH_MISMATCH',
            severity: 'error',
            ref,
            message: `On-disk PDF hash does not match sidecar for ${record.file}`,
            expected: record.sha256,
            actual,
            next_action: 'Re-fetch the official datasheet or update the sidecar deliberately',
          });
        }
      }
    }
  }
  return findings;
};
