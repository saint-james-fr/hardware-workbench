import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { Finding } from './finding.ts';
import { resolvePdfToTextBinary } from './workspace-tools';
import { isNonEmptyString, isRecord } from '../shared/guards';
import { ensureProjectRoot, isContainedPath } from './safe-path';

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

/** Strict ISO-8601 timestamp parse used by sidecars, locks and JSONL events. */
export const parseStrictIsoTimestamp = (value: unknown): number | null => {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth || hour > 23 || minute > 59 || second > 59) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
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

/** Validate datasheet sidecars (shape + containment + bytes + optional on-disk PDF hash match). */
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
    const expectedMpn = name.slice(0, -'.sha256.json'.length);
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    } catch (error) {
      findings.push({
        code: 'DATASHEET_SIDECAR_PARSE',
        severity: 'error',
        ref,
        message: error instanceof Error ? error.message : String(error),
        next_action: 'Write valid JSON sidecar (mpn, file, sha256, bytes, source, fetched_at)',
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
    for (const key of ['mpn', 'file', 'sha256', 'bytes', 'source', 'fetched_at'] as const) {
      const value = record[key];
      const missing = key === 'bytes' ? value === undefined || value === null : !isNonEmptyString(value);
      if (missing) {
        findings.push({
          code: 'DATASHEET_SIDECAR_FIELD',
          severity: 'error',
          ref,
          message: `Datasheet sidecar requires ${key === 'bytes' ? 'numeric `bytes`' : `non-empty \`${key}\``}`,
          next_action: 'See docs/conventions/hwb-yaml.md / hwb datasheet fetch',
        });
      }
    }
    if (isNonEmptyString(record.mpn) && record.mpn !== expectedMpn) {
      findings.push({
        code: 'DATASHEET_MPN_FILENAME_MISMATCH',
        severity: 'error',
        ref,
        message: 'Datasheet sidecar `mpn` must match its filename (`<MPN>.sha256.json`)',
        expected: expectedMpn,
        actual: record.mpn,
      });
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
    if (
      record.bytes !== undefined &&
      (typeof record.bytes !== 'number' || !Number.isInteger(record.bytes) || record.bytes < 0)
    ) {
      findings.push({
        code: 'DATASHEET_SIDECAR_FIELD',
        severity: 'error',
        ref,
        message: '`bytes` must be a non-negative integer',
        actual: String(record.bytes),
      });
    }
    if (
      record.fetched_at !== undefined &&
      record.fetched_at !== null &&
      parseStrictIsoTimestamp(record.fetched_at) === null
    ) {
      findings.push({
        code: 'DATASHEET_FETCHED_AT_FORMAT',
        severity: 'error',
        ref,
        message: '`fetched_at` must be a strict ISO-8601 timestamp (e.g. 2026-12-19T00:49:00Z)',
        actual: String(record.fetched_at),
      });
    }
    if (isNonEmptyString(record.file)) {
      const rawFile = record.file;
      const absFile = resolve(root, rawFile);
      const relFile = relative(root, absFile);
      const outside =
        isAbsolute(rawFile) ||
        relFile === '' ||
        relFile === '..' ||
        relFile.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) ||
        isAbsolute(relFile);
      if (outside) {
        findings.push({
          code: 'DATASHEET_FILE_PATH',
          severity: 'error',
          ref,
          message: '`file` must be a relative path inside the project',
          actual: rawFile,
        });
      } else if (existsSync(absFile) && statSync(absFile).isFile()) {
        const pdfBytes = readFileSync(absFile);
        if (
          typeof record.bytes === 'number' &&
          Number.isInteger(record.bytes) &&
          record.bytes >= 0 &&
          pdfBytes.byteLength !== record.bytes
        ) {
          findings.push({
            code: 'DATASHEET_BYTES_MISMATCH',
            severity: 'error',
            ref,
            message: `On-disk PDF byte length does not match sidecar \`bytes\` for ${rawFile}`,
            expected: String(record.bytes),
            actual: String(pdfBytes.byteLength),
            next_action: 'Re-fetch the official datasheet or update the sidecar deliberately',
          });
        }
        if (typeof record.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(record.sha256)) {
          const actual = sha256Hex(pdfBytes);
          if (actual.toLowerCase() !== record.sha256.toLowerCase()) {
            findings.push({
              code: 'DATASHEET_HASH_MISMATCH',
              severity: 'error',
              ref,
              message: `On-disk PDF hash does not match sidecar for ${rawFile}`,
              expected: record.sha256,
              actual,
              next_action: 'Re-fetch the official datasheet or update the sidecar deliberately',
            });
          }
        }
      }
    }
  }
  return findings;
};

/** Normalize whitespace/case for evidence quote substring matching. */
export const normalizeQuoteForMatch = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** True when `quote` appears in `pageText` after whitespace/case normalization. */
export const quoteMatchesPageText = (quote: string, pageText: string): boolean => {
  const normalizedQuote = normalizeQuoteForMatch(quote);
  if (normalizedQuote.length === 0) return false;
  return normalizeQuoteForMatch(pageText).includes(normalizedQuote);
};

/**
 * Canonical page-text serialization for `pdf_page_text_sha256`:
 * normalize line endings, trim and collapse whitespace on each line, drop
 * blank lines, and join with `\n`.
 */
export const canonicalizePdfPageText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');

