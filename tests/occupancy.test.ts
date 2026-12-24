import { describe, expect, it } from 'vitest';
import { type CircuitDoc, holeKey, occupancy } from '../src/engine/circuit';

// A jack's terminals are its own pins, not breadboard holes: a lead soldered to one must still be the
// lead in it, so moving that lead doesn't count its own terminal as taken.
describe('occupancy', () => {
  it('records a lead on a jack terminal as the lead, not the jack', () => {
    const doc: CircuitDoc = {
      version: 1,
      boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }],
      wires: [{ id: 'w1', a: { board: 'b1', hole: 'a1' }, b: { board: 'J1', hole: 'tip' }, color: 'red' }],
      parts: [
        {
          id: 'J1',
          def: 'jack-3.5mm',
          pins: [
            { board: 'J1', hole: 'tip' },
            { board: 'J1', hole: 'sleeve' },
          ],
          x: -53,
          z: -120,
        },
      ],
      nextId: 2,
    };
    const occ = occupancy(doc);
    expect(occ.get(holeKey({ board: 'J1', hole: 'tip' }))).toEqual({ kind: 'wire', id: 'w1', pin: 1 });
    expect(occ.has(holeKey({ board: 'J1', hole: 'sleeve' }))).toBe(false);
  });
});
