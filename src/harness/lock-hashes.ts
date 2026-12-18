import { createHash } from 'node:crypto';

/**
 * Canonical, content-addressed lock hashes.
 *
 * Pinout hash: JSON object of pin -> function with keys in codepoint order and
 * values stringified, no insignificant whitespace. SHA-256 hex (lowercase).
 *
 * Evidence hash: each evidence object is reduced to the known citation fields
 * (in a fixed order, only when present), scalar strings are trimmed and have
 * internal whitespace collapsed, `sha256` / `pdf_page_text_sha256` are
 * lowercased, and `page` is stringified. The canonical entries are sorted by
 * their canonical JSON text, then serialized as a compact JSON array and
 * hashed with SHA-256 (lowercase hex).
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const codepointCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const sha256Hex = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

/** Trim a string and collapse all internal whitespace runs to one space. */
export const normalizeCanonicalText = (value: string): string =>
  value.trim().replace(/\s+/g, ' ');

const normalizeHashText = (value: string): string => value.trim().toLowerCase();

const canonicalStringValue = (value: unknown): string => {
  if (typeof value === 'string') return normalizeCanonicalText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return normalizeCanonicalText(String(value ?? ''));
};

/** Return a new pinout object with codepoint-sorted keys and string values. */
export const canonicalPinout = (pinout: Record<string, unknown>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const key of Object.keys(pinout).sort(codepointCompare)) {
    const value = pinout[key];
    out[key] = typeof value === 'string' ? value : String(value ?? '');
  }
  return out;
};

export const canonicalPinoutJson = (pinout: Record<string, unknown>): string =>
  JSON.stringify(canonicalPinout(pinout));

export const pinoutSha256 = (pinout: Record<string, unknown>): string =>
  sha256Hex(canonicalPinoutJson(pinout));

const EVIDENCE_FIELDS = [
  'type',
  'mpn',
  'page',
  'section',
  'sha256_file',
  'sha256',
  'quote',
  'pdf_page_text_sha256',
] as const;

type EvidenceField = (typeof EVIDENCE_FIELDS)[number];

export const canonicalEvidenceEntry = (entry: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const field of EVIDENCE_FIELDS) {
    if (!(field in entry)) continue;
    const value = entry[field];
    if (value === undefined || value === null) continue;
    if (field === 'sha256' || field === 'pdf_page_text_sha256') {
      out[field] = typeof value === 'string' ? normalizeHashText(value) : canonicalStringValue(value);
      continue;
    }
    // `page` is normalized to a string so YAML `page: 3` and `page: "3"` agree.
    out[field] = canonicalStringValue(value);
  }
  return out;
};

export const canonicalEvidenceJson = (evidence: unknown): string => {
  const entries = Array.isArray(evidence) ? evidence.filter(isRecord) : [];
  const serialized = entries
    .map((entry) => JSON.stringify(canonicalEvidenceEntry(entry)))
    .sort(codepointCompare);
  return `[${serialized.join(',')}]`;
};

export const evidenceSha256 = (evidence: unknown): string =>
  sha256Hex(canonicalEvidenceJson(evidence));

/** Explicit field-name aliases matching lock YAML headings. */
export const pinout_sha256 = pinoutSha256;
export const evidence_sha256 = evidenceSha256;

/** Convenience bundle for lock tooling/tests. */
export const lockHashes = (
  pinout: Record<string, unknown>,
  evidence: unknown,
): { pinout_sha256: string; evidence_sha256: string } => ({
  pinout_sha256: pinoutSha256(pinout),
  evidence_sha256: evidenceSha256(evidence),
});

/** Type-only helper export used by callers that do not need runtime values. */
export type CanonicalEvidenceField = EvidenceField;
