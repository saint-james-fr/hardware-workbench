// Client-safe parser/validator for agent-authored debug scenario YAML files
// (reports/debug-scenarios/<id>.yaml) + bench result merge helper.
//
// Strict on purpose: malformed records yield structured errors instead of being
// executed silently. See docs/conventions/workspace-files.md for the schema.

import { parse as parseYaml } from 'yaml';
import type { DebugProbePoint, DebugScenario, DebugScenarioView, DebugStep } from './workspace-types';

export type DebugScenarioParseResult =
  { ok: true; scenario: DebugScenario; errors: [] } | { ok: false; scenario: null; errors: string[] };

export class DebugScenarioError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(errors.join('; '));
    this.name = 'DebugScenarioError';
    this.errors = errors;
  }
}

export type DebugScenarioParseOptions = {
  sourcePath?: string;
};

const PROBE_KEYS = new Set(['ref', 'pin', 'hole', 'net']);
const STEP_KEYS = new Set([
  'step',
  'title',
  'detail',
  'explain',
  'refs',
  'probes',
  'instrument',
  'expected',
  'expect',
  'answer',
]);
const EXPECT_KEYS = new Set(['min', 'max', 'unit']);
const ANSWERS = new Set(['pass-fail', 'number', 'text']);
const SCENARIO_KEYS = new Set(['id', 'title', 'created_by', 'goal', 'variant', 'selection', 'steps']);
const PROBES_KEYS = new Set(['red', 'black']);
const INSTRUMENT_KEYS = new Set(['kind', 'mode']);
const METER_MODES = new Set(['off', 'dcv', 'acv', 'hz', 'ohm', 'diode', 'cont', 'ma', 'a']);
const SCENARIO_ID_PATTERN = /^[A-Za-z0-9][\w.-]*$/;
const BENCH_RESULTS = new Set(['pass', 'fail', 'skip']);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const unknownKeys = (record: Record<string, unknown>, allowed: Set<string>): string[] =>
  Object.keys(record).filter((key) => !allowed.has(key));

/**
 * Validate/normalize a probe target.
 * Accepted shapes:
 *   { ref: string, pin?: string | number, hole?: string }
 *   { hole: string }                      (exact hole target)
 *   { net: string }
 * Mixing `net` with `ref`/`pin`/`hole` or adding unknown keys is an error.
 */
export const parseProbePoint = (value: unknown, label = 'probe'): DebugProbePoint => {
  if (!isRecord(value)) {
    throw new DebugScenarioError([`${label}: probe point must be an object`]);
  }
  const errors: string[] = [];
  for (const key of unknownKeys(value, PROBE_KEYS)) {
    errors.push(`${label}: unknown probe field \`${key}\` (allowed: ref, pin, hole, net)`);
  }
  const hasNet = 'net' in value;
  const hasRef = 'ref' in value;
  const hasPin = 'pin' in value;
  const hasHole = 'hole' in value;

  if (hasNet) {
    for (const key of ['ref', 'pin', 'hole'] as const) {
      if (key in value && value[key] !== undefined) {
        errors.push(`${label}: \`net\` cannot be combined with \`${key}\``);
      }
    }
    if (!isNonEmptyString(value.net)) {
      errors.push(`${label}: \`net\` must be a non-empty string`);
    }
    if (errors.length > 0) throw new DebugScenarioError(errors);
    return { net: (value.net as string).trim() };
  }

  if (hasPin && !hasRef) {
    errors.push(`${label}: \`pin\` requires \`ref\``);
  }
  if (!hasRef && !hasHole) {
    errors.push(`${label}: probe point requires \`ref\`, \`hole\`, or \`net\``);
  }
  if (hasRef && !isNonEmptyString(value.ref)) {
    errors.push(`${label}: \`ref\` must be a non-empty string`);
  }
  if (hasHole && !isNonEmptyString(value.hole)) {
    errors.push(`${label}: \`hole\` must be a non-empty string`);
  }
  if (hasPin) {
    const pin = value.pin;
    const okPin = isNonEmptyString(pin) || (typeof pin === 'number' && Number.isFinite(pin) && Number.isInteger(pin));
    if (!okPin) errors.push(`${label}: \`pin\` must be a non-empty string or integer`);
  }
  if (errors.length > 0) throw new DebugScenarioError(errors);

  const out: DebugProbePoint = {};
  if (hasRef) out.ref = (value.ref as string).trim();
  if (hasPin) out.pin = typeof value.pin === 'string' ? value.pin.trim() : (value.pin as number);
  if (hasHole) out.hole = (value.hole as string).trim();
  return out;
};

