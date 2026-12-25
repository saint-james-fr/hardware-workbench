// Desk <-> workspace bridge protocol. Shared by the embedded 3D app and /workspace pages.
// Same-origin iframe postMessage + window.hwbDesk expose the same message shapes.

import { isLvsStatus, type LvsStatus } from './lvs';

export type DeskProbePoint =
  { ref: string; pin?: string | number; hole?: string } | { ref?: string; hole: string } | { net: string };

export const DESK_METER_MODES = ['off', 'dcv', 'acv', 'hz', 'ohm', 'diode', 'cont', 'ma', 'a'] as const;
export type DeskMeterMode = (typeof DESK_METER_MODES)[number];

export type DeskInstrument = {
  kind: 'multimeter';
  mode: DeskMeterMode;
};

export type DeskFocus =
  | { kind: 'part'; ref: string }
  | { kind: 'probes'; red: DeskProbePoint; black?: DeskProbePoint; instrument?: DeskInstrument }
  | { kind: 'clear' };

export type DeskSelection = {
  refs: string[];
  nets: string[];
  holes: string[];
  summary?: string;
};

export type DeskHoleRef = { board: string; hole: string };

/** Physical probe placement resolved from a logical Bench probe target (same-strip reroute when covered). */
export type DeskProbePlacement = {
  role: 'red' | 'black';
  /** Original logical probe label, e.g. `U9.2`. */
  targetLabel: string;
  targetHole: DeskHoleRef | null;
  /** Physical hole the guided marker/cable should point to (same as targetHole when not adjusted). */
  probeHole: DeskHoleRef | null;
  adjusted: boolean;
  /** Human/agent-readable reason, e.g. `target hole is under a component body; probe an exposed hole on the same strip`. */
  reason: string | null;
};

export type DeskInstrumentPowerAction = 'on' | 'off' | 'unchanged';

/** Live simulated value shown by the desk multimeter; lets Bench show simulated vs measured side by side. */
export type DeskMeterReading = {
  meterId: string;
  mode: DeskMeterMode;
  text: string;
  unit: string;
  /** Base-unit value when finite; null for OL / non-finite readings. */
  value: number | null;
  beep: boolean;
  circuitOn: boolean;
  paused: boolean;
};

export type DeskState = {
  ready: boolean;
  projectId: string | null;
  variantId: string | null;
  embed: string | null;
  selection: DeskSelection;
  focus: DeskFocus;
  partRefs: string[];
  /** Resolved physical probe placements for the current probe focus (empty otherwise). */
  probePlacements?: DeskProbePlacement[];
};

export type WorkspaceToDeskMessage =
  | { type: 'hwb:focus'; focus: DeskFocus }
  | { type: 'hwb:clear' }
  | { type: 'hwb:frame'; ref?: string }
  | { type: 'hwb:frame-instrument' }
  | { type: 'hwb:controls'; right: number; top: number }
  /** Open (or close) the desk's list of LVS findings. */
  | { type: 'hwb:show-lvs' }
  | { type: 'hwb:ping' };

export type DeskToWorkspaceMessage =
  | { type: 'hwb:ready'; projectId: string | null; variantId: string | null }
  | { type: 'hwb:selection'; selection: DeskSelection }
  | { type: 'hwb:focus-applied'; focus: DeskFocus; probes?: DeskProbePlacement[] }
  | {
      type: 'hwb:instrument-applied';
      instrument: DeskInstrument;
      meterId: string;
      created: boolean;
      /** Auto-wired lead roles (empty for current modes / no probes). */
      wiredRoles?: Array<'red' | 'black'>;
      /** Power policy applied for this test kind. */
      powerAction?: DeskInstrumentPowerAction;
      circuitOn?: boolean;
      paused?: boolean;
      /** Concise note when automation is restricted (e.g. current mode needs series wiring). */
      note?: string | null;
    }
  | { type: 'hwb:meter-reading'; reading: DeskMeterReading }
  | { type: 'hwb:lvs'; status: LvsStatus | null }
  | { type: 'hwb:error'; message: string };

export const isDeskProbePoint = (value: unknown): value is DeskProbePoint => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  if (typeof p.net === 'string' && p.net.trim()) return true;
  if (typeof p.hole === 'string' && p.hole.trim()) return true;
  return typeof p.ref === 'string' && p.ref.trim().length > 0;
};

export const isDeskMeterMode = (value: unknown): value is DeskMeterMode =>
  typeof value === 'string' && (DESK_METER_MODES as readonly string[]).includes(value);

export const isDeskInstrument = (value: unknown): value is DeskInstrument => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const i = value as Record<string, unknown>;
  return i.kind === 'multimeter' && isDeskMeterMode(i.mode);
};

