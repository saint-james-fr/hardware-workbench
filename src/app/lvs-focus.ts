// Where an LVS finding is on the desk: the wires, pins and holes to light for it.

import type { CircuitDoc, HoleRef, Id } from '../engine/circuit';
import { holeKey } from '../engine/circuit';
import { compileHoleToRef } from '../engine/compile/emit/holes';
import { isBoardHole, type Endpoint } from '../engine/compile/layout/types';
import { findPartByRef, resolveProbePoint } from '../embed/resolve';
import type { LvsFinding } from '../shared/lvs';

export type LvsFocus = {
  wireIds: Id[];
  /** The pins the finding is about. */
  pins: { id: Id; pin: number }[];
  /** The holes on the other side: what those pins should reach, or should not touch. */
  holes: HoleRef[];
  /** What the camera has to show: the pins and the first wire, the one to look at. */
  frame: HoleRef[];
};

const endRef = (end: Endpoint): HoleRef => {
  if (isBoardHole(end)) return compileHoleToRef(end.hole, end.boardId);
  const dot = end.ref.lastIndexOf('.');
  return { board: end.ref.slice(0, dot), hole: end.ref.slice(dot + 1) };
};

/** `A1.14` → that leg on the desk; null when the part or the pin isn't there. */
const pinOf = (doc: CircuitDoc, key: string): { id: Id; pin: number; hole: HoleRef } | null => {
  const dot = key.lastIndexOf('.');
  if (dot <= 0) return null;
  const found = resolveProbePoint(doc, { ref: key.slice(0, dot), pin: key.slice(dot + 1) });
  if (!found.ok || found.target.partId === undefined || found.target.pinIndex === undefined) return null;
  return { id: found.target.partId, pin: found.target.pinIndex, hole: found.target.hole };
};

const present = <T>(items: readonly (T | null)[]): T[] => items.filter((item): item is T => item !== null);

/** Null when nothing of it is on the desk (a part that was never placed, a check that did not run). */
export const lvsFocus = (doc: CircuitDoc, finding: LvsFinding): LvsFocus | null => {
  const { place, ref } = finding;
  let pins = present((place?.pins ?? [ref]).map((key) => pinOf(doc, key)));
  if (!place && pins.length === 0) {
    // A finding about a whole part: all its legs.
    const part = findPartByRef(doc, ref);
    pins = part ? part.pins.map((hole, pin) => ({ id: part.id, pin, hole })) : [];
  }
  const others = present((place?.others ?? []).map((key) => pinOf(doc, key))).map((p) => p.hole);
  const ends = (place?.wires ?? []).map((w) => ({ a: holeKey(endRef(w.from)), b: holeKey(endRef(w.to)) }));
  const wires = ends.flatMap((e) => {
    const wire = doc.wires.find((w) => {
      const [a, b] = [holeKey(w.a), holeKey(w.b)];
      return (e.a === a && e.b === b) || (e.a === b && e.b === a);
    });
    return wire ? [wire] : [];
  });
  if (pins.length === 0 && wires.length === 0) return null;
  return {
    wireIds: wires.map((w) => w.id),
    pins: pins.map(({ id, pin }) => ({ id, pin })),
    holes: others,
    frame: [...pins.map((p) => p.hole), ...wires.slice(0, 1).flatMap((w) => [w.a, w.b])],
  };
};
