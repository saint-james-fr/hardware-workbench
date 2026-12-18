// Bench checklist + events parsing shared by the visualizer panel, workspace pages,
// harness validation and tests. Legacy numbered markdown stays the source of truth for
// human-readable steps; typed metadata can be added via YAML frontmatter, a typed section
// or indented structured fields on a numbered step.

import { parse as parseYaml } from 'yaml';

export type BenchStepId = number | string;

export type BenchStep = {
  step: BenchStepId;
  title: string;
  detail: string;
};

export type BenchResult = 'pass' | 'fail' | 'skip';

export type BenchEvent = {
  ts: string;
  kind?: string;
  step: BenchStepId;
  result: BenchResult;
  measurement?: Record<string, unknown>;
  note?: string;
  selection?: string[];
};

export type BenchStepStatus = BenchStep & {
  lastResult: BenchResult | null;
  lastEvent: BenchEvent | null;
};

export type BenchStepKind = 'cont' | 'ohm' | 'dcv' | 'acv' | 'freq' | 'observe';

export type BenchAnswer = 'pass-fail' | 'number' | 'text';

export type TypedBenchExpect = {
  min?: number;
  max?: number;
  unit?: string;
};

export type TypedBenchStep = {
  step: BenchStepId;
  title: string;
  kind: BenchStepKind;
  probes: string[];
  expect?: TypedBenchExpect;
  answer?: BenchAnswer;
  detail?: string;
};

export type BenchVerdict = 'pass' | 'fail' | 'inconclusive';

export type BenchEvaluation = {
  verdict: BenchVerdict;
  reason: string;
  measured?: number;
  expected?: TypedBenchExpect;
};

export type BenchChecklistIssue = {
  code: string;
  message: string;
  step?: BenchStepId;
  index?: number;
};

export type TypedBenchParseResult = {
  steps: TypedBenchStep[];
  issues: BenchChecklistIssue[];
};

export const BENCH_STEP_KINDS: readonly BenchStepKind[] = [
  'cont',
  'ohm',
  'dcv',
  'acv',
  'freq',
  'observe',
];

export const BENCH_ANSWERS: readonly BenchAnswer[] = ['pass-fail', 'number', 'text'];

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
  return steps.sort((a, b) => Number(a.step) - Number(b.step));
};

// --- typed checklist parsing -------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const stepKey = (step: BenchStepId): string => (typeof step === 'number' ? String(step) : step.trim());

const TYPE_FENCE_INFO = new Set(['bench-yaml', 'bench', 'bench-typed', 'typed-bench', 'typed-steps']);
const STEP_KEYS = new Set(['step', 'title', 'kind', 'probes', 'expect', 'answer', 'detail']);
const EXPECT_KEYS = new Set(['min', 'max', 'unit']);
const INLINE_FIELD = /^(\s+)(?:[-*]\s+)?(kind|title|probes|expect|answer|detail)\s*:\s*(.*)$/;

type RawDeclaration = { raw: unknown; source: string; index: number };

const parseYamlValue = (
  text: string,
  message: string,
  issues: BenchChecklistIssue[],
  step?: BenchStepId,
): unknown => {
  try {
    return parseYaml(text);
  } catch (error) {
    issues.push({
      code: 'BENCH_SCHEMA_INVALID',
      message: `${message}: ${error instanceof Error ? error.message : String(error)}`,
      ...(step !== undefined ? { step } : {}),
    });
    return undefined;
  }
};

const looksLikeTypedBenchYaml = (value: unknown): boolean => {
  const isTypedStepRecord = (item: unknown): boolean =>
    isRecord(item) && ('kind' in item || 'probes' in item || 'expect' in item);
  if (Array.isArray(value)) {
    return value.length > 0 && value.every(isTypedStepRecord);
  }
  if (!isRecord(value)) return false;
  if ('typed_steps' in value || 'typedSteps' in value || 'bench_steps' in value) return true;
  return (
    Array.isArray(value.steps) &&
    value.steps.length > 0 &&
    value.steps.every(isTypedStepRecord)
  );
};