/** Validate/normalize one debug scenario step. */
export const parseDebugStep = (value: unknown, index = 0): DebugStep => {
  const label = `steps[${index}]`;
  if (!isRecord(value)) {
    throw new DebugScenarioError([`${label}: step must be an object`]);
  }
  const errors: string[] = [];
  for (const key of unknownKeys(value, STEP_KEYS)) {
    errors.push(`${label}: unknown step field \`${key}\``);
  }

  const step = value.step;
  const validStep =
    (typeof step === 'number' && Number.isFinite(step) && Number.isInteger(step)) || isNonEmptyString(step);
  if (!validStep) errors.push(`${label}: \`step\` is required and must be an integer or non-empty string`);

  if (!isNonEmptyString(value.title)) {
    errors.push(`${label}: \`title\` is required and must be a non-empty string`);
  }
  for (const key of ['detail', 'explain', 'expected'] as const) {
    if (key in value && value[key] !== undefined && typeof value[key] !== 'string') {
      errors.push(`${label}: \`${key}\` must be a string`);
    }
  }

  let refs: string[] | undefined;
  if ('refs' in value && value.refs !== undefined) {
    if (!Array.isArray(value.refs) || value.refs.some((r) => !isNonEmptyString(r))) {
      errors.push(`${label}: \`refs\` must be an array of non-empty strings`);
    } else {
      refs = (value.refs as string[]).map((r) => r.trim());
    }
  }

  let probes: DebugStep['probes'];
  if ('probes' in value && value.probes !== undefined) {
    if (!isRecord(value.probes)) {
      errors.push(`${label}: \`probes\` must be an object with \`red\`/\`black\` probe points`);
    } else {
      const probeErrors: string[] = [];
      for (const key of unknownKeys(value.probes, PROBES_KEYS)) {
        probeErrors.push(`${label}.probes: unknown probe \`${key}\` (allowed: red, black)`);
      }
      if (!('red' in value.probes) && !('black' in value.probes)) {
        probeErrors.push(`${label}.probes: at least \`red\` or \`black\` is required`);
      }
      const parsedProbes: NonNullable<DebugStep['probes']> = {};
      for (const side of ['red', 'black'] as const) {
        if (value.probes[side] === undefined) continue;
        try {
          parsedProbes[side] = parseProbePoint(value.probes[side], `${label}.probes.${side}`);
        } catch (error) {
          if (error instanceof DebugScenarioError) probeErrors.push(...error.errors);
          else probeErrors.push(`${label}.probes.${side}: invalid probe point`);
        }
      }
      errors.push(...probeErrors);
      if (probeErrors.length === 0) probes = parsedProbes;
    }
  }

  let expect: DebugStep['expect'];
  if ('expect' in value && value.expect !== undefined) {
    if (!isRecord(value.expect)) {
      errors.push(`${label}: \`expect\` must be an object with \`min\`/\`max\`/\`unit\``);
    } else {
      const expectErrors: string[] = [];
      for (const key of unknownKeys(value.expect, EXPECT_KEYS)) {
        expectErrors.push(`${label}.expect: unknown field \`${key}\` (allowed: min, max, unit)`);
      }
      for (const key of ['min', 'max'] as const) {
        if (!(key in value.expect) || value.expect[key] === undefined) continue;
        const num = value.expect[key];
        if (typeof num !== 'number' || !Number.isFinite(num)) {
          expectErrors.push(`${label}.expect: \`${key}\` must be a finite number`);
        }
      }
      if ('unit' in value.expect && value.expect.unit !== undefined) {
        if (!isNonEmptyString(value.expect.unit)) {
          expectErrors.push(`${label}.expect: \`unit\` must be a non-empty string`);
        }
      }
      if (Object.keys(value.expect).length === 0) {
        expectErrors.push(`${label}.expect: at least one of min, max, unit is required`);
      }
      errors.push(...expectErrors);
      if (expectErrors.length === 0) {
        const parsedExpect: NonNullable<DebugStep['expect']> = {};
        if (typeof value.expect.min === 'number') parsedExpect.min = value.expect.min;
        if (typeof value.expect.max === 'number') parsedExpect.max = value.expect.max;
        if (isNonEmptyString(value.expect.unit)) parsedExpect.unit = value.expect.unit.trim();
        expect = parsedExpect;
      }
    }
  }

  let answer: DebugStep['answer'];
  if ('answer' in value && value.answer !== undefined) {
    if (!isNonEmptyString(value.answer) || !ANSWERS.has(value.answer)) {
      errors.push(`${label}: \`answer\` must be one of pass-fail, number, text`);
    } else {
      answer = value.answer as DebugStep['answer'];
    }
  }

  let instrument: DebugStep['instrument'];
  if ('instrument' in value && value.instrument !== undefined) {
    if (!isRecord(value.instrument)) {
      errors.push(`${label}: \`instrument\` must be an object with \`kind\` and \`mode\``);
    } else {
      const instrumentErrors: string[] = [];
      for (const key of unknownKeys(value.instrument, INSTRUMENT_KEYS)) {
        instrumentErrors.push(`${label}.instrument: unknown field \`${key}\` (allowed: kind, mode)`);
      }
      if (value.instrument.kind !== 'multimeter') {
        instrumentErrors.push(`${label}.instrument: \`kind\` must be \`multimeter\``);
      }
      if (!isNonEmptyString(value.instrument.mode) || !METER_MODES.has(value.instrument.mode)) {
        instrumentErrors.push(`${label}.instrument: \`mode\` must be one of ${[...METER_MODES].join(', ')}`);
      }
      errors.push(...instrumentErrors);
      if (instrumentErrors.length === 0) {
        instrument = { kind: 'multimeter', mode: value.instrument.mode as string };
      }
    }
  }

  if (errors.length > 0) throw new DebugScenarioError(errors);

  const out: DebugStep = {
    step: typeof step === 'string' ? step.trim() : (step as number),
    title: (value.title as string).trim(),
  };
  if (typeof value.detail === 'string') out.detail = value.detail;
  if (typeof value.explain === 'string') out.explain = value.explain;
  if (typeof value.expected === 'string') out.expected = value.expected;
  if (refs !== undefined) out.refs = refs;
  if (probes !== undefined) out.probes = probes;
  if (instrument !== undefined) out.instrument = instrument;
  if (expect !== undefined) out.expect = expect;
  if (answer !== undefined) out.answer = answer;
  return out;
};

