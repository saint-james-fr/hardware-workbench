import { describe, expect, it } from 'vitest';
import { boardSpec } from '../src/engine/breadboard';
import { createDoc, holeKey, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import type { ResolvedProbe } from '../src/embed/resolve';
import {
  PROBE_PLACEMENT_REASON,
  PROBE_PLACEMENT_REASON_OCCUPIED,
  findProbeableHole,
  resolveProbePlacement,
  type ProbePlacementContext,
} from '../src/embed/probe-target';

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });

const contextFor = (
  doc: CircuitDoc,
  coveredKeys: string[] = [],
  occupiedKeys: string[] = [],
): ProbePlacementContext => ({
  boards: doc.boards,
  covered: new Map(coveredKeys.map((key) => [key, 'p1'])),
  occupancy: new Map(occupiedKeys.map((key) => [key, { kind: 'wire', id: 'w1', pin: 0 }])),
});

const logical = (hole: HoleRef, label = `${hole.board}:${hole.hole}`): Pick<ResolvedProbe, 'hole' | 'label'> => ({
  hole,
  label,
});

const key = (hole: HoleRef): string => holeKey(hole);

describe('probe physical placement', () => {
  it('reroutes a covered board target to the nearest exposed, unoccupied hole on the same strip', () => {
    const doc = createDoc();
    const spec = boardSpec('bb830');
    const group = spec.hole('a10')!.group;
    expect(spec.groups[group]!.map((i) => spec.holes[i]!.name)).toEqual([
      'a10',
      'b10',
      'c10',
      'd10',
      'e10',
    ]);
    const result = findProbeableHole(h('a10'), contextFor(doc, [key(h('a10'))]));
    expect(result).toEqual({
      hole: h('b10'),
      adjusted: true,
      reason: PROBE_PLACEMENT_REASON,
    });
    expect(PROBE_PLACEMENT_REASON).toContain('under a component body');
    expect(PROBE_PLACEMENT_REASON).toContain('same strip');
  });

  it('leaves an already probeable (uncovered) target hole unchanged', () => {
    const doc = createDoc();
    // Occupied by another lead is not covered: the target itself is still the requested probe point.
    const result = findProbeableHole(h('a10'), contextFor(doc, [], [key(h('b10'))]));
    expect(result).toEqual({ hole: h('a10'), adjusted: false, reason: null });
  });

  it('reroutes an occupied pin/lead target to a free exposed hole on the same strip', () => {
    const doc = createDoc();
    // Target itself is filled by its own component pin; b10 is a free exposed hole on the strip.
    const result = findProbeableHole(h('a10'), contextFor(doc, [], [key(h('a10'))]));
    expect(result).toEqual({
      hole: h('b10'),
      adjusted: true,
      reason: PROBE_PLACEMENT_REASON_OCCUPIED,
    });
    // If b10 is under a body too, go to d10 (c10 is occupied by another lead).
    const result2 = findProbeableHole(
      h('a10'),
      contextFor(doc, [key(h('b10'))], [key(h('a10')), key(h('c10'))]),
    );
    expect(result2).toEqual({
      hole: h('d10'),
      adjusted: true,
      reason: PROBE_PLACEMENT_REASON_OCCUPIED,
    });
  });

  it('leaves off-board targets (jack, supply, meter, scope) unchanged', () => {
    const doc = createDoc();
    for (const hole of [h('tip', 'J2'), h('+', 's1'), h('COM', 'm1'), h('CH1', 'o1')]) {
      const ctx = contextFor(doc, [key(hole)]);
      expect(findProbeableHole(hole, ctx)).toEqual({ hole, adjusted: false, reason: null });
    }
  });

  it('leaves a covered target unchanged when no free exposed same-group hole exists', () => {
    const doc = createDoc();
    const covered = ['a10', 'b10', 'c10', 'd10', 'e10'].map((name) => key(h(name)));
    expect(findProbeableHole(h('a10'), contextFor(doc, covered))).toEqual({
      hole: h('a10'),
      adjusted: false,
      reason: null,
    });

    // A pad-per-hole perfboard has a unique group per pad, so a covered pad has no equivalent hole.
    const perf = createDoc();
    perf.boards = [{ id: 'b1', type: 'perf-az18', x: 0, z: 0 }];
    expect(findProbeableHole(h('A1'), contextFor(perf, [key(h('A1'))]))).toEqual({
      hole: h('A1'),
      adjusted: false,
      reason: null,
    });
  });

  it('avoids occupied holes when a closer free uncovered same-group hole exists', () => {
    const doc = createDoc();
    const ctx = contextFor(doc, [key(h('a10'))], [key(h('b10'))]);
    expect(findProbeableHole(h('a10'), ctx)).toEqual({
      hole: h('c10'),
      adjusted: true,
      reason: PROBE_PLACEMENT_REASON,
    });

    // If the next nearest is also covered, go to the next free exposed hole on the strip.
    const coveredAndOccupied = contextFor(doc, [key(h('a10')), key(h('c10'))], [key(h('b10'))]);
    expect(findProbeableHole(h('a10'), coveredAndOccupied).hole).toEqual(h('d10'));
  });

  it('leaves a covered target unchanged when every exposed same-group hole is occupied', () => {
    const doc = createDoc();
    const occupied = ['b10', 'c10', 'd10', 'e10'].map((name) => key(h(name)));
    expect(findProbeableHole(h('a10'), contextFor(doc, [key(h('a10'))], occupied))).toEqual({
      hole: h('a10'),
      adjusted: false,
      reason: null,
    });
  });

  it('breaks equal-distance ties deterministically by board hole order', () => {
    const doc = createDoc();
    // c10 is surrounded by b10 and d10 at equal distance; b10 comes first in the board spec.
    const result = findProbeableHole(h('c10'), contextFor(doc, [key(h('c10'))]));
    expect(result.hole).toEqual(h('b10'));
    expect(result.adjusted).toBe(true);
  });

  it('preserves logical target metadata in the bridge placement record', () => {
    const doc = createDoc();
    const placement = resolveProbePlacement(
      'red',
      logical(h('a10'), 'U9.2'),
      contextFor(doc, [key(h('a10'))], [key(h('b10'))]),
    );
    expect(placement).toEqual({
      role: 'red',
      targetLabel: 'U9.2',
      targetHole: { board: 'b1', hole: 'a10' },
      probeHole: { board: 'b1', hole: 'c10' },
      adjusted: true,
      reason: PROBE_PLACEMENT_REASON,
    });

    const black = resolveProbePlacement('black', logical(h('e10'), 'U9.1'), contextFor(doc));
    expect(black).toEqual({
      role: 'black',
      targetLabel: 'U9.1',
      targetHole: { board: 'b1', hole: 'e10' },
      probeHole: { board: 'b1', hole: 'e10' },
      adjusted: false,
      reason: null,
    });
  });
});