const collectTypedList = (
  value: unknown,
  source: string,
  issues: BenchChecklistIssue[],
  out: RawDeclaration[],
): void => {
  if (value === undefined || value === null) return;
  let list: unknown = value;
  if (isRecord(value)) {
    const wrapped =
      value.typed_steps ?? value.typedSteps ?? value.bench_steps ?? value.steps;
    if (!Array.isArray(wrapped)) {
      issues.push({
        code: 'BENCH_SCHEMA_INVALID',
        message: `${source}: expected a list of typed steps (or a mapping with a steps: list)`,
      });
      return;
    }
    list = wrapped;
  }
  if (!Array.isArray(list)) {
    issues.push({ code: 'BENCH_SCHEMA_INVALID', message: `${source}: typed steps must be a list` });
    return;
  }
  (list as unknown[]).forEach((raw, index) => out.push({ raw, source, index }));
};

/** Extract typed step declarations from frontmatter, typed fenced YAML blocks and indented fields. */
const extractTypedDeclarations = (
  markdown: string,
  issues: BenchChecklistIssue[],
): RawDeclaration[] => {
  const declarations: RawDeclaration[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let bodyStart = 0;

  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, i) => i > 0 && line.trim() === '---');
    if (end > 0) {
      const text = lines.slice(1, end).join('\n');
      try {
        const parsed: unknown = parseYaml(text);
        if (isRecord(parsed)) {
          for (const key of ['typed_steps', 'typedSteps', 'bench_steps', 'steps'] as const) {
            if (key in parsed) {
              collectTypedList(parsed[key], `frontmatter.${key}`, issues, declarations);
            }
          }
        }
      } catch (error) {
        issues.push({
          code: 'BENCH_SCHEMA_INVALID',
          message: `frontmatter: invalid YAML (${error instanceof Error ? error.message : String(error)})`,
        });
      }
      bodyStart = end + 1;
    }
  }

  type Fence = { info: string; typed: boolean; startLine: number; body: string[] };
  let fence: Fence | null = null;
  let lastHeading = '';
  let inline: { step: number; fields: Record<string, unknown> } | null = null;

  const flushInline = (): void => {
    if (!inline) return;
    // A plain numbered legacy step has no typed fields: leave it to the legacy fallback.
    if (Object.keys(inline.fields).length > 0) {
      declarations.push({
        raw: { step: inline.step, ...inline.fields },
        source: 'structured-markdown',
        index: declarations.length,
      });
    }
    inline = null;
  };

  for (let i = bodyStart; i < lines.length; i++) {
    const line = lines[i]!;
    if (fence) {
      if (/^\s*(```|~~~)\s*$/.test(line)) {
        const text = fence.body.join('\n');
        if (text.trim()) {
          const label = `typed YAML block at line ${fence.startLine + 1}`;
          if (fence.typed) {
            const parsed = parseYamlValue(text, label, issues);
            collectTypedList(parsed, label, issues, declarations);
          } else if (fence.info === 'yaml' || fence.info === 'yml') {
            // A plain yaml fence is treated as typed only if its payload looks like typed steps,
            // so unrelated markdown YAML examples are ignored silently.
            try {
              const parsed: unknown = parseYaml(text);
              if (looksLikeTypedBenchYaml(parsed)) {
                collectTypedList(parsed, label, issues, declarations);
              }
            } catch {
              /* ignore malformed non-typed yaml examples */
            }
          }
        }
        fence = null;
      } else {
        fence.body.push(line);
      }
      continue;
    }

    const open = /^\s*(```|~~~)\s*([A-Za-z0-9_-]*)\s*$/.exec(line);
    if (open) {
      flushInline();
      const info = (open[2] ?? '').toLowerCase();
      const typed =
        TYPE_FENCE_INFO.has(info) ||
        ((info === 'yaml' || info === 'yml') && /typed/i.test(lastHeading) && /step/i.test(lastHeading));
      fence = { info, typed, startLine: i, body: [] };
      continue;
    }

    const heading = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flushInline();
      lastHeading = heading[1] ?? '';
      continue;
    }

    const numbered = /^\s*(\d+)[.)]\s+(.+)$/.exec(line);
    if (numbered) {
      flushInline();
      inline = { step: Number(numbered[1]), fields: {} };
      continue;
    }

    if (/^\s+/.test(line)) {
      const field = INLINE_FIELD.exec(line);
      if (inline && field) {
        const key = field[2]!;
        const valueText = (field[3] ?? '').trim();
        const parsed = parseYamlValue(
          valueText,
          `structured field \`${key}\` for step ${inline.step}`,
          issues,
          inline.step,
        );
        if (parsed !== undefined) inline.fields[key] = parsed;
        continue;
      }
      if (line.trim() === '') continue;
    }

    if (line.trim() !== '') flushInline();
  }
  flushInline();
  return declarations;
};

