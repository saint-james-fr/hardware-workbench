// Bench page: agent-authored debug scenarios / checklist experience linked to the live 3D desk.
// Two-pane on desktop (scenario guide left, live same-origin desk right; stacked on narrow).
// The guide drives the desk through the validated hwb bridge protocol (focus/frame) and reflects
// selection events back; human readings are appended via ctx.api.logBench. No fake HTML spot
// overlays, no in-app chat: all scenario/result data stays file-backed.

import '../debug.css';
import { icon } from '../ui';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import type { BenchWorkspaceView, DebugProbePoint, DebugScenarioView } from '../../shared/workspace-types';
import type {
  DeskFocus,
  DeskMeterReading,
  DeskProbePlacement,
  DeskSelection,
  WorkspaceToDeskMessage,
} from '../../shared/desk-bridge';
import { isDeskToWorkspaceMessage } from '../../shared/desk-bridge';
import { benchStepKind, evaluateBenchMeasurement, formatTypedExpect, parseReading } from '../../shared/bench-checklist';
import { buildDeskUrl, deskHref } from '../../shared/urls';
import { bindImageAttach, pickImage } from '../attachments';
import { createFullscreenController, deskIframeTitle, type FullscreenController } from '../fullscreen';
import { trackDeskControls } from '../desk-layout';
import { createDeskLvsControl } from '../lvs-status';

import {
  METER_MODE_DETAILS,
  buildBenchLogInput,
  buildDeskFocusForStep,
  buildDiagnosisPrompt,
  buildFrameMessageForStep,
  buildSelectionPrompt,
  defaultStepKey,
  deriveStepStatuses,
  describeDeskFocus,
  eventImagePaths,
  filterScenarioEvents,
  formatEventTimestamp,
  formatMeasurement,
  formatProbeLabel,
  nextStepKeyAfter,
  scenarioSteps,
  stepKey,
  type BenchResult,
  type BenchStepStatusKind,
  type BenchScenarioStep,
} from './bench-model';

// ---------------------------------------------------------------------------
// DOM mount
// ---------------------------------------------------------------------------