export const isDeskHoleRef = (value: unknown): value is DeskHoleRef => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const h = value as Record<string, unknown>;
  return (
    typeof h.board === 'string' && h.board.trim().length > 0 && typeof h.hole === 'string' && h.hole.trim().length > 0
  );
};

export const isDeskProbePlacement = (value: unknown): value is DeskProbePlacement => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  if (p.role !== 'red' && p.role !== 'black') return false;
  if (typeof p.targetLabel !== 'string' || p.targetLabel.trim().length === 0) return false;
  if (p.targetHole !== null && !isDeskHoleRef(p.targetHole)) return false;
  if (p.probeHole !== null && !isDeskHoleRef(p.probeHole)) return false;
  if (typeof p.adjusted !== 'boolean') return false;
  if (p.reason !== null && typeof p.reason !== 'string') return false;
  return true;
};

const isPowerAction = (value: unknown): value is DeskInstrumentPowerAction =>
  value === 'on' || value === 'off' || value === 'unchanged';

export const isDeskMeterReading = (value: unknown): value is DeskMeterReading => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.meterId === 'string' &&
    r.meterId.trim().length > 0 &&
    isDeskMeterMode(r.mode) &&
    typeof r.text === 'string' &&
    typeof r.unit === 'string' &&
    (r.value === null || (typeof r.value === 'number' && Number.isFinite(r.value))) &&
    typeof r.beep === 'boolean' &&
    typeof r.circuitOn === 'boolean' &&
    typeof r.paused === 'boolean'
  );
};

export const isDeskFocus = (value: unknown): value is DeskFocus => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const f = value as Record<string, unknown>;
  if (f.kind === 'clear') return true;
  if (f.kind === 'part') return typeof f.ref === 'string' && f.ref.trim().length > 0;
  if (f.kind === 'probes') {
    if (!isDeskProbePoint(f.red)) return false;
    if (f.black !== undefined && !isDeskProbePoint(f.black)) return false;
    return f.instrument === undefined || isDeskInstrument(f.instrument);
  }
  return false;
};

export const isWorkspaceToDeskMessage = (value: unknown): value is WorkspaceToDeskMessage => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const m = value as Record<string, unknown>;
  if (m.type === 'hwb:focus') return isDeskFocus(m.focus);
  if (m.type === 'hwb:clear' || m.type === 'hwb:ping' || m.type === 'hwb:show-lvs' || m.type === 'hwb:frame-instrument')
    return true;
  if (m.type === 'hwb:frame') return m.ref === undefined || typeof m.ref === 'string';
  if (m.type === 'hwb:controls') {
    return (
      typeof m.right === 'number' && Number.isFinite(m.right) && typeof m.top === 'number' && Number.isFinite(m.top)
    );
  }
  return false;
};

export const isDeskToWorkspaceMessage = (value: unknown): value is DeskToWorkspaceMessage => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const m = value as Record<string, unknown>;
  if (m.type === 'hwb:ready') {
    return (
      (m.projectId === null || typeof m.projectId === 'string') &&
      (m.variantId === null || typeof m.variantId === 'string')
    );
  }
  if (m.type === 'hwb:selection') {
    const s = m.selection as Record<string, unknown> | undefined;
    return (
      !!s &&
      Array.isArray(s.refs) &&
      Array.isArray(s.nets) &&
      Array.isArray(s.holes) &&
      s.refs.every((x) => typeof x === 'string') &&
      s.nets.every((x) => typeof x === 'string') &&
      s.holes.every((x) => typeof x === 'string')
    );
  }
  if (m.type === 'hwb:focus-applied') {
    if (!isDeskFocus(m.focus)) return false;
    if (m.probes === undefined) return true;
    return Array.isArray(m.probes) && m.probes.every(isDeskProbePlacement);
  }
  if (m.type === 'hwb:instrument-applied') {
    if (
      !isDeskInstrument(m.instrument) ||
      typeof m.meterId !== 'string' ||
      m.meterId.length === 0 ||
      typeof m.created !== 'boolean'
    )
      return false;
    if (m.wiredRoles !== undefined) {
      if (!Array.isArray(m.wiredRoles) || m.wiredRoles.some((role) => role !== 'red' && role !== 'black')) return false;
    }
    if (m.powerAction !== undefined && !isPowerAction(m.powerAction)) return false;
    if (m.circuitOn !== undefined && typeof m.circuitOn !== 'boolean') return false;
    if (m.paused !== undefined && typeof m.paused !== 'boolean') return false;
    if (m.note !== undefined && m.note !== null && typeof m.note !== 'string') return false;
    return true;
  }
  if (m.type === 'hwb:meter-reading') return isDeskMeterReading(m.reading);
  if (m.type === 'hwb:lvs') return m.status === null || isLvsStatus(m.status);
  if (m.type === 'hwb:error') return typeof m.message === 'string';
  return false;
};
