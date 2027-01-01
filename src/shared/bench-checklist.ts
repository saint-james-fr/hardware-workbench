// Bench scenario + event helpers shared by the visualizer panel, workspace pages,
// harness validation and tests. Project bench procedures live in
// `reports/debug-scenarios/*.yaml` (see docs/conventions/workspace-files.md); this module
// holds the numeric expectation evaluator, unit rules and `events/bench.jsonl` parsing.

import { isRecord } from './guards';

export type BenchStepId = number | string;

export type BenchResult = 'pass' | 'fail' | 'skip';

export type BenchEvent = {
  ts: string;
  kind?: string;
  scenario?: string;
  step: BenchStepId;
  result: BenchResult;
  measurement?: Record<string, unknown>;
  probes?: unknown;
  note?: string;
  selection?: string[];
};

export type BenchStepKind = 'cont' | 'ohm' | 'dcv' | 'acv' | 'freq' | 'observe';

export type BenchAnswer = 'pass-fail' | 'number' | 'text';

export type TypedBenchExpect = {
  min?: number;
  max?: number;
  unit?: string;
};

/** Uniform step shape used by validation, the simulator cross-check and evaluation helpers. */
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
    const factor = prefix === 'k' || prefix === 'K' ? 1e3 : prefix === 'M' ? 1e6 : prefix === 'm' ? 1e-3 : 1;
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
    kind === 'dcv' || kind === 'acv' ? 'voltage' : kind === 'ohm' || kind === 'cont' ? 'resistance' : 'frequency';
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

const KIND_BY_METER_MODE: Record<string, BenchStepKind> = {
  cont: 'cont',
  ohm: 'ohm',
  dcv: 'dcv',
  acv: 'acv',
  hz: 'freq',
};

/** What a step measures, from the meter mode it asks for. */
export const benchStepKind = (meterMode: string | undefined): BenchStepKind =>
  KIND_BY_METER_MODE[meterMode ?? ''] ?? 'observe';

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
  if (typeof measured === 'number')
    return { value: Number.isFinite(measured) ? measured : null, ...(explicitUnit ? { unit: explicitUnit } : {}) };
  if (typeof measured === 'string') {
    return { value: numericValue(measured), ...(explicitUnit ? { unit: explicitUnit } : {}) };
  }
  if (isRecord(measured)) {
    const unit =
      explicitUnit ?? (typeof measured.unit === 'string' && measured.unit.trim() ? measured.unit.trim() : undefined);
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
    if (expectedInfo && measuredInfo && expectedInfo.dimension !== measuredInfo.dimension) {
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

// --- events ------------------------------------------------------------------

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
        ...(typeof rec.scenario === 'string' && rec.scenario.trim() ? { scenario: rec.scenario.trim() } : {}),
        step,
        result,
        ...(measurement !== undefined ? { measurement } : {}),
        ...(rec.probes !== undefined ? { probes: rec.probes } : {}),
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

/**
 * What was typed as a reading, as a measurement: a bare number (`4.52`, `4,52 V`) gets the key and the
 * unit of its step, anything else is read as `key=value` pairs. Null when it is only text (`OL`).
 */
export const parseReading = (text: string, kind: BenchStepKind, unit?: string): Record<string, unknown> | null => {
  const bare = /^([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:e[+-]?\d+)?)\s*([a-zΩω]*)$/iu.exec(text.trim());
  if (!bare) return parseMeasurementInput(text);
  const typedUnit = bare[2] || unit?.trim();
  return {
    [measurementKeyForKind(kind)]: Number(bare[1]!.replace(',', '.')),
    ...(typedUnit ? { unit: typedUnit } : {}),
  };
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
