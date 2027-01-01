// Pure Bench page view-model helpers: scenario/step status, probe labels/focus, logging and diagnosis prompts.

import type {
  DebugProbePoint,
  DebugScenarioView,
  DebugStep,
  WorkspaceBenchEventInput,
} from '../../shared/workspace-types';
import type { DeskFocus, DeskProbePoint, DeskSelection, WorkspaceToDeskMessage } from '../../shared/desk-bridge';
import { isDeskProbePoint } from '../../shared/desk-bridge';
import { isMeterMode } from '../../engine/meter';
import { parseReading, type BenchStepKind } from '../../shared/bench-checklist';

export type BenchResult = 'pass' | 'fail' | 'skip';
export type BenchStepStatusKind = 'pass' | 'fail' | 'skip' | 'open' | 'pending';
export type BenchScenarioStep = DebugStep & {
  status: 'pass' | 'fail' | 'skip' | null;
  lastEvent?: Record<string, unknown> | null;
};

export { isTrustedDeskEvent } from '../desk-message';

export function scenarioSteps(scenario: DebugScenarioView): BenchScenarioStep[] {
  return scenario.steps as unknown as BenchScenarioStep[];
}
export type ProbeLabelInput = {
  ref?: string | null;
  pin?: string | number | null;
  hole?: string | null;
  net?: string | null;
};

export type MeterModeDetail = {
  label: string;
  jack: 'V' | 'mA' | 'A' | null;
  jackLabel: string;
  hint: string;
};

/** Human guidance for every multimeter dial position modeled by the 3D desk. */
export const METER_MODE_DETAILS: Record<string, MeterModeDetail> = {
  off: {
    label: 'Off',
    jack: null,
    jackLabel: '—',
    hint: 'The multimeter is switched off; select an active mode to take a reading.',
  },
  dcv: {
    label: 'DC volts',
    jack: 'V',
    jackLabel: 'V Ω',
    hint: 'DC voltage: red lead in the V Ω jack, black in COM. Place the meter across (in parallel with) the two points.',
  },
  acv: {
    label: 'AC volts',
    jack: 'V',
    jackLabel: 'V Ω',
    hint: 'AC voltage: red lead in V Ω, black in COM — measure across the two points.',
  },
  hz: {
    label: 'Frequency',
    jack: 'V',
    jackLabel: 'V Ω',
    hint: 'Frequency: red lead in V Ω, black in COM — measure the clock signal across the two points.',
  },
  ohm: {
    label: 'Resistance',
    jack: 'V',
    jackLabel: 'V Ω',
    hint: 'Resistance: power off, red lead in V Ω, black in COM — the meter injects a small test current, so measure in circuit only when unpowered.',
  },
  diode: {
    label: 'Diode test',
    jack: 'V',
    jackLabel: 'V Ω',
    hint: 'Diode test: power off, red lead in V Ω, black in COM — red on the anode, black on the cathode for a forward drop.',
  },
  cont: {
    label: 'Continuity',
    jack: 'V',
    jackLabel: 'V Ω',
    hint: 'Continuity: power off, red lead in V Ω, black in COM — a steady beep below 50 Ω; caps may beep briefly.',
  },
  ma: {
    label: 'Milliamps',
    jack: 'mA',
    jackLabel: 'mA',
    hint: 'Current in series: red lead in the mA jack, black in COM. Never put the leads across a supply in current mode.',
  },
  a: {
    label: 'Amps',
    jack: 'A',
    jackLabel: '10 A',
    hint: 'Current in series: red lead in the 10 A jack, black in COM. Never put the leads across a supply in current mode.',
  },
};

// ---------------------------------------------------------------------------
// Pure helpers (exported for focused tests; no DOM access)
// ---------------------------------------------------------------------------

export function stepKey(step: number | string): string {
  return String(step);
}

/** Map a debug-scenario probe target onto the desk bridge probe point shape. */
export function mapDebugProbeToDesk(probe: DebugProbePoint | null | undefined): DeskProbePoint | null {
  if (!probe || typeof probe !== 'object') return null;
  const ref = typeof probe.ref === 'string' ? probe.ref.trim() : '';
  const pinValue =
    probe.pin !== undefined && probe.pin !== null && String(probe.pin).trim().length ? probe.pin : undefined;
  const hole = typeof probe.hole === 'string' ? probe.hole.trim() : '';
  const net = typeof probe.net === 'string' ? probe.net.trim() : '';
  let mapped: DeskProbePoint | null = null;
  if (ref) {
    mapped = {
      ref,
      ...(pinValue !== undefined ? { pin: pinValue } : {}),
      ...(hole ? { hole } : {}),
    };
  } else if (hole) {
    mapped = { hole };
  } else if (net) {
    mapped = { net };
  }
  if (!mapped || !isDeskProbePoint(mapped)) return null;
  return mapped;
}

