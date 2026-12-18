import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  evaluateBenchMeasurement,
  mergeBenchSteps,
  parseBenchChecklist,
  parseBenchEvents,
  parseMeasurementInput,
  parseTypedBenchChecklist,
  parseTypedBenchChecklistDetailed,
} from '../src/shared/bench-checklist.js';
import { appendBenchEvent } from '../src/harness/project-registry.js';
import { makeTempProject } from '../src/harness/project.js';
import { createDoc } from '../src/engine/circuit.js';
import { benchSelectionContext } from '../src/ui/bench-context.js';

const dirs: string[] = [];
const tempProject = (): string => {
  const dir = makeTempProject({ name: 'bench-demo' });
  dirs.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('bench checklist parsing + merge', () => {
  it('extracts numbered steps with titles and details', () => {
    const md = [
      '# Bench checklist',
      '1. **DC bias at U4 pin 3** — expect ~4.5 V. → PASS (`v_dc: 4.52`)',
      '2. **Continuity J2 tip → U4 input net (`AUDIO_R`)** — expect < 1 Ω. → FAIL (open)',
      '3. **Reflow J2 sleeve** — remeasure → PASS (`0.2 Ω`)',
    ].join('\n');
    const steps = parseBenchChecklist(md);
    expect(steps).toHaveLength(3);
    expect(steps[0]!.title).toBe('DC bias at U4 pin 3');
    expect(steps[0]!.detail).toContain('expect ~4.5 V');
    expect(steps[1]!.title).toContain('Continuity J2 tip');
  });

  it('merges live events as last result per step', () => {
    const steps = parseBenchChecklist('1. **A** — x\n2. **B** — y');
    const events = parseBenchEvents(
      [
        '{"ts":"2026-12-18T00:40:00Z","kind":"bench.step","step":1,"result":"fail"}',
        '{"ts":"2026-12-18T00:41:00Z","kind":"bench.step","step":1,"result":"pass","measurement":{"v":4.5}}',
        'bad json',
      ].join('\n'),
    );
    expect(events).toHaveLength(2);
    const merged = mergeBenchSteps(steps, events);
    expect(merged[0]!.lastResult).toBe('pass');
    expect(merged[0]!.lastEvent?.measurement).toEqual({ v: 4.5 });
    expect(merged[1]!.lastResult).toBeNull();
  });

  it('parses typed measurement tokens from the input field', () => {
    expect(parseMeasurementInput('v_dc=4.52 ohms=0.2 net=AUDIO_R')).toEqual({
      v_dc: 4.52,
      ohms: 0.2,
      net: 'AUDIO_R',
    });
    expect(parseMeasurementInput('   ')).toBeNull();
  });

  it('appends human bench events to events/bench.jsonl and rejects bad results', () => {
    const dir = tempProject();
    mkdirSync(join(dir, 'events'), { recursive: true });
    const ev = appendBenchEvent(dir, {
      step: 1,
      result: 'pass',
      measurement: { v_dc: 4.52 },
      selection: ['U4', 'MIX_OUT'],
    });
    expect(ev.kind).toBe('bench.step');
    expect(ev.by).toBe('human');
    const lines = readFileSync(join(dir, 'events/bench.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).measurement).toEqual({ v_dc: 4.52 });
    expect(() =>
      appendBenchEvent(dir, { step: 2, result: 'maybe' as unknown as 'pass' }),
    ).toThrow(/pass/);
  });

  it('builds selection context with refs, nets and holes from a compiled-style doc', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'U4', def: 'resistor', pins: [{ board: 'b1', hole: 'a10' }, { board: 'b1', hole: 'a14' }], value: 1000 });
    doc.compileMeta = {
      declaredNets: [{ name: 'MIX_OUT', pins: ['U4.1'] }],
    };
    const ctx = benchSelectionContext(doc, [{ kind: 'part', id: 'U4' }]);
    expect(ctx.refs).toContain('U4');
    expect(ctx.nets).toContain('MIX_OUT');
    expect(ctx.holes).toContain('a10');
    expect(ctx.summary).toContain('MIX_OUT');
  });
});

