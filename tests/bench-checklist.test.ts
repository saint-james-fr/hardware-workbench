import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  evaluateBenchMeasurement,
  formatTypedExpect,
  measurementKeyForKind,
  parseBenchEvents,
  parseMeasurementInput,
  unitMatchesKind,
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

describe('bench events + measurement helpers', () => {
  it('parses bench events with scenario tags and string step ids', () => {
    const events = parseBenchEvents(
      [
        '{"ts":"2026-12-18T00:40:00Z","kind":"bench.step","scenario":"s1","step":1,"result":"fail"}',
        '{"ts":"2026-12-18T00:41:00Z","kind":"bench.step","scenario":"s1","step":"check-net","result":"pass","measurement":{"v":4.5},"probes":{"red":{"net":"AUDIO_R"}}}',
        '{"ts":"2026-12-18T00:42:00Z","kind":"bench.step","step":2,"result":"skip"}',
        'bad json',
      ].join('\n'),
    );
    expect(events).toHaveLength(3);
    expect(events[0]!.scenario).toBe('s1');
    expect(events[1]!.step).toBe('check-net');
    expect(events[1]!.measurement).toEqual({ v: 4.5 });
    expect(events[1]!.probes).toEqual({ red: { net: 'AUDIO_R' } });
    expect(events[2]!.scenario).toBeUndefined();
  });

  it('parses typed measurement tokens from the input field', () => {
    expect(parseMeasurementInput('v_dc=4.52 ohms=0.2 net=AUDIO_R')).toEqual({
      v_dc: 4.52,
      ohms: 0.2,
      net: 'AUDIO_R',
    });
    expect(parseMeasurementInput('   ')).toBeNull();
  });

  it('appends human bench events with scenario to events/bench.jsonl and rejects bad results', () => {
    const dir = tempProject();
    mkdirSync(join(dir, 'events'), { recursive: true });
    const ev = appendBenchEvent(dir, {
      scenario: 'j2-continuity',
      step: 1,
      result: 'pass',
      measurement: { v_dc: 4.52 },
      selection: ['U4', 'MIX_OUT'],
    });
    expect(ev.kind).toBe('bench.step');
    expect(ev.by).toBe('human');
    expect(ev.scenario).toBe('j2-continuity');
    const lines = readFileSync(join(dir, 'events/bench.jsonl'), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!).measurement).toEqual({ v_dc: 4.52 });
    expect(JSON.parse(lines[0]!).scenario).toBe('j2-continuity');
    expect(() => appendBenchEvent(dir, { step: 2, result: 'maybe' as unknown as 'pass' })).toThrow(/pass/);
  });

  it('builds selection context with refs, nets and holes from a compiled-style doc', () => {
    const doc = createDoc();
    doc.parts.push({
      id: 'U4',
      def: 'resistor',
      pins: [
        { board: 'b1', hole: 'a10' },
        { board: 'b1', hole: 'a14' },
      ],
      value: 1000,
    });
    doc.compileMeta = {
      declaredNets: [{ name: 'MIX_OUT', pins: ['U4.1'] }],
    };
    const ctx = benchSelectionContext(doc, [{ kind: 'part', id: 'U4' }]);
    expect(ctx.refs).toContain('U4');
    expect(ctx.nets).toContain('MIX_OUT');
    expect(ctx.holes).toContain('a10');
    expect(ctx.summary).toContain('MIX_OUT');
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

  it('formats expected ranges, matches units to kinds and picks measurement keys', () => {
    expect(formatTypedExpect({ min: 4.5, max: 5.5, unit: 'V' })).toBe('4.5–5.5 V');
    expect(formatTypedExpect({ max: 1, unit: 'ohm' })).toBe('≤ 1 ohm');
    expect(unitMatchesKind('dcv', 'mV')).toBe(true);
    expect(unitMatchesKind('cont', 'kΩ')).toBe(true);
    expect(unitMatchesKind('dcv', 'ohm')).toBe(false);
    expect(unitMatchesKind('observe', 'anything')).toBe(true);
    expect(measurementKeyForKind('dcv')).toBe('v_dc');
    expect(measurementKeyForKind('cont')).toBe('ohms');
    expect(measurementKeyForKind('freq')).toBe('freq');
  });
});
