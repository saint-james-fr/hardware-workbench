// Bench panel (scene 5): selection context for the agent, project debug scenarios
// (`reports/debug-scenarios/*.yaml`) and human-entered outcomes appended to
// events/bench.jsonl through the dev project API.

import { copyToClipboard } from './clipboard';
import type { ProjectDetail } from '../shared/project-types';
import { appendBenchEvent, fetchProjectBench } from './project-client';
import {
  evaluateBenchMeasurement,
  formatTypedExpect,
  measurementKeyForKind,
  parseMeasurementInput,
  type BenchResult,
  type BenchStepId,
  type BenchStepKind,
} from '../shared/bench-checklist';
import type { BenchWorkspaceView, DebugProbePoint, DebugScenarioView } from '../shared/workspace-types';
import { benchSelectionContext, type BenchSelectionContext, type Pick } from './bench-context';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { el, setText } from './dom';

const STEP_KIND_BY_MODE: Record<string, BenchStepKind> = {
  cont: 'cont',
  ohm: 'ohm',
  dcv: 'dcv',
  acv: 'acv',
  hz: 'freq',
};

const probeLabel = (point: DebugProbePoint | undefined): string => {
  if (!point) return '—';
  if (typeof point.net === 'string' && point.net.trim()) return point.net.trim();
  if (typeof point.hole === 'string' && point.hole.trim()) return `hole ${point.hole.trim()}`;
  if (typeof point.ref === 'string' && point.ref.trim()) {
    const ref = point.ref.trim();
    return point.pin !== undefined && String(point.pin).trim() !== '' ? `${ref} pin ${String(point.pin).trim()}` : ref;
  }
  return '—';
};

