import { describe, expect, it } from 'vitest';
import { planBenchInstrument, meterModePowerAction } from '../src/embed/bench-instrument';
import { withoutBenchLeads, type CircuitDoc, type WireDoc } from '../src/engine/circuit';
import type { DeskProbePlacement } from '../src/shared/desk-bridge';

const placement = (
  role: 'red' | 'black',
  hole: string,
  board = 'perma-iso',
): DeskProbePlacement => ({
  role,
  targetLabel: role === 'red' ? 'U9.2' : 'U9.1',
  targetHole: { board, hole: role === 'red' ? 'f4' : 'f3' },
  probeHole: { board, hole },
  adjusted: true,
  reason: 'target hole is filled by a pin/lead; probe an exposed hole on the same strip',
});

const both = (): DeskProbePlacement[] => [placement('red', 'h4'), placement('black', 'h3')];

describe('bench multimeter automation plan', () => {
  it('wires voltage/frequency probes in parallel and powers the circuit on', () => {
    for (const mode of ['dcv', 'acv', 'hz'] as const) {
      const plan = planBenchInstrument(mode, both(), 'm1');
      expect(plan.power).toBe('on');
      expect(plan.parallel).toBe(true);
      expect(plan.note).toBeNull();
      expect(plan.leads).toEqual([
        {
          role: 'red',
          jack: 'V',
          from: { board: 'm1', hole: 'V' },
          to: { board: 'perma-iso', hole: 'h4' },
          color: 'red',
        },
        {
          role: 'black',
          jack: 'COM',
          from: { board: 'm1', hole: 'COM' },
          to: { board: 'perma-iso', hole: 'h3' },
          color: 'black',
        },
      ]);
    }
  });

  it('wires resistance/diode/continuity probes in parallel and keeps the circuit unpowered', () => {
    for (const mode of ['ohm', 'diode', 'cont'] as const) {
      const plan = planBenchInstrument(mode, both(), 'm1');
      expect(plan.power).toBe('off');
      expect(plan.parallel).toBe(true);
      expect(plan.leads).toHaveLength(2);
      expect(plan.leads[0]).toMatchObject({ role: 'red', jack: 'V', color: 'red' });
      expect(plan.leads[1]).toMatchObject({ role: 'black', jack: 'COM', color: 'black' });
    }
  });

  it('does not auto-wire current modes (series insertion required) and leaves power unchanged', () => {
    for (const mode of ['ma', 'a'] as const) {
      const plan = planBenchInstrument(mode, both(), 'm1');
      expect(plan.power).toBe('unchanged');
      expect(plan.parallel).toBe(false);
      expect(plan.leads).toEqual([]);
      expect(plan.note).toMatch(/series/i);
    }
  });

  it('handles off and incomplete probe targets safely', () => {
    const off = planBenchInstrument('off', both(), 'm1');
    expect(off).toEqual({ mode: 'off', leads: [], power: 'unchanged', parallel: false, note: null });

    const one = planBenchInstrument('dcv', [placement('red', 'h4')], 'm1');
    expect(one.leads).toHaveLength(1);
    expect(one.leads[0]!.role).toBe('red');
    expect(one.power).toBe('unchanged');
    expect(one.note).toMatch(/both red and black/i);

    const none = planBenchInstrument('cont', [], 'm1');
    expect(none.leads).toEqual([]);
    expect(none.power).toBe('unchanged');
    expect(none.note).toMatch(/no physical probe holes/i);
  });

  it('maps modes to the correct power policy', () => {
    expect(meterModePowerAction('dcv')).toBe('on');
    expect(meterModePowerAction('acv')).toBe('on');
    expect(meterModePowerAction('hz')).toBe('on');
    expect(meterModePowerAction('ohm')).toBe('off');
    expect(meterModePowerAction('diode')).toBe('off');
    expect(meterModePowerAction('cont')).toBe('off');
    expect(meterModePowerAction('ma')).toBe('unchanged');
    expect(meterModePowerAction('a')).toBe('unchanged');
    expect(meterModePowerAction('off')).toBe('unchanged');
  });
});

describe('transient bench leads', () => {
  it('strips benchAuto wires from exported/saved documents and keeps user wires', () => {
    const doc: CircuitDoc = {
      version: 1,
      boards: [],
      parts: [],
      nextId: 10,
      wires: [
        { id: 'w1', a: { board: 'b1', hole: 'a1' }, b: { board: 'b1', hole: 'a2' }, color: 'blue' },
        { id: 'w2', a: { board: 'm1', hole: 'V' }, b: { board: 'b1', hole: 'a3' }, color: 'red', benchAuto: true },
      ],
    };
    const stored = withoutBenchLeads(doc);
    expect(stored.wires.map((w: WireDoc) => w.id)).toEqual(['w1']);
    // Input document still has the live lead for simulation/drawing.
    expect(doc.wires).toHaveLength(2);
    expect(withoutBenchLeads({ ...doc, wires: [doc.wires[0]!] })).toBeTruthy();
  });
});
