import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isContainedPath, parseStrictIsoTimestamp, quoteMatchesPageText, readPdfPageText } from './datasheet.js';
import {
  findDatasheetTemplate,
  findDatasheetTemplateParameter,
  templateParamMatchesText,
} from './datasheet-templates.js';
import type { Finding } from './project.js';

const MPN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const SIDECAR_REL_PATTERN = /^datasheets\/[^/\\]+\.sha256\.json$/;
export const NORMALIZED_DATASHEET_SCHEMA_VERSION = 1;
export const NORMALIZED_DATASHEET_DIR = 'datasheets/normalized';
const MAX_QUOTE_DISPLAY = 160;

export type NormalizedValue = number | string | null;
export type NormalizedExtraValue = string | number | boolean | null;

export type NormalizedSource = {
  page: number;
  section?: string;
  quote: string;
};

export type NormalizedParameter = {
  parameter: string;
  symbol?: string;
  min: NormalizedValue;
  typ: NormalizedValue;
  max: NormalizedValue;
  unit: string;
  conditions?: string;
  note?: string;
  /** Set true when a numeric bound is derived from the quote (tolerance math/unit conversion) and explained in `note`. */
  derived?: boolean;
  /** Open extension bag for fields a template/design needs beyond the core columns. */
  extra?: Record<string, NormalizedExtraValue>;
  source: NormalizedSource;
};

export type NormalizedPinEntry = {
  pin: string;
  name: string;
  io?: string;
  description?: string;
  extra?: Record<string, NormalizedExtraValue>;
  source?: NormalizedSource;
};

export type NormalizedGap = {
  parameter?: string;
  section?: string;
  reason: string;
};

export type NormalizedDatasheet = {
  schema_version: number;
  mpn: string;
  identity: {
    manufacturer: string;
    title?: string;
    category: string;
    package: string;
    revision?: string;
  };
  source: {
    pdf: string;
    sidecar: string;
    sha256: string;
  };
  generated_at: string;
  pins: {
    source: NormalizedSource;
    entries: NormalizedPinEntry[];
  };
  absolute_maximum: NormalizedParameter[];
  recommended_operating: NormalizedParameter[];
  electrical: NormalizedParameter[];
  mechanical: NormalizedParameter[];
  notes?: string[];
  gaps?: NormalizedGap[];
} & {
  /** Any additional lowercase snake_case top-level key is a custom parameter section. */
  [customSection: string]: unknown;
};

export type NormalizedDatasheetCounts = {
  pins: number;
  absolute_maximum: number;
  recommended_operating: number;
  electrical: number;
  mechanical: number;
  custom_sections: number;
  gaps: number;
};

export type NormalizedPageTextResult =
  | { ok: true; text: string }
  | { ok: false; code: 'PDF_MISSING' | 'PDFTOTEXT_UNAVAILABLE' | 'PDFTOTEXT_FAILED'; message: string };

export type NormalizedPageReader = (page: number) => NormalizedPageTextResult;

export type NormalizedDocumentContext = {
  mpn: string;
  ref: string;
  sidecar: { sidecarRel: string; file: string; sha256: string } | null;
  sidecarError?: string;
  pdfAbs: string | null;
  pageReader?: NormalizedPageReader;
  /** Set false for metadata-only UI/context reads that must not spawn `pdftotext`. */
  verifyQuotes?: boolean;
};

