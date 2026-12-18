// Bench page: agent-authored debug scenarios / checklist experience linked to the live 3D desk.
// Two-pane on desktop (scenario guide left, live same-origin desk right; stacked on narrow).
// The guide drives the desk through the validated hwb bridge protocol (focus/frame) and reflects
// selection events back; human readings are appended via ctx.api.logBench. No fake HTML spot
// overlays, no in-app chat: all scenario/result data stays file-backed.

import '../debug.css';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import type {
  BenchWorkspaceView,
  DebugProbePoint,
  DebugScenarioView,
  DebugStep,
  WorkspaceBenchEventInput,
} from '../../shared/workspace-types';
import type {
  DeskFocus,
  DeskProbePoint,
  DeskSelection,
  DeskToWorkspaceMessage,
  WorkspaceToDeskMessage,
} from '../../shared/desk-bridge';
import { isDeskMeterMode, isDeskProbePoint, isDeskToWorkspaceMessage } from '../../shared/desk-bridge';
import { parseMeasurementInput } from '../../shared/bench-checklist';
import {
  buildDeskUrl,
  createFullscreenController,
  deskIframeTitle,
  type FullscreenController,
} from '../fullscreen';

export type BenchResult = 'pass' | 'fail' | 'skip';
export type BenchStepStatusKind = 'pass' | 'fail' | 'skip' | 'open' | 'pending';
export type BenchScenarioStep = DebugStep & {
  status: 'pass' | 'fail' | 'skip' | null;
  lastEvent?: Record<string, unknown> | null;
};

