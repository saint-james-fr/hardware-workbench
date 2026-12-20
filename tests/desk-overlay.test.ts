import { describe, expect, it } from 'vitest';
import type { CircuitDoc } from '../src/engine/circuit';
import { overlayDesk } from '../src/app/desk-overlay';

const base = (): CircuitDoc => ({
  version: 1,
  boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }],
  parts: [
    {
      id: 'R1',
      def: 'resistor',
      pins: [
        { board: 'b1', hole: 'a1' },
        { board: 'b1', hole: 'a5' },
      ],
      value: 1000,
    },
    {
      id: 'RV1',
      def: 'pot',
      pins: [
        { board: 'b1', hole: 'e10' },
        { board: 'b1', hole: 'e11' },
        { board: 'b1', hole: 'e12' },
      ],
    },
  ],
  wires: [{ id: 'w1', a: { board: 'b1', hole: 'b1' }, b: { board: 'b1', hole: 'b20' }, color: 'red' }],
  nextId: 2,
});

describe('overlayDesk', () => {
  it('carries wire colours/bends, knob states and notes onto a recompiled desk', () => {
    const old = base();
    old.wires[0]!.color = 'purple';
    old.wires[0]!.points = [{ x: 1, z: 2 }];
    old.parts[1]!.state = 700;
    old.notes = [{ id: 'n1', at: { board: 'b1', hole: 'j1' }, text: 'clock' }];
    const out = overlayDesk(base(), old, new Set(['R1', 'RV1']));
    expect(out.wires[0]!.color).toBe('purple');
    expect(out.wires[0]!.points).toEqual([{ x: 1, z: 2 }]);
    expect(out.parts.find((p) => p.id === 'RV1')!.state).toBe(700);
    expect(out.notes).toHaveLength(1);
  });

  it('keeps parts that only ever lived on the desk, drops parts the netlist edit removed', () => {
    const old = base();
    old.parts.push({
      id: 'p9',
      def: 'led-red',
      pins: [
        { board: 'b1', hole: 'h30' },
        { board: 'b1', hole: 'h31' },
      ],
    });
    const fresh = base();
    fresh.parts = fresh.parts.filter((p) => p.id !== 'RV1');
    const out = overlayDesk(fresh, old, new Set(['R1', 'RV1']));
    expect(out.parts.map((p) => p.id).sort()).toEqual(['R1', 'p9']);
  });

  it('keeps bench gear and the wires to it', () => {
    const old = base();
    old.supplies = [{ id: 's1', x: 100, z: 0, volts: 9, limit: 1 }];
    old.wires.push({ id: 'w7', a: { board: 's1', hole: '+' }, b: { board: 'b1', hole: 'c40' }, color: 'red' });
    const out = overlayDesk(base(), old, new Set(['R1', 'RV1']));
    expect(out.supplies).toHaveLength(1);
    expect(out.wires.some((w) => w.a.board === 's1')).toBe(true);
  });
});