// --- units + expected-range evaluation ---------------------------------------

type UnitDimension = 'voltage' | 'resistance' | 'frequency';
type UnitInfo = { dimension: UnitDimension; factor: number };

const unitInfo = (raw: string): UnitInfo | null => {
  const unit = raw.trim().replace(/ω/g, 'Ω');
  if (!unit) return null;
  const voltage = /^(mv|kv|v|volts?)$/i.exec(unit);
  if (voltage) {
    const prefix = voltage[1]!.toLowerCase();
    return { dimension: 'voltage', factor: prefix === 'mv' ? 1e-3 : prefix === 'kv' ? 1e3 : 1 };
  }
  const resistance = /^([kKmM])?(Ω|ohms?)$/i.exec(unit);
  if (resistance) {
    const prefix = resistance[1];
    const factor =
      prefix === 'k' || prefix === 'K' ? 1e3 : prefix === 'M' ? 1e6 : prefix === 'm' ? 1e-3 : 1;
    return { dimension: 'resistance', factor };
  }
  const frequency = /^(hz|khz|mhz|ghz)$/i.exec(unit);
  if (frequency) {
    const prefix = frequency[1]!.toLowerCase();
    return {
      dimension: 'frequency',
      factor: prefix === 'khz' ? 1e3 : prefix === 'mhz' ? 1e6 : prefix === 'ghz' ? 1e9 : 1,
    };
  }
  return null;
};

export const unitMatchesKind = (kind: BenchStepKind, unit?: string): boolean => {
  if (unit === undefined || unit.trim() === '') return true;
  if (kind === 'observe') return true;
  const info = unitInfo(unit);
  if (!info) return false;
  const expected: UnitDimension =
    kind === 'dcv' || kind === 'acv'
      ? 'voltage'
      : kind === 'ohm' || kind === 'cont'
        ? 'resistance'
        : 'frequency';
  return info.dimension === expected;
};

export const formatTypedExpect = (expect: TypedBenchExpect | undefined): string => {
  if (!expect) return '';
  const unit = expect.unit ? ` ${expect.unit}` : '';
  const min = typeof expect.min === 'number' && Number.isFinite(expect.min) ? expect.min : undefined;
  const max = typeof expect.max === 'number' && Number.isFinite(expect.max) ? expect.max : undefined;
  if (min !== undefined && max !== undefined) return `${min}–${max}${unit}`;
  if (min !== undefined) return `≥ ${min}${unit}`;
  if (max !== undefined) return `≤ ${max}${unit}`;
  return '';
};