const EMPTY_COUNTS: NormalizedDatasheetCounts = {
  pins: 0,
  absolute_maximum: 0,
  recommended_operating: 0,
  electrical: 0,
  mechanical: 0,
  custom_sections: 0,
  gaps: 0,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeText = (value: string): string => value.replace(/\s+/g, ' ').trim().toLowerCase();

/** Numeric tokens from a quote/page text (handles thousands separators, unicode minus/en-dash and ± symmetry). */
export const numericTokensInText = (text: string): number[] => {
  const normalized = text.replace(/[−–]/g, '-').replace(/(?<=\d),(?=\d{3}(?!\d))/g, '');
  const tokens: number[] = [];
  const pattern = /(?<![A-Za-z0-9_.])[+\-±]?(?:\d+(?:\.\d+)?|\.\d+)(?![0-9_.])/g;
  for (const match of normalized.matchAll(pattern)) {
    const raw = match[0];
    const symmetric = raw.startsWith('±');
    const body = symmetric ? raw.slice(1) : raw;
    const numeric = Number(body);
    if (!Number.isFinite(numeric)) continue;
    tokens.push(numeric);
    if (symmetric) tokens.push(-numeric);
  }
  return tokens;
};

const numberMatchesTokens = (value: number, tokens: readonly number[]): boolean =>
  tokens.some((token) => Math.abs(token - value) <= 1e-9 * Math.max(1, Math.abs(value)));

const truncateQuote = (quote: string): string =>
  quote.length > MAX_QUOTE_DISPLAY ? `${quote.slice(0, MAX_QUOTE_DISPLAY - 3)}...` : quote;

const isSafeRelativePath = (value: string): boolean => {
  const normalized = value.replaceAll('\\', '/');
  if (normalized.length === 0 || normalized.startsWith('/') || /^[A-Za-z]:\//.test(normalized)) return false;
  if (isAbsolute(value)) return false;
  return !normalized.split('/').includes('..');
};

const TOP_LEVEL_KEYS = new Set([
  'schema_version',
  'mpn',
  'identity',
  'source',
  'generated_at',
  'pins',
  'absolute_maximum',
  'recommended_operating',
  'electrical',
  'mechanical',
  'notes',
  'gaps',
]);
const IDENTITY_KEYS = new Set(['manufacturer', 'title', 'category', 'package', 'revision']);
const SOURCE_KEYS = new Set(['pdf', 'sidecar', 'sha256']);
const CITATION_KEYS = new Set(['page', 'section', 'quote']);
const PIN_TABLE_KEYS = new Set(['source', 'entries']);
const PIN_ENTRY_KEYS = new Set(['pin', 'name', 'io', 'description', 'extra', 'source']);
const PARAMETER_KEYS = new Set([
  'parameter',
  'symbol',
  'min',
  'typ',
  'max',
  'unit',
  'conditions',
  'note',
  'derived',
  'extra',
  'source',
]);
const GAP_KEYS = new Set(['parameter', 'section', 'reason']);
const CUSTOM_SECTION_PATTERN = /^[a-z][a-z0-9_]*$/;
const BOUND_NAMES = ['min', 'typ', 'max'] as const;
type QuoteTarget = { path: string; source: NormalizedSource };
type ValueTarget = { path: string; entry: NormalizedParameter };

/**
 * Validate a normalized datasheet document and return a canonical copy.
 * Provenance checks (`source` digest binding + per-value quote/page verification) are advisory:
 * a missing PDF/tool emits a warning, a mismatched quote/digest is an error.
 */
export const validateNormalizedDatasheetDocument = (
  raw: unknown,
  ctx: NormalizedDocumentContext,
): { findings: Finding[]; document: NormalizedDatasheet | null } => {
  const findings: Finding[] = [];
  const quoteTargets: QuoteTarget[] = [];
  const valueTargets: ValueTarget[] = [];
  const { mpn, ref, sidecar } = ctx;
  if (!isRecord(raw)) {
    findings.push({
      code: 'DATASHEET_NORMALIZED_INVALID',
      severity: 'error',
      ref,
      message: 'Normalized datasheet must be a JSON object',
      next_action: 'See docs/conventions/datasheets.md for the expected shape',
    });
    return { findings, document: null };
  }

  const fieldError = (path: string, message: string, nextAction?: string): void => {
    findings.push({
      code: 'DATASHEET_NORMALIZED_INVALID',
      severity: 'error',
      ref: path.length > 0 ? `${ref}#${path}` : ref,
      message,
      ...(nextAction !== undefined ? { next_action: nextAction } : {}),
    });
  };

  const checkAllowedKeys = (record: Record<string, unknown>, allowed: Set<string>, path: string): void => {
    for (const key of Object.keys(record)) {
      if (!allowed.has(key)) fieldError(path.length > 0 ? `${path}.${key}` : key, 'Unknown field');
    }
  };

  const readRequiredString = (value: unknown, path: string): string | null => {
    if (typeof value !== 'string' || value.trim().length === 0) {
      fieldError(path, 'Must be a non-empty string');
      return null;
    }
    return value.trim();
  };

  const readOptionalString = (value: unknown, path: string): { ok: boolean; value?: string } => {
    if (value === undefined) return { ok: true };
    if (typeof value !== 'string' || value.trim().length === 0) {
      fieldError(path, 'Must be a non-empty string when present');
      return { ok: false };
    }
    return { ok: true, value: value.trim() };
  };

  const readExtra = (value: unknown, path: string): { ok: boolean; value?: Record<string, NormalizedExtraValue> } => {
    if (value === undefined) return { ok: true };
    if (!isRecord(value)) {
      fieldError(path, '`extra` must be an object of string, number, boolean, or null values');
      return { ok: false };
    }
    let ok = true;
    const out: Record<string, NormalizedExtraValue> = {};
    for (const key of Object.keys(value).sort()) {
      const item = value[key];
      if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean' && item !== null) {
        fieldError(`${path}.${key}`, '`extra` values must be string, number, boolean, or null');
        ok = false;
        continue;
      }
      if (typeof item === 'number' && !Number.isFinite(item)) {
        fieldError(`${path}.${key}`, '`extra` numbers must be finite');
        ok = false;
        continue;
      }
      out[key] = item;
    }
    return ok ? { ok: true, value: out } : { ok: false };
  };

  const readCitation = (value: unknown, path: string): NormalizedSource | null => {
    if (!isRecord(value)) {
      fieldError(path, '`source` is required and must be an object with page + quote');
      return null;
    }
    checkAllowedKeys(value, CITATION_KEYS, path);
    let ok = true;
    if (typeof value.page !== 'number' || !Number.isInteger(value.page) || value.page < 1) {
      fieldError(`${path}.page`, '`page` must be a positive integer');
      ok = false;
    }
    if (typeof value.quote !== 'string' || value.quote.trim().length === 0) {
      fieldError(`${path}.quote`, '`quote` must be a non-empty string');
      ok = false;
    }
    if (value.section !== undefined && (typeof value.section !== 'string' || value.section.trim().length === 0)) {
      fieldError(`${path}.section`, '`section` must be a non-empty string when present');
      ok = false;
    }
    if (!ok) return null;
    const citation: NormalizedSource = { page: value.page as number, quote: (value.quote as string).trim() };
    if (typeof value.section === 'string') citation.section = value.section.trim();
    quoteTargets.push({ path, source: citation });
    return citation;
  };

  const readBound = (value: unknown, path: string): { value: NormalizedValue; ok: boolean } => {
    if (value === undefined || value === null) return { value: null, ok: true };
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        fieldError(path, 'Value must be a finite number');
        return { value: null, ok: false };
      }
      return { value, ok: true };
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length === 0) {
        fieldError(path, 'Value must be non-empty when present');
        return { value: null, ok: false };
      }
      if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(trimmed)) {
        const numeric = Number(trimmed);
        if (Number.isFinite(numeric)) return { value: numeric, ok: true };
      }
      return { value: trimmed, ok: true };
    }
    fieldError(path, 'Value must be a finite number, non-empty string, or null');
    return { value: null, ok: false };
  };

  const readParameter = (value: unknown, path: string): NormalizedParameter | null => {
    if (!isRecord(value)) {
      fieldError(path, 'Parameter entry must be an object');
      return null;
    }
    checkAllowedKeys(value, PARAMETER_KEYS, path);
    let ok = true;
    const parameter = readRequiredString(value.parameter, `${path}.parameter`);
    if (parameter === null) ok = false;
    const unit = readRequiredString(value.unit, `${path}.unit`);
    if (unit === null) ok = false;
    const symbol = readOptionalString(value.symbol, `${path}.symbol`);
    if (!symbol.ok) ok = false;
    const conditions = readOptionalString(value.conditions, `${path}.conditions`);
    if (!conditions.ok) ok = false;
    const note = readOptionalString(value.note, `${path}.note`);
    if (!note.ok) ok = false;
    let derived: boolean | undefined;
    if (value.derived !== undefined) {
      if (typeof value.derived !== 'boolean') {
        fieldError(`${path}.derived`, '`derived` must be a boolean when present');
        ok = false;
      } else {
        derived = value.derived;
      }
    }
    const extra = readExtra(value.extra, `${path}.extra`);
    if (!extra.ok) ok = false;
    const min = readBound(value.min, `${path}.min`);
    const typ = readBound(value.typ, `${path}.typ`);
    const max = readBound(value.max, `${path}.max`);
    if (!min.ok || !typ.ok || !max.ok) ok = false;
    if (min.value === null && typ.value === null && max.value === null) {
      fieldError(path, 'At least one of `min`, `typ`, or `max` is required');
      ok = false;
    }
    const bounds: NormalizedValue[] = [min.value, typ.value, max.value];
    for (let i = 0; i < BOUND_NAMES.length; i++) {
      for (let j = i + 1; j < BOUND_NAMES.length; j++) {
        const left = bounds[i];
        const right = bounds[j];
        if (typeof left === 'number' && typeof right === 'number' && left > right) {
          findings.push({
            code: 'DATASHEET_NORMALIZED_ORDER',
            severity: 'error',
            ref: `${ref}#${path}`,
            message: `${BOUND_NAMES[i]} (${left}) must not exceed ${BOUND_NAMES[j]} (${right}) for ${parameter ?? 'parameter'}`,
            expected: `${BOUND_NAMES[i]} <= ${BOUND_NAMES[j]}`,
            actual: `${left} > ${right}`,
          });
        }
      }
    }
    const source = readCitation(value.source, `${path}.source`);
    if (source === null) ok = false;
    if (derived === true && note.value === undefined) {
      fieldError(`${path}.note`, 'Derived values must include a `note` explaining the derivation');
      ok = false;
    }
    if (!ok || parameter === null || unit === null || source === null) return null;
    const entry: NormalizedParameter = {
      parameter,
      ...(symbol.value !== undefined ? { symbol: symbol.value } : {}),
      min: min.value,
      typ: typ.value,
      max: max.value,
      unit,
      ...(conditions.value !== undefined ? { conditions: conditions.value } : {}),
      ...(note.value !== undefined ? { note: note.value } : {}),
      ...(derived === true ? { derived: true } : {}),
      ...(extra.value !== undefined ? { extra: extra.value } : {}),
      source,
    };
    valueTargets.push({ path, entry });
    return entry;
  };

  const readPinEntry = (value: unknown, path: string): NormalizedPinEntry | null => {
    if (!isRecord(value)) {
      fieldError(path, 'Pin entry must be an object');
      return null;
    }
    checkAllowedKeys(value, PIN_ENTRY_KEYS, path);
    let ok = true;
    const pin = readRequiredString(value.pin, `${path}.pin`);
    if (pin === null) ok = false;
    const name = readRequiredString(value.name, `${path}.name`);
    if (name === null) ok = false;
    const io = readOptionalString(value.io, `${path}.io`);
    if (!io.ok) ok = false;
    const description = readOptionalString(value.description, `${path}.description`);
    if (!description.ok) ok = false;
    const extra = readExtra(value.extra, `${path}.extra`);
    if (!extra.ok) ok = false;
    let pinSource: NormalizedSource | undefined;
    if (value.source !== undefined) {
      const parsed = readCitation(value.source, `${path}.source`);
      if (parsed === null) ok = false;
      else pinSource = parsed;
    }
    if (!ok || pin === null || name === null) return null;
    return {
      pin,
      name,
      ...(io.value !== undefined ? { io: io.value } : {}),
      ...(description.value !== undefined ? { description: description.value } : {}),
      ...(extra.value !== undefined ? { extra: extra.value } : {}),
      ...(pinSource !== undefined ? { source: pinSource } : {}),
    };
  };

  const readPinTable = (value: unknown): NormalizedDatasheet['pins'] | null => {
    const path = 'pins';
    if (!isRecord(value)) {
      fieldError(path, '`pins` must be an object with `source` and `entries`');
      return null;
    }
    checkAllowedKeys(value, PIN_TABLE_KEYS, path);
    let ok = true;
    const source = readCitation(value.source, `${path}.source`);
    if (source === null) ok = false;
    if (!Array.isArray(value.entries) || value.entries.length === 0) {
      fieldError(`${path}.entries`, '`entries` must be a non-empty array of pins');
      ok = false;
    } else {
      const entries: NormalizedPinEntry[] = [];
      const seen = new Set<string>();
      value.entries.forEach((rawEntry, index) => {
        const entryPath = `${path}.entries[${index}]`;
        const entry = readPinEntry(rawEntry, entryPath);
        if (entry === null) {
          ok = false;
          return;
        }
        if (seen.has(entry.pin)) {
          findings.push({
            code: 'DATASHEET_NORMALIZED_PIN_DUPLICATE',
            severity: 'error',
            ref: `${ref}#${entryPath}`,
            message: `Duplicate pin entry for pin ${entry.pin}`,
            expected: 'each pin listed once',
            actual: entry.pin,
          });
          ok = false;
          return;
        }
        seen.add(entry.pin);
        entries.push(entry);
      });
      if (ok && source !== null) return { source, entries };
    }
    return null;
  };

  const readParameterList = (key: string, rawList: unknown): NormalizedParameter[] | null => {
    if (!Array.isArray(rawList)) {
      fieldError(key, `\`${key}\` must be an array (use [] when the datasheet has none)`);
      return null;
    }
    const out: NormalizedParameter[] = [];
    let ok = true;
    rawList.forEach((item, index) => {
      const parsed = readParameter(item, `${key}[${index}]`);
      if (parsed === null) ok = false;
      else out.push(parsed);
    });
    return ok ? out : null;
  };

  const readGaps = (rawGaps: unknown): NormalizedGap[] | null => {
    if (rawGaps === undefined) return [];
    if (!Array.isArray(rawGaps)) {
      fieldError('gaps', '`gaps` must be an array of { parameter? | section?, reason } entries');
      return null;
    }
    const out: NormalizedGap[] = [];
    let ok = true;
    rawGaps.forEach((item, index) => {
      const path = `gaps[${index}]`;
      if (!isRecord(item)) {
        fieldError(path, 'Gap entry must be an object');
        ok = false;
        return;
      }
      checkAllowedKeys(item, GAP_KEYS, path);
      const parameter = readOptionalString(item.parameter, `${path}.parameter`);
      const section = readOptionalString(item.section, `${path}.section`);
      const reason = readRequiredString(item.reason, `${path}.reason`);
      if (!parameter.ok || !section.ok) ok = false;
      if (reason === null) ok = false;
      if (parameter.value === undefined && section.value === undefined) {
        fieldError(path, 'Gap entry requires `parameter` or `section`');
        ok = false;
      }
      if (
        !parameter.ok ||
        !section.ok ||
        reason === null ||
        (parameter.value === undefined && section.value === undefined)
      ) {
        return;
      }
      out.push({
        ...(parameter.value !== undefined ? { parameter: parameter.value } : {}),
        ...(section.value !== undefined ? { section: section.value } : {}),
        reason,
      });
    });
    return ok ? out : null;
  };

  if (raw.schema_version !== NORMALIZED_DATASHEET_SCHEMA_VERSION) {
    fieldError('schema_version', `\`schema_version\` must be ${NORMALIZED_DATASHEET_SCHEMA_VERSION}`);
  }

  const rawMpn = readRequiredString(raw.mpn, 'mpn');
  if (rawMpn !== null && rawMpn !== mpn) {
    findings.push({
      code: 'DATASHEET_NORMALIZED_MPN_MISMATCH',
      severity: 'error',
      ref,
      message: '`mpn` must match the normalized export filename',
      expected: mpn,
      actual: rawMpn,
    });
  }

  let identity: NormalizedDatasheet['identity'] | null = null;
  if (!isRecord(raw.identity)) {
    fieldError('identity', '`identity` must be an object');
  } else {
    checkAllowedKeys(raw.identity, IDENTITY_KEYS, 'identity');
    let ok = true;
    const manufacturer = readRequiredString(raw.identity.manufacturer, 'identity.manufacturer');
    if (manufacturer === null) ok = false;
    const category = readRequiredString(raw.identity.category, 'identity.category');
    if (category === null) ok = false;
    const packageName = readRequiredString(raw.identity.package, 'identity.package');
    if (packageName === null) ok = false;
    const title = readOptionalString(raw.identity.title, 'identity.title');
    if (!title.ok) ok = false;
    const revision = readOptionalString(raw.identity.revision, 'identity.revision');
    if (!revision.ok) ok = false;
    if (ok && manufacturer !== null && category !== null && packageName !== null) {
      identity = {
        manufacturer,
        ...(title.value !== undefined ? { title: title.value } : {}),
        category,
        package: packageName,
        ...(revision.value !== undefined ? { revision: revision.value } : {}),
      };
    }
  }

  let source: NormalizedDatasheet['source'] | null = null;
  if (sidecar === null) {
    findings.push({
      code: 'DATASHEET_NORMALIZED_SOURCE_MISSING',
      severity: 'error',
      ref,
      message:
        ctx.sidecarError ?? `Datasheet sidecar unavailable for ${mpn}; fetch the datasheet before normalizing it`,
      next_action: `Run \`hwb datasheet fetch ${mpn}\` first, then re-normalize`,
    });
  }
  if (!isRecord(raw.source)) {
    fieldError('source', '`source` must be an object with pdf, sidecar, sha256');
  } else {
    checkAllowedKeys(raw.source, SOURCE_KEYS, 'source');
    let ok = true;
    const pdf = readRequiredString(raw.source.pdf, 'source.pdf');
    if (pdf === null) ok = false;
    const sidecarPath = readRequiredString(raw.source.sidecar, 'source.sidecar');
    if (sidecarPath === null) ok = false;
    const sha = readRequiredString(raw.source.sha256, 'source.sha256');
    if (sha === null) ok = false;
    if (pdf !== null && !isSafeRelativePath(pdf)) {
      fieldError('source.pdf', '`pdf` must be a relative path inside the project');
      ok = false;
    }
    if (sidecarPath !== null && !SIDECAR_REL_PATTERN.test(sidecarPath)) {
      fieldError('source.sidecar', '`sidecar` must be a datasheets/<MPN>.sha256.json path');
      ok = false;
    }
    if (sha !== null && !SHA256_PATTERN.test(sha)) {
      fieldError('source.sha256', '`sha256` must be a 64-character hex digest');
      ok = false;
    }
    if (sidecar !== null && pdf !== null && sidecarPath !== null && sha !== null && ok) {
      if (sidecarPath !== sidecar.sidecarRel) {
        findings.push({
          code: 'DATASHEET_NORMALIZED_SOURCE_MISMATCH',
          severity: 'error',
          ref: `${ref}#source.sidecar`,
          message: 'Normalized export references a different datasheet sidecar than the current MPN sidecar',
          expected: sidecar.sidecarRel,
          actual: sidecarPath,
          next_action: 'Omit `source` in the draft and let `hwb datasheet normalize` bind it from the sidecar',
        });
      }
      if (pdf !== sidecar.file) {
        findings.push({
          code: 'DATASHEET_NORMALIZED_SOURCE_MISMATCH',
          severity: 'error',
          ref: `${ref}#source.pdf`,
          message: 'Normalized export references a different PDF than the current datasheet sidecar',
          expected: sidecar.file,
          actual: pdf,
          next_action: 'Omit `source` in the draft or point it at the sidecar PDF',
        });
      }
      if (sha.toLowerCase() !== sidecar.sha256.toLowerCase()) {
        findings.push({
          code: 'DATASHEET_NORMALIZED_STALE',
          severity: 'error',
          ref: `${ref}#source.sha256`,
          message: 'Normalized export digest differs from the current datasheet sidecar',
          expected: sidecar.sha256,
          actual: sha.toLowerCase(),
          next_action: `Re-extract values and quotes from the current ${mpn} PDF, then re-run \`hwb datasheet normalize\``,
        });
      }
    }
    if (ok && pdf !== null && sidecarPath !== null && sha !== null) {
      source = { pdf, sidecar: sidecarPath, sha256: sha.toLowerCase() };
    }
  }

  let generatedAt: string | null = null;
  if (readRequiredString(raw.generated_at, 'generated_at') !== null) {
    if (parseStrictIsoTimestamp(raw.generated_at) === null) {
      fieldError('generated_at', '`generated_at` must be a strict ISO-8601 timestamp');
    } else {
      generatedAt = (raw.generated_at as string).trim();
    }
  }

  const pins = readPinTable(raw.pins);
  const absoluteMaximum = readParameterList('absolute_maximum', raw.absolute_maximum);
  const recommendedOperating = readParameterList('recommended_operating', raw.recommended_operating);
  const electrical = readParameterList('electrical', raw.electrical);
  const mechanical = readParameterList('mechanical', raw.mechanical);
  const gaps = readGaps(raw.gaps);

  let customSections: Record<string, NormalizedParameter[]> | null = {};
  for (const key of Object.keys(raw)) {
    if (TOP_LEVEL_KEYS.has(key)) continue;
    if (!CUSTOM_SECTION_PATTERN.test(key)) {
      fieldError(
        key,
        'Unknown field (custom parameter sections must be lowercase snake_case arrays of parameter entries)',
      );
      customSections = null;
      continue;
    }
    const parsed = readParameterList(key, raw[key]);
    if (parsed === null) {
      customSections = null;
      continue;
    }
    if (customSections !== null) customSections[key] = parsed;
  }

  let notes: string[] | undefined;
  if (raw.notes !== undefined) {
    if (!Array.isArray(raw.notes)) {
      fieldError('notes', '`notes` must be an array of non-empty strings');
    } else {
      const out: string[] = [];
      let ok = true;
      raw.notes.forEach((note, index) => {
        if (typeof note !== 'string' || note.trim().length === 0) {
          fieldError(`notes[${index}]`, 'Note must be a non-empty string');
          ok = false;
        } else {
          out.push(note.trim());
        }
      });
      if (ok) notes = out;
    }
  }

  if (
    identity !== null &&
    gaps !== null &&
    absoluteMaximum !== null &&
    recommendedOperating !== null &&
    electrical !== null &&
    mechanical !== null &&
    customSections !== null
  ) {
    const template = findDatasheetTemplate(identity.category);
    if (template === null) {
      findings.push({
        code: 'DATASHEET_NORMALIZED_CATEGORY_UNTEMPLATED',
        severity: 'warning',
        ref,
        message: `No completeness template for category "${identity.category}"`,
        next_action:
          'Use a templated category (run `hwb datasheet template`) or rely on base schema + explicit gaps/notes',
      });
    } else {
      const sections: Record<string, NormalizedParameter[]> = {
        absolute_maximum: absoluteMaximum,
        recommended_operating: recommendedOperating,
        electrical,
        mechanical,
        ...customSections,
      };
      for (const param of template.parameters) {
        if (param.required === false) continue;
        const found = param.sections.some((section) =>
          (sections[section] ?? []).some((entry) =>
            templateParamMatchesText(param, `${entry.parameter} ${entry.symbol ?? ''}`),
          ),
        );
        if (found) continue;
        const acknowledged = gaps.some((gap) => {
          if (
            gap.parameter !== undefined &&
            (findDatasheetTemplateParameter(template, gap.parameter) === param ||
              templateParamMatchesText(param, gap.parameter))
          ) {
            return true;
          }
          return gap.section !== undefined && param.sections.includes(gap.section);
        });
        if (acknowledged) continue;
        findings.push({
          code: 'DATASHEET_NORMALIZED_INCOMPLETE',
          severity: 'error',
          ref: `${ref}#gaps`,
          message: `Missing expected ${template.category} parameter "${param.label}" in ${param.sections.join('/')}`,
          expected: `extract "${param.label}" or acknowledge a gap`,
          actual: 'not found in entries or gaps',
          next_action: `Extract "${param.label}" (${param.hint}) or add a gaps entry { parameter: "${param.label}", reason: "..." } (or { section: "${param.sections[0]}", reason: "..." })`,
        });
      }
      for (const gap of gaps) {
        if (gap.parameter === undefined) continue;
        const known = template.parameters.some(
          (param) =>
            findDatasheetTemplateParameter(template, gap.parameter!) === param ||
            templateParamMatchesText(param, gap.parameter!),
        );
        if (!known) {
          findings.push({
            code: 'DATASHEET_NORMALIZED_GAP_UNMATCHED',
            severity: 'warning',
            ref: `${ref}#gaps`,
            message: `Gap "${gap.parameter}" does not match any expected ${template.category} field`,
            next_action: 'Use a template label/key or record it in `notes` / a custom section',
          });
        }
      }
    }
  }

  if (absoluteMaximum !== null && recommendedOperating !== null) {
    recommendedOperating.forEach((rec, index) => {
      for (const abs of absoluteMaximum) {
        if (normalizeText(abs.unit) !== normalizeText(rec.unit)) continue;
        if (normalizeText(abs.conditions ?? '') !== normalizeText(rec.conditions ?? '')) continue;
        const sameParameter = normalizeText(abs.parameter) === normalizeText(rec.parameter);
        const symbolA = normalizeText(abs.symbol ?? '').replace(/\s+/g, '');
        const symbolB = normalizeText(rec.symbol ?? '').replace(/\s+/g, '');
        const sameSymbol = symbolA.length > 0 && symbolA === symbolB;
        if (!sameParameter && !sameSymbol) continue;
        const violations: string[] = [];
        if (typeof abs.min === 'number' && typeof rec.min === 'number' && rec.min < abs.min) {
          violations.push(`recommended min ${rec.min} < absolute maximum min ${abs.min}`);
        }
        if (typeof abs.max === 'number' && typeof rec.max === 'number' && rec.max > abs.max) {
          violations.push(`recommended max ${rec.max} > absolute maximum max ${abs.max}`);
        }
        if (violations.length > 0) {
          findings.push({
            code: 'DATASHEET_NORMALIZED_RECOMMENDED_EXCEEDS_ABS_MAX',
            severity: 'error',
            ref: `${ref}#recommended_operating[${index}]`,
            message: `Recommended operating condition for "${rec.parameter}" falls outside the absolute maximum ratings`,
            expected: 'recommended bounds within absolute maximum bounds',
            actual: violations.join('; '),
            next_action: 'Fix the extracted bounds or keep the distinguishing conditions explicit',
          });
        }
      }
    });
  }

  const pdfSourceLabel = ctx.sidecar?.file ?? `datasheets/${mpn}.pdf`;
  const reader: NormalizedPageReader | null =
    ctx.pageReader !== undefined
      ? ctx.pageReader
      : ctx.pdfAbs !== null
        ? (page) => readPdfPageText(ctx.pdfAbs!, page)
        : null;
  const pageCache = new Map<number, NormalizedPageTextResult>();
  const unavailableReasons = new Map<string, number>();
  for (const target of ctx.verifyQuotes === false ? [] : quoteTargets) {
    if (target.source.quote.trim().length < 6) {
      findings.push({
        code: 'DATASHEET_NORMALIZED_QUOTE_WEAK',
        severity: 'warning',
        ref: `${ref}#${target.path}`,
        message: `Quote is too short to identify the cited value ("${target.source.quote}")`,
        expected: 'a verbatim quote containing the parameter/value row (at least 6 characters)',
        actual: truncateQuote(target.source.quote),
        next_action: 'Widen the quote to include the parameter name and value row',
      });
    }
    if (reader === null) {
      unavailableReasons.set(
        'datasheet PDF path unavailable',
        (unavailableReasons.get('datasheet PDF path unavailable') ?? 0) + 1,
      );
      continue;
    }
    let result = pageCache.get(target.source.page);
    if (result === undefined) {
      result = reader(target.source.page);
      pageCache.set(target.source.page, result);
    }
    if (!result.ok) {
      const reason =
        result.code === 'PDF_MISSING'
          ? 'datasheet PDF not on disk'
          : result.code === 'PDFTOTEXT_UNAVAILABLE'
            ? 'pdftotext not available'
            : 'page text extraction failed';
      unavailableReasons.set(reason, (unavailableReasons.get(reason) ?? 0) + 1);
      continue;
    }
    if (result.text.trim().length === 0) {
      const reason = 'PDF page has no extractable text layer (image-only/scanned drawing)';
      unavailableReasons.set(reason, (unavailableReasons.get(reason) ?? 0) + 1);
      continue;
    }
    if (!quoteMatchesPageText(target.source.quote, result.text)) {
      findings.push({
        code: 'DATASHEET_NORMALIZED_QUOTE_MISMATCH',
        severity: 'error',
        ref: `${ref}#${target.path}`,
        message: `Quote not found on page ${target.source.page} of ${pdfSourceLabel} (whitespace/case-normalized substring check)`,
        expected: `quote present on page ${target.source.page}`,
        actual: truncateQuote(target.source.quote),
        next_action: `Fix the quote/page citation or re-extract page ${target.source.page} with \`pdftotext -layout -f ${target.source.page} -l ${target.source.page} ${pdfSourceLabel} -\``,
      });
    }
  }
  for (const target of valueTargets) {
    if (target.entry.derived === true) continue;
    const tokens = numericTokensInText(target.entry.source.quote);
    for (const boundName of BOUND_NAMES) {
      const boundValue = target.entry[boundName];
      if (typeof boundValue !== 'number') continue;
      if (numberMatchesTokens(boundValue, tokens)) continue;
      findings.push({
        code: 'DATASHEET_NORMALIZED_VALUE_UNVERIFIED',
        severity: 'error',
        ref: `${ref}#${target.path}.source.quote`,
        message: `Numeric ${boundName} value ${boundValue} for "${target.entry.parameter}" does not appear in the cited quote`,
        expected: `cited quote contains ${boundValue} (or derived: true with a note)`,
        actual: `${boundName}=${boundValue}; quote="${truncateQuote(target.entry.source.quote)}"`,
        next_action:
          'Widen the quote to include the value row, correct the value, or set `derived: true` and explain the derivation in `note`',
      });
    }
  }
  if (unavailableReasons.size > 0) {
    const total = [...unavailableReasons.values()].reduce((sum, count) => sum + count, 0);
    findings.push({
      code: 'DATASHEET_NORMALIZED_QUOTE_UNVERIFIED',
      severity: 'warning',
      ref,
      message: `Cannot verify ${total} source quote(s): ${[...unavailableReasons.keys()].join('; ')}`,
      expected: 'datasheet PDF on disk with a text layer and pdftotext available to verify quotes',
      next_action:
        'Keep datasheets/<MPN>.pdf on disk and install poppler-utils (pdftotext); image-only/scanned pages cannot be quote-checked and stay advisory until transcribed against a text-layer PDF',
    });
  }

  const hasErrors = findings.some((finding) => finding.severity === 'error');
  if (
    hasErrors ||
    identity === null ||
    source === null ||
    generatedAt === null ||
    pins === null ||
    absoluteMaximum === null ||
    recommendedOperating === null ||
    electrical === null ||
    mechanical === null ||
    gaps === null ||
    customSections === null
  ) {
    return { findings, document: null };
  }

  const document: NormalizedDatasheet = {
    schema_version: NORMALIZED_DATASHEET_SCHEMA_VERSION,
    mpn,
    identity,
    source,
    generated_at: generatedAt,
    pins,
    absolute_maximum: absoluteMaximum,
    recommended_operating: recommendedOperating,
    electrical,
    mechanical,
    ...customSections,
    ...(notes !== undefined ? { notes } : {}),
    ...(raw.gaps !== undefined ? { gaps } : {}),
  };
  return { findings, document };
};