describe('typed bench checklist parsing', () => {
  it('keeps legacy checklists identical and exposes them as observe steps', () => {
    const md = [
      '---',
      'status: roleplay-seed',
      'selection: [J2, U4]',
      '---',
      '',
      '# Bench checklist',
      '1. **DC bias at U4 pin 3** — expect ~4.5 V. → PASS (`v_dc: 4.52`)',
      '2. **Continuity J2 tip → AUDIO_R** — expect < 1 Ω. → FAIL (open)',
    ].join('\n');
    const legacy = parseBenchChecklist(md);
    expect(legacy).toHaveLength(2);
    expect(legacy[0]!.title).toBe('DC bias at U4 pin 3');
    expect(parseTypedBenchChecklistDetailed(md).issues).toEqual([]);
    const typed = parseTypedBenchChecklist(md);
    expect(typed).toEqual([
      { step: 1, title: 'DC bias at U4 pin 3', kind: 'observe', probes: [] },
      { step: 2, title: 'Continuity J2 tip → AUDIO_R', kind: 'observe', probes: [] },
    ]);
  });

  it('parses typed steps from frontmatter and lets a typed step enrich a numbered line', () => {
    const md = [
      '---',
      'status: typed',
      'typed_steps:',
      '  - step: 1',
      '    title: VBUS rail',
      '    kind: dcv',
      '    probes: [PICO.40, GND]',
      '    expect: { min: 4.5, max: 5.5, unit: V }',
      '    answer: number',
      '  - step: check-net',
      '    title: Check net continuity',
      '    kind: cont',
      '    probes: [R1.1, VBUS]',
      '    expect: { max: 1, unit: ohm }',
      '    answer: pass-fail',
      '---',
      '',
      '# Typed bench checklist',
      '1. **Legacy line for step 1** — detail kept for the human view',
    ].join('\n');
    const parsed = parseTypedBenchChecklistDetailed(md);
    expect(parsed.issues).toEqual([]);
    expect(parsed.steps).toHaveLength(2);
    expect(parsed.steps[0]).toEqual({
      step: 1,
      title: 'VBUS rail',
      kind: 'dcv',
      probes: ['PICO.40', 'GND'],
      expect: { min: 4.5, max: 5.5, unit: 'V' },
      answer: 'number',
    });
    expect(parsed.steps[1]).toEqual({
      step: 'check-net',
      title: 'Check net continuity',
      kind: 'cont',
      probes: ['R1.1', 'VBUS'],
      expect: { max: 1, unit: 'ohm' },
      answer: 'pass-fail',
    });
  });

  it('parses typed steps from a fenced YAML section and structured markdown fields', () => {
    const fenced = [
      '# Bench checklist',
      '1. **Fallback step** — plain legacy detail',
      '',
      '## Typed steps',
      '',
      '```yaml',
      'steps:',
      '  - step: 2',
      '    title: DC bias',
      '    kind: dcv',
      '    probes: [U4.3, GND]',
      '    expect: { min: 4.5, max: 5.5, unit: V }',
      '    answer: number',
      '```',
    ].join('\n');
    const parsedFenced = parseTypedBenchChecklistDetailed(fenced);
    expect(parsedFenced.issues).toEqual([]);
    expect(parsedFenced.steps.map((s) => [s.step, s.kind])).toEqual([
      [1, 'observe'],
      [2, 'dcv'],
    ]);

    const structured = [
      '# Bench checklist',
      '1. **Continuity J2 tip → AUDIO_R** — red on J2 tip, black on AUDIO_R',
      '   - kind: cont',
      '   - probes: [J2.tip, AUDIO_R]',
      '   - expect: { max: 1, unit: ohm }',
      '   - answer: pass-fail',
      '2. **Listen for output** — free-form observation',
    ].join('\n');
    const parsedStructured = parseTypedBenchChecklistDetailed(structured);
    expect(parsedStructured.issues).toEqual([]);
    expect(parsedStructured.steps[0]).toMatchObject({
      step: 1,
      title: 'Continuity J2 tip → AUDIO_R',
      kind: 'cont',
      probes: ['J2.tip', 'AUDIO_R'],
      expect: { max: 1, unit: 'ohm' },
      answer: 'pass-fail',
    });
    expect(parsedStructured.steps[1]).toEqual({
      step: 2,
      title: 'Listen for output',
      kind: 'observe',
      probes: [],
    });
  });

  it('reports typed schema issues: duplicate ids, bad kinds, probes, ranges and units', () => {
    const md = [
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
      '    title: Wrong probe count',
      '    kind: dcv',
      '    probes: [PICO.40]',
      '    expect: { min: 4.5, max: 5.5, unit: V }',
      '  - step: 3',
      '    title: Duplicate',
      '    kind: observe',
      '    probes: []',
      '  - step: 4',
      '    title: Bad kind',
      '    kind: volts',
      '    probes: [PICO.40, GND]',
      '---',
    ].join('\n');
    const codes = parseTypedBenchChecklistDetailed(md).issues.map((i) => i.code);
    expect(codes).toContain('BENCH_STEP_DUPLICATE');
    expect(codes).toContain('BENCH_SCHEMA_INVALID');
    expect(codes).toContain('BENCH_EXPECT_RANGE');
    expect(codes).toContain('BENCH_EXPECT_UNIT');
  });

  it('evaluates numeric answers against expected range with units', () => {
    expect(evaluateBenchMeasurement({ min: 4.5, max: 5.5, unit: 'V' }, { v_dc: 4.52 }).verdict).toBe('pass');
    expect(evaluateBenchMeasurement({ min: 4.5, max: 5.5, unit: 'V' }, 4.2).verdict).toBe('fail');
    expect(evaluateBenchMeasurement({ min: 4.5, max: 5.5, unit: 'V' }, 5.8).verdict).toBe('fail');
    expect(evaluateBenchMeasurement({ min: 4.5, max: 5.5, unit: 'V' }, 4.5).verdict).toBe('pass');
    expect(evaluateBenchMeasurement({ min: 4.5, max: 5.5, unit: 'V' }, 5.5).verdict).toBe('pass');
    expect(evaluateBenchMeasurement({ min: 4.5, max: 5.5, unit: 'V' }, { value: 4520, unit: 'mV' }).verdict).toBe(
      'pass',
    );
    expect(evaluateBenchMeasurement({ min: 4.5, max: 5.5, unit: 'V' }, { value: 4.5, unit: 'ohm' }).verdict).toBe(
      'inconclusive',
    );
    expect(evaluateBenchMeasurement({ unit: 'V' }, 4.5).verdict).toBe('inconclusive');
    expect(evaluateBenchMeasurement({ max: 1, unit: 'Ω' }, { ohms: null }).verdict).toBe('inconclusive');
    expect(evaluateBenchMeasurement({ max: 1, unit: 'ohm' }, { ohms: 0.2 }).verdict).toBe('pass');
    expect(evaluateBenchMeasurement({ max: 1, unit: 'ohm' }, { ohms: 2 }).verdict).toBe('fail');
  });

  it('keeps string step ids in events and merges them with typed steps', () => {
    const events = parseBenchEvents(
      [
        '{"ts":"2026-12-19T00:00:00Z","kind":"bench.step","step":"check-net","result":"pass"}',
        '{"ts":"2026-12-19T00:01:00Z","kind":"bench.step","step":"2","result":"fail"}',
      ].join('\n'),
    );
    expect(events.map((e) => e.step)).toEqual(['check-net', 2]);
    const merged = mergeBenchSteps(
      [
        { step: 1, title: 'One', detail: '' },
        { step: 'check-net', title: 'Check net', detail: '' },
      ],
      events,
    );
    expect(merged.map((s) => [s.step, s.lastResult])).toEqual([
      [1, null],
      [2, 'fail'],
      ['check-net', 'pass'],
    ]);
  });
});