const MEASUREMENT_KEYS_BY_KIND: Record<BenchStepKind, readonly string[]> = {
  dcv: ['v_dc', 'vdc', 'voltage_v', 'volts', 'v', 'voltage'],
  acv: ['v_ac', 'vac', 'ac_v', 'volts_ac', 'volts', 'v', 'voltage'],
  ohm: ['ohms', 'ohm', 'resistance', 'r'],
  cont: ['ohms', 'ohm', 'resistance', 'r', 'continuity'],
  freq: ['freq', 'frequency', 'hz'],
  observe: [],
};

/** Measurement object key the UI/harness should use for a numeric value of this kind. */
export const measurementKeyForKind = (kind: BenchStepKind): string => {
  switch (kind) {
    case 'dcv':
      return 'v_dc';
    case 'acv':
      return 'v_ac';
    case 'ohm':
    case 'cont':
      return 'ohms';
    case 'freq':
      return 'freq';
    default:
      return 'value';
  }
};

const inferUnitFromKey = (key: string): string | undefined => {
  const k = key.toLowerCase();
  if (/mv$/.test(k) || k.startsWith('mv_')) return 'mV';
  if (k === 'v_dc' || k === 'vdc' || k === 'v' || k === 'volts' || k === 'voltage' || k === 'v_ac' || k === 'vac') {
    return 'V';
  }
  if (k === 'ohms' || k === 'ohm' || k === 'resistance') return 'Ω';
  if (k === 'kohm' || k === 'kohms') return 'kΩ';
  if (k === 'freq' || k === 'frequency' || k === 'hz') return 'Hz';
  if (k === 'khz') return 'kHz';
  return undefined;
};

const numericValue = (raw: unknown): number | null => {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }
  return null;
};

const extractMeasured = (
  input: TypedBenchStep | TypedBenchExpect | undefined,
  measured: unknown,
  explicitUnit?: string,
): { value: number | null; unit?: string } => {
  const kind = input && isRecord(input) && 'kind' in input ? (input as TypedBenchStep).kind : undefined;
  if (typeof measured === 'number') return { value: Number.isFinite(measured) ? measured : null, ...(explicitUnit ? { unit: explicitUnit } : {}) };
  if (typeof measured === 'string') {
    return { value: numericValue(measured), ...(explicitUnit ? { unit: explicitUnit } : {}) };
  }
  if (isRecord(measured)) {
    const unit =
      explicitUnit ??
      (typeof measured.unit === 'string' && measured.unit.trim() ? measured.unit.trim() : undefined);
    const keys = [...(kind ? MEASUREMENT_KEYS_BY_KIND[kind] : []), 'value'];
    for (const key of keys) {
      const value = numericValue(measured[key]);
      if (value !== null) return { value, unit: unit ?? inferUnitFromKey(key) };
    }
    for (const [key, raw] of Object.entries(measured)) {
      if (/^expected/i.test(key)) continue;
      if (key === 'pin' || key === 'step' || key === 'ref' || key === 'selection') continue;
      const value = numericValue(raw);
      if (value !== null) return { value, unit: unit ?? inferUnitFromKey(key) };
    }
    return { value: null, ...(unit ? { unit } : {}) };
  }
  return { value: null, ...(explicitUnit ? { unit: explicitUnit } : {}) };
};

/**
 * Evaluate a measured numeric answer against `expect.min/max/unit`.
 * Pass a `TypedBenchStep`, an `expect` object, or `undefined`.
 * `measured` may be a number, a numeric string, or an event `measurement` object.
 */