export const customSectionNames = (document: NormalizedDatasheet): string[] =>
  Object.keys(document).filter((key) => !TOP_LEVEL_KEYS.has(key));

export const countNormalizedDocument = (document: NormalizedDatasheet): NormalizedDatasheetCounts => ({
  pins: document.pins.entries.length,
  absolute_maximum: document.absolute_maximum.length,
  recommended_operating: document.recommended_operating.length,
  electrical: document.electrical.length,
  mechanical: document.mechanical.length,
  custom_sections: customSectionNames(document).length,
  gaps: document.gaps?.length ?? 0,
});

type LoadedSidecar =
  { ok: true; sidecarRel: string; file: string; sha256: string; pdfAbs: string } | { ok: false; message: string };

const loadSidecar = (root: string, mpn: string): LoadedSidecar => {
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
  if (!SHA256_PATTERN.test(sha)) {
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

export type NormalizeDatasheetOptions = {
  write?: boolean;
  now?: string;
  pageReader?: NormalizedPageReader;
};

export type NormalizeDatasheetResult = {
  mpn: string;
  output: string;
  written: boolean;
  source: { pdf: string; sidecar: string; sha256: string };
  counts: NormalizedDatasheetCounts;
  findings: Finding[];
};

/**
 * Validate an agent-authored normalized datasheet draft, bind its source digest to the MPN
 * sidecar, stamp `generated_at`, and (unless `write: false`) write `datasheets/normalized/<MPN>.json`.
 * Never touches locks; normalized exports are advisory drafts.
 */
export const normalizeDatasheet = (
  projectDir: string,
  mpn: string,
  draft: unknown,
  options: NormalizeDatasheetOptions = {},
): NormalizeDatasheetResult => {
  if (!MPN_PATTERN.test(mpn)) {
    throw new Error(`MPN must be a simple part id (letters, digits, . _ -): ${mpn}`);
  }
  const root = resolve(projectDir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`Project directory does not exist: ${root}`);
  }
  const loaded = loadSidecar(root, mpn);
  if (!loaded.ok) throw new Error(loaded.message);

  const output = `${NORMALIZED_DATASHEET_DIR}/${mpn}.json`;
  const now = options.now ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  let working: unknown = draft;
  if (isRecord(draft)) {
    working = {
      ...draft,
      generated_at: now,
      ...(draft.source === undefined
        ? { source: { pdf: loaded.file, sidecar: loaded.sidecarRel, sha256: loaded.sha256 } }
        : {}),
    };
  }
  const ctx: NormalizedDocumentContext = {
    mpn,
    ref: output,
    sidecar: { sidecarRel: loaded.sidecarRel, file: loaded.file, sha256: loaded.sha256 },
    pdfAbs: loaded.pdfAbs,
    ...(options.pageReader !== undefined ? { pageReader: options.pageReader } : {}),
  };
  const { findings, document } = validateNormalizedDatasheetDocument(working, ctx);
  const hasErrors = findings.some((finding) => finding.severity === 'error');
  let written = false;
  if (options.write !== false && !hasErrors && document !== null) {
    const outputAbs = resolve(root, output);
    if (!isContainedPath(root, outputAbs)) {
      throw new Error(`Normalized datasheet output path escapes the project: ${output}`);
    }
    mkdirSync(dirname(outputAbs), { recursive: true });
    writeFileSync(outputAbs, `${JSON.stringify(document, null, 2)}\n`, 'utf8');
    written = true;
  }
  return {
    mpn,
    output,
    written,
    source: { pdf: loaded.file, sidecar: loaded.sidecarRel, sha256: loaded.sha256 },
    counts: document !== null ? countNormalizedDocument(document) : EMPTY_COUNTS,
    findings,
  };
};

export type NormalizedDatasheetCheckResult = {
  mpn: string;
  path: string;
  exists: boolean;
  findings: Finding[];
  counts: NormalizedDatasheetCounts | null;
};

export type LoadedNormalizedDatasheet = NormalizedDatasheetCheckResult & {
  document: NormalizedDatasheet | null;
};

export type NormalizedDatasheetLoadOptions = {
  pageReader?: NormalizedPageReader;
  /** Set false for metadata-only reads that must not spawn `pdftotext` for quote checks. */
  verifyQuotes?: boolean;
};

export const loadNormalizedDatasheet = (
  projectDir: string,
  mpn: string,
  options: NormalizedDatasheetLoadOptions = {},
): LoadedNormalizedDatasheet => {
  const root = resolve(projectDir);
  const rel = `${NORMALIZED_DATASHEET_DIR}/${mpn}.json`;
  const abs = join(root, rel);
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    return { mpn, path: rel, exists: false, findings: [], counts: null, document: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(abs, 'utf8'));
  } catch (error) {
    return {
      mpn,
      path: rel,
      exists: true,
      counts: null,
      document: null,
      findings: [
        {
          code: 'DATASHEET_NORMALIZED_PARSE',
          severity: 'error',
          ref: rel,
          message: error instanceof Error ? error.message : String(error),
          next_action: 'Rewrite valid JSON with `hwb datasheet normalize <MPN> --file <draft.json>`',
        },
      ],
    };
  }
  const loaded = loadSidecar(root, mpn);
  const ctx: NormalizedDocumentContext = {
    mpn,
    ref: rel,
    sidecar: loaded.ok ? { sidecarRel: loaded.sidecarRel, file: loaded.file, sha256: loaded.sha256 } : null,
    ...(loaded.ok ? {} : { sidecarError: loaded.message }),
    pdfAbs: loaded.ok ? loaded.pdfAbs : null,
    ...(options.pageReader !== undefined ? { pageReader: options.pageReader } : {}),
    ...(options.verifyQuotes !== undefined ? { verifyQuotes: options.verifyQuotes } : {}),
  };
  const { findings, document } = validateNormalizedDatasheetDocument(parsed, ctx);
  return {
    mpn,
    path: rel,
    exists: true,
    findings,
    counts: document !== null ? countNormalizedDocument(document) : null,
    document,
  };
};