function scenarioSteps(scenario: DebugScenarioView): BenchScenarioStep[] {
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
    probe.pin !== undefined && probe.pin !== null && String(probe.pin).trim().length
      ? probe.pin
      : undefined;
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
    point.pin !== undefined && point.pin !== null && String(point.pin).trim().length
      ? String(point.pin).trim()
      : '';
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
      step.instrument?.kind === 'multimeter' && isDeskMeterMode(step.instrument.mode)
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
export function deriveStepStatuses(
  steps: Array<{ status?: 'pass' | 'fail' | 'skip' | null }>,
): BenchStepStatusKind[] {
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

/**
 * Build the shared bench event payload: key=value readings become `measurement`, free text (or
 * mixed input with free text) is preserved in `note`; selection is flattened from the desk.
 */
export function buildBenchLogInput(args: {
  scenarioId?: string;
  step: number | string;
  result: BenchResult;
  reading?: string;
  note?: string;
  selection?: DeskSelection | null;
}): WorkspaceBenchEventInput {
  const reading = (args.reading ?? '').trim();
  const note = (args.note ?? '').trim();
  const measurement = reading ? parseMeasurementInput(reading) : null;
  const tokens = reading ? reading.split(/[\s,;]+/).filter(Boolean) : [];
  const parsedTokens = tokens.filter((t) => /^[\w.-]+=/.test(t)).length;
  const hasFreeText = tokens.length > parsedTokens;
  const noteParts: string[] = [];
  if (reading && (!measurement || hasFreeText)) noteParts.push(reading);
  if (note) noteParts.push(note);
  const selection = selectionTokens(args.selection);
  const scenarioId = (args.scenarioId ?? '').trim();
  return {
    ...(scenarioId ? { scenario: scenarioId } : {}),
    step: args.step,
    result: args.result,
    ...(measurement ? { measurement } : {}),
    ...(noteParts.length ? { note: noteParts.join(' · ') } : {}),
    ...(selection.length ? { selection } : {}),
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

/** Events for the selected scenario: explicit scoped events, else step lastEvents, else legacy. */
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
  if (stepLast.length) return [...stepLast].sort(byTs);
  return events.filter((e) => e.scenario === undefined || e.scenario === null).sort(byTs);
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
}): string {
  const lines: string[] = ['Bench mismatch — please diagnose.', ''];
  const variant =
    typeof args.variantId === 'string' && args.variantId.trim() ? ` (variant ${args.variantId})` : '';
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
  const variant =
    typeof args.variantId === 'string' && args.variantId.trim() ? ` (variant ${args.variantId})` : '';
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

export type DeskEventLike = { origin?: unknown; source?: unknown; data?: unknown };

/** Validate a window `message` event: same origin, exact iframe source, known desk payload. */
export function isTrustedDeskEvent(
  event: DeskEventLike,
  expectedOrigin: string,
  expectedWindow: unknown,
): event is DeskEventLike & { data: DeskToWorkspaceMessage } {
  if (!expectedWindow || event.source !== expectedWindow) return false;
  if (event.origin !== expectedOrigin) return false;
  return isDeskToWorkspaceMessage(event.data);
}

// ---------------------------------------------------------------------------
// DOM mount
// ---------------------------------------------------------------------------

let cleanup: (() => void) | null = null;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function mountBench(root: HTMLElement, ctx: WorkspacePageContext): void {
  cleanup?.();

  const projectId = ctx.projectId;
  const variantId = ctx.variantId;
  const wrapper = el('div', 'desk-page desk-page--bench');
  wrapper.dataset.page = 'bench';
  wrapper.dataset.project = projectId ?? '';
  wrapper.dataset.variant = variantId ?? '';

  if (!projectId) {
    const empty = el('div', 'desk-empty');
    empty.append(el('p', '', 'Select a project to start a bench debugging session.'));
    const link = el('a', 'desk-link', 'Projects');
    link.href = ctx.hrefFor('projects');
    empty.append(link);
    wrapper.append(empty);
    root.replaceChildren(wrapper);
    cleanup = () => {
      wrapper.remove();
    };
    return;
  }
  const project: string = projectId;

  const state: {
    view: BenchWorkspaceView | null;
    loading: boolean;
    error: string | null;
    scenarioId: string | null;
    activeStepKey: string | null;
    selection: DeskSelection;
    currentFocus: DeskFocus;
    deskReady: boolean;
    reading: string;
    note: string;
    diagnosis: string | null;
    logging: boolean;
  } = {
    view: null,
    loading: true,
    error: null,
    scenarioId: null,
    activeStepKey: null,
    selection: { refs: [], nets: [], holes: [] },
    currentFocus: { kind: 'clear' },
    deskReady: false,
    reading: '',
    note: '',
    diagnosis: null,
    logging: false,
  };

  let alive = true;
  let loadSeq = 0;
  let retryTimer: ReturnType<typeof setInterval> | null = null;
  let retryCount = 0;

  const layout = el('div', 'bench-layout');
  const guide = el('div', 'bench-guide');
  const deskPane = el('section', 'bench-desk-pane');
  deskPane.setAttribute('aria-label', 'Live 3D desk');

  const frame = el('iframe', 'desk-frame bench-desk-frame');
  frame.title = deskIframeTitle(projectId, variantId);
  frame.setAttribute('allow', 'fullscreen; clipboard-read; clipboard-write');
  frame.setAttribute('allowfullscreen', '');

  const deskControls = el('div', 'desk-controls');
  deskControls.setAttribute('role', 'group');
  deskControls.setAttribute('aria-label', 'Desk view controls');

  const fsButton = el('button', 'desk-ctl desk-fs-btn');
  fsButton.type = 'button';
  fsButton.setAttribute('aria-pressed', 'false');
  const fsIcon = el('span', 'desk-ctl-icon', '⛶');
  fsIcon.setAttribute('aria-hidden', 'true');
  const fsLabel = el('span', 'desk-ctl-label', 'Fullscreen');
  fsLabel.dataset.fsLabel = '';
  fsButton.append(fsIcon, fsLabel);

  const openLink = el('a', 'desk-ctl desk-open-link');
  openLink.href = buildDeskUrl(projectId, variantId, 'bench');
  openLink.target = '_blank';
  openLink.rel = 'noopener';
  openLink.setAttribute('aria-label', 'Open live 3D desk in a new tab');
  openLink.title = 'Open in new tab';
  const openIcon = el('span', 'desk-ctl-icon', '↗');
  openIcon.setAttribute('aria-hidden', 'true');
  openLink.append(openIcon, el('span', 'desk-ctl-label', 'New tab'));

  const deskStatus = el('p', 'bench-desk-status', 'Connecting to desk…');
  deskStatus.setAttribute('role', 'status');
  deskStatus.setAttribute('aria-live', 'polite');

  deskControls.append(fsButton, openLink);
  deskPane.append(frame, deskStatus, deskControls);
  layout.append(guide, deskPane);
  wrapper.append(layout);
  root.replaceChildren(wrapper);

  const fullscreen: FullscreenController = createFullscreenController(deskPane, fsButton, {
    toast: ctx.toast,
  });

  function setDeskStatus(text: string, tone?: 'ok' | 'warn'): void {
    deskStatus.textContent = text;
    deskStatus.dataset.tone = tone ?? '';
  }

  function clearRetry(): void {
    if (retryTimer !== null) {
      clearInterval(retryTimer);
      retryTimer = null;
    }
  }

  function sendDesk(msg: WorkspaceToDeskMessage): void {
    const win = frame.contentWindow;
    if (!win) return;
    try {
      win.postMessage(msg, window.location.origin);
    } catch {
      /* ignore cross-frame races */
    }
  }

  function startRetry(): void {
    clearRetry();
    retryCount = 0;
    retryTimer = setInterval(() => {
      if (state.deskReady) {
        clearRetry();
        return;
      }
      retryCount += 1;
      sendDesk({ type: 'hwb:ping' });
      sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
      if (retryCount >= 10) clearRetry();
    }, 700);
  }

  function currentScenario(): DebugScenarioView | null {
    const scenarios = state.view?.scenarios ?? [];
    if (!scenarios.length) return null;
    return scenarios.find((s) => s.id === state.scenarioId) ?? scenarios[0] ?? null;
  }

  function currentStep(): BenchScenarioStep | null {
    const scenario = currentScenario();
    if (!scenario) return null;
    return scenarioSteps(scenario).find((s) => stepKey(s.step) === state.activeStepKey) ?? null;
  }

  function reconcileState(): void {
    const scenarios = state.view?.scenarios ?? [];
    const existing = state.scenarioId
      ? scenarios.find((s) => s.id === state.scenarioId)
      : undefined;
    if (!existing) {
      const preferredId =
        state.view?.defaultScenarioId &&
        scenarios.some((s) => s.id === state.view?.defaultScenarioId)
          ? state.view.defaultScenarioId
          : scenarios[0]?.id ?? null;
      if (preferredId !== state.scenarioId) {
        state.scenarioId = preferredId;
        state.activeStepKey = null;
        state.diagnosis = null;
      }
    }
    const scenario = currentScenario();
    if (!scenario) {
      state.activeStepKey = null;
      return;
    }
    const steps = scenarioSteps(scenario);
    const keys = steps.map((s) => stepKey(s.step));
    if (!state.activeStepKey || !keys.includes(state.activeStepKey)) {
      state.activeStepKey = defaultStepKey(steps);
      state.diagnosis = null;
    }
  }

  function sendFocusForActiveStep(): void {
    state.currentFocus = buildDeskFocusForStep(currentStep());
    sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
  }

  async function copySelection(): Promise<void> {
    const scenario = currentScenario();
    const step = currentStep();
    const text = buildSelectionPrompt({
      projectId: project,
      variantId,
      scenario: scenario ? { id: scenario.id, title: scenario.title } : null,
      step: step ? { step: step.step, title: step.title } : null,
      selection: state.selection,
    });
    try {
      await ctx.copy(text);
      ctx.toast('Selection copied for the agent', 'ok');
    } catch {
      ctx.toast('Could not copy selection to the clipboard', 'warn');
    }
  }

  function buildDiagnosisForActiveStep(): string | null {
    const scenario = currentScenario();
    const step = currentStep();
    if (!scenario || !step) return null;
    const lastResult =
      typeof step.lastEvent?.result === 'string'
        ? step.lastEvent.result
        : step.status ?? null;
    return buildDiagnosisPrompt({
      projectId: project,
      variantId,
      scenario: {
        id: scenario.id,
        title: scenario.title,
        goal: scenario.goal,
        sourcePath: scenario.sourcePath,
      },
      step: {
        step: step.step,
        title: step.title,
        expected: step.expected,
        explain: step.explain,
        detail: step.detail,
        probes: step.probes,
        refs: step.refs,
      },
      reading: state.reading,
      note: state.note,
      selection: state.selection,
      lastResult,
    });
  }

  async function copyDiagnosis(): Promise<void> {
    const prompt = buildDiagnosisForActiveStep();
    if (!prompt) return;
    state.diagnosis = prompt;
    renderGuide({ focusTarget: 'diagnosis' });
    try {
      await ctx.copy(prompt);
      ctx.toast('Diagnosis prompt copied for the agent', 'ok');
    } catch {
      ctx.toast('Could not copy — select the prompt text below', 'warn');
    }
  }

  async function runMismatch(): Promise<void> {
    if (state.logging) return;
    const prompt = buildDiagnosisForActiveStep();
    if (!prompt) return;
    const ok = await logResult('fail', prompt);
    if (!ok) {
      state.diagnosis = prompt;
      renderGuide({ focusTarget: 'diagnosis' });
    }
    try {
      await ctx.copy(prompt);
      ctx.toast('Diagnosis prompt copied for the agent', 'info');
    } catch {
      ctx.toast('Diagnosis prompt ready — copy it from the box below', 'warn');
    }
  }

  async function logResult(result: BenchResult, diagnosis?: string): Promise<boolean> {
    const scenario = currentScenario();
    const step = currentStep();
    if (!scenario || !step || state.logging) return false;
    state.logging = true;
    try {
      const input = buildBenchLogInput({
        scenarioId: scenario.id,
        step: step.step,
        result,
        reading: state.reading,
        note: state.note,
        selection: state.selection,
      });
      await ctx.api.logBench(project, input);
      if (!alive) return false;
      state.reading = '';
      state.note = '';
      state.diagnosis = diagnosis ?? null;
      await reload({ focusTarget: diagnosis ? 'diagnosis' : 'step' });
      ctx.toast(
        diagnosis
          ? `Mismatch logged for step ${String(step.step)} — diagnosis prompt ready`
          : `Logged step ${String(step.step)}: ${result}`,
        result === 'pass' ? 'ok' : 'warn',
      );
      return true;
    } catch (err) {
      if (alive) ctx.toast(err instanceof Error ? err.message : String(err), 'bad');
      return false;
    } finally {
      state.logging = false;
    }
  }

  function renderSelectionContent(host: HTMLElement): void {
    host.replaceChildren();
    const head = el('div', 'bench-section-head');
    head.append(el('h2', 'bench-section-title', 'Desk selection'));
    const copyBtn = el('button', 'bench-btn bench-btn-sm', 'Copy selection for agent');
    copyBtn.type = 'button';
    copyBtn.addEventListener('click', () => void copySelection());
    head.append(copyBtn);
    host.append(head);

    const sel = state.selection;
    const groups: Array<[string, string[]]> = [
      ['Refs', sel.refs],
      ['Nets', sel.nets],
      ['Holes', sel.holes],
    ];
    const groupsEl = el('div', 'bench-sel-groups');
    for (const [label, values] of groups) {
      const row = el('div', 'bench-sel-row');
      row.append(el('span', 'bench-sel-label', label));
      const chips = el('span', 'bench-sel-chips');
      const clean = values.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
      if (!clean.length) chips.append(el('span', 'bench-muted', '—'));
      else {
        for (const value of clean) chips.append(el('code', 'bench-chip', value));
      }
      row.append(chips);
      groupsEl.append(row);
    }
    host.append(groupsEl);
  }

  function renderSelectionSection(): void {
    const host = guide.querySelector<HTMLElement>('[data-bench-selection]');
    if (host) renderSelectionContent(host);
  }

  function buildReadingForm(step: BenchScenarioStep): HTMLElement {
    const form = el('div', 'bench-reading-form');
    form.setAttribute('role', 'group');
    form.setAttribute('aria-label', `Log result for step ${String(step.step)}`);

    const readingLabel = el('label', 'bench-field-label', 'Your reading');
    readingLabel.htmlFor = 'bench-reading-input';
    const readingInput = el('input', 'bench-input');
    readingInput.id = 'bench-reading-input';
    readingInput.type = 'text';
    readingInput.value = state.reading;
    readingInput.placeholder = 'e.g. 4.52 V, OL, or v_dc=4.52 ohms=0.2';
    readingInput.autocomplete = 'off';
    readingInput.setAttribute('aria-describedby', 'bench-reading-hint');
    readingInput.addEventListener('input', () => {
      state.reading = readingInput.value;
    });
    const hint = el(
      'p',
      'bench-hint',
      'Free text is kept in the event note; key=value pairs are saved as measurement.',
    );
    hint.id = 'bench-reading-hint';

    const noteLabel = el('label', 'bench-field-label', 'Note (optional)');
    noteLabel.htmlFor = 'bench-note-input';
    const noteInput = el('input', 'bench-input');
    noteInput.id = 'bench-note-input';
    noteInput.type = 'text';
    noteInput.value = state.note;
    noteInput.placeholder = 'Context for the agent (optional)';
    noteInput.addEventListener('input', () => {
      state.note = noteInput.value;
    });

    form.append(readingLabel, readingInput, hint, noteLabel, noteInput);

    const actions = el('div', 'bench-actions');
    const resultButton = (result: BenchResult, text: string, className?: string): HTMLButtonElement => {
      const button = el('button', `bench-btn${className ? ` ${className}` : ''}`, text);
      button.type = 'button';
      button.setAttribute('aria-label', `Log step ${String(step.step)} as ${result}`);
      button.addEventListener('click', () => void logResult(result));
      return button;
    };
    actions.append(
      resultButton('pass', 'Log pass', 'bench-btn-primary'),
      resultButton('fail', 'Log fail'),
      resultButton('skip', 'Log skip'),
    );
    const showBtn = el('button', 'bench-btn', 'Show on desk');
    showBtn.type = 'button';
    showBtn.setAttribute('aria-label', `Show step ${String(step.step)} on the desk and frame it`);
    showBtn.addEventListener('click', () => {
      const current = currentStep();
      if (!current) return;
      state.currentFocus = buildDeskFocusForStep(current);
      sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
      sendDesk(buildFrameMessageForStep(current));
      setDeskStatus('Desk focus + frame sent');
    });
    actions.append(showBtn);
    form.append(actions);

    const secondary = el('div', 'bench-actions bench-actions-secondary');
    const mismatchBtn = el('button', 'bench-btn bench-btn-danger', "Doesn't match — ask agent");
    mismatchBtn.type = 'button';
    mismatchBtn.setAttribute(
      'aria-label',
      `Log step ${String(step.step)} as failed mismatch and copy the diagnosis prompt`,
    );
    mismatchBtn.addEventListener('click', () => void runMismatch());
    const copyDiagBtn = el('button', 'bench-btn', 'Copy diagnosis prompt');
    copyDiagBtn.type = 'button';
    copyDiagBtn.addEventListener('click', () => void copyDiagnosis());
    secondary.append(mismatchBtn, copyDiagBtn);
    form.append(secondary);
    return form;
  }

  function renderEmptyGuide(): void {
    const header = el('header', 'bench-guide-header');
    const top = el('div', 'bench-top-row');
    top.append(el('span', 'bench-stage-token', 'Bredbord & Bench'));
    const refresh = el('button', 'bench-btn bench-btn-sm bench-refresh', 'Refresh');
    refresh.type = 'button';
    refresh.addEventListener('click', () => void reload({ focusTarget: 'none' }));
    top.append(refresh);
    header.append(top);
    header.append(el('h1', 'bench-scenario-title', 'Bench'));

    const empty = el('div', 'bench-empty');
    empty.append(el('h2', 'bench-empty-title', 'No debug scenarios yet'));
    const explain = el(
      'p',
      'bench-empty-text',
      'Agent-created debug scenarios live in reports/debug-scenarios/*.yaml (see docs/conventions/workspace-files.md). Add a scenario file, then refresh — the live desk stays available for free exploration and selection context.',
    );
    empty.append(explain);
    const code = el('code', 'bench-path', 'reports/debug-scenarios/<id>.yaml');
    empty.append(code);
    const copyPath = el('button', 'bench-btn bench-btn-sm', 'Copy scenario path');
    copyPath.type = 'button';
    copyPath.addEventListener('click', () => {
      void ctx
        .copy('reports/debug-scenarios/<id>.yaml')
        .then(() => ctx.toast('Copied scenario path', 'ok'))
        .catch(() => ctx.toast('Could not copy scenario path', 'warn'));
    });
    empty.append(copyPath);
    header.append(empty);
    guide.append(header);
  }

  function renderScenarioNav(
    scenarios: DebugScenarioView[],
    activeId: string,
  ): HTMLElement {
    const nav = el('nav', 'bench-scenarios');
    nav.setAttribute('aria-label', 'Bench scenarios');
    const head = el('div', 'bench-section-head');
    head.append(
      el('h2', 'bench-section-title', 'Scenarios'),
      el('span', 'meta-pill', `${scenarios.length} scenario${scenarios.length === 1 ? '' : 's'}`),
    );
    nav.append(head);
    const list = el('div', 'bench-scenario-list');
    for (const entry of scenarios) {
      const steps = scenarioSteps(entry);
      const statuses = deriveStepStatuses(steps);
      const passed = statuses.filter((st) => st === 'pass').length;
      const failed = statuses.filter((st) => st === 'fail').length;
      const active = entry.id === activeId;
      const btn = el(
        'button',
        `bench-scenario-btn${active ? ' is-active' : ''}`,
      );
      btn.type = 'button';
      btn.dataset.scenarioId = entry.id;
      if (active) btn.setAttribute('aria-current', 'true');
      btn.setAttribute(
        'aria-label',
        `Open scenario ${entry.title || entry.id} (${entry.id}) — ${passed}/${steps.length} passed${
          active ? ', current scenario' : ''
        }`,
      );
      const title = el('span', 'bench-scenario-btn-title', entry.title || entry.id);
      const meta = el('span', 'bench-scenario-btn-meta');
      meta.append(
        el('span', 'mono', entry.id),
        el(
          'span',
          `bench-scenario-count${failed ? ' is-fail' : passed === steps.length && steps.length ? ' is-done' : ''}`,
          `${passed}/${steps.length}${failed ? ` · ${failed} fail` : ''}`,
        ),
      );
      btn.append(title, meta);
      btn.addEventListener('click', () => selectScenario(entry.id));
      list.append(btn);
    }
    nav.append(list);
    return nav;
  }

  function buildInstrumentPanel(step: BenchScenarioStep): HTMLElement | null {
    const instrument = step.instrument;
    if (!instrument || instrument.kind !== 'multimeter') return null;
    const info = METER_MODE_DETAILS[instrument.mode] ?? METER_MODE_DETAILS.off!;
    const probes = step.probes ?? {};
    const redJack = info.jack === 'mA' ? 'mA jack' : info.jack === 'A' ? '10 A jack' : 'V Ω jack';
    const panel = el('section', 'bench-instrument');
    panel.setAttribute('aria-label', 'Multimeter instrument setup');
    const top = el('div', 'bench-instrument-top');
    top.append(
      el('span', 'bench-instrument-glyph', 'M'),
      (() => {
        const title = el('div', 'bench-instrument-title');
        title.append(
          el('span', 'bench-field-label', 'Desk multimeter'),
          el('strong', '', info.label),
        );
        return title;
      })(),
      el('span', 'bench-instrument-mode', `dial · ${info.label}`),
    );
    panel.append(top);

    const wiring = el('div', 'bench-instrument-wiring');
    const jackRow = (
      tone: 'red' | 'black',
      lead: string,
      jack: string,
      point?: DebugProbePoint,
    ): HTMLElement => {
      const row = el('div', `bench-jack-row bench-jack-row--${tone}`);
      row.append(
        el('span', 'bench-probe-dot'),
        el('span', 'bench-jack-lead', lead),
        el('code', 'bench-jack-name', jack),
        el('span', 'bench-jack-arrow', '→'),
        el('span', 'bench-jack-target', point ? formatProbeLabel(point) : 'not set'),
      );
      return row;
    };
    wiring.append(
      jackRow('red', 'Red probe', redJack, probes.red),
      jackRow('black', 'Black probe', 'COM jack', probes.black),
    );
    panel.append(wiring);

    const hint = el('p', 'bench-instrument-hint', info.hint);
    panel.append(hint);
    panel.append(
      el(
        'p',
        'bench-instrument-note',
        'The dial, jack highlights and glowing lead guides are configured on the 3D desk automatically for this step.',
      ),
    );

    const actions = el('div', 'bench-actions bench-instrument-actions');
    const focusBtn = el('button', 'bench-btn bench-btn-sm', 'Focus probe target');
    focusBtn.type = 'button';
    focusBtn.addEventListener('click', () => {
      const current = currentStep();
      if (!current) return;
      state.currentFocus = buildDeskFocusForStep(current);
      sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
      sendDesk({ type: 'hwb:frame' });
      setDeskStatus('Probe target focused');
    });
    const meterBtn = el('button', 'bench-btn bench-btn-sm', 'Show multimeter');
    meterBtn.type = 'button';
    meterBtn.addEventListener('click', () => {
      sendDesk({ type: 'hwb:frame-instrument' });
      setDeskStatus('Showing multimeter on desk');
    });
    actions.append(focusBtn, meterBtn);
    panel.append(actions);
    return panel;
  }

  function renderGuide(opts: { focusTarget?: 'step' | 'diagnosis' | 'none' } = {}): void {
    const focusTarget = opts.focusTarget ?? 'none';
    guide.replaceChildren();

    if (state.loading && !state.view) {
      guide.append(el('p', 'bench-loading', 'Loading bench data…'));
      return;
    }
    if (state.error && !state.view) {
      const errorBox = el('div', 'bench-empty');
      errorBox.setAttribute('role', 'alert');
      errorBox.append(el('h1', 'bench-scenario-title', 'Bench'));
      errorBox.append(el('p', 'bench-empty-text', `Could not load bench data: ${state.error}`));
      const retry = el('button', 'bench-btn bench-btn-sm', 'Retry');
      retry.type = 'button';
      retry.addEventListener('click', () => void reload({ focusTarget: 'none' }));
      errorBox.append(retry);
      guide.append(errorBox);
      return;
    }

    const scenario = currentScenario();
    if (!scenario) {
      renderEmptyGuide();
      const selectionHost = el('section', 'bench-selection');
      selectionHost.dataset.benchSelection = '';
      renderSelectionContent(selectionHost);
      guide.append(selectionHost);
      return;
    }

    const steps = scenarioSteps(scenario);
    const statuses = deriveStepStatuses(steps);
    const activeStep = currentStep();
    const activeKey = state.activeStepKey;
    const scenarios = state.view?.scenarios ?? [];

    // Visible scenario navigator (even with a single scenario).
    guide.append(renderScenarioNav(scenarios, scenario.id));

    // Header
    const header = el('header', 'bench-guide-header');
    const top = el('div', 'bench-top-row');
    top.append(el('span', 'bench-stage-token', 'Bredbord & Bench'));
    if (scenario.createdBy === 'agent') top.append(el('span', 'bench-badge', 'agent-created'));
    else if (scenario.createdBy) top.append(el('span', 'bench-badge', `created by ${scenario.createdBy}`));
    if (scenario.legacy) top.append(el('span', 'bench-badge', 'legacy checklist'));
    const refresh = el('button', 'bench-btn bench-btn-sm bench-refresh', 'Refresh');
    refresh.type = 'button';
    refresh.setAttribute('aria-label', 'Refresh bench scenarios and events');
    refresh.addEventListener('click', () => void reload({ focusTarget: 'step' }));
    top.append(refresh);
    header.append(top);

    header.append(el('h1', 'bench-scenario-title', scenario.title || scenario.id));
    const metaParts: string[] = [`id: ${scenario.id}`];
    if (scenario.sourcePath) metaParts.push(scenario.sourcePath);
    header.append(el('p', 'bench-source', metaParts.join(' · ')));
    if (scenario.goal?.trim()) header.append(el('p', 'bench-scenario-goal', scenario.goal.trim()));
    if (scenario.errors?.length) {
      const errorsBox = el('div', 'bench-errors');
      errorsBox.setAttribute('role', 'alert');
      errorsBox.append(el('strong', '', 'Scenario parse issues'));
      const ul = el('ul', 'bench-error-list');
      for (const message of scenario.errors) ul.append(el('li', '', message));
      errorsBox.append(ul);
      header.append(errorsBox);
    }
    guide.append(header);

    // Steps list
    const stepsSection = el('section', 'bench-steps-section');
    stepsSection.setAttribute('aria-labelledby', 'bench-steps-heading');
    const stepsHeading = el('h2', 'bench-section-title', 'Steps');
    stepsHeading.id = 'bench-steps-heading';
    stepsSection.append(stepsHeading);
    if (!steps.length) {
      stepsSection.append(el('p', 'bench-muted', 'This scenario has no steps yet.'));
    } else {
      const list = el('ol', 'bench-steps');
      steps.forEach((step, index) => {
        const kind = statuses[index] ?? 'open';
        const key = stepKey(step.step);
        const isActive = key === activeKey;
        const item = el('li', 'bench-step-item');
        const button = el(
          'button',
          `bench-step bench-step--${kind}${isActive ? ' is-active' : ''}`,
        );
        button.type = 'button';
        button.dataset.stepKey = key;
        if (isActive) button.setAttribute('aria-current', 'step');
        button.setAttribute(
          'aria-label',
          `Step ${String(step.step)}: ${step.title || `Step ${String(step.step)}`} — ${kind}${
            isActive ? ', current step' : ''
          }`,
        );

        const mark = el(
          'span',
          'bench-step-mark',
          kind === 'pass' ? '✓' : kind === 'fail' ? '✕' : kind === 'skip' ? '–' : isActive ? '▶' : '•',
        );
        mark.setAttribute('aria-hidden', 'true');
        const main = el('span', 'bench-step-main');
        main.append(
          el('span', 'bench-step-num', `Step ${String(step.step)}`),
          el('span', 'bench-step-title', step.title || `Step ${String(step.step)}`),
        );
        if (step.expected?.trim()) {
          main.append(el('span', 'bench-step-sub', `Expected: ${step.expected.trim()}`));
        }
        const chip = el('span', `bench-status-chip bench-status-chip--${kind}`, kind);
        button.append(mark, main, chip);
        button.addEventListener('click', () => selectStep(key));
        item.append(button);
        list.append(item);
      });
      stepsSection.append(list);
    }
    guide.append(stepsSection);

    // Active step detail
    const detail = el('section', 'bench-detail');
    detail.setAttribute('aria-label', 'Active step');
    if (!activeStep) {
      detail.append(el('p', 'bench-muted', 'Select a step to see its targets and log a reading.'));
    } else {
      const activeIndex = steps.findIndex((s) => stepKey(s.step) === activeKey);
      const activeKind = statuses[activeIndex] ?? 'open';
      const detailTop = el('div', 'bench-detail-top');
      detailTop.append(
        el('span', 'bench-step-badge', `Step ${String(activeStep.step)} of ${steps.length}`),
        el('span', `bench-status-chip bench-status-chip--${activeKind}`, activeKind),
      );
      detail.append(detailTop);
      detail.append(el('h2', 'bench-step-heading', activeStep.title || `Step ${String(activeStep.step)}`));
      if (activeStep.explain?.trim()) detail.append(el('p', 'bench-explain', activeStep.explain.trim()));
      if (activeStep.detail?.trim() && activeStep.detail.trim() !== activeStep.explain?.trim()) {
        detail.append(el('p', 'bench-detail-text', activeStep.detail.trim()));
      }

      const instrumentPanel = buildInstrumentPanel(activeStep);
      if (instrumentPanel) detail.append(instrumentPanel);

      const probes = activeStep.probes ?? {};
      if (probes.red || probes.black) {
        const probeWrap = el('div', 'bench-probes');
        const modeInfo = activeStep.instrument?.kind === 'multimeter'
          ? METER_MODE_DETAILS[activeStep.instrument.mode] ?? null
          : null;
        const redLabel = modeInfo?.jack === 'mA'
          ? 'Red probe · mA jack'
          : modeInfo?.jack === 'A'
            ? 'Red probe · 10 A jack'
            : modeInfo?.jack === 'V'
              ? 'Red probe · V Ω jack'
              : 'Red probe';
        const probeRow = (tone: 'red' | 'black', role: string, point?: DebugProbePoint): HTMLElement => {
          const row = el('div', `bench-probe bench-probe--${tone}${point ? '' : ' is-missing'}`);
          const dot = el('span', 'bench-probe-dot');
          dot.setAttribute('aria-hidden', 'true');
          row.append(dot, el('span', 'bench-probe-role', role));
          row.append(el('strong', 'bench-probe-target', formatProbeLabel(point)));
          return row;
        };
        probeWrap.append(
          probeRow('red', redLabel, probes.red),
          probeRow('black', modeInfo ? 'Black probe · COM jack' : 'Black probe', probes.black),
        );
        detail.append(probeWrap);
      } else {
        detail.append(el('p', 'bench-muted', 'No probe targets defined for this step.'));
      }

      const refs = (activeStep.refs ?? []).filter((r): r is string => typeof r === 'string' && !!r.trim());
      if (refs.length) {
        const refsRow = el('div', 'bench-refs');
        refsRow.append(el('span', 'bench-field-label', 'Refs'));
        const chips = el('span', 'bench-sel-chips');
        for (const ref of refs) chips.append(el('code', 'bench-chip', ref));
        refsRow.append(chips);
        detail.append(refsRow);
      }

      const expect = el('div', 'bench-expect');
      expect.append(
        el('span', 'bench-field-label', 'Expected'),
        el('strong', 'bench-expect-value', activeStep.expected?.trim() || 'No expected value specified'),
      );
      const lastEvent = activeStep.lastEvent ?? null;
      if (activeStep.status || lastEvent) {
        const parts: string[] = [];
        if (activeStep.status) parts.push(`Last result: ${activeStep.status}`);
        if (lastEvent?.ts) parts.push(formatEventTimestamp(lastEvent.ts));
        const meas = formatMeasurement(asRecord(lastEvent?.measurement));
        if (meas) parts.push(meas);
        expect.append(el('span', 'bench-last-reading', parts.join(' · ')));
        if (typeof lastEvent?.note === 'string' && lastEvent.note.trim()) {
          expect.append(el('span', 'bench-last-note', lastEvent.note.trim()));
        }
      } else {
        expect.append(el('span', 'bench-last-reading', 'No reading logged yet.'));
      }
      detail.append(expect);

      detail.append(buildReadingForm(activeStep));

      if (state.diagnosis) {
        const diag = el('div', 'bench-diagnosis');
        const diagLabel = el('label', 'bench-field-label', 'Diagnosis prompt for the agent');
        diagLabel.htmlFor = 'bench-diagnosis-text';
        const textarea = el('textarea', 'bench-diagnosis-text');
        textarea.id = 'bench-diagnosis-text';
        textarea.readOnly = true;
        textarea.rows = 7;
        textarea.value = state.diagnosis;
        diag.append(diagLabel, textarea);
        detail.append(diag);
      }
    }
    guide.append(detail);

    // Desk selection context
    const selectionHost = el('section', 'bench-selection');
    selectionHost.dataset.benchSelection = '';
    renderSelectionContent(selectionHost);
    guide.append(selectionHost);

    // Recent event log for the scenario
    const logSection = el('section', 'bench-log');
    logSection.setAttribute('aria-labelledby', 'bench-log-heading');
    const logHeading = el('h2', 'bench-section-title', 'Recent bench events');
    logHeading.id = 'bench-log-heading';
    logSection.append(logHeading);
    const events = filterScenarioEvents(state.view?.events ?? [], scenario);
    if (!events.length) {
      logSection.append(el('p', 'bench-muted', 'No bench events logged for this scenario yet.'));
    } else {
      const list = el('ul', 'bench-log-list');
      for (const event of events.slice(0, 12)) {
        const result = typeof event.result === 'string' ? event.result : 'event';
        const row = el('li', `bench-log-row bench-log-row--${result}`);
        const head = el('div', 'bench-log-head');
        head.append(
          el('span', `bench-status-chip bench-status-chip--${result}`, result),
          el('span', 'bench-step-badge', `Step ${String(event.step ?? '—')}`),
          el('span', 'bench-log-time', formatEventTimestamp(event.ts)),
        );
        row.append(head);
        const meas = formatMeasurement(asRecord(event.measurement));
        if (meas) row.append(el('div', 'bench-log-measure', meas));
        if (typeof event.note === 'string' && event.note.trim()) {
          row.append(el('div', 'bench-log-note', event.note.trim()));
        }
        if (Array.isArray(event.selection) && event.selection.length) {
          const sel = event.selection.map((x) => String(x)).join(', ');
          row.append(el('div', 'bench-log-sel', `Selection: ${sel}`));
        }
        list.append(row);
      }
      logSection.append(list);
    }
    guide.append(logSection);

    if (focusTarget === 'step') {
      const buttons = Array.from(guide.querySelectorAll<HTMLButtonElement>('[data-step-key]'));
      buttons.find((b) => b.dataset.stepKey === activeKey)?.focus();
    } else if (focusTarget === 'diagnosis') {
      guide.querySelector<HTMLTextAreaElement>('#bench-diagnosis-text')?.focus();
    }
  }

  function selectStep(key: string): void {
    if (state.activeStepKey === key) {
      sendFocusForActiveStep();
      return;
    }
    state.activeStepKey = key;
    state.reading = '';
    state.note = '';
    state.diagnosis = null;
    renderGuide({ focusTarget: 'step' });
    sendFocusForActiveStep();
  }

  function selectScenario(id: string): void {
    if (state.scenarioId === id) return;
    state.scenarioId = id;
    state.activeStepKey = null;
    state.reading = '';
    state.note = '';
    state.diagnosis = null;
    reconcileState();
    renderGuide({ focusTarget: 'step' });
    sendFocusForActiveStep();
  }

  async function reload(opts: { focusTarget?: 'step' | 'diagnosis' | 'none' } = {}): Promise<void> {
    const seq = ++loadSeq;
    state.loading = true;
    if (!state.view) renderGuide();
    try {
      const view = await ctx.api.bench(project);
      if (!alive || seq !== loadSeq) return;
      state.view = view;
      state.error = null;
      state.loading = false;
      reconcileState();
      renderGuide({ focusTarget: opts.focusTarget ?? 'step' });
      sendFocusForActiveStep();
    } catch (err) {
      if (!alive || seq !== loadSeq) return;
      state.loading = false;
      state.error = err instanceof Error ? err.message : String(err);
      renderGuide({ focusTarget: 'none' });
      ctx.toast(`Could not load bench data: ${state.error}`, 'bad');
    }
  }

  function onMessage(event: MessageEvent): void {
    if (!isTrustedDeskEvent(event, window.location.origin, frame.contentWindow)) return;
    const msg = event.data;
    if (msg.type === 'hwb:ready') {
      state.deskReady = true;
      clearRetry();
      setDeskStatus('Desk connected', 'ok');
      sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
    } else if (msg.type === 'hwb:selection') {
      state.selection = {
        refs: [...msg.selection.refs],
        nets: [...msg.selection.nets],
        holes: [...msg.selection.holes],
        ...(typeof msg.selection.summary === 'string' ? { summary: msg.selection.summary } : {}),
      };
      renderSelectionSection();
    } else if (msg.type === 'hwb:instrument-applied') {
      const modeLabel = METER_MODE_DETAILS[msg.instrument.mode]?.label ?? msg.instrument.mode;
      setDeskStatus(
        `Multimeter ${msg.created ? 'added to desk · ' : ''}${modeLabel}`,
        'ok',
      );
    } else if (msg.type === 'hwb:focus-applied') {
      state.deskReady = true;
      clearRetry();
      setDeskStatus(`Desk focus: ${describeDeskFocus(msg.focus)}`);
    } else if (msg.type === 'hwb:error') {
      setDeskStatus(`Desk error: ${msg.message}`, 'warn');
    }
  }

  function onFrameLoad(): void {
    state.deskReady = false;
    setDeskStatus('Connecting to desk…');
    sendDesk({ type: 'hwb:ping' });
    sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
    startRetry();
  }

  function onFrameError(): void {
    clearRetry();
    setDeskStatus('Could not load the 3D desk embed', 'warn');
  }

  window.addEventListener('message', onMessage);
  frame.addEventListener('load', onFrameLoad);
  frame.addEventListener('error', onFrameError);
  frame.src = buildDeskUrl(project, variantId, 'bench');
  startRetry();
  renderGuide();
  void reload({ focusTarget: 'none' });

  cleanup = () => {
    alive = false;
    loadSeq += 1;
    clearRetry();
    fullscreen.destroy();
    window.removeEventListener('message', onMessage);
    frame.removeEventListener('load', onFrameLoad);
    frame.removeEventListener('error', onFrameError);
    wrapper.remove();
  };
}

export const page: WorkspacePageModule = {
  mount(root, ctx) {
    mountBench(root, ctx);
  },
  unmount() {
    cleanup?.();
    cleanup = null;
  },
};
