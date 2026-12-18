// Bench checklist + events parsing shared by the visualizer panel and tests.

export type BenchStep = {
  step: number;
  title: string;
  detail: string;
};

export type BenchResult = 'pass' | 'fail' | 'skip';

export type BenchEvent = {
  ts: string;
  kind?: string;
  step: number;
  result: BenchResult;
  measurement?: Record<string, unknown>;
  note?: string;
  selection?: string[];
};

export type BenchStepStatus = BenchStep & {
  lastResult: BenchResult | null;
  lastEvent: BenchEvent | null;
};

const clean = (s: string): string =>
  s
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

/** Pull numbered checklist steps (`1. **Title** — detail`) out of a bench checklist markdown. */
export const parseBenchChecklist = (markdown: string): BenchStep[] => {
  const steps: BenchStep[] = [];
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
    if (!m) continue;
    const step = Number(m[1]);
    const body = m[2]!;
    // Strip an inline outcome arrow from the checklist seed; live results come from events.
    const withoutOutcome = body.replace(/\s*→\s*(PASS|FAIL|SKIP)\b.*$/i, '');
    const sep = withoutOutcome.search(/\s+[—–-]\s+/);
    const title = clean(sep < 0 ? withoutOutcome : withoutOutcome.slice(0, sep));
    const detail = clean(sep < 0 ? '' : withoutOutcome.slice(sep).replace(/^\s+[—–-]\s+/, ''));
    if (title) steps.push({ step, title, detail });
  }
  return steps.sort((a, b) => a.step - b.step);
};

/** Parse `events/bench.jsonl`; malformed lines are ignored (validate reports them). */
export const parseBenchEvents = (jsonl: string): BenchEvent[] => {
  const out: BenchEvent[] = [];
  for (const line of jsonl.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const raw: unknown = JSON.parse(trimmed);
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) continue;
      const rec = raw as Record<string, unknown>;
      const result = rec.result;
      if (result !== 'pass' && result !== 'fail' && result !== 'skip') continue;
      const step = typeof rec.step === 'number' ? rec.step : Number(rec.step);
      if (!Number.isFinite(step)) continue;
      const measurement =
        typeof rec.measurement === 'object' && rec.measurement !== null && !Array.isArray(rec.measurement)
          ? (rec.measurement as Record<string, unknown>)
          : undefined;
      out.push({
        ts: typeof rec.ts === 'string' ? rec.ts : '',
        kind: typeof rec.kind === 'string' ? rec.kind : undefined,
        step,
        result,
        ...(measurement !== undefined ? { measurement } : {}),
        ...(typeof rec.note === 'string' ? { note: rec.note } : {}),
        ...(Array.isArray(rec.selection)
          ? { selection: rec.selection.filter((x): x is string => typeof x === 'string') }
          : {}),
      });
    } catch {
      /* ignore malformed line */
    }
  }
  return out;
};

export const mergeBenchSteps = (steps: BenchStep[], events: BenchEvent[]): BenchStepStatus[] => {
  const byStep = new Map<number, BenchEvent>();
  for (const ev of events) {
    const prev = byStep.get(ev.step);
    if (!prev || ev.ts >= prev.ts) byStep.set(ev.step, ev);
  }
  const maxStep = Math.max(0, ...steps.map((s) => s.step), ...events.map((e) => e.step));
  const merged = [...steps];
  for (let i = 1; i <= maxStep; i++) {
    if (!merged.some((s) => s.step === i) && byStep.has(i)) {
      merged.push({ step: i, title: `Step ${i}`, detail: '' });
    }
  }
  return merged
    .sort((a, b) => a.step - b.step)
    .map((s) => {
      const ev = byStep.get(s.step) ?? null;
      return { ...s, lastResult: ev?.result ?? null, lastEvent: ev };
    });
};

/** Parse a free-form measurement input (`v_dc=4.52 ohms=0.2`) into an object. */
export const parseMeasurementInput = (text: string): Record<string, unknown> | null => {
  const out: Record<string, unknown> = {};
  for (const part of text.trim().split(/[\s,;]+/)) {
    if (!part) continue;
    const m = /^([\w.-]+)=(.+)$/.exec(part);
    if (!m) continue;
    const raw = m[2]!;
    const num = Number(raw);
    out[m[1]!] = Number.isFinite(num) && raw.trim() !== '' ? num : raw;
  }
  return Object.keys(out).length ? out : null;
};
