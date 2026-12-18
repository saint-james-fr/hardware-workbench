// Bench panel (scene 5): selection context for the agent, project checklist steps and
// human-entered outcomes appended to events/bench.jsonl through the dev project API.

import type { ProjectDetail } from './project-client';
import { appendBenchEvent, fetchProjectFile } from './project-client';
import {
  evaluateBenchMeasurement,
  formatTypedExpect,
  measurementKeyForKind,
  mergeBenchSteps,
  parseBenchChecklist,
  parseBenchEvents,
  parseMeasurementInput,
  parseTypedBenchChecklist,
  type BenchEvent,
  type BenchResult,
  type BenchStep,
  type BenchStepId,
  type TypedBenchStep,
} from '../shared/bench-checklist';
import { benchSelectionContext, type BenchSelectionContext, type Pick } from './bench-context';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { el, setText } from './dom';

export class BenchPanel {
  private detail: ProjectDetail | null = null;
  private steps: BenchStep[] = [];
  private typedByKey = new Map<string, TypedBenchStep>();
  private events: BenchEvent[] = [];
  private selection: BenchSelectionContext = { refs: [], nets: [], holes: [], summary: '(nothing selected)' };
  private loading = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly deps: { store: Store; tools: Tools },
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
      ? this.deps.tools.group
      : this.deps.tools.selection
        ? [this.deps.tools.selection]
        : [];
    this.selection = benchSelectionContext(this.deps.store.doc, picks);
    this.renderSelection();
  }

  private async reload(): Promise<void> {
    const detail = this.detail;
    if (!detail) return;
    this.loading = true;
    this.refreshSelection();
    const checklistDoc = detail.docs
      .filter((d) => d.group === 'reports' && d.kind === 'markdown' && /bench/i.test(d.path))
      .sort((a, b) => b.path.localeCompare(a.path))[0];
    const hasBenchEvents = detail.docs.some((d) => d.path === 'events/bench.jsonl');
    try {
      const [checklistText, eventsText] = await Promise.all([
        checklistDoc ? fetchProjectFile(detail.id, checklistDoc.path).then((r) => r.text()) : Promise.resolve(''),
        hasBenchEvents ? fetchProjectFile(detail.id, 'events/bench.jsonl').then((r) => r.text()) : Promise.resolve(''),
      ]);
      if (this.detail?.id !== detail.id) return;
      const legacySteps = parseBenchChecklist(checklistText);
      const typedSteps = parseTypedBenchChecklist(checklistText);
      const typedByKey = new Map<string, TypedBenchStep>();
      for (const typed of typedSteps) typedByKey.set(String(typed.step), typed);
      const steps: BenchStep[] = [];
      const seen = new Set<string>();
      for (const step of legacySteps) {
        const key = String(step.step);
        if (seen.has(key)) continue;
        seen.add(key);
        const typed = typedByKey.get(key);
        steps.push(typed ? { ...step, title: typed.title || step.title } : step);
      }
      for (const typed of typedSteps) {
        const key = String(typed.step);
        if (seen.has(key)) continue;
        seen.add(key);
        steps.push({ step: typed.step, title: typed.title, detail: typed.detail ?? '' });
      }
      this.steps = steps;
      this.typedByKey = typedByKey;
      this.events = parseBenchEvents(eventsText);
    } catch (err: unknown) {
      this.toast(err instanceof Error ? err.message : String(err));
      this.steps = [];
      this.typedByKey = new Map();
      this.events = [];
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
    const text = [
      `selection: ${s.summary}`,
      `refs: ${s.refs.join(', ')}`,
      `nets: ${s.nets.join(', ')}`,
      `holes: ${s.holes.join(' ')}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.toast('Copied selection context for agent');
    } catch {
      this.toast('Clipboard blocked — selection: ' + s.summary);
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
          ? 'Loading checklist…'
          : this.detail
            ? `${this.detail.id} · events/bench.jsonl · results are human-only`
            : '',
      );
    }
    list.replaceChildren();
    const merged = mergeBenchSteps(this.steps, this.events);
    if (!merged.length) {
      list.append(
        el(
          'p',
          'bench-empty',
          'No bench checklist found. Expected reports/bench-checklist-*.md (or logs in events/bench.jsonl).',
        ),
      );
      return;
    }
    for (const step of merged) {
      const card = el('div', `bench-step${step.lastResult ? ` ${step.lastResult}` : ''}`);
      const head = el('div', 'bench-step-head');
      head.append(el('strong', '', `${step.step} · ${step.title}`));
      const chip = el('span', `bench-chip${step.lastResult ? ` ${step.lastResult}` : ''}`);
      setText(chip, step.lastResult ?? 'open');
      head.append(chip);
      card.append(head);
      if (step.detail) card.append(el('p', 'bench-step-detail', step.detail));

      const typed = this.typedByKey.get(String(step.step));
      const hasTypedMeta =
        typed !== undefined &&
        (typed.kind !== 'observe' ||
          typed.probes.length > 0 ||
          typed.expect !== undefined ||
          typed.answer !== undefined);
      if (typed && hasTypedMeta) {
        const meta = el('p', 'bench-step-typed mut');
        const parts = [`kind: ${typed.kind}`];
        if (typed.probes.length > 0) {
          const black = typed.probes[1] ?? (typed.kind === 'dcv' || typed.kind === 'acv' ? 'GND' : '—');
          parts.push(`probes: ${typed.probes[0]} → ${black}`);
        }
        const range = formatTypedExpect(typed.expect);
        if (range) parts.push(`expect: ${range}`);
        if (typed.answer) parts.push(`answer: ${typed.answer}`);
        setText(meta, parts.join(' · '));
        card.append(meta);
      }

      if (step.lastEvent?.measurement) {
        card.append(el('p', 'bench-step-last mut', JSON.stringify(step.lastEvent.measurement)));
      }

      let numericInput: HTMLInputElement | null = null;
      let suggestion: HTMLElement | null = null;
      const wantsNumeric =
        typed !== undefined &&
        (typed.answer === 'number' ||
          (typed.expect !== undefined &&
            (typed.expect.min !== undefined || typed.expect.max !== undefined)));
      if (typed && wantsNumeric) {
        numericInput = el('input', 'bench-numeric-input');
        numericInput.type = 'number';
        numericInput.step = 'any';
        numericInput.inputMode = 'decimal';
        numericInput.placeholder = typed.expect?.unit
          ? `answer (${typed.expect.unit})`
          : 'numeric answer';
        numericInput.setAttribute('aria-label', `Numeric answer for step ${step.step}`);
        suggestion = el(
          'span',
          'bench-suggestion mut',
          formatTypedExpect(typed.expect)
            ? 'suggested: enter a value to compare with range'
            : 'suggested: —',
        );
        const typedStep = typed;
        numericInput.addEventListener('input', () => {
          if (!suggestion) return;
          const raw = numericInput?.value.trim() ?? '';
          const value = raw === '' ? NaN : Number(raw);
          if (!Number.isFinite(value)) {
            setText(
              suggestion,
              formatTypedExpect(typedStep.expect)
                ? 'suggested: enter a value to compare with range'
                : 'suggested: —',
            );
            return;
          }
          const evaluation = evaluateBenchMeasurement(typedStep, value, typedStep.expect?.unit);
          const label =
            evaluation.verdict === 'pass'
              ? 'PASS'
              : evaluation.verdict === 'fail'
                ? 'FAIL'
                : 'INCONCLUSIVE';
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
      input.setAttribute('aria-label', `Measurement for step ${step.step}`);
      for (const r of ['pass', 'fail', 'skip'] as const) {
        const b = el('button', `btn bench-result ${r}`);
        b.type = 'button';
        setText(b, r.toUpperCase());
        b.addEventListener('click', () =>
          void this.log(step.step, r, input.value, typed, numericInput?.value ?? ''),
        );
        row.append(b);
      }
      card.append(input, row);
      list.append(card);
    }
  }

  private async log(
    step: BenchStepId,
    result: BenchResult,
    measurementText: string,
    typed?: TypedBenchStep,
    numericText = '',
  ): Promise<void> {
    const detail = this.detail;
    if (!detail) return;
    const measurement: Record<string, unknown> = parseMeasurementInput(measurementText) ?? {};
    if (typed && numericText.trim() !== '') {
      const value = Number(numericText);
      if (Number.isFinite(value)) {
        measurement[measurementKeyForKind(typed.kind)] = value;
        if (typed.expect?.unit) measurement.unit = typed.expect.unit;
      }
    }
    const payloadMeasurement = Object.keys(measurement).length ? measurement : undefined;
    const selection = [...this.selection.refs, ...this.selection.nets];
    try {
      await appendBenchEvent(detail.id, {
        step,
        result,
        ...(payloadMeasurement ? { measurement: payloadMeasurement } : {}),
        ...(selection.length ? { selection } : {}),
      });
      this.toast(`Logged bench step ${step}: ${result.toUpperCase()}`);
      await this.reload();
    } catch (err: unknown) {
      this.toast(err instanceof Error ? err.message : String(err));
    }
  }
}