/** Accessible plain-text label for a red/black probe target. */
export function formatProbeLabel(point: ProbeLabelInput | null | undefined): string {
  if (!point) return 'Not set';
  const parts: string[] = [];
  const ref = typeof point.ref === 'string' ? point.ref.trim() : '';
  const pin =
    point.pin !== undefined && point.pin !== null && String(point.pin).trim().length ? String(point.pin).trim() : '';
  const hole = typeof point.hole === 'string' ? point.hole.trim() : '';
  const net = typeof point.net === 'string' ? point.net.trim() : '';
  if (ref) parts.push(ref);
  if (pin) parts.push(`pin ${pin}`);
  if (hole) parts.push(hole);
  if (net) parts.push(`net ${net}`);
  return parts.length ? parts.join(' · ') : 'Not set';
}

/** Focus to send to the desk for a step: probes first, then first ref, else clear. */
export function buildDeskFocusForStep(
  step: DebugStep | null | undefined,
  fallbackRefs: readonly string[] = [],
): DeskFocus {
  if (!step) return { kind: 'clear' };
  const red = mapDebugProbeToDesk(step.probes?.red);
  if (red) {
    const black = mapDebugProbeToDesk(step.probes?.black);
    const instrument =
      step.instrument?.kind === 'multimeter' && isMeterMode(step.instrument.mode)
        ? ({ kind: 'multimeter', mode: step.instrument.mode } as const)
        : undefined;
    const base = black ? { kind: 'probes' as const, red, black } : { kind: 'probes' as const, red };
    return instrument ? { ...base, instrument } : base;
  }
  const refs = Array.isArray(step.refs) ? step.refs : [];
  const ref = refs.find((r): r is string => typeof r === 'string' && r.trim().length > 0);
  if (ref) return { kind: 'part', ref: ref.trim() };
  const fallback = fallbackRefs.find((r): r is string => typeof r === 'string' && r.trim().length > 0);
  if (fallback) return { kind: 'part', ref: fallback.trim() };
  return { kind: 'clear' };
}

/** Frame message for the step (targets its first ref, else its red probe ref). */
export function buildFrameMessageForStep(step: DebugStep | null | undefined): WorkspaceToDeskMessage {
  // Probe steps frame the tight probe overlay box (centered on the point to touch); only
  // part-only steps frame a named ref.
  if (step?.probes?.red || step?.probes?.black) return { type: 'hwb:frame' };
  const refs = step && Array.isArray(step.refs) ? step.refs : [];
  const firstRef = refs.find((r): r is string => typeof r === 'string' && r.trim().length > 0);
  return firstRef ? { type: 'hwb:frame', ref: firstRef.trim() } : { type: 'hwb:frame' };
}

/** Short human-readable description of an applied desk focus (used in subtle desk status). */
export function describeDeskFocus(focus: DeskFocus): string {
  if (focus.kind === 'clear') return 'cleared';
  if (focus.kind === 'part') return `part ${focus.ref}`;
  const black = focus.black ? ` · black ${formatProbeLabel(focus.black)}` : '';
  return `red ${formatProbeLabel(focus.red)}${black}`;
}

/**
 * Derive per-step chip statuses from logged results: `open` marks the first unresolved step,
 * later unlogged steps are `pending`; pass/fail/skip come straight from the last event.
 */
export function deriveStepStatuses(steps: Array<{ status?: 'pass' | 'fail' | 'skip' | null }>): BenchStepStatusKind[] {
  let unresolved = false;
  return steps.map((step) => {
    const status = step.status ?? null;
    if (status === 'pass' || status === 'fail' || status === 'skip') {
      if (status === 'fail') unresolved = true;
      return status;
    }
    const kind: BenchStepStatusKind = unresolved ? 'pending' : 'open';
    unresolved = true;
    return kind;
  });
}