export class BenchPanel {
  private detail: ProjectDetail | null = null;
  private view: BenchWorkspaceView | null = null;
  private scenarioId: string | null = null;
  private selection: BenchSelectionContext = { refs: [], nets: [], holes: [], summary: '(nothing selected)' };
  private loading = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly deps: { store: Store; tools: Tools; variantId: () => string | null },
    private readonly onClose: () => void,
    private readonly toast: (message: string) => void,
  ) {
    host.querySelector('[data-bench-close]')?.addEventListener('click', () => {
      this.close();
      this.onClose();
    });
    host.querySelector('[data-bench-copy]')?.addEventListener('click', () => void this.copySelection());
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  setProject(detail: ProjectDetail | null): void {
    this.detail = detail;
    if (this.isOpen) void this.reload();
  }

  open(detail: ProjectDetail | null): void {
    if (!detail) {
      this.toast('Open a hardware project first (project ▸ variant in the top bar)');
      return;
    }
    this.detail = detail;
    this.host.hidden = false;
    void this.reload();
  }

  toggle(detail: ProjectDetail | null): void {
    if (this.isOpen) this.close();
    else this.open(detail);
  }

  close(): void {
    this.host.hidden = true;
  }

  refreshSelection(): void {
    if (!this.isOpen) return;
    const picks: Pick[] = this.deps.tools.group.length
      ? [...this.deps.tools.group]
      : this.deps.tools.selection
        ? [this.deps.tools.selection]
        : [];
    this.selection = benchSelectionContext(this.deps.store.doc, picks);
    this.renderSelection();
  }

  private activeScenario(): DebugScenarioView | null {
    const scenarios = this.view?.scenarios ?? [];
    if (!scenarios.length) return null;
    return (
      scenarios.find((s) => s.id === this.scenarioId) ??
      scenarios.find((s) => s.id === this.view?.defaultScenarioId) ??
      scenarios[0] ??
      null
    );
  }

  private async reload(): Promise<void> {
    const detail = this.detail;
    if (!detail) return;
    this.loading = true;
    this.refreshSelection();
    try {
      const view = await fetchProjectBench(detail.id, this.deps.variantId());
      if (this.detail?.id !== detail.id) return;
      this.view = view;
      if (!this.scenarioId || !view.scenarios.some((s) => s.id === this.scenarioId)) {
        this.scenarioId = view.defaultScenarioId ?? view.scenarios[0]?.id ?? null;
      }
    } catch (err: unknown) {
      this.toast(err instanceof Error ? err.message : String(err));
      this.view = null;
    }
    this.loading = false;
    this.renderSelection();
    this.renderSteps();
  }

  private renderSelection(): void {
    const out = this.host.querySelector<HTMLElement>('[data-bench-selection]');
    if (!out) return;
    out.replaceChildren();
    const s = this.selection;
    const add = (label: string, value: string): void => {
      const row = el('div', 'bench-sel-row');
      row.append(el('span', 'mut', label), el('code', '', value || '—'));
      out.append(row);
    };
    add('refs', s.refs.join(', '));
    add('nets', s.nets.join(', '));
    add('holes', s.holes.join(' '));
  }

  private async copySelection(): Promise<void> {
    const s = this.selection;
    const scenario = this.activeScenario();
    const text = [
      `selection: ${s.summary}`,
      `refs: ${s.refs.join(', ')}`,
      `nets: ${s.nets.join(', ')}`,
      `holes: ${s.holes.join(' ')}`,
      ...(scenario ? [`scenario: ${scenario.id} — ${scenario.title}`] : []),
    ].join('\n');
    try {
      await copyToClipboard(text);
      this.toast('Copied selection context for agent');
    } catch {
      this.toast('The browser blocked copying. Select the text in the panel instead');
    }
  }

  private renderSteps(): void {
    const list = this.host.querySelector<HTMLElement>('[data-bench-steps]');
    const note = this.host.querySelector<HTMLElement>('[data-bench-status]');
    if (!list || !note) return;
    if (note) {
      setText(
        note,
        this.loading
          ? 'Loading bench scenarios…'
          : this.detail
            ? `${this.detail.id} · reports/debug-scenarios/ · results are human-only`
            : '',
      );
    }
    list.replaceChildren();
    const scenarios = this.view?.scenarios ?? [];
    const scenario = this.activeScenario();
    if (!scenario) {
      list.append(
        el(
          'p',
          'bench-empty',
          'No debug scenarios found. Add reports/debug-scenarios/<id>.yaml (see docs/conventions/workspace-files.md).',
        ),
      );
      return;
    }

    if (scenarios.length > 1) {
      const picker = el('label', 'bench-scenario-picker');
      const select = el('select', 'bench-select');
      for (const entry of scenarios) {
        const option = el('option', '', entry.title || entry.id);
        option.value = entry.id;
        if (entry.id === scenario.id) option.selected = true;
        select.append(option);
      }
      select.addEventListener('change', () => {
        this.scenarioId = select.value;
        this.renderSteps();
      });
      picker.append(select);
      list.append(picker);
    }

    if (scenario.errors?.length) {
      const box = el('div', 'bench-errors');
      box.setAttribute('role', 'alert');
      box.append(el('strong', '', 'Scenario parse issues'));
      const ul = el('ul');
      for (const message of scenario.errors) ul.append(el('li', '', message));
      box.append(ul);
      list.append(box);
    }

    if (scenario.goal?.trim()) list.append(el('p', 'bench-step-detail mut', scenario.goal.trim()));

    if (scenario.steps.length === 0) {
      list.append(el('p', 'bench-empty', 'This scenario has no steps.'));
      return;
    }

    for (const step of scenario.steps) {
      const last = step.status ?? null;
      const card = el('div', `bench-step${last ? ` ${last}` : ''}`);
      const head = el('div', 'bench-step-head');
      head.append(el('strong', '', `${String(step.step)} · ${step.title}`));
      const chip = el('span', `bench-chip${last ? ` ${last}` : ''}`);
      setText(chip, last ?? 'open');
      head.append(chip);
      card.append(head);
      const detailText = step.detail ?? step.explain;
      if (detailText) card.append(el('p', 'bench-step-detail', detailText));

      const metaParts: string[] = [];
      if (step.instrument) metaParts.push(`multimeter: ${step.instrument.mode}`);
      if (step.probes) {
        metaParts.push(`probes: ${probeLabel(step.probes.red)} → ${probeLabel(step.probes.black)}`);
      }
      if (step.expect) {
        const range = formatTypedExpect(step.expect);
        if (range) metaParts.push(`expect: ${range}`);
      }
      if (step.expected?.trim()) metaParts.push(`expected: ${step.expected.trim()}`);
      if (metaParts.length) card.append(el('p', 'bench-step-typed mut', metaParts.join(' · ')));

      if (step.lastEvent?.measurement) {
        card.append(el('p', 'bench-step-last mut', JSON.stringify(step.lastEvent.measurement)));
      }

      const kind = step.instrument ? (STEP_KIND_BY_MODE[step.instrument.mode] ?? 'observe') : 'observe';
      let numericInput: HTMLInputElement | null = null;
      let suggestion: HTMLElement | null = null;
      const wantsNumeric =
        step.expect !== undefined && (step.expect.min !== undefined || step.expect.max !== undefined);
      if (wantsNumeric) {
        numericInput = el('input', 'bench-numeric-input');
        numericInput.type = 'number';
        numericInput.step = 'any';
        numericInput.inputMode = 'decimal';
        numericInput.placeholder = step.expect?.unit ? `answer (${step.expect.unit})` : 'numeric answer';
        numericInput.setAttribute('aria-label', `Numeric answer for step ${String(step.step)}`);
        suggestion = el('span', 'bench-suggestion mut', 'suggested: enter a value to compare with range');
        const expect = step.expect;
        numericInput.addEventListener('input', () => {
          if (!suggestion) return;
          const raw = numericInput?.value.trim() ?? '';
          const value = raw === '' ? NaN : Number(raw);
          if (!Number.isFinite(value)) {
            setText(suggestion, 'suggested: enter a value to compare with range');
            return;
          }
          const evaluation = evaluateBenchMeasurement(expect, value, expect?.unit);
          const label =
            evaluation.verdict === 'pass' ? 'PASS' : evaluation.verdict === 'fail' ? 'FAIL' : 'INCONCLUSIVE';
          setText(suggestion, `suggested: ${label} — ${evaluation.reason}`);
        });
        const numericRow = el('div', 'bench-numeric-row');
        numericRow.append(numericInput, suggestion);
        card.append(numericRow);
      }

      const row = el('div', 'bench-step-actions');
      const input = el('input', 'bench-measure-input');
      input.type = 'text';
      input.placeholder = 'measurement (e.g. v_dc=4.52 ohms=0.2)';
      input.setAttribute('aria-label', `Measurement for step ${String(step.step)}`);
      for (const r of ['pass', 'fail', 'skip'] as const) {
        const b = el('button', `btn bench-result ${r}`);
        b.type = 'button';
        setText(b, r.toUpperCase());
        b.addEventListener(
          'click',
          () => void this.log(scenario.id, step.step, r, input.value, kind, step.expect, numericInput?.value ?? ''),
        );
        row.append(b);
      }
      card.append(input, row);
      list.append(card);
    }
  }

  private async log(
    scenarioId: string,
    step: BenchStepId,
    result: BenchResult,
    measurementText: string,
    kind: BenchStepKind,
    expect?: { min?: number; max?: number; unit?: string },
    numericText = '',
  ): Promise<void> {
    const detail = this.detail;
    if (!detail) return;
    const measurement: Record<string, unknown> = parseMeasurementInput(measurementText) ?? {};
    if (numericText.trim() !== '') {
      const value = Number(numericText);
      if (Number.isFinite(value)) {
        measurement[measurementKeyForKind(kind)] = value;
        if (expect?.unit) measurement.unit = expect.unit;
      }
    }
    const payloadMeasurement = Object.keys(measurement).length ? measurement : undefined;
    const selection = [...this.selection.refs, ...this.selection.nets];
    try {
      await appendBenchEvent(detail.id, {
        scenario: scenarioId,
        step,
        result,
        ...(payloadMeasurement ? { measurement: payloadMeasurement } : {}),
        ...(selection.length ? { selection } : {}),
      });
      this.toast(`Logged bench step ${String(step)}: ${result.toUpperCase()}`);
      await this.reload();
    } catch (err: unknown) {
      this.toast(err instanceof Error ? err.message : String(err));
    }
  }
}
