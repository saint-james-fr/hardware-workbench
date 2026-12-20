// Bench scenario validation + advisory simulator cross-check for linked HWB projects.
//
// Bench procedures live in `reports/debug-scenarios/*.yaml` (see docs/conventions/workspace-files.md).
// `validateBenchChecklist(projectDir)` is called from `validateProject` (src/harness/project.ts).
// It reports scenario schema/range/unit/duplicate issues, probe references that do not exist in
// `circuits/**/*.yaml`, and logged `events/bench.jsonl` results that disagree with the expected
// range as warnings.
//
// `simulateExpectedBenchValue` / `crossCheckBenchAgainstSimulator` are deliberately conservative
// and advisory: they use the headless Simulator when the compiled circuit is powered and the
// probed nodes settle to finite voltages, falling back to net-name classification for GND / rail
// labels and declared-net connectivity for continuity. They never claim full analog simulation and
// never override human physical measurements.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  evaluateBenchMeasurement,
  formatTypedExpect,
  parseBenchEvents,
  unitMatchesKind,
  type BenchEvaluation,
  type BenchEvent,
  type BenchStepId,
  type BenchStepKind,
  type TypedBenchExpect,
  type TypedBenchStep,
} from '../shared/bench-checklist.js';
import { parseDebugScenarioYaml } from '../shared/debug-scenarios.js';
import type { DebugProbePoint, DebugScenario, DebugStep } from '../shared/workspace-types.js';
import type { Finding } from './project.js';
import { compileFromYaml } from '../engine/compile/pipeline.js';
import { Connectivity } from '../engine/netlist.js';
import { Simulator, type SimResult } from '../engine/sim/simulator.js';
import { PARTS } from '../engine/parts.js';
import type { HoleRef } from '../engine/circuit.js';
import { compilePinKey } from '../engine/compile/analyze/pin-keys.js';
import {
  FLEXIBLE_TYPES,
  RIGID_TYPES,
  flexibleDef,
  offBoardFromSpec,
  rigidDef,
  type PartSpec,
} from '../engine/compile/intent/parts-from-spec.js';

export const BENCH_VALIDATION_CODES = {
  schemaInvalid: 'BENCH_SCHEMA_INVALID',
  stepDuplicate: 'BENCH_STEP_DUPLICATE',
  expectRange: 'BENCH_EXPECT_RANGE',
  expectUnit: 'BENCH_EXPECT_UNIT',
  probeUnknown: 'BENCH_PROBE_UNKNOWN',
  resultMismatch: 'BENCH_RESULT_MISMATCH',
  simMismatch: 'BENCH_SIM_MISMATCH',
} as const;

// Re-export the shared auto-evaluator so harness consumers have one import point.
export { evaluateBenchMeasurement, formatTypedExpect } from '../shared/bench-checklist.js';
export type { BenchEvaluation, BenchVerdict } from '../shared/bench-checklist.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const SCENARIO_FILE = /\.ya?ml$/i;

const listBenchScenarios = (projectDir: string): string[] => {
  const dir = join(projectDir, 'reports/debug-scenarios');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && SCENARIO_FILE.test(entry.name) && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
};

type LoadedScenario =
  | { ok: true; file: string; rel: string; scenario: DebugScenario }
  | { ok: false; file: string; rel: string; errors: string[] };

const loadBenchScenarios = (projectDir: string): LoadedScenario[] =>
  listBenchScenarios(projectDir).map((file) => {
    const rel = `reports/debug-scenarios/${file}`;
    let text: string;
    try {
      text = readFileSync(join(projectDir, 'reports/debug-scenarios', file), 'utf8');
    } catch {
      return { ok: false as const, file, rel, errors: ['scenario file could not be read'] };
    }
    const parsed = parseDebugScenarioYaml(text, { sourcePath: rel });
    return parsed.ok
      ? { ok: true as const, file, rel, scenario: parsed.scenario }
      : { ok: false as const, file, rel, errors: parsed.errors };
  });

const INSTRUMENT_STEP_KIND: Record<string, BenchStepKind> = {
  cont: 'cont',
  ohm: 'ohm',
  dcv: 'dcv',
  acv: 'acv',
  hz: 'freq',
};

