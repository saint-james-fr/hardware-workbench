// Desk <-> workspace bridge protocol. Shared by the embedded 3D app and /workspace pages.
// Same-origin iframe postMessage + window.hwbDesk expose the same message shapes.

export type DeskProbePoint =
  | { ref: string; pin?: string | number; hole?: string }
  | { ref?: string; hole: string }
  | { net: string };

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

export type DeskState = {
  ready: boolean;
  projectId: string | null;
  variantId: string | null;
  embed: string | null;
  selection: DeskSelection;
  focus: DeskFocus;
  partRefs: string[];
};

export type WorkspaceToDeskMessage =
  | { type: 'hwb:focus'; focus: DeskFocus }
  | { type: 'hwb:clear' }
  | { type: 'hwb:frame'; ref?: string }
  | { type: 'hwb:frame-instrument' }
  | { type: 'hwb:ping' };

export type DeskToWorkspaceMessage =
  | { type: 'hwb:ready'; projectId: string | null; variantId: string | null }
  | { type: 'hwb:selection'; selection: DeskSelection }
  | { type: 'hwb:focus-applied'; focus: DeskFocus }
  | {
      type: 'hwb:instrument-applied';
      instrument: DeskInstrument;
      meterId: string;
      created: boolean;
    }
  | { type: 'hwb:error'; message: string };

export const HWB_BRIDGE_SOURCE = 'hwb-desk-bridge' as const;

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
  if (m.type === 'hwb:clear' || m.type === 'hwb:ping' || m.type === 'hwb:frame-instrument') return true;
  if (m.type === 'hwb:frame') return m.ref === undefined || typeof m.ref === 'string';
  return false;
};

export const isDeskToWorkspaceMessage = (value: unknown): value is DeskToWorkspaceMessage => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const m = value as Record<string, unknown>;
  if (m.type === 'hwb:ready') {
    return (m.projectId === null || typeof m.projectId === 'string') && (m.variantId === null || typeof m.variantId === 'string');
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
  if (m.type === 'hwb:focus-applied') return isDeskFocus(m.focus);
  if (m.type === 'hwb:instrument-applied') {
    return (
      isDeskInstrument(m.instrument) &&
      typeof m.meterId === 'string' &&
      m.meterId.length > 0 &&
      typeof m.created === 'boolean'
    );
  }
  if (m.type === 'hwb:error') return typeof m.message === 'string';
  return false;
};