/** Validate/normalize a parsed scenario object (throws DebugScenarioError with all errors). */
export const parseDebugScenario = (input: unknown, options: DebugScenarioParseOptions = {}): DebugScenario => {
  if (!isRecord(input)) {
    throw new DebugScenarioError(['scenario: root must be a YAML mapping/object']);
  }
  const errors: string[] = [];
  for (const key of unknownKeys(input, SCENARIO_KEYS)) {
    errors.push(`scenario: unknown field \`${key}\``);
  }

  if (!isNonEmptyString(input.id) || !SCENARIO_ID_PATTERN.test(input.id.trim())) {
    errors.push('scenario: `id` is required and must be a slug (letters, digits, . _ -)');
  }
  if (!isNonEmptyString(input.title)) {
    errors.push('scenario: `title` is required and must be a non-empty string');
  }
  if (!isNonEmptyString(input.created_by)) {
    errors.push('scenario: `created_by` is required (e.g. `agent` or `human`)');
  }
  if ('goal' in input && input.goal !== undefined && typeof input.goal !== 'string') {
    errors.push('scenario: `goal` must be a string');
  }
  if ('variant' in input && input.variant !== undefined && !isNonEmptyString(input.variant)) {
    errors.push('scenario: `variant` must be a non-empty variant id (e.g. circuits/<variant>.yaml)');
  }

  let selection: string[] | undefined;
  if ('selection' in input && input.selection !== undefined) {
    if (!Array.isArray(input.selection) || input.selection.some((s) => !isNonEmptyString(s))) {
      errors.push('scenario: `selection` must be an array of non-empty strings');
    } else {
      selection = (input.selection as string[]).map((s) => s.trim());
    }
  }

  const steps: DebugStep[] = [];
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    errors.push('scenario: `steps` is required and must be a non-empty list');
  } else {
    input.steps.forEach((rawStep, index) => {
      try {
        steps.push(parseDebugStep(rawStep, index));
      } catch (error) {
        if (error instanceof DebugScenarioError) errors.push(...error.errors);
        else errors.push(`steps[${index}]: invalid step`);
      }
    });
  }

  if (errors.length > 0) throw new DebugScenarioError(errors);

  const scenario: DebugScenario = {
    id: (input.id as string).trim(),
    title: (input.title as string).trim(),
    createdBy: (input.created_by as string).trim(),
    steps,
  };
  if (typeof input.goal === 'string') scenario.goal = input.goal;
  if (isNonEmptyString(input.variant)) scenario.variant = input.variant.trim();
  if (selection !== undefined) scenario.selection = selection;
  if (options.sourcePath !== undefined) scenario.sourcePath = options.sourcePath;
  return scenario;
};