const debugStepKind = (step: DebugStep): BenchStepKind =>
  step.instrument?.kind === 'multimeter' ? (INSTRUMENT_STEP_KIND[step.instrument.mode] ?? 'observe') : 'observe';

const probePointToProbe = (point: DebugProbePoint | undefined): string | null => {
  if (!point) return null;
  if (typeof point.net === 'string' && point.net.trim()) return point.net.trim();
  if (typeof point.ref === 'string' && point.ref.trim()) {
    const ref = point.ref.trim();
    if (point.pin !== undefined && String(point.pin).trim() !== '') {
      return `${ref}.${String(point.pin).trim()}`;
    }
    return ref;
  }
  return null;
};

const isHoleProbe = (point: DebugProbePoint | undefined): boolean =>
  point !== undefined &&
  typeof point.hole === 'string' &&
  point.hole.trim().length > 0 &&
  point.ref === undefined &&
  point.net === undefined;

const debugStepToTyped = (step: DebugStep): TypedBenchStep => {
  const probes: string[] = [];
  const red = isHoleProbe(step.probes?.red) ? null : probePointToProbe(step.probes?.red);
  const black = isHoleProbe(step.probes?.black) ? null : probePointToProbe(step.probes?.black);
  if (red) probes.push(red);
  if (black) probes.push(black);
  const detail = step.detail ?? step.explain;
  return {
    step: step.step,
    title: step.title,
    kind: debugStepKind(step),
    probes,
    ...(step.expect !== undefined ? { expect: step.expect } : {}),
    ...(step.answer !== undefined ? { answer: step.answer } : {}),
    ...(detail !== undefined ? { detail } : {}),
  };
};

// --- circuit facts (parts, pins, nets) --------------------------------------

type CircuitFacts = {
  path: string;
  text: string;
  parts: Set<string>;
  nets: Set<string>;
  pins: Set<string>;
  pinsByPart: Map<string, Set<string>>;
  pinToNet: Map<string, string>;
};

const addPartPin = (facts: CircuitFacts, partRef: string, pin: string): void => {
  facts.pins.add(`${partRef}.${pin}`);
  let set = facts.pinsByPart.get(partRef);
  if (!set) {
    set = new Set<string>();
    facts.pinsByPart.set(partRef, set);
  }
  set.add(pin);
};

const loadCircuitFacts = (projectDir: string): CircuitFacts[] => {
  const circuitsDir = join(projectDir, 'circuits');
  if (!existsSync(circuitsDir)) return [];
  const out: CircuitFacts[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      if (!entry.name.endsWith('.yaml') || entry.name === 'library.yaml') continue;
      const rel = relative(projectDir, abs).split('\\').join('/');
      let text: string;
      try {
        text = readFileSync(abs, 'utf8');
      } catch {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = parseYaml(text);
      } catch {
        continue; // validateProject reports CIRCUIT_YAML_PARSE
      }
      if (!isRecord(parsed)) continue;
      const facts: CircuitFacts = {
        path: rel,
        text,
        parts: new Set(),
        nets: new Set(),
        pins: new Set(),
        pinsByPart: new Map(),
        pinToNet: new Map(),
      };
      if (isRecord(parsed.nets)) {
        for (const [name, pins] of Object.entries(parsed.nets)) {
          facts.nets.add(name);
          if (!Array.isArray(pins)) continue;
          for (const pin of pins) {
            if (typeof pin !== 'string' || pin.trim() === '') continue;
            const cleanPin = pin.trim();
            const dot = cleanPin.indexOf('.');
            if (dot > 0) {
              addPartPin(facts, cleanPin.slice(0, dot), cleanPin.slice(dot + 1));
            }
            facts.pins.add(cleanPin);
            if (!facts.pinToNet.has(cleanPin)) facts.pinToNet.set(cleanPin, name);
          }
        }
      }
      if (Array.isArray(parsed.unconnected)) {
        for (const entry of parsed.unconnected) {
          if (typeof entry !== 'string' || entry.trim() === '') continue;
          const pin = entry.trim();
          if (pin.endsWith('.*')) continue;
          const dot = pin.indexOf('.');
          if (dot > 0) {
            facts.pins.add(pin);
            addPartPin(facts, pin.slice(0, dot), pin.slice(dot + 1));
          }
        }
      }
      if (isRecord(parsed.parts)) {
        for (const [ref, rawSpec] of Object.entries(parsed.parts)) {
          facts.parts.add(ref);
          if (!facts.pinsByPart.has(ref)) facts.pinsByPart.set(ref, new Set());
          if (!isRecord(rawSpec) || typeof rawSpec.type !== 'string') continue;
          const spec = rawSpec as unknown as PartSpec;
          try {
            if (spec.offBoard !== undefined) {
              const off = offBoardFromSpec(ref, spec);
              for (const terminal of off.terminals) addPartPin(facts, ref, terminal);
            } else if (RIGID_TYPES.has(spec.type)) {
              const def = rigidDef(ref, spec);
              for (const pin of def.pins) addPartPin(facts, ref, pin.id);
            } else if (FLEXIBLE_TYPES.has(spec.type)) {
              const { def } = flexibleDef(ref, spec);
              for (const lead of def.leads) addPartPin(facts, ref, lead);
            }
          } catch {
            // Malformed/unknown part specs keep pins referenced by nets/unconnected only.
          }
        }
      }
      if (facts.parts.size > 0 || facts.nets.size > 0) out.push(facts);
    }
  };
  walk(circuitsDir);
  return out.sort((a, b) => a.path.localeCompare(b.path));
};