// Scenarios are reports/debug-scenarios/*.yaml, see docs/conventions/workspace-files.md.
const SCENARIO_DIR = 'reports/debug-scenarios/';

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
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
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
  const variantMeta = variantId
    ? ctx.project?.variants.find((entry) => entry.id === variantId)
    : ctx.project?.variants[0];
  const deskSkipped = variantMeta?.deskLayoutMode === 'skip';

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
    diagnosisStepKey: string | null;
    logging: boolean;
    probePlacements: DeskProbePlacement[];
    meterReading: DeskMeterReading | null;
    instrumentNote: string | null;
    pendingImages: string[];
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
    diagnosisStepKey: null,
    logging: false,
    probePlacements: [],
    meterReading: null,
    instrumentNote: null,
    pendingImages: [],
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
  const fsLabel = el('span', 'desk-ctl-label', 'Fullscreen');
  fsLabel.dataset.fsLabel = '';
  fsButton.append(icon('fullscreen'), fsLabel);

  const openLink = el('a', 'desk-ctl desk-open-link');
  openLink.href = deskHref({ project: projectId, variant: variantId });
  openLink.target = '_blank';
  openLink.rel = 'noopener';
  openLink.setAttribute('aria-label', 'Open full desk in a new tab');
  openLink.title = 'Open full desk in a new tab';
  openLink.append(icon('external'), el('span', 'desk-ctl-label', 'Open full desk'));

  const deskStatus = el('p', 'bench-desk-status', 'Connecting to desk…');
  deskStatus.setAttribute('role', 'status');
  deskStatus.setAttribute('aria-live', 'polite');

  const lvsControl = createDeskLvsControl(() => sendDesk({ type: 'hwb:show-lvs' }));
  deskControls.append(fsButton, lvsControl.button, openLink);
  deskPane.append(frame, deskStatus, deskControls);
  if (deskSkipped) {
    layout.classList.add('bench-layout--guide-only');
    layout.append(guide);
  } else {
    layout.append(guide, deskPane);
  }
  wrapper.append(layout);
  root.replaceChildren(wrapper);

  const controlsLayout = trackDeskControls(frame, deskControls);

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
    if (deskSkipped) return;
    const win = frame.contentWindow;
    if (!win) return;
    try {
      win.postMessage(msg, window.location.origin);
    } catch {
      /* ignore cross-frame races */
    }
  }

  function startRetry(): void {
    if (deskSkipped) return;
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
    const existing = state.scenarioId ? scenarios.find((s) => s.id === state.scenarioId) : undefined;
    if (!existing) {
      const preferredId =
        state.view?.defaultScenarioId && scenarios.some((s) => s.id === state.view?.defaultScenarioId)
          ? state.view.defaultScenarioId
          : (scenarios[0]?.id ?? null);
      if (preferredId !== state.scenarioId) {
        state.scenarioId = preferredId;
        state.activeStepKey = null;
        state.diagnosis = null;
        state.diagnosisStepKey = null;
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
      state.diagnosisStepKey = null;
    }
  }

  function sendFocusForActiveStep(): void {
    state.probePlacements = [];
    state.meterReading = null;
    state.instrumentNote = null;
    updateProbePlacementDisplay();
    updateMeterDisplays();
    state.currentFocus = buildDeskFocusForStep(currentStep());
    sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
  }

  /** Format the physical hole label for an accessible probe placement. */
  function probeHoleText(placement: DeskProbePlacement): string {
    if (!placement.probeHole) return '';
    const { board, hole } = placement.probeHole;
    return /^b\d+$/i.test(board) ? `hole ${hole}` : `${board} · ${hole}`;
  }

  /** Update inline probe alternatives from the latest desk placement metadata (no full re-render). */
  function updateProbePlacementDisplay(): void {
    const altEls = Array.from(guide.querySelectorAll<HTMLElement>('[data-probe-alt]'));
    for (const alt of altEls) {
      const role = alt.dataset.probeAlt as 'red' | 'black' | undefined;
      const placement = role ? state.probePlacements.find((candidate) => candidate.role === role) : undefined;
      const row = alt.closest<HTMLElement>('.bench-setup-row');
      if (!placement || !placement.adjusted || !placement.probeHole) {
        alt.hidden = true;
        alt.textContent = '';
        alt.removeAttribute('title');
        row?.classList.remove('has-alt');
        continue;
      }
      alt.textContent = `Touch ${probeHoleText(placement)} — same strip as ${placement.targetLabel}, exposed beside the component.`;
      alt.title = placement.reason ?? '';
      alt.hidden = false;
      row?.classList.add('has-alt');
    }
  }

  /** Update the live simulated reading + automation note without re-rendering the guide. */
  function updateMeterDisplays(): void {
    const readingEl = guide.querySelector<HTMLElement>('[data-bench-reading]');
    if (readingEl) {
      const reading = state.meterReading;
      if (!reading || reading.mode === 'off') {
        readingEl.hidden = true;
        readingEl.classList.remove('is-beep');
      } else {
        readingEl.hidden = false;
        readingEl.classList.toggle('is-beep', reading.beep);
        const value = guide.querySelector<HTMLElement>('[data-bench-reading-value]');
        const meta = guide.querySelector<HTMLElement>('[data-bench-reading-meta]');
        if (value) {
          const text = reading.text ? `${reading.text} ${reading.unit}`.trim() : '—';
          value.textContent = reading.beep ? `${text} · beep` : text;
        }
        if (meta) {
          const modeLabel = METER_MODE_DETAILS[reading.mode]?.label ?? reading.mode;
          const circuit = reading.circuitOn ? (reading.paused ? 'circuit paused' : 'circuit running') : 'circuit off';
          meta.textContent = `${modeLabel} · ${circuit}`;
        }
      }
    }
    const noteEl = guide.querySelector<HTMLElement>('[data-bench-setup-note]');
    if (noteEl) {
      if (state.instrumentNote?.trim()) {
        noteEl.hidden = false;
        noteEl.textContent = state.instrumentNote.trim();
      } else {
        noteEl.hidden = true;
        noteEl.textContent = '';
      }
    }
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
    const lastResult = typeof step.lastEvent?.result === 'string' ? step.lastEvent.result : (step.status ?? null);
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
      images: state.pendingImages,
    });
  }

  async function copyDiagnosis(): Promise<void> {
    const prompt = state.diagnosis ?? buildDiagnosisForActiveStep();
    if (!prompt) return;
    state.diagnosis = prompt;
    if (!state.diagnosisStepKey) {
      const step = currentStep();
      state.diagnosisStepKey = step ? stepKey(step.step) : null;
    }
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
      const step = currentStep();
      state.diagnosis = prompt;
      state.diagnosisStepKey = step ? stepKey(step.step) : null;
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
      const nextKey = nextStepKeyAfter(scenarioSteps(scenario), step.step);
      const input = buildBenchLogInput({
        scenarioId: scenario.id,
        step: step.step,
        result,
        reading: state.reading,
        kind: benchStepKind(step.instrument?.mode),
        unit: step.expect?.unit,
        note: state.note,
        selection: state.selection,
        images: state.pendingImages,
      });
      await ctx.api.logBench(project, input);
      if (!alive) return false;
      state.reading = '';
      state.note = '';
      state.pendingImages = [];
      state.diagnosis = diagnosis ?? null;
      state.diagnosisStepKey = diagnosis ? stepKey(step.step) : null;
      if (nextKey) state.activeStepKey = nextKey;
      await reload({ focusTarget: diagnosis && !nextKey ? 'diagnosis' : 'step' });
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

  function selectionSummaryText(selection: DeskSelection): string {
    const parts: string[] = [];
    const count = (label: string, values: string[]): void => {
      const n = values.filter((v) => typeof v === 'string' && v.trim().length > 0).length;
      if (n > 0) parts.push(`${n} ${label}${n === 1 ? '' : 's'}`);
    };
    count('ref', selection.refs);
    count('net', selection.nets);
    count('hole', selection.holes);
    return parts.length ? parts.join(' · ') : 'Nothing selected';
  }

  function renderSelectionContent(host: HTMLElement): void {
    host.replaceChildren();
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
    const summary = guide.querySelector<HTMLElement>('[data-bench-selection-summary]');
    if (summary) summary.textContent = selectionSummaryText(state.selection);
  }

  function textButton(
    label: string | HTMLElement,
    className: string,
    onClick: () => void,
    ariaLabel?: string,
  ): HTMLButtonElement {
    const button = el('button', className);
    button.append(label);
    button.type = 'button';
    if (ariaLabel) button.setAttribute('aria-label', ariaLabel);
    button.addEventListener('click', onClick);
    return button;
  }

  function renderBenchImages(images: string[], onRemove?: () => void): HTMLElement {
    const row = el('div', 'bench-thumbs');
    for (const imagePath of images) {
      const thumb = el('div', 'bench-thumb');
      const link = el('a');
      link.href = ctx.api.contentUrl(project, imagePath);
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = imagePath;
      const img = el('img');
      img.src = ctx.api.contentUrl(project, imagePath);
      img.alt = 'Step photo attachment';
      img.loading = 'lazy';
      link.append(img);
      thumb.append(link, el('span', 'bench-thumb-path', imagePath));
      const remove = el('button', 'bench-thumb-remove');
      remove.append(icon('close'));
      remove.type = 'button';
      remove.setAttribute('aria-label', `Remove image ${imagePath}`);
      remove.addEventListener('click', () => {
        state.pendingImages = state.pendingImages.filter((item) => item !== imagePath);
        onRemove?.();
      });
      thumb.append(remove);
      row.append(thumb);
    }
    if (!images.length)
      row.append(el('span', 'bench-attach-empty', 'No photos attached yet — paste or drop an image.'));
    return row;
  }

  function buildReadingForm(step: BenchScenarioStep): HTMLElement {
    const form = el('div', 'bench-reading-form');
    form.setAttribute('role', 'group');
    form.setAttribute('aria-label', `Log result for step ${String(step.step)}`);

    const readingField = el('label', 'bench-field');
    readingField.htmlFor = 'bench-reading-input';
    readingField.append(el('span', 'bench-field-label', 'Reading'));
    const readingInput = el('input', 'bench-input');
    readingInput.id = 'bench-reading-input';
    readingInput.type = 'text';
    readingInput.value = state.reading;
    readingInput.placeholder = 'Measured value, e.g. 4.52 V or OL';
    readingInput.autocomplete = 'off';
    readingField.append(readingInput);
    // With an expected range, the number typed is compared with it at once; the person still decides.
    const range = formatTypedExpect(step.expect);
    const verdict = el('span', 'bench-verdict');
    verdict.setAttribute('role', 'status');
    const compare = (): void => {
      const measured = parseReading(state.reading, benchStepKind(step.instrument?.mode), step.expect?.unit);
      const result = measured ? evaluateBenchMeasurement(step.expect, measured) : null;
      verdict.dataset.verdict = result?.verdict ?? '';
      verdict.textContent = !result
        ? `Expected ${range}`
        : result.verdict === 'inconclusive'
          ? `Cannot compare: ${result.reason}`
          : `Suggests ${result.verdict}: ${result.reason}`;
    };
    if (range) {
      compare();
      readingField.append(verdict);
    }
    readingInput.addEventListener('input', () => {
      state.reading = readingInput.value;
      compare();
    });

    const noteField = el('label', 'bench-field');
    noteField.htmlFor = 'bench-note-input';
    noteField.append(el('span', 'bench-field-label', 'Note (optional)'));
    const noteInput = el('input', 'bench-input');
    noteInput.id = 'bench-note-input';
    noteInput.type = 'text';
    noteInput.value = state.note;
    noteInput.placeholder = 'Context for the agent';
    noteInput.addEventListener('input', () => {
      state.note = noteInput.value;
    });
    noteField.append(noteInput);

    const attach = el('div', 'bench-attach');
    const attachHead = el('div', 'bench-attach-head');
    const attachBtn = el('button', 'btn sm', 'Attach image');
    attachBtn.type = 'button';
    attachBtn.setAttribute('data-testid', 'bench-attach-image');
    attachBtn.setAttribute('aria-label', `Attach an image to step ${String(step.step)}`);
    const renderThumbs = (): void => {
      const row = renderBenchImages(state.pendingImages, () => renderThumbs());
      attach.replaceChildren(attachHead, row);
    };
    const addPendingImage = (assetPath: string): void => {
      if (!alive) return;
      if (!state.pendingImages.includes(assetPath)) state.pendingImages.push(assetPath);
      renderThumbs();
      ctx.toast(`Image attached: ${assetPath}`, 'ok');
    };
    attachHead.append(
      el('span', '', 'Step photos'),
      el('span', 'bench-muted', 'Paste or drop an image — stored in assets/notes/'),
      attachBtn,
    );
    attachBtn.addEventListener('click', () => {
      void pickImage(ctx.api, project, (message, tone) => ctx.toast(message, tone)).then((asset) => {
        if (asset && alive) addPendingImage(asset.path);
      });
    });
    renderThumbs();
    bindImageAttach({
      target: attach,
      api: ctx.api,
      projectId: project,
      toast: (message, tone) => ctx.toast(message, tone),
      onAsset: (asset) => addPendingImage(asset.path),
    });
    bindImageAttach({
      target: noteInput,
      api: ctx.api,
      projectId: project,
      toast: (message, tone) => ctx.toast(message, tone),
      onAsset: (asset) => addPendingImage(asset.path),
    });

    const actions = el('div', 'bench-log-actions');
    const passBtn = textButton(
      'Log pass',
      'btn primary',
      () => void logResult('pass'),
      `Log step ${String(step.step)} as pass`,
    );
    const failBtn = textButton(
      'Log fail',
      'btn danger',
      () => void runMismatch(),
      `Log step ${String(step.step)} as fail and prepare an agent diagnosis brief`,
    );
    failBtn.title = 'Log failure and copy an agent diagnosis brief';
    const skipBtn = textButton(
      'Skip',
      'btn ghost',
      () => void logResult('skip'),
      `Log step ${String(step.step)} as skipped`,
    );
    actions.append(passBtn, failBtn, skipBtn);

    form.append(readingField, noteField, attach, actions);
    return form;
  }

  function statusWord(kind: BenchStepStatusKind, active: boolean): string {
    if (kind === 'pass') return 'Passed';
    if (kind === 'fail') return 'Failed';
    if (kind === 'skip') return 'Skipped';
    if (active) return 'Current';
    return kind === 'open' ? 'Open' : 'Pending';
  }

  function renderEmptyGuide(): void {
    const header = el('header', 'bench-header');
    const top = el('div', 'bench-header-top');
    top.append(el('h1', 'bench-header-title', 'Bench'));
    const refresh = textButton(
      icon('refresh'),
      'icon-btn bench-refresh',
      () => void reload({ focusTarget: 'none' }),
      'Refresh bench scenarios',
    );
    refresh.title = 'Refresh bench scenarios';
    top.append(refresh);
    header.append(top);

    const empty = el('div', 'bench-empty');
    empty.append(el('h2', 'bench-empty-title', 'No debug scenarios yet'));
    const explain = el(
      'p',
      'bench-empty-text',
      'Ask your agent to write a debug scenario in this folder, then refresh. Its steps appear here with a place to log each reading.',
    );
    empty.append(explain);
    const code = el('code', 'bench-path', SCENARIO_DIR);
    empty.append(code);
    const copyPath = textButton('Copy folder path', 'btn sm', () => {
      void ctx
        .copy(SCENARIO_DIR)
        .then(() => ctx.toast('Folder path copied', 'ok'))
        .catch(() => ctx.toast('Could not copy the folder path', 'warn'));
    });
    empty.append(copyPath);
    header.append(empty);
    guide.append(header);
  }

  function buildScenarioHeader(
    scenario: DebugScenarioView,
    scenarios: DebugScenarioView[],
    steps: BenchScenarioStep[],
    statuses: BenchStepStatusKind[],
  ): HTMLElement {
    const header = el('header', 'bench-header');
    const top = el('div', 'bench-header-top');

    const picker = el('label', 'bench-scenario-picker');
    picker.append(el('span', 'bench-field-label', 'Scenario'));
    const select = el('select', 'bench-select');
    select.id = 'bench-scenario-picker';
    for (const entry of scenarios) {
      const entrySteps = scenarioSteps(entry);
      const entryStatuses = deriveStepStatuses(entrySteps);
      const entryPassed = entryStatuses.filter((st) => st === 'pass').length;
      const option = el('option', '', `${entry.title || entry.id} — ${entryPassed}/${entrySteps.length}`);
      option.value = entry.id;
      if (entry.id === scenario.id) option.selected = true;
      select.append(option);
    }
    select.title = scenario.title || scenario.id;
    select.addEventListener('change', () => selectScenario(select.value));
    picker.append(select);
    top.append(picker);

    const refresh = textButton(
      icon('refresh'),
      'icon-btn bench-refresh',
      () => void reload({ focusTarget: 'step' }),
      'Refresh bench scenarios and events',
    );
    refresh.title = 'Refresh bench scenarios and events';
    top.append(refresh);
    header.append(top);

    header.append(el('h1', 'bench-header-title', scenario.title || scenario.id));
    if (scenario.goal?.trim()) header.append(el('p', 'bench-header-goal', scenario.goal.trim()));

    if (scenario.errors?.length) {
      const errorsBox = el('div', 'bench-errors');
      errorsBox.setAttribute('role', 'alert');
      errorsBox.append(el('strong', '', 'Scenario parse issues'));
      const ul = el('ul', 'bench-error-list');
      for (const message of scenario.errors) ul.append(el('li', '', message));
      errorsBox.append(ul);
      header.append(errorsBox);
    }

    const total = steps.length;
    const passed = statuses.filter((st) => st === 'pass').length;
    const failed = statuses.filter((st) => st === 'fail').length;
    const progress = el('div', 'bench-progress-row');
    const track = el('div', 'bench-progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(total));
    track.setAttribute('aria-valuenow', String(passed));
    track.setAttribute('aria-label', `${passed} of ${total} checks passed`);
    const fill = el('span', `bench-progress-fill${failed ? ' has-fail' : ''}`);
    fill.style.width = `${total > 0 ? Math.round((passed / total) * 100) : 0}%`;
    track.append(fill);
    progress.append(track);
    const parts: string[] = [`${passed} of ${total} passed`];
    if (failed) parts.push(`${failed} failed`);
    progress.append(el('span', 'bench-progress-label', parts.join(' · ')));
    header.append(progress);

    const meta: string[] = [];
    if (scenario.createdBy === 'agent') meta.push('Agent scenario');
    else if (scenario.createdBy) meta.push(`Created by ${scenario.createdBy}`);
    if (scenario.sourcePath) meta.push(scenario.sourcePath);
    if (meta.length) header.append(el('p', 'bench-header-meta', meta.join(' · ')));
    return header;
  }

  function buildProbeSetup(step: BenchScenarioStep): HTMLElement | null {
    const instrument = step.instrument?.kind === 'multimeter' ? step.instrument : null;
    const modeInfo = instrument ? (METER_MODE_DETAILS[instrument.mode] ?? METER_MODE_DETAILS.off!) : null;
    const probes = step.probes ?? {};
    const hasProbes = !!(probes.red || probes.black);
    if (!modeInfo && !hasProbes) return null;

    const setup = el('section', 'bench-setup');
    setup.setAttribute('aria-label', 'Probe setup');
    const head = el('div', 'bench-setup-head');
    const title = el('span', 'bench-setup-title');
    if (modeInfo) {
      title.append(el('span', 'bench-setup-kind', 'Multimeter'), el('strong', '', modeInfo.label));
    } else {
      title.append(el('strong', '', 'Probe points'));
    }
    head.append(title);

    if (modeInfo && instrument) {
      const meterBtn = textButton('Show multimeter', 'bench-text-btn', () => {
        sendDesk({ type: 'hwb:frame-instrument' });
        deskPane.scrollIntoView({ block: 'nearest' });
        setDeskStatus('Showing the multimeter');
      });
      meterBtn.setAttribute('aria-label', 'Show the desk multimeter in the 3D view');
      if (!deskSkipped) head.append(meterBtn);
    }
    setup.append(head);

    if (modeInfo) setup.append(el('p', 'bench-setup-hint', modeInfo.hint));

    if (modeInfo) {
      const reading = el('div', 'bench-sim-reading');
      reading.dataset.benchReading = '';
      reading.hidden = true;
      reading.append(
        el('span', 'bench-sim-label', 'Simulated'),
        el('strong', 'bench-sim-value', '—'),
        el('span', 'bench-sim-meta', ''),
      );
      reading.querySelector<HTMLElement>('.bench-sim-value')!.dataset.benchReadingValue = '';
      reading.querySelector<HTMLElement>('.bench-sim-meta')!.dataset.benchReadingMeta = '';
      setup.append(reading);
      const note = el('p', 'bench-setup-note');
      note.dataset.benchSetupNote = '';
      note.hidden = true;
      setup.append(note);
    }

    const rows = el('div', 'bench-setup-rows');
    const addRow = (tone: 'red' | 'black', lead: string, jack: string | null, point?: DebugProbePoint): void => {
      const row = el('div', `bench-setup-row bench-setup-row--${tone}`);
      const dot = el('span', 'bench-probe-dot');
      dot.setAttribute('aria-hidden', 'true');
      row.append(dot, el('span', 'bench-setup-lead', lead));
      if (jack) row.append(el('span', 'bench-setup-jack', jack));
      row.append(icon('arrow'));
      row.append(
        el('strong', `bench-setup-target${point ? '' : ' is-missing'}`, point ? formatProbeLabel(point) : 'Not set'),
      );
      const alt = el('span', 'bench-setup-alt');
      alt.dataset.probeAlt = tone;
      alt.hidden = true;
      row.append(alt);
      rows.append(row);
    };
    if (hasProbes || modeInfo) {
      const redJack = modeInfo
        ? modeInfo.jack === 'mA'
          ? 'mA'
          : modeInfo.jack === 'A'
            ? '10 A'
            : modeInfo.jack === 'V'
              ? 'V Ω'
              : null
        : null;
      addRow('red', 'Red', redJack, probes.red);
      addRow('black', 'Black', modeInfo ? 'COM' : null, probes.black);
    }
    setup.append(rows);
    return setup;
  }

  function buildExpected(step: BenchScenarioStep): HTMLElement {
    const expect = el('div', 'bench-expected');
    expect.append(el('span', 'bench-expected-label', 'Expected'));
    const expectedText = step.expected?.trim() || formatTypedExpect(step.expect);
    expect.append(
      el(
        'strong',
        `bench-expected-value${expectedText ? '' : ' is-muted'}`,
        expectedText || 'No expected value specified',
      ),
    );
    const lastEvent = step.lastEvent ?? null;
    if (step.status || lastEvent) {
      const bits: string[] = [];
      if (step.status) bits.push(`Last result: ${step.status}`);
      if (lastEvent?.ts) bits.push(formatEventTimestamp(lastEvent.ts));
      const measurement = formatMeasurement(asRecord(lastEvent?.measurement));
      if (measurement) bits.push(measurement);
      expect.append(el('span', 'bench-last-result', bits.join(' · ')));
      if (typeof lastEvent?.note === 'string' && lastEvent.note.trim()) {
        expect.append(el('span', 'bench-last-note', lastEvent.note.trim()));
      }
      const eventImages = eventImagePaths(lastEvent?.images);
      if (eventImages.length) {
        const row = el('div', 'bench-last-images');
        for (const imagePath of eventImages) {
          const link = el('a');
          link.href = ctx.api.contentUrl(project, imagePath);
          link.target = '_blank';
          link.rel = 'noopener';
          link.title = imagePath;
          const img = el('img');
          img.src = ctx.api.contentUrl(project, imagePath);
          img.alt = 'Step photo attachment';
          img.loading = 'lazy';
          link.append(img);
          row.append(link);
        }
        expect.append(row);
      }
    }
    return expect;
  }

  function buildDiagnosisBlock(label = 'Agent brief'): HTMLElement {
    const diag = el('div', 'bench-diagnosis');
    const diagHead = el('div', 'bench-diagnosis-head');
    diagHead.append(el('span', 'bench-expected-label', label));
    diagHead.append(textButton('Copy diagnosis prompt', 'bench-text-btn', () => void copyDiagnosis()));
    const textarea = el('textarea', 'bench-diagnosis-text');
    textarea.id = 'bench-diagnosis-text';
    textarea.readOnly = true;
    textarea.rows = 7;
    textarea.value = state.diagnosis ?? '';
    diag.append(diagHead, textarea);
    return diag;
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
      errorBox.append(el('h1', 'bench-header-title', 'Bench'));
      errorBox.append(el('p', 'bench-empty-text', `Could not load bench data: ${state.error}`));
      const retry = textButton('Retry', 'btn sm', () => void reload({ focusTarget: 'none' }));
      errorBox.append(retry);
      guide.append(errorBox);
      return;
    }

    const addDeskNote = (): void => {
      if (!deskSkipped) return;
      const note = el(
        'p',
        'bench-visual-note',
        'This variant is built on a PCB, so there is no 3D desk here. Measure on the real board and log each result.',
      );
      note.setAttribute('data-testid', 'bench-desk-skipped-note');
      guide.append(note);
    };

    const scenario = currentScenario();
    if (!scenario) {
      renderEmptyGuide();
      addDeskNote();
      return;
    }

    const steps = scenarioSteps(scenario);
    const statuses = deriveStepStatuses(steps);
    const activeKey = state.activeStepKey;
    const scenarios = state.view?.scenarios ?? [];

    guide.append(buildScenarioHeader(scenario, scenarios, steps, statuses));
    addDeskNote();

    const procedure = el('section', 'bench-procedure');
    procedure.setAttribute('aria-label', 'Bench procedure');
    const procHead = el('div', 'bench-procedure-head');
    procHead.append(
      el('h2', 'bench-procedure-title', 'Procedure'),
      el('span', 'bench-procedure-count', `${steps.length} check${steps.length === 1 ? '' : 's'}`),
    );
    procedure.append(procHead);

    if (!steps.length) {
      procedure.append(el('p', 'bench-muted', 'This scenario has no steps yet.'));
    } else {
      const list = el('ol', 'bench-steps');
      // The passed steps at the start fold away, so the current step is near the top.
      const firstOpen = steps.findIndex((step, i) => statuses[i] !== 'pass' || stepKey(step.step) === activeKey);
      const folded = firstOpen >= 3 ? firstOpen : 0;
      const doneList = el('ol', 'bench-steps');
      if (folded) {
        const done = el('details', 'card-more');
        done.append(el('summary', '', `${folded} steps passed`), doneList);
        const row = el('li');
        row.append(done);
        list.append(row);
      }
      steps.forEach((step, index) => {
        const kind = statuses[index] ?? 'open';
        const key = stepKey(step.step);
        const isActive = key === activeKey;
        const bodyId = `bench-step-body-${index}`;
        const item = el('li', `bench-step-item bench-step-item--${kind}${isActive ? ' is-active' : ''}`);

        const trigger = el('button', 'bench-step-trigger');
        trigger.type = 'button';
        trigger.dataset.stepKey = key;
        trigger.setAttribute('aria-expanded', isActive ? 'true' : 'false');
        trigger.setAttribute('aria-controls', bodyId);
        if (isActive) trigger.setAttribute('aria-current', 'step');
        trigger.setAttribute(
          'aria-label',
          `Step ${String(step.step)}: ${step.title || `Step ${String(step.step)}`} — ${statusWord(kind, isActive).toLowerCase()}${
            isActive ? ', current step' : ''
          }`,
        );
        const marker = el('span', 'bench-step-marker');
        marker.append(
          kind === 'pass' ? icon('check') : kind === 'fail' ? icon('close') : kind === 'skip' ? '–' : String(index + 1),
        );
        marker.setAttribute('aria-hidden', 'true');
        const main = el('span', 'bench-step-main');
        main.append(el('span', 'bench-step-title', step.title || `Step ${String(step.step)}`));
        const stateLabel = el('span', 'bench-step-state', statusWord(kind, isActive));
        trigger.append(marker, main, stateLabel);
        trigger.addEventListener('click', () => selectStep(key));
        item.append(trigger);

        if (isActive) {
          const body = el('div', 'bench-step-body');
          body.id = bodyId;
          if (step.explain?.trim()) {
            body.append(el('p', 'bench-step-explain', step.explain.trim()));
          }
          if (step.detail?.trim() && step.detail.trim() !== step.explain?.trim()) {
            body.append(el('p', 'bench-step-detail', step.detail.trim()));
          }

          const tools = el('div', 'bench-step-tools');
          const refs = (step.refs ?? []).filter((r): r is string => typeof r === 'string' && !!r.trim());
          if (refs.length) {
            const refsEl = el('div', 'bench-step-refs');
            refsEl.append(el('span', 'bench-step-ref-label', 'Refs'));
            for (const ref of refs) refsEl.append(el('code', 'bench-chip', ref));
            tools.append(refsEl);
          }
          const showBtn = textButton(
            'Show on desk',
            'bench-text-btn',
            () => {
              const current = currentStep();
              if (!current) return;
              state.currentFocus = buildDeskFocusForStep(current);
              sendDesk({ type: 'hwb:focus', focus: state.currentFocus });
              sendDesk(buildFrameMessageForStep(current));
              deskPane.scrollIntoView({ block: 'nearest' }); // below the guide on a narrow page
              setDeskStatus('Showing this step on the desk');
            },
            `Show step ${String(step.step)} on the desk and frame it`,
          );
          if (!deskSkipped) tools.append(showBtn);
          body.append(tools);

          const setup = buildProbeSetup(step);
          if (setup) body.append(setup);
          else if (!(step.probes?.red || step.probes?.black)) {
            body.append(el('p', 'bench-visual-note', 'Visual check — no probe points for this step.'));
          }

          body.append(buildExpected(step));
          body.append(buildReadingForm(step));

          if (state.diagnosis && (!state.diagnosisStepKey || state.diagnosisStepKey === key)) {
            body.append(buildDiagnosisBlock());
          }
          item.append(body);
        }
        (index < folded ? doneList : list).append(item);
      });
      procedure.append(list);
    }
    guide.append(procedure);

    if (state.diagnosis && state.diagnosisStepKey && state.diagnosisStepKey !== activeKey) {
      const diagStep = steps.find((s) => stepKey(s.step) === state.diagnosisStepKey);
      const label = diagStep
        ? `Agent brief — step ${String(diagStep.step)}${diagStep.title ? `: ${diagStep.title}` : ''}`
        : 'Agent brief';
      guide.append(buildDiagnosisBlock(label));
    }

    // Desk selection disclosure (closed by default; updates in place on selection changes).
    if (!deskSkipped) {
      const selectionDetails = el('details', 'bench-disclosure');
      selectionDetails.dataset.benchSelectionDetails = '';
      const selectionSummary = el('summary', 'bench-disclosure-summary');
      selectionSummary.append(
        el('span', 'bench-disclosure-title', 'Desk selection'),
        el('span', 'bench-disclosure-meta', selectionSummaryText(state.selection)),
      );
      selectionSummary.querySelector<HTMLElement>('.bench-disclosure-meta')!.dataset.benchSelectionSummary = '';
      const selectionBody = el('div', 'bench-disclosure-body');
      const selectionTools = el('div', 'bench-selection-tools');
      selectionTools.append(textButton('Copy selection for agent', 'bench-text-btn', () => void copySelection()));
      const selectionHost = el('div', 'bench-selection');
      selectionHost.dataset.benchSelection = '';
      renderSelectionContent(selectionHost);
      selectionBody.append(selectionTools, selectionHost);
      selectionDetails.append(selectionSummary, selectionBody);
      guide.append(selectionDetails);
    }

    // Recent events disclosure.
    const events = filterScenarioEvents(state.view?.events ?? [], scenario);
    const logDetails = el('details', 'bench-disclosure bench-log');
    const logSummary = el('summary', 'bench-disclosure-summary');
    logSummary.append(
      el('span', 'bench-disclosure-title', 'Recent bench events'),
      el('span', 'bench-disclosure-meta', events.length ? `${events.length}` : 'None'),
    );
    logDetails.append(logSummary);
    const logBody = el('div', 'bench-disclosure-body');
    if (!events.length) {
      logBody.append(el('p', 'bench-muted', 'No events logged yet for this scenario.'));
    } else {
      const logList = el('ul', 'bench-log-list');
      for (const event of events.slice(0, 12)) {
        const result = typeof event.result === 'string' ? event.result : 'event';
        const row = el('li', `bench-log-row bench-log-row--${result}`);
        const rowHead = el('div', 'bench-log-head');
        rowHead.append(
          el('span', `bench-log-result bench-log-result--${result}`, result),
          el('span', 'bench-log-step', `Step ${String(event.step ?? '—')}`),
          el('span', 'bench-log-time', formatEventTimestamp(event.ts)),
        );
        row.append(rowHead);
        const meas = formatMeasurement(asRecord(event.measurement));
        if (meas) row.append(el('div', 'bench-log-measure', meas));
        if (typeof event.note === 'string' && event.note.trim()) {
          row.append(el('div', 'bench-log-note', event.note.trim()));
        }
        if (Array.isArray(event.selection) && event.selection.length) {
          const sel = event.selection.map((x) => String(x)).join(', ');
          row.append(el('div', 'bench-log-sel', `Selection: ${sel}`));
        }
        const eventImages = eventImagePaths(event.images);
        if (eventImages.length) {
          const imageRow = el('div', 'bench-log-images');
          for (const imagePath of eventImages) {
            const link = el('a');
            link.href = ctx.api.contentUrl(project, imagePath);
            link.target = '_blank';
            link.rel = 'noopener';
            link.title = imagePath;
            const img = el('img');
            img.src = ctx.api.contentUrl(project, imagePath);
            img.alt = 'Step photo attachment';
            img.loading = 'lazy';
            link.append(img);
            imageRow.append(link);
          }
          row.append(imageRow);
        }
        logList.append(row);
      }
      logBody.append(logList);
    }
    logDetails.append(logBody);
    guide.append(logDetails);

    updateProbePlacementDisplay();
    updateMeterDisplays();

    const buttons = Array.from(guide.querySelectorAll<HTMLButtonElement>('[data-step-key]'));
    const active = buttons.find((b) => b.dataset.stepKey === activeKey);
    if (focusTarget === 'step') {
      active?.focus({ preventScroll: true });
      active?.closest('li')?.scrollIntoView({ block: 'nearest' });
    } else if (focusTarget === 'diagnosis') {
      guide.querySelector<HTMLTextAreaElement>('#bench-diagnosis-text')?.focus();
    } else if (guide.scrollHeight > guide.clientHeight) {
      // The guide scrolls on its own beside the desk: open it on the step to do next.
      active?.closest('li')?.scrollIntoView({ block: 'nearest' });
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
    state.pendingImages = [];
    state.diagnosis = null;
    state.diagnosisStepKey = null;
    state.probePlacements = [];
    renderGuide({ focusTarget: 'step' });
    sendFocusForActiveStep();
  }

  function selectScenario(id: string): void {
    if (state.scenarioId === id) return;
    state.scenarioId = id;
    state.activeStepKey = null;
    state.reading = '';
    state.note = '';
    state.pendingImages = [];
    state.diagnosis = null;
    state.diagnosisStepKey = null;
    state.probePlacements = [];
    reconcileState();
    renderGuide({ focusTarget: 'step' });
    sendFocusForActiveStep();
  }

  async function reload(opts: { focusTarget?: 'step' | 'diagnosis' | 'none' } = {}): Promise<void> {
    const seq = ++loadSeq;
    state.loading = true;
    if (!state.view) renderGuide();
    try {
      const view = await ctx.api.bench(project, variantId);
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
    if (event.origin !== window.location.origin || event.source !== frame.contentWindow) return;
    if (!isDeskToWorkspaceMessage(event.data)) return;
    const msg = event.data;
    if (msg.type === 'hwb:ready') {
      state.deskReady = true;
      clearRetry();
      controlsLayout.send();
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
      state.instrumentNote = msg.note ?? null;
      if (!msg.wiredRoles || msg.wiredRoles.length === 0) state.meterReading = null;
      updateMeterDisplays();
      const bits: string[] = [];
      if (msg.created) bits.push('Multimeter added');
      const wired = (msg.wiredRoles ?? []).map((role: 'red' | 'black') => (role === 'red' ? 'red' : 'black'));
      if (wired.length) bits.push(`wired ${wired.join(' + ')}`);
      bits.push(modeLabel);
      if (msg.circuitOn !== undefined) {
        bits.push(msg.circuitOn ? (msg.paused ? 'circuit paused' : 'circuit running') : 'circuit off');
      }
      if (msg.note) bits.push(msg.note);
      setDeskStatus(bits.join(' · '), msg.note ? 'warn' : 'ok');
    } else if (msg.type === 'hwb:meter-reading') {
      state.meterReading = msg.reading;
      updateMeterDisplays();
    } else if (msg.type === 'hwb:lvs') {
      lvsControl.setStatus(msg.status);
    } else if (msg.type === 'hwb:focus-applied') {
      state.deskReady = true;
      clearRetry();
      state.probePlacements = Array.isArray(msg.probes) ? msg.probes : [];
      state.meterReading = null;
      if (msg.focus.kind !== 'probes' || !msg.focus.instrument) {
        state.instrumentNote = null;
      }
      updateProbePlacementDisplay();
      updateMeterDisplays();
      setDeskStatus(msg.focus.kind === 'clear' ? 'Desk connected' : `On the desk: ${describeDeskFocus(msg.focus)}`);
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
  if (!deskSkipped) {
    frame.src = buildDeskUrl(project, variantId, 'bench');
    startRetry();
  }
  renderGuide();
  void reload({ focusTarget: 'none' });

  cleanup = () => {
    alive = false;
    loadSeq += 1;
    clearRetry();
    controlsLayout.stop();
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