/** Parse a scenario YAML text; returns structured errors instead of throwing. */
export const parseDebugScenarioYaml = (
  text: string,
  options: DebugScenarioParseOptions = {},
): DebugScenarioParseResult => {
  let parsed: unknown;
  try {
    parsed = parseYaml(text);
  } catch (error) {
    return {
      ok: false,
      scenario: null,
      errors: [`YAML parse error: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  try {
    return { ok: true, scenario: parseDebugScenario(parsed, options), errors: [] };
  } catch (error) {
    if (error instanceof DebugScenarioError) {
      return { ok: false, scenario: null, errors: error.errors };
    }
    return { ok: false, scenario: null, errors: [error instanceof Error ? error.message : String(error)] };
  }
};

export type ScenarioBenchEvent = Record<string, unknown>;

export type MergedBenchScenarios = {
  scenarios: DebugScenarioView[];
  defaultScenarioId: string | null;
};

const eventScenarioId = (event: ScenarioBenchEvent): string | null => {
  if (typeof event.scenario === 'string' && event.scenario.trim()) return event.scenario.trim();
  return null;
};

const eventStepKey = (event: ScenarioBenchEvent): string | null => {
  if (typeof event.step === 'number' && Number.isFinite(event.step)) return String(event.step);
  if (typeof event.step === 'string' && event.step.trim()) return event.step.trim();
  return null;
};

const eventResult = (event: ScenarioBenchEvent): 'pass' | 'fail' | 'skip' | null => {
  const result = event.result;
  return typeof result === 'string' && BENCH_RESULTS.has(result) ? (result as 'pass' | 'fail' | 'skip') : null;
};

const eventTs = (event: ScenarioBenchEvent): string => (typeof event.ts === 'string' ? event.ts : '');

const isLaterEvent = (candidate: ScenarioBenchEvent, current: ScenarioBenchEvent | null): boolean => {
  if (current === null) return true;
  const a = eventTs(candidate);
  const b = eventTs(current);
  if (a === b) return true; // append order: later file row wins
  return a > b;
};

const scenarioMatchesEvent = (scenario: DebugScenario, event: ScenarioBenchEvent): boolean => {
  const eventScenario = eventScenarioId(event);
  return eventScenario !== null && eventScenario === scenario.id;
};

/**
 * Merge `events/bench.jsonl` records into scenario steps.
 * Matching: event.scenario === scenario.id (events without a `scenario` field match no scenario).
 * Steps match by stringified step id.
 */
export const mergeBenchScenarioResults = (
  scenarios: readonly DebugScenario[],
  events: readonly ScenarioBenchEvent[],
): MergedBenchScenarios => {
  const validEvents = events.filter(isRecord);
  const views: DebugScenarioView[] = scenarios.map((scenario) => {
    let scenarioLatest: ScenarioBenchEvent | null = null;
    const steps = scenario.steps.map((step) => {
      const key = String(step.step);
      let latest: ScenarioBenchEvent | null = null;
      for (const event of validEvents) {
        if (!scenarioMatchesEvent(scenario, event)) continue;
        if (eventStepKey(event) !== key) continue;
        if (eventResult(event) === null) continue;
        if (isLaterEvent(event, latest)) latest = event;
      }
      if (latest !== null && isLaterEvent(latest, scenarioLatest)) scenarioLatest = latest;
      return {
        ...step,
        status: latest === null ? null : eventResult(latest),
        lastEvent: latest,
      };
    });
    const view: DebugScenarioView = { ...scenario, steps };
    if (scenarioLatest !== null) view.lastEvent = scenarioLatest;
    return view;
  });

  let defaultScenarioId: string | null = null;
  for (let i = validEvents.length - 1; i >= 0; i -= 1) {
    const id = eventScenarioId(validEvents[i]!);
    if (id !== null && scenarios.some((scenario) => scenario.id === id)) {
      defaultScenarioId = id;
      break;
    }
  }
  if (defaultScenarioId === null) defaultScenarioId = scenarios[0]?.id ?? null;

  return { scenarios: views, defaultScenarioId };
};