type ProbeNode = {
  circuit: CircuitFacts;
  probe: string;
  kind: 'net' | 'pin';
  net?: string;
  pinKey?: string;
};

const resolveProbeInCircuit = (facts: CircuitFacts, probe: string): ProbeNode | null => {
  if (facts.nets.has(probe)) return { circuit: facts, probe, kind: 'net', net: probe };
  if (facts.pins.has(probe)) {
    const net = facts.pinToNet.get(probe);
    return {
      circuit: facts,
      probe,
      kind: 'pin',
      pinKey: probe,
      ...(net !== undefined ? { net } : {}),
    };
  }
  return null;
};

type RawBenchEvent = { event: BenchEvent; line: number };

const readRawBenchEvents = (projectDir: string): RawBenchEvent[] => {
  const file = join(projectDir, 'events/bench.jsonl');
  if (!existsSync(file)) return [];
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const out: RawBenchEvent[] = [];
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .forEach((line, index) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      for (const event of parseBenchEvents(trimmed)) out.push({ event, line: index + 1 });
    });
  return out;
};

const probeFinding = (probe: string, facts: CircuitFacts[], ref: string): Finding | null => {
  if (facts.length === 0) {
    return {
      code: BENCH_VALIDATION_CODES.probeUnknown,
      severity: 'error',
      ref,
      message: `Probe "${probe}" cannot be checked: no parseable circuit parts/nets under circuits/**/*.yaml`,
      actual: probe,
      next_action: 'Add/repair circuits/**/*.yaml parts and nets, or remove the typed probe',
    };
  }
  if (probe.includes('.')) {
    const dot = probe.indexOf('.');
    const partRef = probe.slice(0, dot);
    const pin = probe.slice(dot + 1);
    if (facts.some((f) => f.pins.has(probe))) return null;
    const partExists = facts.some((f) => f.parts.has(partRef));
    if (partExists) {
      const known = facts.flatMap((f) => [...(f.pinsByPart.get(partRef) ?? [])]).sort();
      return {
        code: BENCH_VALIDATION_CODES.probeUnknown,
        severity: 'error',
        ref,
        message: `Probe "${probe}" references unknown pin "${pin}" on circuit part ${partRef}`,
        expected: known.length ? `${partRef}.{${known.join(', ')}}` : `a declared pin of ${partRef}`,
        actual: probe,
        next_action: 'Use an actual circuit part pin from circuits/**/*.yaml or a declared net name',
      };
    }
    return {
      code: BENCH_VALIDATION_CODES.probeUnknown,
      severity: 'error',
      ref,
      message: `Probe "${probe}" references unknown circuit part ${partRef}`,
      expected: [...new Set(facts.flatMap((f) => [...f.parts]))].sort().join(', ') || '(no circuit parts)',
      actual: probe,
      next_action: 'Use an existing circuit part pin (e.g. U4.3) or a declared net name',
    };
  }
  if (facts.some((f) => f.nets.has(probe)) || facts.some((f) => f.parts.has(probe))) return null;
  return {
    code: BENCH_VALIDATION_CODES.probeUnknown,
    severity: 'error',
    ref,
    message: `Probe "${probe}" is neither a declared net, a part ref, nor a PART.PIN in circuits/**/*.yaml`,
    expected:
      [...new Set([...facts.flatMap((f) => [...f.nets]), ...facts.flatMap((f) => [...f.parts])])].sort().join(', ') ||
      '(no declared nets or parts)',
    actual: probe,
    next_action: 'Reference a circuit net name, part ref, or PART.PIN (e.g. U4.3, GND, AUDIO_R)',
  };
};