export const evaluateBenchMeasurement = (
  input: TypedBenchStep | TypedBenchExpect | undefined | null,
  measured: unknown,
  measuredUnit?: string,
): BenchEvaluation => {
  const expect: TypedBenchExpect | undefined =
    input && isRecord(input) && ('expect' in input || 'kind' in input)
      ? (input as TypedBenchStep).expect
      : (input ?? undefined);
  if (!expect || (expect.min === undefined && expect.max === undefined)) {
    return { verdict: 'inconclusive', reason: 'no expected numeric range' };
  }
  const expected: TypedBenchExpect = {
    ...(expect.min !== undefined ? { min: expect.min } : {}),
    ...(expect.max !== undefined ? { max: expect.max } : {}),
    ...(expect.unit !== undefined ? { unit: expect.unit } : {}),
  };
  if (
    (expect.min !== undefined && (typeof expect.min !== 'number' || !Number.isFinite(expect.min))) ||
    (expect.max !== undefined && (typeof expect.max !== 'number' || !Number.isFinite(expect.max)))
  ) {
    return { verdict: 'inconclusive', reason: 'invalid expected range', expected };
  }
  if (expect.min !== undefined && expect.max !== undefined && expect.min > expect.max) {
    return { verdict: 'inconclusive', reason: 'invalid expected range (min > max)', expected };
  }
  const { value, unit } = extractMeasured(input ?? undefined, measured, measuredUnit);
  if (value === null) {
    return { verdict: 'inconclusive', reason: 'no numeric measurement', expected };
  }

  let measuredBase = value;
  let minBase = expect.min;
  let maxBase = expect.max;
  const expectedUnit = expect.unit?.trim();
  const measuredUnitText = unit?.trim();
  if (expectedUnit || measuredUnitText) {
    const expectedInfo = expectedUnit ? unitInfo(expectedUnit) : null;
    const measuredInfo = measuredUnitText ? unitInfo(measuredUnitText) : null;
    if (expectedUnit && !expectedInfo) {
      return {
        verdict: 'inconclusive',
        reason: `unknown expected unit "${expectedUnit}"`,
        measured: value,
        expected,
      };
    }
    if (measuredUnitText && !measuredInfo && measuredUnitText.toLowerCase() !== (expectedUnit ?? '').toLowerCase()) {
      return {
        verdict: 'inconclusive',
        reason: `unknown measured unit "${measuredUnitText}"`,
        measured: value,
        expected,
      };
    }
    if (
      expectedInfo &&
      measuredInfo &&
      expectedInfo.dimension !== measuredInfo.dimension
    ) {
      return {
        verdict: 'inconclusive',
        reason: `measured unit "${measuredUnitText}" does not match expected unit "${expectedUnit}"`,
        measured: value,
        expected,
      };
    }
    const factor = measuredInfo?.factor ?? expectedInfo?.factor ?? 1;
    const expectedFactor = expectedInfo?.factor ?? factor;
    measuredBase = value * factor;
    if (minBase !== undefined) minBase = minBase * expectedFactor;
    if (maxBase !== undefined) maxBase = maxBase * expectedFactor;
  }

  const tolerance = 1e-9;
  if (minBase !== undefined && measuredBase < minBase - tolerance) {
    return {
      verdict: 'fail',
      reason: `measured ${value}${unit ? ` ${unit}` : ''} below expected min ${expect.min}${expectedUnit ? ` ${expectedUnit}` : ''}`,
      measured: value,
      expected,
    };
  }
  if (maxBase !== undefined && measuredBase > maxBase + tolerance) {
    return {
      verdict: 'fail',
      reason: `measured ${value}${unit ? ` ${unit}` : ''} above expected max ${expect.max}${expectedUnit ? ` ${expectedUnit}` : ''}`,
      measured: value,
      expected,
    };
  }
  return {
    verdict: 'pass',
    reason: `measured ${value}${unit ? ` ${unit}` : ''} within expected range ${formatTypedExpect(expected) || '(range)'}`,
    measured: value,
    expected,
  };
};

// --- typed checklist parser --------------------------------------------------

/**
 * Parse typed bench steps from a checklist markdown.
 * Legacy numbered checklist steps are preserved as `kind: 'observe'` with no probes.
 * Typed declarations may live in frontmatter (`typed_steps:` / `steps:`), a typed
 * fenced YAML block (under a "Typed steps" heading or tagged `bench-yaml`), or
 * indented `kind:`/`probes:`/`expect:`/`answer:` fields under a numbered step.
 */
