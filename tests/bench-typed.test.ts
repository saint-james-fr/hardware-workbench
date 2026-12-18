import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject } from '../src/harness/project.js';
import {
  crossCheckBenchAgainstSimulator,
  evaluateBenchMeasurement,
  simulateExpectedBenchValue,
  validateBenchChecklist,
} from '../src/harness/bench.js';
import type { TypedBenchStep } from '../src/shared/bench-checklist.js';

const dirs: string[] = [];
const tempProject = (): string => {
  const dir = makeTempProject({ name: 'bench-typed' });
  dirs.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const PICO_FIXTURE = `name: bench-sim-fixture
meta:
  board: bb830
parts:
  PICO: { type: pico-h }
  R1: { type: resistor, value: 1k }
nets:
  VBUS: [PICO.40, R1.1]
  GND: [PICO.3, R1.2]
unconnected: [PICO.*]
`;

const REGULATOR_FIXTURE = `name: bench-static-fixture
meta:
  board: bb830
parts:
  U5: { type: lm78l05 }
  R1: { type: resistor, value: 1k }
nets:
  PWR_9V: [U5.3, R1.1]
  PWR_5V: [U5.1]
  GND: [U5.2, R1.2]
`;

const writeCircuit = (project: string, name: string, text: string): void => {
  mkdirSync(join(project, 'circuits'), { recursive: true });
  writeFileSync(join(project, 'circuits', name), text, 'utf8');
};

const writeChecklist = (project: string, markdown: string, name = 'bench-checklist-2026-12-19.md'): void => {
  mkdirSync(join(project, 'reports'), { recursive: true });
  writeFileSync(join(project, 'reports', name), markdown, 'utf8');
};

const writeEvents = (project: string, rows: Array<Record<string, unknown>>): void => {
  mkdirSync(join(project, 'events'), { recursive: true });
  writeFileSync(
    join(project, 'events/bench.jsonl'),
    `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`,
    'utf8',
  );
};

const typedStep = (overrides: Partial<TypedBenchStep> & Pick<TypedBenchStep, 'kind' | 'probes'>): TypedBenchStep => ({
  step: 1,
  title: 'Step',
  ...overrides,
});

describe('validateBenchChecklist', () => {
  it('accepts a valid typed checklist whose probes exist in circuits/**/*.yaml', () => {
    const project = tempProject();
    writeCircuit(project, 'sim.yaml', PICO_FIXTURE);
    writeChecklist(
      project,
      [
        '---',
        'status: typed',
        'typed_steps:',
        '  - step: 1',
        '    title: VBUS rail',
        '    kind: dcv',
        '    probes: [PICO.40, GND]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '    answer: number',
        '  - step: 2',
        '    title: VBUS continuity',
        '    kind: cont',
        '    probes: [R1.1, VBUS]',
        '    expect: { max: 1, unit: ohm }',
        '    answer: pass-fail',
        '---',
      ].join('\n'),
    );
    expect(validateBenchChecklist(project)).toEqual([]);
  });

  it('keeps legacy tape-echo-style checklists valid with seeded events', () => {
    const project = tempProject();
    writeCircuit(project, 'sim.yaml', PICO_FIXTURE);
    writeChecklist(
      project,
      [
        '---',
        'status: roleplay-seed',
        'scene: 5',
        'selection: [J2, U4, AUDIO_R, GND]',
        '---',
        '',
        '# Bench checklist — right channel dead',
        '1. **DC bias at U4 pin 3** — expect ~4.5 V. → PASS (`v_dc: 4.52`)',
        '2. **Continuity J2 tip → U4 input net (`AUDIO_R`)** — expect < 1 Ω. → FAIL (open)',
      ].join('\n'),
    );
    writeEvents(project, [
      {
        ts: '2026-12-18T00:40:00Z',
        kind: 'bench.step',
        scene: 5,
        step: 1,
        result: 'pass',
        measurement: { v_dc: 4.52 },
        seeded: true,
      },
      {
        ts: '2026-12-18T00:40:30Z',
        kind: 'bench.step',
        scene: 5,
        step: 2,
        result: 'fail',
        measurement: { ohms: null },
        seeded: true,
      },
    ]);
    expect(validateBenchChecklist(project)).toEqual([]);
  });

  it('reports schema, range, unit and unknown-probe findings', () => {
    const project = tempProject();
    writeCircuit(project, 'sim.yaml', PICO_FIXTURE);
    writeChecklist(
      project,
      [
        '---',
        'typed_steps:',
        '  - step: 1',
        '    title: Bad range',
        '    kind: dcv',
        '    probes: [PICO.40, GND]',
        '    expect: { min: 6, max: 5, unit: V }',
        '  - step: 2',
        '    title: Wrong unit',
        '    kind: dcv',
        '    probes: [PICO.40, GND]',
        '    expect: { min: 4.5, max: 5.5, unit: ohm }',
        '  - step: 3',
        '    title: Unknown part',
        '    kind: dcv',
        '    probes: [U9.1, GND]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '  - step: 4',
        '    title: Unknown pin',
        '    kind: dcv',
        '    probes: [PICO.99, GND]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '  - step: 5',
        '    title: Unknown net',
        '    kind: dcv',
        '    probes: [PICO.40, NOPE_NET]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '  - step: 6',
        '    title: Wrong probe count',
        '    kind: dcv',
        '    probes: [PICO.40]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '  - step: 1',
        '    title: Duplicate',
        '    kind: observe',
        '    probes: []',
        '---',
      ].join('\n'),
    );
    const findings = validateBenchChecklist(project);
    const codes = findings.map((f) => f.code);
    expect(codes).toContain('BENCH_EXPECT_RANGE');
    expect(codes).toContain('BENCH_EXPECT_UNIT');
    expect(codes).toContain('BENCH_SCHEMA_INVALID');
    expect(codes).toContain('BENCH_STEP_DUPLICATE');
    expect(codes.filter((c) => c === 'BENCH_PROBE_UNKNOWN')).toHaveLength(3);
    expect(findings.every((f) => f.severity === 'error')).toBe(true);
    expect(
      findings.some(
        (f) =>
          f.code === 'BENCH_PROBE_UNKNOWN' &&
          f.ref === 'reports/bench-checklist-2026-12-19.md#step=4' &&
          f.message.includes('PICO.99'),
      ),
    ).toBe(true);
  });

  it('warns BENCH_RESULT_MISMATCH when logged results disagree with the expected range', () => {
    const project = tempProject();
    writeCircuit(project, 'sim.yaml', PICO_FIXTURE);
    writeChecklist(
      project,
      [
        '---',
        'typed_steps:',
        '  - step: 1',
        '    title: VBUS rail',
        '    kind: dcv',
        '    probes: [PICO.40, GND]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '    answer: number',
        '---',
      ].join('\n'),
    );
    writeEvents(project, [
      {
        ts: '2026-12-19T00:00:00Z',
        kind: 'bench.step',
        by: 'human',
        step: 1,
        result: 'pass',
        measurement: { v_dc: 9.9 },
      },
      {
        ts: '2026-12-19T00:01:00Z',
        kind: 'bench.step',
        by: 'human',
        step: 1,
        result: 'pass',
        measurement: { v_dc: 4.9 },
      },
      {
        ts: '2026-12-19T00:02:00Z',
        kind: 'bench.step',
        by: 'human',
        step: 1,
        result: 'fail',
        measurement: { v_dc: 4.9 },
      },
      {
        ts: '2026-12-19T00:03:00Z',
        kind: 'bench.step',
        by: 'human',
        step: 1,
        result: 'skip',
        measurement: { v_dc: 9.9 },
      },
      {
        ts: '2026-12-19T00:04:00Z',
        kind: 'bench.step',
        by: 'human',
        step: 1,
        result: 'pass',
        measurement: { ohms: null },
      },
    ]);
    const findings = validateBenchChecklist(project).filter(
      (f) => f.code === 'BENCH_RESULT_MISMATCH',
    );
    expect(findings).toHaveLength(2);
    expect(findings.map((f) => f.ref)).toEqual([
      'events/bench.jsonl:1',
      'events/bench.jsonl:3',
    ]);
    expect(findings.every((f) => f.severity === 'warning')).toBe(true);
    expect(findings[0]!.message).toContain('PASS');
  });

  it('returns no findings when a project has no bench checklist', () => {
    const project = tempProject();
    expect(validateBenchChecklist(project)).toEqual([]);
  });
});

describe('evaluateBenchMeasurement (harness re-export)', () => {
  it('evaluates pass/fail/inconclusive consistently with the shared helper', () => {
    const step = typedStep({
      kind: 'dcv',
      probes: ['PICO.40', 'GND'],
      expect: { min: 4.5, max: 5.5, unit: 'V' },
    });
    expect(evaluateBenchMeasurement(step, { value: 5, unit: 'V' }).verdict).toBe('pass');
    expect(evaluateBenchMeasurement(step, { v_dc: 4.1 }).verdict).toBe('fail');
    expect(evaluateBenchMeasurement(step, {}).verdict).toBe('inconclusive');
  });
});

describe('simulateExpectedBenchValue + crossCheckBenchAgainstSimulator', () => {
  it('simulates DC voltage on a powered compiled circuit (advisory)', () => {
    const project = tempProject();
    writeCircuit(project, 'sim.yaml', PICO_FIXTURE);
    const step = typedStep({
      kind: 'dcv',
      probes: ['PICO.40', 'GND'],
      expect: { min: 4.5, max: 5.5, unit: 'V' },
    });
    const sim = simulateExpectedBenchValue(project, step);
    expect(sim.supported).toBe(true);
    expect(sim.advisory).toBe(true);
    expect(sim.source).toBe('simulator');
    expect(sim.unit).toBe('V');
    expect(sim.value).toBeCloseTo(5, 6);
    // Reversed argument order is accepted too.
    const reversed = simulateExpectedBenchValue(step, project);
    expect(reversed.value).toBeCloseTo(5, 6);
  });

  it('falls back to conservative net-label classification when the circuit is unpowered', () => {
    const project = tempProject();
    writeCircuit(project, 'reg.yaml', REGULATOR_FIXTURE);
    const rail = simulateExpectedBenchValue(
      project,
      typedStep({ kind: 'dcv', probes: ['U5.1', 'GND'] }),
    );
    expect(rail.supported).toBe(true);
    expect(rail.source).toBe('net-classification');
    expect(rail.unit).toBe('V');
    expect(rail.value).toBeCloseTo(5, 6);
    const inputRail = simulateExpectedBenchValue(
      project,
      typedStep({ kind: 'dcv', probes: ['U5.3', 'GND'] }),
    );
    expect(inputRail.source).toBe('net-classification');
    expect(inputRail.value).toBeCloseTo(9, 6);
  });

  it('derives continuity from declared nets and is explicit about unsupported kinds', () => {
    const project = tempProject();
    writeCircuit(project, 'sim.yaml', PICO_FIXTURE);
    const same = simulateExpectedBenchValue(
      project,
      typedStep({ kind: 'cont', probes: ['R1.1', 'VBUS'] }),
    );
    expect(same.supported).toBe(true);
    expect(same.source).toBe('net-connectivity');
    expect(same.value).toBe(0);
    const open = simulateExpectedBenchValue(
      project,
      typedStep({ kind: 'cont', probes: ['R1.1', 'GND'] }),
    );
    expect(open.supported).toBe(true);
    expect(open.value).toBe(Infinity);

    const ohmsOtherNets = simulateExpectedBenchValue(
      project,
      typedStep({ kind: 'ohm', probes: ['R1.1', 'R1.2'] }),
    );
    expect(ohmsOtherNets.supported).toBe(false);
    for (const kind of ['acv', 'freq', 'observe'] as const) {
      const result = simulateExpectedBenchValue(
        project,
        typedStep({ kind, probes: kind === 'observe' ? [] : ['PICO.40', 'GND'] }),
      );
      expect(result.supported).toBe(false);
      expect(result.advisory).toBe(true);
    }
  });

  it('cross-checks checklist expectations against the simulator with advisory warnings only', () => {
    const project = tempProject();
    writeCircuit(project, 'sim.yaml', PICO_FIXTURE);
    writeChecklist(
      project,
      [
        '---',
        'typed_steps:',
        '  - step: 1',
        '    title: VBUS rail matches',
        '    kind: dcv',
        '    probes: [PICO.40, GND]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '    answer: number',
        '  - step: 2',
        '    title: VBUS rail disagrees',
        '    kind: dcv',
        '    probes: [PICO.40, GND]',
        '    expect: { min: 8, max: 9, unit: V }',
        '    answer: number',
        '  - step: 3',
        '    title: AC check unsupported',
        '    kind: acv',
        '    probes: [PICO.40, GND]',
        '    expect: { min: 4.5, max: 5.5, unit: V }',
        '    answer: number',
        '---',
      ].join('\n'),
    );
    // Validation itself stays clean; simulator disagreement is advisory warning from cross-check.
    expect(validateBenchChecklist(project)).toEqual([]);
    const cross = crossCheckBenchAgainstSimulator(project);
    expect(cross.checks.map((c) => c.status)).toEqual(['match', 'mismatch', 'unsupported']);
    expect(cross.checks[0]!.simulated).toMatchObject({ value: 5, unit: 'V', source: 'simulator' });
    expect(cross.findings).toHaveLength(1);
    const finding = cross.findings[0]!;
    expect(finding.code).toBe('BENCH_SIM_MISMATCH');
    expect(finding.severity).toBe('warning');
    expect(finding.ref).toBe('reports/bench-checklist-2026-12-19.md#step=2');
    expect(finding.message).toContain('advisory');
    expect(finding.message).toContain('not physical truth');
  });
});