/**
 * Validate bench debug scenarios (`reports/debug-scenarios/*.yaml`) against their schema,
 * circuit parts/nets and logged bench event measurements. Returns `Finding[]` compatible with
 * `validateProject`. Projects without scenario files produce no findings.
 */
export const validateBenchChecklist = (projectDir: string): Finding[] => {
  const root = resolve(projectDir);
  const loaded = loadBenchScenarios(root);
  if (loaded.length === 0) return [];
  const facts = loadCircuitFacts(root);
  const rawEvents = readRawBenchEvents(root);
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const push = (finding: Finding): void => {
    const key = `${finding.code}|${finding.ref}|${finding.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(finding);
  };

  for (const item of loaded) {
    const rel = item.rel;
    if (!item.ok) {
      for (const message of item.errors) {
        push({
          code: BENCH_VALIDATION_CODES.schemaInvalid,
          severity: 'error',
          ref: rel,
          message,
        });
      }
      continue;
    }
    const { scenario } = item;
    const stepIds = new Set<string>();
    for (const step of scenario.steps) {
      const stepRef = `${rel}#step=${step.step}`;
      const key = String(step.step);
      if (stepIds.has(key)) {
        push({
          code: BENCH_VALIDATION_CODES.stepDuplicate,
          severity: 'error',
          ref: stepRef,
          message: `Duplicate step id "${key}" in ${rel}`,
        });
      }
      stepIds.add(key);

      const kind = debugStepKind(step);
      if (step.expect) {
        const { min, max, unit } = step.expect;
        if (min !== undefined && max !== undefined && min > max) {
          push({
            code: BENCH_VALIDATION_CODES.expectRange,
            severity: 'error',
            ref: stepRef,
            message: `expect.min (${min}) must be <= expect.max (${max}) for step ${key}`,
          });
        }
        if (unit !== undefined && !unitMatchesKind(kind, unit)) {
          push({
            code: BENCH_VALIDATION_CODES.expectUnit,
            severity: 'error',
            ref: stepRef,
            message: `expect.unit "${unit}" does not match step kind "${kind}"`,
          });
        }
      }

      for (const point of [step.probes?.red, step.probes?.black]) {
        if (!point) continue;
        if (isHoleProbe(point)) continue; // exact desk hole — resolved against the compiled board
        const probe = probePointToProbe(point);
        if (!probe) continue;
        const finding = probeFinding(probe, facts, stepRef);
        if (finding) push(finding);
      }
    }

    // Compare logged human results with the structured expected range (warning, not an error).
    const typedByKey = new Map<string, TypedBenchStep>();
    for (const step of scenario.steps) {
      if (!step.expect || (step.expect.min === undefined && step.expect.max === undefined)) continue;
      typedByKey.set(String(step.step), debugStepToTyped(step));
    }
    for (const { event, line } of rawEvents) {
      if (event.result === 'skip') continue;
      if (!event.measurement) continue;
      if (event.scenario !== scenario.id) continue;
      const step = typedByKey.get(String(event.step));
      if (!step) continue;
      const evaluation = evaluateBenchMeasurement(step, event.measurement);
      if (evaluation.verdict === 'inconclusive') continue;
      const mismatch =
        (event.result === 'pass' && evaluation.verdict === 'fail') ||
        (event.result === 'fail' && evaluation.verdict === 'pass');
      if (!mismatch) continue;
      push({
        code: BENCH_VALIDATION_CODES.resultMismatch,
        severity: 'warning',
        ref: `events/bench.jsonl:${line}`,
        message:
          `Step ${String(step.step)} is logged as ${event.result.toUpperCase()} but the measurement ` +
          `is ${evaluation.verdict.toUpperCase()}: ${evaluation.reason} (expected ${formatTypedExpect(step.expect) || 'range'})`,
        expected: `${event.result === 'pass' ? 'pass' : 'fail'} consistent with ${formatTypedExpect(step.expect) || 'expected range'}`,
        actual: evaluation.reason,
        next_action:
          'Re-measure and let the human correct the logged result (or explain why the logged outcome overrides the range)',
      });
    }
  }
  return findings;
};