/** Default active step when a scenario opens: first fail, else first unlogged step, else first. */
export function defaultStepKey(
  steps: Array<{ step: number | string; status?: 'pass' | 'fail' | 'skip' | null }>,
): string | null {
  const fail = steps.find((s) => (s.status ?? null) === 'fail');
  if (fail) return stepKey(fail.step);
  const open = steps.find((s) => (s.status ?? null) === null);
  if (open) return stepKey(open.step);
  const first = steps[0];
  return first ? stepKey(first.step) : null;
}

/** Key of the step directly after `current` in procedure order, or null when it is the last step. */
export function nextStepKeyAfter(steps: Array<{ step: number | string }>, current: number | string): string | null {
  const currentKey = stepKey(current);
  const index = steps.findIndex((s) => stepKey(s.step) === currentKey);
  if (index < 0) return null;
  const next = steps[index + 1];
  return next ? stepKey(next.step) : null;
}

/** Flatten refs/nets/holes selection into a de-duplicated string list for bench events. */
export function selectionTokens(selection: DeskSelection | null | undefined): string[] {
  if (!selection) return [];
  const out: string[] = [];
  for (const raw of [...selection.refs, ...selection.nets, ...selection.holes]) {
    if (typeof raw !== 'string') continue;
    const value = raw.trim();
    if (value && !out.includes(value)) out.push(value);
  }
  return out;
}

/** Human-readable selection summary for prompts and chips. */
export function selectionSummary(selection: DeskSelection | null | undefined): string {
  if (!selection) return 'nothing selected';
  const refs = selection.refs.filter((x) => typeof x === 'string' && x.trim());
  const nets = selection.nets.filter((x) => typeof x === 'string' && x.trim());
  const holes = selection.holes.filter((x) => typeof x === 'string' && x.trim());
  if (!refs.length && !nets.length && !holes.length) return 'nothing selected';
  const parts: string[] = [];
  if (refs.length) parts.push(`refs: ${refs.join(', ')}`);
  if (nets.length) parts.push(`nets: ${nets.join(', ')}`);
  if (holes.length) parts.push(`holes: ${holes.join(', ')}`);
  return parts.join('; ');
}

/** Normalize a bench event's `images` field to project-relative image paths. */
export function eventImagePaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
}

/**
 * Build the shared bench event payload: a number or key=value readings become `measurement`, free text
 * (or mixed input with free text) is preserved in `note`; selection is flattened from the desk.
 */
