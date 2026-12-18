import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isContainedPath } from './datasheet.js';
import { resolvePdfToTextBinary } from './workspace-tools.js';

export type DatasheetExtraction = {
  mpn: string;
  pdf: string;
  sidecar: string;
  pages: number[];
  rows: Array<{ page: number; pin: string; name: string; description?: string }>;
  output: string;
  warnings: string[];
};

export type PinTableRow = { page: number; pin: string; name: string; description?: string };
export type PinTextPage = { page: number; text: string };

const MPN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MAX_DEFAULT_PAGES = 10;

const cleanCell = (value: string): string => value.trim().replace(/\s+/g, ' ');
const isoUtcNow = (): string => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeRel = (value: string): string => value.replaceAll('\\', '/').replace(/^\.\//, '');

const MONTH_RE =
  /^(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)$/i;

const isNoiseLine = (line: string): boolean => {
  const trimmed = line.trim();
  if (!trimmed) return true;
  // Page footers like "V1.9 3 March 2022" or "3 March 2022".
  if (/^\s*V?\d+(?:\.\d+)?\s+\d{1,3}\s+[A-Za-z]{3,9}\s+\d{4}\s*$/i.test(trimmed)) return true;
  if (/^\s*\d{1,3}\s+[A-Za-z]{3,9}\s+\d{4}\s*$/i.test(trimmed)) return true;
  if (/^\s*(?:page\s+)?\d{1,3}(?:\s*\/\s*\d{1,3})?\s*$/i.test(trimmed)) return true;
  if (/^[-=_+|:.\s]+$/.test(trimmed)) return true;
  if (/^(?:pin\s+)?(?:configuration|description|assignment|functions?)\s*$/i.test(trimmed)) return true;
  return false;
};

const isHeaderLine = (line: string): boolean => {
  const lower = line.toLowerCase();
  if (!/\bpin\b/.test(lower)) return false;
  return /\b(?:name|signal|function|description|type|i\/o|io|no\.?|number|#)\b/.test(lower);
};

type PinTableMode = 'pin-first' | 'pin-last' | null;

const detectMode = (line: string): PinTableMode => {
  const lower = line.toLowerCase();
  const firstPin = lower.search(/\bpin\b/);
  const firstColumn = lower.search(/\b(?:name|signal|function|description)\b/);
  const pinNo = lower.search(/\bpin\s*(?:no\.?|number|#)\b/);
  if (pinNo >= 0 && firstColumn >= 0 && pinNo > firstColumn) return 'pin-last';
  if (pinNo >= 0 && (firstColumn < 0 || pinNo <= firstColumn)) return 'pin-first';
  if (/^\s*\|?\s*pin\b/.test(lower)) return 'pin-first';
  if (firstPin > 0 && firstColumn >= 0 && firstPin > firstColumn) return 'pin-last';
  return 'pin-first';
};

const isNameToken = (token: string): boolean =>
  /^[+~]?[A-Za-z0-9][A-Za-z0-9_+\-/.]*$/.test(token) && !/^\d+$/.test(token);

const isIoToken = (token: string): boolean =>
  /^(?:i|o|i\/o|io|in|out|in\/out|input|output|bidirectional|power|ground|pwr|gnd|-|—|–)$/i.test(token);

const parseNameAndDescription = (rest: string): { name: string; description: string } | null => {
  const trimmed = rest.trim();
  if (!trimmed) return null;
  const columns = trimmed
    .split(/\s{2,}|\t+|(?:\s*\|\s*)/)
    .map(cleanCell)
    .filter(Boolean);
  let name = '';
  let remainder: string[] = [];
  if (columns.length > 1) {
    const firstTokens = columns[0]!.split(/\s+/);
    name = firstTokens[0]!;
    if (firstTokens.length > 1) remainder.push(firstTokens.slice(1).join(' '));
    remainder.push(...columns.slice(1));
  } else {
    const tokens = cleanCell(trimmed).split(/\s+/);
    name = tokens[0] ?? '';
    remainder = tokens.length > 1 ? [tokens.slice(1).join(' ')] : [];
  }
  if (!isNameToken(name)) return null;
  if (remainder.length > 1 && isIoToken(remainder[0]!.trim())) {
    remainder.shift();
  } else if (remainder.length === 1 && /^(?:i|o|i\/o|io|-|—|–)$/i.test(remainder[0]!.trim())) {
    remainder = [];
  }
  return { name, description: cleanCell(remainder.join(' ')) };
};

const parsePipeRow = (line: string): { pin: string; name: string; description: string } | null => {
  if (!line.includes('|')) return null;
  const cells = line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cleanCell);
  if (cells.length < 2) return null;
  const first = cells[0]!;
  const last = cells[cells.length - 1]!;
  const parseCells = (rawCells: string[]): { name: string; description: string } | null => {
    const name = cleanCell(rawCells[0] ?? '');
    if (!isNameToken(name)) return null;
    const rest = rawCells.slice(1).map(cleanCell).filter(Boolean);
    if (rest.length > 1 && isIoToken(rest[0]!)) rest.shift();
    return { name, description: cleanCell(rest.join(' ')) };
  };
  if (/^\d{1,3}$/.test(first)) {
    const parsed = parseCells(cells.slice(1));
    if (!parsed) return null;
    return { pin: first, ...parsed };
  }
  if (/^\d{1,3}$/.test(last)) {
    const parsed = parseCells(cells.slice(0, -1));
    if (!parsed) return null;
    return { pin: last, ...parsed };
  }
  return null;
};

const parsePinFirstRow = (line: string): { pin: string; name: string; description: string } | null => {
  const trimmed = line.trim();
  if (/^\d{1,3}\.\d/.test(trimmed)) return null;
  const match = /^(?:pin\s*(?:no\.?|number|#)?\s*)?(\d{1,3})\s*(?:[.):\-–—]\s*|\s+)(.*)$/i.exec(trimmed);
  if (!match) return null;
  const pin = match[1]!;
  const rest = match[2]!;
  if (!rest.trim()) return null;
  const firstToken = rest.trim().split(/\s+/)[0] ?? '';
  if (MONTH_RE.test(firstToken)) return null;
  if (/^\d/.test(firstToken)) return null;
  const parsed = parseNameAndDescription(rest);
  if (!parsed) return null;
  return { pin, ...parsed };
};

const parsePinLastRow = (line: string): { pin: string; name: string; description: string } | null => {
  const trimmed = line.trim();
  const match = /^(.*\S)\s+(\d{1,3})\s*$/.exec(trimmed);
  if (!match) return null;
  const pin = match[2]!;
  const prefix = match[1]!.trim();
  if (!prefix) return null;
  const parsed = parseNameAndDescription(prefix);
  if (!parsed) return null;
  if (MONTH_RE.test(parsed.name)) return null;
  return { pin, ...parsed };
};

const plausiblePin = (pin: string): boolean => {
  if (!/^\d{1,3}$/.test(pin)) return false;
  const n = Number(pin);
  return Number.isInteger(n) && n >= 1 && n <= 400;
};

const filterCandidate = (
  parsed: { pin: string; name: string; description: string } | null,
): { pin: string; name: string; description: string } | null => {
  if (!parsed) return null;
  if (!plausiblePin(parsed.pin)) return null;
  const desc = parsed.description.trim();
  if (/^[=:]/.test(desc)) return null;
  if (/^\d+$/.test(desc)) return null;
  return parsed;
};

const parseCandidateRow = (
  line: string,
  mode: PinTableMode,
): { pin: string; name: string; description: string } | null => {
  const pipeRow = filterCandidate(parsePipeRow(line));
  if (pipeRow) return pipeRow;
  if (mode === null) {
    // Without a detected pin-table header, require stronger table-shaped evidence.
    if (!/\s{2,}|\t|^\s*pin\s+/i.test(line)) return null;
  }
  if (mode === 'pin-first') {
    return filterCandidate(parsePinFirstRow(line) ?? parsePinLastRow(line));
  }
  if (mode === 'pin-last') {
    return filterCandidate(parsePinLastRow(line) ?? parsePinFirstRow(line));
  }
  const trimmed = line.trim();
  if (/^\d{1,3}(?:\s|[.):\-–—])/.test(trimmed)) {
    return filterCandidate(parsePinFirstRow(line) ?? parsePinLastRow(line));
  }
  return filterCandidate(parsePinLastRow(line) ?? parsePinFirstRow(line));
};

/**
 * Pure heuristic pin-table parser for `pdftotext -layout` page text.
 * Handles PT2399-style `Name  I/O  Description  PinNo` tables, pin-first rows,
 * pipe/markdown tables, and wrapped description lines (attached to the prior row).
 */
export const parsePinTableText = (text: string, page: number): PinTableRow[] => {
  const rows: PinTableRow[] = [];
  const seen = new Set<string>();
  let mode: PinTableMode = null;
  let last: PinTableRow | null = null;
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = rawLine.replace(/\s+$/, '');
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    if (isHeaderLine(line)) {
      mode = detectMode(line);
      last = null;
      continue;
    }
    if (isNoiseLine(line)) continue;
    const parsed = parseCandidateRow(line, mode);
    if (parsed) {
      const key = `${page}:${parsed.pin}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const row: PinTableRow = { page, pin: parsed.pin, name: parsed.name };
      if (parsed.description) row.description = parsed.description;
      rows.push(row);
      last = row;
      continue;
    }
    // Wrapped description line after a pin row (e.g. PT2399 LPF rows).
    if (last && /^\s{2,}\S/.test(line) && /[A-Za-z]/.test(trimmed) && !/^[-=_+|:.\s]+$/.test(trimmed)) {
      if (last.description) last.description = `${last.description} ${cleanCell(trimmed)}`;
      else last.description = cleanCell(trimmed);
    }
  }
  return rows;
};

/** Alias for callers that name the pure helper by its output shape. */
export const parsePinTableRows = parsePinTableText;

/** Parse rows across multiple extracted pages in page order. */
export const parsePinTablePages = (pages: PinTextPage[]): PinTableRow[] =>
  pages.flatMap((entry) => parsePinTableText(entry.text, entry.page));

/** Prefer the pdfinfo sibling of a configured pdftotext binary, else PATH `pdfinfo`. */
const pdfInfoBinary = (pdftotextBinary: string): string => {
  if (!pdftotextBinary.includes('/') && !pdftotextBinary.includes('\\')) return 'pdfinfo';
  const name = process.platform === 'win32' ? 'pdfinfo.exe' : 'pdfinfo';
  const sibling = join(dirname(pdftotextBinary), name);
  return existsSync(sibling) ? sibling : name;
};

/** Parse `pdfinfo` stdout to a page count when present. */
export const parsePdfPageCount = (infoText: string): number | null => {
  const match = /^\s*Pages:\s*(\d+)\s*$/m.exec(infoText);
  if (!match) return null;
  const count = Number(match[1]);
  return Number.isInteger(count) && count > 0 ? count : null;
};

const pdfPageCount = (pdfAbs: string, pdftotextBinary: string): number | null => {
  try {
    const info = execFileSync(pdfInfoBinary(pdftotextBinary), [pdfAbs], {
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parsePdfPageCount(info);
  } catch {
    return null;
  }
};

const ensureInside = (root: string, abs: string, label: string): void => {
  if (!isContainedPath(root, abs)) {
    throw new Error(`${label} must stay inside the project: ${abs}`);
  }
};

/**
 * Extract candidate pin-table rows from a project datasheet PDF into
 * `datasheets/extracted/<MPN>.json` (drafting aid only — never a lock).
 */
export const extractDatasheet = (
  projectDir: string,
  mpn: string,
  options?: { pages?: number[]; write?: boolean; pdftotext?: string },
): DatasheetExtraction => {
  if (!MPN_PATTERN.test(mpn)) {
    throw new Error(`MPN must be a simple part id (letters, digits, . _ -): ${mpn}`);
  }
  const root = resolve(projectDir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`Project directory does not exist: ${root}`);
  }
  const sidecarRel = `datasheets/${mpn}.sha256.json`;
  const sidecarAbs = join(root, sidecarRel);
  if (!existsSync(sidecarAbs) || !statSync(sidecarAbs).isFile()) {
    throw new Error(`Missing datasheet sidecar: ${sidecarRel} (run \`hwb datasheet fetch ${mpn}\` first)`);
  }
  let sidecarRaw: unknown;
  try {
    sidecarRaw = JSON.parse(readFileSync(sidecarAbs, 'utf8'));
  } catch (error) {
    throw new Error(
      `Invalid datasheet sidecar JSON (${sidecarRel}): ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(sidecarRaw)) {
    throw new Error(`Invalid datasheet sidecar (${sidecarRel}): expected a JSON object`);
  }
  const sidecarSha = typeof sidecarRaw.sha256 === 'string' ? sidecarRaw.sha256.trim() : '';
  if (!/^[0-9a-f]{64}$/i.test(sidecarSha)) {
    throw new Error(`Invalid datasheet sidecar (${sidecarRel}): missing 64-hex \`sha256\``);
  }
  let pdfRel = `datasheets/${mpn}.pdf`;
  if (typeof sidecarRaw.file === 'string' && sidecarRaw.file.trim()) {
    const rawFile = sidecarRaw.file.trim();
    if (isAbsolute(rawFile)) {
      throw new Error(`Datasheet sidecar \`file\` must be project-relative: ${rawFile}`);
    }
    pdfRel = normalizeRel(rawFile);
  }
  const pdfAbs = resolve(root, pdfRel);
  ensureInside(root, pdfAbs, 'Datasheet PDF path');
  if (!existsSync(pdfAbs) || !statSync(pdfAbs).isFile()) {
    throw new Error(`Missing datasheet PDF: ${pdfRel} (expected the PDF referenced by ${sidecarRel})`);
  }

  const warnings: string[] = [];
  const pdftotextBinary = resolvePdfToTextBinary(options?.pdftotext);
  const totalPages = pdfPageCount(pdfAbs, pdftotextBinary);
  let pages: number[];
  if (options?.pages !== undefined) {
    if (!Array.isArray(options.pages) || options.pages.some((p) => !Number.isInteger(p) || p < 1)) {
      throw new Error('options.pages must be an array of positive integers');
    }
    pages = [...new Set(options.pages)].sort((a, b) => a - b);
    if (totalPages !== null) {
      const filtered = pages.filter((page) => page <= totalPages);
      if (filtered.length !== pages.length) {
        warnings.push(`Skipped page(s) beyond PDF page count (${totalPages})`);
      }
      pages = filtered;
    }
  } else if (totalPages !== null) {
    pages = Array.from({ length: Math.min(MAX_DEFAULT_PAGES, totalPages) }, (_, index) => index + 1);
  } else {
    pages = Array.from({ length: MAX_DEFAULT_PAGES }, (_, index) => index + 1);
    warnings.push(
      `Could not determine PDF page count with pdfinfo; defaulted to pages 1-${MAX_DEFAULT_PAGES}`,
    );
  }

  const rows: PinTableRow[] = [];
  for (const page of pages) {
    let text: string;
    try {
      text = execFileSync(
        pdftotextBinary,
        ['-layout', '-f', String(page), '-l', String(page), pdfAbs, '-'],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (error) {
      const err = error as NodeJS.ErrnoException & { stderr?: string | Buffer };
      if (err.code === 'ENOENT') {
        throw new Error(
          'pdftotext is not available on PATH; install poppler-utils to extract datasheet pin tables',
        );
      }
      const detail = err.stderr === undefined ? err.message : String(err.stderr).trim() || err.message;
      if (options?.pages !== undefined || page === 1) {
        throw new Error(`pdftotext failed reading ${pdfRel} page ${page}: ${detail}`);
      }
      warnings.push(`Could not extract page ${page} of ${pdfRel}: ${detail}`);
      continue;
    }
    const pageRows = parsePinTableText(text, page);
    if (pageRows.length === 0) warnings.push(`No pin-table rows parsed on page ${page}`);
    rows.push(...pageRows);
  }

  const outputRel = `datasheets/extracted/${mpn}.json`;
  const outputAbs = resolve(root, outputRel);
  ensureInside(root, outputAbs, 'Extraction output path');
  if (options?.write !== false) {
    mkdirSync(dirname(outputAbs), { recursive: true });
    const payload = {
      mpn,
      source: { pdf: pdfRel, sidecar: sidecarRel, sha256: sidecarSha.toLowerCase() },
      extracted_at: isoUtcNow(),
      pages,
      rows,
      warnings,
    };
    writeFileSync(outputAbs, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }
  return {
    mpn,
    pdf: pdfRel,
    sidecar: sidecarRel,
    pages,
    rows,
    output: outputRel,
    warnings,
  };
};