// --- conservative simulator / static cross-check -----------------------------

export type BenchSimSource = 'simulator' | 'net-classification' | 'net-connectivity';

export type SimulatedBenchValue = {
  supported: boolean;
  value?: number;
  unit?: string;
  source?: BenchSimSource;
  reason: string;
  advisory: true;
  notes?: string[];
};

type CompiledCircuit = {
  facts: CircuitFacts;
  doc: ReturnType<typeof compileFromYaml>['doc'] | null;
  result: SimResult | null;
  error?: string;
  problems?: SimResult['problems'];
};

type BenchCircuitContext = {
  root: string;
  facts: CircuitFacts[];
  compiled: Map<string, CompiledCircuit>;
};

const buildCircuitContext = (projectDir: string): BenchCircuitContext => {
  const root = resolve(projectDir);
  return { root, facts: loadCircuitFacts(root), compiled: new Map() };
};

const getCompiledCircuit = (ctx: BenchCircuitContext, facts: CircuitFacts): CompiledCircuit => {
  const cached = ctx.compiled.get(facts.path);
  if (cached) return cached;
  let entry: CompiledCircuit;
  try {
    const { doc } = compileFromYaml(facts.text);
    const conn = new Connectivity(doc);
    const sim = new Simulator();
    const result = sim.run(doc, conn, new Set(), true);
    entry = { facts, doc, result, problems: result.problems };
  } catch (error) {
    entry = {
      facts,
      doc: null,
      result: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
  ctx.compiled.set(facts.path, entry);
  return entry;
};

const holeForPinKey = (doc: ReturnType<typeof compileFromYaml>['doc'], pinKey: string): HoleRef | null => {
  const dot = pinKey.indexOf('.');
  if (dot <= 0) return null;
  const partId = pinKey.slice(0, dot);
  const part = doc.parts.find((p) => p.id === partId);
  if (!part) return null;
  const def = PARTS[part.def];
  if (def) {
    for (let i = 0; i < part.pins.length; i++) {
      if (compilePinKey(part, def, i) === pinKey) return part.pins[i] ?? null;
    }
  }
  const pinId = pinKey.slice(dot + 1);
  const index = Number(pinId);
  if (Number.isInteger(index) && index >= 1 && index <= part.pins.length) {
    return part.pins[index - 1] ?? null;
  }
  return part.pins.find((pin) => pin.hole === pinId) ?? null;
};

const holeForProbe = (doc: ReturnType<typeof compileFromYaml>['doc'], probe: string): HoleRef | null => {
  const net = doc.compileMeta?.declaredNets?.find((entry) => entry.name === probe);
  if (net) {
    for (const pin of net.pins) {
      const hole = holeForPinKey(doc, pin);
      if (hole) return hole;
    }
    return null;
  }
  return holeForPinKey(doc, probe);
};

const isGroundNetName = (name: string): boolean => {
  const n = name.trim().toUpperCase();
  return (
    n === 'GND' ||
    n === 'GROUND' ||
    n === 'VSS' ||
    n === '0V' ||
    n === 'AGND' ||
    n === 'DGND' ||
    n === 'COM' ||
    n.startsWith('GND_') ||
    n.endsWith('_GND')
  );
};

/** Conservative label-based DC net voltage used only as an advisory fallback. */
const staticNetVoltage = (name: string): number | null => {
  const n = name.trim().toUpperCase();
  if (isGroundNetName(n)) return 0;
  if (n === 'VBUS' || n === 'VUSB') return 5;
  if (n === '3V3' || n === '3.3V') return 3.3;
  const match = /(?:^|[^A-Z0-9])(\d+(?:\.\d+)?)V(?:_[A-Z0-9]+)?$/.exec(n);
  if (match) {
    const volts = Number(match[1]);
    if (Number.isFinite(volts) && volts > 0 && volts <= 60) return volts;
  }
  return null;
};

const simulateWithContext = (ctx: BenchCircuitContext, step: TypedBenchStep): SimulatedBenchValue => {
  const kind: BenchStepKind = step.kind;
  const probes = step.probes;
  if (kind === 'observe') {
    return {
      supported: false,
      reason: 'observation steps have no simulated electrical value',
      advisory: true,
    };
  }
  if (kind === 'acv' || kind === 'freq') {
    return {
      supported: false,
      reason: `kind ${kind} is not modelled by the DC simulator (no AC/frequency analysis)`,
      advisory: true,
    };
  }
  if (probes.length < 1 || probes.length > 2) {
    return {
      supported: false,
      reason: `kind ${kind} needs 1–2 probes (red, optional black) for a cross-check; got ${probes.length}`,
      advisory: true,
    };
  }
  const red = probes[0]!;
  const black = probes[1] ?? 'GND';

  if (kind === 'cont' || kind === 'ohm') {
    const circuit = ctx.facts.find(
      (f) => resolveProbeInCircuit(f, red) !== null && resolveProbeInCircuit(f, black) !== null,
    );
    if (!circuit) {
      return {
        supported: false,
        reason: `probes ${red} / ${black} were not both found in any circuit netlist`,
        advisory: true,
      };
    }
    const redNode = resolveProbeInCircuit(circuit, red)!;
    const blackNode = resolveProbeInCircuit(circuit, black)!;
    const sameNet = redNode.net !== undefined && blackNode.net !== undefined && redNode.net === blackNode.net;
    const sameUnconnectedPin = redNode.net === undefined && blackNode.net === undefined && red === black;
    if (sameNet || sameUnconnectedPin) {
      return {
        supported: true,
        value: 0,
        unit: 'Ω',
        source: 'net-connectivity',
        reason: sameNet
          ? `probes share declared net ${redNode.net}; wire/trace resistance is not modelled`
          : 'probes target the same unconnected pin; assumed 0 Ω',
        advisory: true,
      };
    }
    if (kind === 'cont') {
      return {
        supported: true,
        value: Infinity,
        unit: 'Ω',
        source: 'net-connectivity',
        reason: `probes are on different declared nets (${redNode.net ?? 'unconnected'} vs ${blackNode.net ?? 'unconnected'}); continuity is open in the netlist (board/LVS not simulated)`,
        advisory: true,
      };
    }
    return {
      supported: false,
      reason: `resistance between ${red} and ${black} depends on components and is not simulated`,
      advisory: true,
    };
  }

  // dcv: try the headless simulator first, then fall back to conservative net labels.
  let simReason = 'probes were not both found in any compiled circuit';
  for (const facts of ctx.facts) {
    const redNode = resolveProbeInCircuit(facts, red);
    const blackNode = resolveProbeInCircuit(facts, black);
    if (!redNode || !blackNode) continue;
    const compiled = getCompiledCircuit(ctx, facts);
    if (!compiled.doc || !compiled.result) {
      simReason = `circuit ${facts.path} failed to compile: ${compiled.error ?? 'unknown error'}`;
      continue;
    }
    if (!compiled.result.live) {
      simReason = `circuit ${facts.path} has no active power source in the simulator`;
      continue;
    }
    const redHole = holeForProbe(compiled.doc, red);
    const blackHole = holeForProbe(compiled.doc, black);
    if (!redHole || !blackHole) {
      simReason = `probes ${red} / ${black} could not be mapped to desk holes in ${facts.path}`;
      continue;
    }
    const redVolts = compiled.result.volts(redHole);
    const blackVolts = compiled.result.volts(blackHole);
    if (redVolts === null || blackVolts === null || !Number.isFinite(redVolts) || !Number.isFinite(blackVolts)) {
      simReason = `simulated node ${redVolts === null || !Number.isFinite(redVolts) ? red : black} is floating/unpowered`;
      continue;
    }
    const unmodelled = (compiled.problems ?? [])
      .filter((problem) => problem.code === 'unmodelled_part')
      .map((problem) => problem.partId)
      .filter((id): id is string => typeof id === 'string');
    return {
      supported: true,
      value: redVolts - blackVolts,
      unit: 'V',
      source: 'simulator',
      reason: `DC operating point from headless simulator (${facts.path})`,
      advisory: true,
      notes: [
        ...(unmodelled.length > 0
          ? [`unmodelled circuit parts in simulator: ${[...new Set(unmodelled)].join(', ')}`]
          : []),
        'simulator models are approximate and not physical truth',
      ],
    };
  }

  // Static net-label fallback (GND=0, rails such as PWR_5V / PWR_9V / +5V / VBUS).
  for (const facts of ctx.facts) {
    const redNode = resolveProbeInCircuit(facts, red);
    const blackNode = resolveProbeInCircuit(facts, black);
    if (!redNode || !blackNode) continue;
    const redNet = redNode.net;
    const blackNet = blackNode.net;
    let redVolts: number | null = null;
    let blackVolts: number | null = null;
    if (red === black) redVolts = blackVolts = 0;
    else {
      redVolts = redNet !== undefined ? staticNetVoltage(redNet) : null;
      blackVolts = blackNet !== undefined ? staticNetVoltage(blackNet) : null;
    }
    if (redVolts !== null && blackVolts !== null) {
      return {
        supported: true,
        value: redVolts - blackVolts,
        unit: 'V',
        source: 'net-classification',
        reason: `conservative net-label classification (GND=0, named supply rails) in ${facts.path}; not a simulation`,
        advisory: true,
        notes: [simReason],
      };
    }
  }

  return {
    supported: false,
    reason: `cannot simulate/classify DC voltage across ${red} / ${black}: ${simReason}`,
    advisory: true,
  };
};

export function simulateExpectedBenchValue(projectDir: string, step: TypedBenchStep): SimulatedBenchValue;
export function simulateExpectedBenchValue(step: TypedBenchStep, projectDir: string): SimulatedBenchValue;
export function simulateExpectedBenchValue(
  projectDirOrStep: string | TypedBenchStep,
  stepOrProjectDir: TypedBenchStep | string,
): SimulatedBenchValue {
  const projectDir = typeof projectDirOrStep === 'string' ? projectDirOrStep : stepOrProjectDir;
  const step = typeof projectDirOrStep === 'string' ? stepOrProjectDir : projectDirOrStep;
  if (typeof projectDir !== 'string' || !isRecord(step) || typeof step.kind !== 'string') {
    return {
      supported: false,
      reason: 'simulateExpectedBenchValue requires (projectDir, typedStep)',
      advisory: true,
    };
  }
  return simulateWithContext(buildCircuitContext(projectDir), step as unknown as TypedBenchStep);
}

export type CircuitProbeInput = {
  kind: Extract<BenchStepKind, 'dcv' | 'acv' | 'freq' | 'cont' | 'ohm'>;
  /** Probe target: a declared net name or `REF.pin` (e.g. `PWR_5V`, `U1.8`). */
  red: string;
  /** Probe target (defaults to `GND`). */
  black?: string;
};

export type CircuitProbeResult = SimulatedBenchValue & {
  kind: CircuitProbeInput['kind'];
  probes: { red: string; black: string };
};

/**
 * Headless advisory probe of a linked project's circuits (DC simulator + conservative net rules).
 * Never physical truth; intended for agent iteration without opening the browser desk.
 */
export const probeCircuit = (projectDir: string, input: CircuitProbeInput): CircuitProbeResult => {
  const probes = [input.red, ...(input.black !== undefined && input.black.trim() ? [input.black.trim()] : [])];
  const step: TypedBenchStep = {
    step: 'agent-probe',
    title: `Agent probe ${input.kind} ${input.red}`,
    kind: input.kind,
    probes,
  };
  const result = simulateWithContext(buildCircuitContext(projectDir), step);
  return {
    ...result,
    kind: input.kind,
    probes: { red: input.red, black: input.black?.trim() || 'GND' },
  };
};

export type BenchSimCheckStatus = 'match' | 'mismatch' | 'unsupported' | 'inconclusive';

export type BenchSimCheck = {
  checklist: string;
  step: BenchStepId;
  title: string;
  kind: BenchStepKind;
  status: BenchSimCheckStatus;
  simulated?: {
    value: number;
    unit: string;
    source: BenchSimSource;
  };
  expected?: TypedBenchExpect;
  message: string;
};

export type BenchSimulatorCrossCheck = {
  checks: BenchSimCheck[];
  findings: Finding[];
};

/**
 * Advisory cross-check of typed checklist expectations against the headless simulator / static
 * net rules. Never claims full analog simulation; disagreements emit warning `BENCH_SIM_MISMATCH`.
 */
export const crossCheckBenchAgainstSimulator = (projectDir: string): BenchSimulatorCrossCheck => {
  const ctx = buildCircuitContext(projectDir);
  const checks: BenchSimCheck[] = [];
  const findings: Finding[] = [];

  for (const item of loadBenchScenarios(ctx.root)) {
    if (!item.ok) continue;
    const rel = item.rel;
    for (const rawStep of item.scenario.steps) {
      const step = debugStepToTyped(rawStep);
      const simulated = simulateWithContext(ctx, step);
      const expected = step.expect;
      const base = {
        checklist: rel,
        step: step.step,
        title: step.title,
        kind: step.kind,
        ...(expected !== undefined ? { expected } : {}),
      };
      if (!simulated.supported || simulated.value === undefined || simulated.unit === undefined) {
        checks.push({
          ...base,
          status: 'unsupported',
          message: simulated.reason,
        });
        continue;
      }
      const simulatedInfo = {
        value: simulated.value,
        unit: simulated.unit,
        source: simulated.source ?? 'simulator',
      };
      const evaluation: BenchEvaluation = evaluateBenchMeasurement(step, {
        value: simulated.value,
        unit: simulated.unit,
      });
      if (evaluation.verdict === 'inconclusive') {
        checks.push({
          ...base,
          status: 'inconclusive',
          simulated: simulatedInfo,
          message: `${simulated.reason}; expected-range comparison inconclusive: ${evaluation.reason}`,
        });
        continue;
      }
      if (evaluation.verdict === 'fail') {
        const expectedText = formatTypedExpect(expected) || 'expected range';
        const actualText = `${simulated.value}${simulated.unit}`;
        checks.push({
          ...base,
          status: 'mismatch',
          simulated: simulatedInfo,
          message: `advisory ${simulated.source ?? 'simulator'} value ${actualText} is outside expected ${expectedText} (${simulated.reason}). Not physical truth.`,
        });
        findings.push({
          code: BENCH_VALIDATION_CODES.simMismatch,
          severity: 'warning',
          ref: `${rel}#step=${step.step}`,
          message:
            `Advisory simulator cross-check disagrees for step ${String(step.step)} (${step.kind}): ` +
            `simulated/classified ${actualText} is outside expected ${expectedText}. ${simulated.reason}. ` +
            'Simulation/static rules are advisory, not physical truth.',
          expected: expectedText,
          actual: actualText,
          next_action:
            'Review netlist/model assumptions and confirm with the physical bench; human measurements remain authoritative',
        });
        continue;
      }
      checks.push({
        ...base,
        status: 'match',
        simulated: simulatedInfo,
        message: `advisory ${simulated.source ?? 'simulator'} value ${simulated.value}${simulated.unit} matches expected ${formatTypedExpect(expected) || 'range'} (${simulated.reason})`,
      });
    }
  }

  return { checks, findings };
};