/** SHA-256 hex (lowercase) of canonicalized page text. */
export const pdfPageTextSha256 = (text: string): string =>
  sha256Hex(Buffer.from(canonicalizePdfPageText(text), 'utf8'));

export type PdfPageTextResult =
  | { ok: true; text: string }
  | { ok: false; code: 'PDF_MISSING' | 'PDFTOTEXT_UNAVAILABLE' | 'PDFTOTEXT_FAILED'; message: string };

const PDF_PAGE_TEXT_CACHE_LIMIT = 256;
const pdfPageTextCache = new Map<string, { stamp: string; binary: string; result: PdfPageTextResult }>();

const pdfFileStamp = (file: string): string => {
  try {
    const stat = statSync(file, { bigint: true });
    return `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  } catch {
    return 'missing';
  }
};

/** Extract one PDF page as layout text with `pdftotext -layout -f page -l page`. */
export const readPdfPageText = (
  pdfPath: string,
  page: number,
  options: { pdftotext?: string } = {},
): PdfPageTextResult => {
  if (!Number.isInteger(page) || page < 1) {
    return { ok: false, code: 'PDFTOTEXT_FAILED', message: `Invalid PDF page number: ${String(page)}` };
  }
  if (!existsSync(pdfPath)) {
    return { ok: false, code: 'PDF_MISSING', message: `Datasheet PDF not found on disk: ${pdfPath}` };
  }
  const binary = resolvePdfToTextBinary(options.pdftotext);
  const stamp = pdfFileStamp(pdfPath);
  const cacheKey = `${pdfPath}\0${page}\0${options.pdftotext ?? ''}`;
  const cached = pdfPageTextCache.get(cacheKey);
  if (cached !== undefined && cached.stamp === stamp && cached.binary === binary) {
    return cached.result;
  }
  let result: PdfPageTextResult;
  try {
    const text = execFileSync(binary, ['-layout', '-f', String(page), '-l', String(page), pdfPath, '-'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    result = { ok: true, text };
  } catch (error) {
    const err = error as NodeJS.ErrnoException & { stderr?: string | Buffer };
    if (err.code === 'ENOENT') {
      result = {
        ok: false,
        code: 'PDFTOTEXT_UNAVAILABLE',
        message:
          'pdftotext is not installed or not on PATH (install poppler-utils, or set it in Workspace settings → Local toolchain)',
      };
    } else {
      const stderr = err.stderr === undefined ? '' : String(err.stderr).trim();
      result = {
        ok: false,
        code: 'PDFTOTEXT_FAILED',
        message: `pdftotext failed for page ${page}: ${stderr || err.message}`,
      };
    }
  }
  if (pdfPageTextCache.size >= PDF_PAGE_TEXT_CACHE_LIMIT) {
    const oldest = pdfPageTextCache.keys().next();
    if (!oldest.done) pdfPageTextCache.delete(oldest.value);
  }
  pdfPageTextCache.set(cacheKey, { stamp, binary, result });
  return result;
};

export const isSafeRelativePath = (value: string): boolean => {
  const normalized = value.replaceAll('\\', '/');
  if (normalized.length === 0 || normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) return false;
  if (isAbsolute(value)) return false;
  return !normalized.split('/').includes('..');
};

type LoadedSidecar =
  { ok: true; sidecarRel: string; file: string; sha256: string; pdfAbs: string } | { ok: false; message: string };

/** Read and check `datasheets/<MPN>.sha256.json`, the record that says which PDF the quotes of a part come from. */
export const loadDatasheetSidecar = (root: string, mpn: string): LoadedSidecar => {
  const sidecarRel = `datasheets/${mpn}.sha256.json`;
  const abs = join(root, sidecarRel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    return {
      ok: false,
      message: `Missing datasheet sidecar: ${sidecarRel} (run \`hwb datasheet fetch ${mpn}\` first)`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      message: `Invalid datasheet sidecar JSON (${sidecarRel}): ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!isRecord(parsed)) {
    return { ok: false, message: `Invalid datasheet sidecar (${sidecarRel}): expected a JSON object` };
  }
  const sha = typeof parsed.sha256 === 'string' ? parsed.sha256.trim() : '';
  if (!/^[0-9a-f]{64}$/i.test(sha)) {
    return { ok: false, message: `Invalid datasheet sidecar (${sidecarRel}): missing 64-hex \`sha256\`` };
  }
  if (typeof parsed.mpn === 'string' && parsed.mpn.trim() !== mpn) {
    return { ok: false, message: `Datasheet sidecar mpn (${parsed.mpn}) does not match ${mpn}` };
  }
  const rawFile =
    typeof parsed.file === 'string' && parsed.file.trim().length > 0 ? parsed.file.trim() : `datasheets/${mpn}.pdf`;
  if (!isSafeRelativePath(rawFile)) {
    return { ok: false, message: `Datasheet PDF path must stay inside the project: ${rawFile}` };
  }
  const file = rawFile.replaceAll('\\', '/').replace(/^\.\//, '');
  const pdfAbs = resolve(root, file);
  if (!isContainedPath(root, pdfAbs)) {
    return { ok: false, message: `Datasheet PDF path must stay inside the project: ${rawFile}` };
  }
  return { ok: true, sidecarRel, file, sha256: sha.toLowerCase(), pdfAbs };
};
