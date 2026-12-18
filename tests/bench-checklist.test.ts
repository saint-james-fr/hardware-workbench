import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  mergeBenchSteps,
  parseBenchChecklist,
  parseBenchEvents,
  parseMeasurementInput,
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