export const parseTypedBenchChecklistDetailed = (markdown: string): TypedBenchParseResult => {
  const issues: BenchChecklistIssue[] = [];
  const legacySteps = parseBenchChecklist(markdown);
  const legacyByKey = new Map<string, BenchStep>();
  for (const step of legacySteps) {
    const key = stepKey(step.step);
    if (!legacyByKey.has(key)) legacyByKey.set(key, step);
  }

  const declarations = extractTypedDeclarations(markdown, issues);
  const typedByKey = new Map<string, TypedBenchStep>();
  const typedOrder: TypedBenchStep[] = [];

  declarations.forEach(({ raw, source, index }) => {
    const label = `${source} step[${index}]`;
    if (!isRecord(raw)) {
      issues.push({
        code: 'BENCH_SCHEMA_INVALID',
        message: `${label}: typed step must be an object`,
        index,
      });
      return;
    }
    for (const key of Object.keys(raw)) {
      if (!STEP_KEYS.has(key)) {
        issues.push({
          code: 'BENCH_SCHEMA_INVALID',
          message: `${label}: unknown field \`${key}\``,
          index,
        });
      }
    }

    const rawStep = raw.step;
    let step: BenchStepId | null = null;
    if (typeof rawStep === 'number' && Number.isFinite(rawStep) && Number.isInteger(rawStep)) {
      step = rawStep;
    } else if (isNonEmptyString(rawStep)) {
      step = rawStep.trim();
    } else {
      issues.push({
        code: 'BENCH_SCHEMA_INVALID',
        message: `${label}: \`step\` is required and must be an integer or non-empty string`,
        index,
      });
      return;
    }
    const key = stepKey(step);
    const legacyTitle = legacyByKey.get(key)?.title;

    let title = '';
    if (isNonEmptyString(raw.title)) title = raw.title.trim();
    else if (legacyTitle) title = legacyTitle;
    else {
      issues.push({
        code: 'BENCH_SCHEMA_INVALID',
        message: `${label} (step ${step}): \`title\` is required and must be a non-empty string`,
        step,
        index,
      });
    }

    let kind: BenchStepKind | null = null;
    if (typeof raw.kind === 'string' && (BENCH_STEP_KINDS as readonly string[]).includes(raw.kind)) {
      kind = raw.kind as BenchStepKind;
    } else if (raw.kind === undefined) {
      issues.push({
        code: 'BENCH_SCHEMA_INVALID',
        message: `${label} (step ${step}): \`kind\` is required (${BENCH_STEP_KINDS.join(' | ')})`,
        step,
        index,
      });
    } else {
      issues.push({
        code: 'BENCH_SCHEMA_INVALID',
        message: `${label} (step ${step}): invalid kind ${JSON.stringify(raw.kind)} (expected ${BENCH_STEP_KINDS.join(' | ')})`,
        step,
        index,
      });
    }

    let probes: string[] = [];
    if (raw.probes === undefined) {
      if (kind !== null && kind !== 'observe') {
        issues.push({
          code: 'BENCH_SCHEMA_INVALID',
          message: `${label} (step ${step}): \`probes\` is required for kind ${kind} (two probe refs: red, black)`,
          step,
          index,
        });
      }
    } else if (!Array.isArray(raw.probes)) {
      issues.push({
        code: 'BENCH_SCHEMA_INVALID',
        message: `${label} (step ${step}): \`probes\` must be an array of probe references`,
        step,
        index,
      });
    } else {
      const valid: string[] = [];
      let probesOk = true;
      for (const item of raw.probes) {
        if (!isNonEmptyString(item)) {
          issues.push({
            code: 'BENCH_SCHEMA_INVALID',
            message: `${label} (step ${step}): probes entries must be non-empty strings`,
            step,
            index,
          });
          probesOk = false;
          continue;
        }
        const probe = item.trim();
        if (/\s/.test(probe) || probe.startsWith('.') || probe.endsWith('.') || probe.includes('..')) {
          issues.push({
            code: 'BENCH_SCHEMA_INVALID',
            message: `${label} (step ${step}): probe "${probe}" must be a net name or PART.PIN`,
            step,
            index,
          });
          probesOk = false;
          continue;
        }
        valid.push(probe);
      }
      probes = valid;
      if (probesOk && kind !== null && kind !== 'observe' && valid.length !== 2) {
        issues.push({
          code: 'BENCH_SCHEMA_INVALID',
          message: `${label} (step ${step}): kind ${kind} requires exactly 2 probes (red, black), got ${valid.length}`,
          step,
          index,
        });
      }
    }

    let expect: TypedBenchExpect | undefined;
    if (raw.expect !== undefined && raw.expect !== null) {
      if (!isRecord(raw.expect)) {
        issues.push({
          code: 'BENCH_SCHEMA_INVALID',
          message: `${label} (step ${step}): \`expect\` must be an object with min/max/unit`,
          step,
          index,
        });
      } else {
        for (const key of Object.keys(raw.expect)) {
          if (!EXPECT_KEYS.has(key)) {
            issues.push({
              code: 'BENCH_SCHEMA_INVALID',
              message: `${label} (step ${step}): unknown expect field \`${key}\``,
              step,
              index,
            });
          }
        }
        const minRaw = raw.expect.min;
        const maxRaw = raw.expect.max;
        const unitRaw = raw.expect.unit;
        let min: number | undefined;
        let max: number | undefined;
        let unit: string | undefined;
        if (minRaw !== undefined && minRaw !== null) {
          if (typeof minRaw === 'number' && Number.isFinite(minRaw)) min = minRaw;
          else {
            issues.push({
              code: 'BENCH_EXPECT_RANGE',
              message: `${label} (step ${step}): expect.min must be a finite number`,
              step,
              index,
            });
          }
        }
        if (maxRaw !== undefined && maxRaw !== null) {
          if (typeof maxRaw === 'number' && Number.isFinite(maxRaw)) max = maxRaw;
          else {
            issues.push({
              code: 'BENCH_EXPECT_RANGE',
              message: `${label} (step ${step}): expect.max must be a finite number`,
              step,
              index,
            });
          }
        }
        if (min !== undefined && max !== undefined && min > max) {
          issues.push({
            code: 'BENCH_EXPECT_RANGE',
            message: `${label} (step ${step}): expect.min (${min}) must be <= expect.max (${max})`,
            step,
            index,
          });
        }
        if (unitRaw !== undefined && unitRaw !== null) {
          if (!isNonEmptyString(unitRaw)) {
            issues.push({
              code: 'BENCH_EXPECT_UNIT',
              message: `${label} (step ${step}): expect.unit must be a non-empty string`,
              step,
              index,
            });
          } else {
            unit = unitRaw.trim();
            if (kind !== null && !unitMatchesKind(kind, unit)) {
              issues.push({
                code: 'BENCH_EXPECT_UNIT',
                message: `${label} (step ${step}): expect.unit "${unit}" does not match kind ${kind}`,
                step,
                index,
              });
            }
          }
        }
        if (min !== undefined || max !== undefined || unit !== undefined) {
          expect = {
            ...(min !== undefined ? { min } : {}),
            ...(max !== undefined ? { max } : {}),
            ...(unit !== undefined ? { unit } : {}),
          };
        }
      }
    }

    let answer: BenchAnswer | undefined;
    if (raw.answer !== undefined && raw.answer !== null) {
      if (typeof raw.answer === 'string' && (BENCH_ANSWERS as readonly string[]).includes(raw.answer)) {
        answer = raw.answer as BenchAnswer;
      } else {
        issues.push({
          code: 'BENCH_SCHEMA_INVALID',
          message: `${label} (step ${step}): invalid answer ${JSON.stringify(raw.answer)} (expected ${BENCH_ANSWERS.join(' | ')})`,
          step,
          index,
        });
      }
    }

    let detail: string | undefined;
    if (raw.detail !== undefined && raw.detail !== null) {
      if (typeof raw.detail === 'string') detail = raw.detail.trim() || undefined;
      else {
        issues.push({
          code: 'BENCH_SCHEMA_INVALID',
          message: `${label} (step ${step}): \`detail\` must be a string`,
          step,
          index,
        });
      }
    }

    if (!title || kind === null) return;
    if (typedByKey.has(key)) {
      issues.push({
        code: 'BENCH_STEP_DUPLICATE',
        message: `${label}: duplicate step id ${JSON.stringify(step)}`,
        step,
        index,
      });
      return;
    }
    const typedStep: TypedBenchStep = {
      step,
      title,
      kind,
      probes,
      ...(expect !== undefined ? { expect } : {}),
      ...(answer !== undefined ? { answer } : {}),
      ...(detail !== undefined ? { detail } : {}),
    };
    typedByKey.set(key, typedStep);
    typedOrder.push(typedStep);
  });

  // Merge: legacy numbered steps keep their order, enriched by matching typed declarations;
  // typed-only steps follow in declaration order.
  const steps: TypedBenchStep[] = [];
  const emitted = new Set<string>();
  for (const legacy of legacySteps) {
    const key = stepKey(legacy.step);
    if (emitted.has(key)) {
      issues.push({
        code: 'BENCH_STEP_DUPLICATE',
        message: `legacy checklist: duplicate step id ${JSON.stringify(legacy.step)}`,
        step: legacy.step,
      });
      continue;
    }
    const typed = typedByKey.get(key);
    if (typed) {
      steps.push(typed);
    } else {
      steps.push({ step: legacy.step, title: legacy.title, kind: 'observe', probes: [] });
    }
    emitted.add(key);
  }
  for (const typed of typedOrder) {
    const key = stepKey(typed.step);
    if (emitted.has(key)) continue;
    emitted.add(key);
    steps.push(typed);
  }

  return { steps, issues };
};