export const validateNormalizedDatasheetFile = (
  projectDir: string,
  mpn: string,
  options: NormalizedDatasheetLoadOptions = {},
): NormalizedDatasheetCheckResult => {
  const loaded = loadNormalizedDatasheet(projectDir, mpn, options);
  return {
    mpn: loaded.mpn,
    path: loaded.path,
    exists: loaded.exists,
    findings: loaded.findings,
    counts: loaded.counts,
  };
};

export const listNormalizedDatasheets = (
  projectDir: string,
  options: NormalizedDatasheetLoadOptions = {},
): LoadedNormalizedDatasheet[] => {
  const root = resolve(projectDir);
  const dir = join(root, NORMALIZED_DATASHEET_DIR);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
    .sort();
  return files.map((name) => loadNormalizedDatasheet(root, name.slice(0, -'.json'.length), options));
};

export const checkNormalizedDatasheets = (
  projectDir: string,
  mpn?: string,
  options: NormalizedDatasheetLoadOptions = {},
): { results: NormalizedDatasheetCheckResult[] } => {
  const root = resolve(projectDir);
  if (mpn !== undefined) {
    if (!MPN_PATTERN.test(mpn)) {
      throw new Error(`MPN must be a simple part id (letters, digits, . _ -): ${mpn}`);
    }
    const loaded = loadNormalizedDatasheet(root, mpn, options);
    const findings = [...loaded.findings];
    if (!loaded.exists) {
      findings.push({
        code: 'DATASHEET_NORMALIZED_MISSING',
        severity: 'error',
        ref: loaded.path,
        message: `Normalized datasheet export not found for ${mpn}`,
        next_action: `Author a draft and run \`hwb datasheet normalize ${mpn} --file <draft.json>\`; see docs/conventions/datasheets.md`,
      });
    }
    return {
      results: [{ mpn: loaded.mpn, path: loaded.path, exists: loaded.exists, findings, counts: loaded.counts }],
    };
  }
  return {
    results: listNormalizedDatasheets(root, options).map((loaded) => ({
      mpn: loaded.mpn,
      path: loaded.path,
      exists: loaded.exists,
      findings: loaded.findings,
      counts: loaded.counts,
    })),
  };
};

/** Project-wide normalized-datasheet checks used by `hwb validate`. */
export const validateNormalizedDatasheets = (projectDir: string): Finding[] => {
  const { results } = checkNormalizedDatasheets(projectDir);
  return results.flatMap((result) => result.findings);
};