export function buildBenchLogInput(args: {
  scenarioId?: string;
  step: number | string;
  result: BenchResult;
  reading?: string;
  /** What the step measures and its expected unit: a bare number is stored under them. */
  kind?: BenchStepKind;
  unit?: string;
  note?: string;
  selection?: DeskSelection | null;
  images?: string[];
}): WorkspaceBenchEventInput {
  const reading = (args.reading ?? '').trim();
  const note = (args.note ?? '').trim();
  const measurement = reading ? parseReading(reading, args.kind ?? 'observe', args.unit) : null;
  const hasFreeText = reading.includes('=') && reading.split(/[\s,;]+/).some((t) => t && !/^[\w.-]+=/.test(t));
  const noteParts: string[] = [];
  if (reading && (!measurement || hasFreeText)) noteParts.push(reading);
  if (note) noteParts.push(note);
  const selection = selectionTokens(args.selection);
  const scenarioId = (args.scenarioId ?? '').trim();
  const images = (args.images ?? [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());
  return {
    ...(scenarioId ? { scenario: scenarioId } : {}),
    step: args.step,
    result: args.result,
    ...(measurement ? { measurement } : {}),
    ...(noteParts.length ? { note: noteParts.join(' · ') } : {}),
    ...(selection.length ? { selection } : {}),
    ...(images.length ? { images } : {}),
  };
}

/** Format a measurement object compactly for logs/reading summaries. */
export function formatMeasurement(measurement: Record<string, unknown> | null | undefined): string {
  if (!measurement) return '';
  return Object.entries(measurement)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .join(', ');
}

/** Deterministic UTC `YYYY-MM-DD HH:mm:ss` timestamp for event rows. */
export function formatEventTimestamp(ts: unknown): string {
  if (typeof ts !== 'string' || !ts.trim()) return '—';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(
    date.getUTCHours(),
  )}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/** Events for the selected scenario: explicit scoped events, else step lastEvents. */
export function filterScenarioEvents(
  events: Array<Record<string, unknown>>,
  scenario: DebugScenarioView | null | undefined,
): Array<Record<string, unknown>> {
  if (!scenario) return [];
  const byTs = (a: Record<string, unknown>, b: Record<string, unknown>): number =>
    String(b.ts ?? '').localeCompare(String(a.ts ?? ''));
  const explicit = events.filter((e) => typeof e.scenario === 'string' && e.scenario === scenario.id);
  if (explicit.length) return [...explicit].sort(byTs);
  const stepLast = scenarioSteps(scenario)
    .map((s) => s.lastEvent)
    .filter((e): e is Record<string, unknown> => !!e && typeof e === 'object' && !Array.isArray(e));
  return [...stepLast].sort(byTs);
}

/** Generic agent handoff prompt for a bench mismatch (no project-specific hardcoding). */
export function buildDiagnosisPrompt(args: {
  projectId: string;
  variantId?: string | null;
  scenario?: { id: string; title: string; goal?: string; sourcePath?: string } | null;
  step?: {
    step: number | string;
    title: string;
    expected?: string;
    explain?: string;
    detail?: string;
    probes?: { red?: DebugProbePoint; black?: DebugProbePoint };
    refs?: string[];
  } | null;
  reading?: string;
  note?: string;
  selection?: DeskSelection | null;
  lastResult?: string | null;
  images?: string[];
}): string {
  const lines: string[] = ['Bench mismatch — please diagnose.', ''];
  const variant = typeof args.variantId === 'string' && args.variantId.trim() ? ` (variant ${args.variantId})` : '';
  lines.push(`Project: ${args.projectId}${variant}`);
  if (args.scenario) {
    const src = args.scenario.sourcePath ? ` (${args.scenario.sourcePath})` : '';
    lines.push(`Scenario: ${args.scenario.id} — ${args.scenario.title}${src}`);
    if (args.scenario.goal?.trim()) lines.push(`Goal: ${args.scenario.goal.trim()}`);
  }
  if (args.step) {
    lines.push(`Step: ${String(args.step.step)} — ${args.step.title}`);
    if (args.step.expected?.trim()) lines.push(`Expected: ${args.step.expected.trim()}`);
    if (args.step.explain?.trim()) lines.push(`Why: ${args.step.explain.trim()}`);
    else if (args.step.detail?.trim()) lines.push(`Detail: ${args.step.detail.trim()}`);
    const red = formatProbeLabel(args.step.probes?.red);
    const black = formatProbeLabel(args.step.probes?.black);
    lines.push(`Probes: red → ${red}; black → ${black}`);
    const refs = (args.step.refs ?? []).filter((r) => typeof r === 'string' && r.trim());
    if (refs.length) lines.push(`Refs: ${refs.join(', ')}`);
  }
  if (args.lastResult) lines.push(`Previous logged result: ${args.lastResult}`);
  lines.push(`Human reading: ${args.reading?.trim() || '(none entered)'}`);
  if (args.note?.trim()) lines.push(`Human note: ${args.note.trim()}`);
  const photos = eventImagePaths(args.images);
  if (photos.length) lines.push(`Photos: ${photos.join(', ')}`);
  lines.push(`Desk selection: ${selectionSummary(args.selection)}`);
  lines.push('');
  lines.push(
    'The human marked this reading as a mismatch against the expected result. Analyze the likely cause, propose the next concrete check or fix, and update the scenario files if the evidence warrants it. Do not claim a fix without evidence.',
  );
  return lines.join('\n');
}

/** Copyable selection context for the agent (project/scenario/step + refs/nets/holes). */
export function buildSelectionPrompt(args: {
  projectId: string;
  variantId?: string | null;
  scenario?: { id: string; title: string } | null;
  step?: { step: number | string; title: string } | null;
  selection?: DeskSelection | null;
}): string {
  const lines: string[] = ['Bench selection context'];
  const variant = typeof args.variantId === 'string' && args.variantId.trim() ? ` (variant ${args.variantId})` : '';
  lines.push(`Project: ${args.projectId}${variant}`);
  if (args.scenario) lines.push(`Scenario: ${args.scenario.id} — ${args.scenario.title}`);
  if (args.step) lines.push(`Step: ${String(args.step.step)} — ${args.step.title}`);
  const sel = args.selection;
  lines.push(`Refs: ${sel?.refs?.filter(Boolean).join(', ') || '—'}`);
  lines.push(`Nets: ${sel?.nets?.filter(Boolean).join(', ') || '—'}`);
  lines.push(`Holes: ${sel?.holes?.filter(Boolean).join(' ') || '—'}`);
  if (sel?.summary?.trim()) lines.push(`Summary: ${sel.summary.trim()}`);
  return lines.join('\n');
}
