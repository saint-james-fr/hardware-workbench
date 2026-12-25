// Compile / LVS status shared by the desk UI, the workspace pages and the bridge protocol.

import type { FindingPlace } from '../engine/compile/lvs/placement';

export type LvsSeverity = 'error' | 'warning';

export type LvsFinding = {
  severity: LvsSeverity;
  code: string;
  ref: string;
  message: string;
  /** Where it is on the board, when the check knows. */
  place?: FindingPlace;
};

export type LvsStatus = {
  /** True only when there are no findings at all (errors or warnings). */
  ok: boolean;
  errors: number;
  warnings: number;
  findings: LvsFinding[];
};

/** Normalize raw LVS findings into a stable, serializable status for UI and postMessage. */
export const lvsStatusOf = (
  findings: readonly { severity?: unknown; code?: unknown; ref?: unknown; message?: unknown; place?: FindingPlace }[],
): LvsStatus => {
  const list: LvsFinding[] = findings.map((f) => ({
    severity: f.severity === 'warning' ? 'warning' : 'error',
    code: String(f.code ?? ''),
    ref: String(f.ref ?? ''),
    message: String(f.message ?? ''),
    ...(f.place ? { place: f.place } : {}),
  }));
  const errors = list.filter((f) => f.severity === 'error').length;
  return { ok: list.length === 0, errors, warnings: list.length - errors, findings: list };
};

export const lvsCountText = (status: LvsStatus): string => {
  const parts: string[] = [];
  if (status.errors > 0) parts.push(`${status.errors} error${status.errors === 1 ? '' : 's'}`);
  if (status.warnings > 0) parts.push(`${status.warnings} warning${status.warnings === 1 ? '' : 's'}`);
  return parts.join(', ');
};

export const lvsSummaryText = (status: LvsStatus): string =>
  status.ok ? 'Layout matches YAML netlist' : `Layout does not match YAML netlist — ${lvsCountText(status)}`;

const TITLES: Record<string, string> = {
  'open-net': 'Not connected',
  'nc-connected': 'Should be unconnected',
  'desk-only': 'Only on the desk',
  'not-run': 'Not checked',
};

/** `short-circuit` → "Short circuit". */
export const lvsTitle = (f: LvsFinding): string =>
  TITLES[f.code] ?? f.code.charAt(0).toUpperCase() + f.code.slice(1).replaceAll('-', ' ');

export const formatLvsFinding = (f: LvsFinding): string =>
  `[${f.severity === 'error' ? 'ERROR' : 'WARNING'}] [${f.code}] ${f.ref} — ${f.message}`;

/** Clipboard text for the wiring check list's copy action. */
export const formatLvsClipboard = (status: LvsStatus): string => {
  if (status.ok) return 'Compile / LVS: OK — layout matches YAML netlist';
  return [`Compile / LVS — ${lvsCountText(status)}`, ...status.findings.map(formatLvsFinding)].join('\n');
};

const isLvsFinding = (value: unknown): value is LvsFinding => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const f = value as Record<string, unknown>;
  return (
    (f.severity === 'error' || f.severity === 'warning') &&
    typeof f.code === 'string' &&
    typeof f.ref === 'string' &&
    typeof f.message === 'string'
  );
};

export const isLvsStatus = (value: unknown): value is LvsStatus => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.ok === 'boolean' &&
    typeof s.errors === 'number' &&
    Number.isInteger(s.errors) &&
    s.errors >= 0 &&
    typeof s.warnings === 'number' &&
    Number.isInteger(s.warnings) &&
    s.warnings >= 0 &&
    Array.isArray(s.findings) &&
    s.findings.every(isLvsFinding)
  );
};