/**
 * Parse a bench checklist markdown into typed steps. Legacy numbered steps become
 * `kind: 'observe'` steps so callers have one uniform representation.
 */
export const parseTypedBenchChecklist = (markdown: string): TypedBenchStep[] =>
  parseTypedBenchChecklistDetailed(markdown).steps;

// --- events + merge ----------------------------------------------------------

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
      let step: BenchStepId | null = null;
      if (typeof rec.step === 'number' && Number.isFinite(rec.step)) step = rec.step;
      else if (typeof rec.step === 'string' && rec.step.trim() !== '') {
        const numeric = Number(rec.step);
        step = rec.step.trim() !== '' && Number.isFinite(numeric) ? numeric : rec.step.trim();
      }
      if (step === null) continue;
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

const compareStepIds = (a: BenchStepId, b: BenchStepId): number => {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'number') return -1;
  if (typeof b === 'number') return 1;
  return a.localeCompare(b);
};

export const mergeBenchSteps = (steps: BenchStep[], events: BenchEvent[]): BenchStepStatus[] => {
  const byStep = new Map<string, BenchEvent>();
  for (const ev of events) {
    const key = stepKey(ev.step);
    const prev = byStep.get(key);
    if (!prev || ev.ts >= prev.ts) byStep.set(key, ev);
  }
  const merged: BenchStep[] = [...steps];
  const existing = new Set(merged.map((s) => stepKey(s.step)));
  for (const ev of events) {
    const key = stepKey(ev.step);
    if (existing.has(key)) continue;
    existing.add(key);
    merged.push({ step: ev.step, title: `Step ${ev.step}`, detail: '' });
  }
  return merged
    .sort((a, b) => compareStepIds(a.step, b.step))
    .map((s) => {
      const ev = byStep.get(stepKey(s.step)) ?? null;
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
