import { formatHole, isUpperRow, type Hole, type MainHole } from '../board/layout.js';
import { ROWS, type Row } from '../board/spec.js';
import { isDupontAgainstFlexLead, roomiestRowNear } from '../geometry/dupont-clearance.js';
import { boardHole, mainFrom } from '../layout/board-endpoint.js';
import { pinHole, type RigidPlacement } from '../layout/parts-types.js';
import type { Circuit, Endpoint, FlexibleItem } from '../layout/types.js';
import { bodyBlocksHole, horizontalBodies } from '../lvs/clearance-geometry.js';
import { SOLVE_BOARD_ID } from './netlist.js';

const MAX_PASSES = 12;

/** How many leads and wire ends are in each hole, and holes a package covers. */
class Holes {
  readonly #count = new Map<string, number>();

  free = (hole: Hole): boolean => (this.#count.get(formatHole(hole)) ?? 0) === 0;

  add(hole: Hole, by = 1): void {
    const key = formatHole(hole);
    this.#count.set(key, (this.#count.get(key) ?? 0) + by);
  }

  move(from: Hole, to: Hole): void {
    this.add(from, -1);
    this.add(to);
  }
}

/** Holes strictly between a rigid package's two pin rows (e.g. d–g under Pico c–h) are covered by its body. */
const coveredHoles = (part: RigidPlacement): MainHole[] => {
  const pins = part.def.pins.map((pin) => pinHole(part, pin.id)).filter((hole) => hole.kind === 'main');
  if (part.anchor.kind !== 'main' || pins.length === 0) return [];
  const cols = pins.map((hole) => hole.col);
  const rows = pins.map((hole) => ROWS.indexOf(hole.row));
  const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const block = (from: number, to: number, top: number, bottom: number): MainHole[] =>
    range(from, to).flatMap((col) => ROWS.slice(top, bottom + 1).map((row) => ({ kind: 'main' as const, col, row })));
  const between = block(Math.min(...cols), Math.max(...cols), Math.min(...rows) + 1, Math.max(...rows) - 1);
  if (part.def.type !== 'potentiometer') return between;
  // 9×9 mm square potentiometer body covers ±1 row and ±1 col around its center pin.
  const row = ROWS.indexOf(part.anchor.row);
  const around = block(part.anchor.col, part.anchor.col + 2, Math.max(0, row - 1), row + 1);
  return [...between, ...around.filter((hole) => !pins.some((pin) => pin.col === hole.col && pin.row === hole.row))];
};

/** The other rows of the same half, nearest first. */
const rowsNear = (row: Row): Row[] =>
  ROWS.filter((r) => r !== row && isUpperRow(r) === isUpperRow(row)).sort(
    (a, b) => Math.abs(ROWS.indexOf(a) - ROWS.indexOf(row)) - Math.abs(ROWS.indexOf(b) - ROWS.indexOf(row)),
  );

const atRow = (hole: MainHole, row: Row): MainHole => ({ ...hole, row });

/** One pass over the layout; the same object back when there was nothing to move. */
const resolveOnce = (circuit: Circuit): Circuit => {
  const holes = new Holes();
  for (const part of circuit.rigid) {
    for (const pin of part.def.pins) holes.add(pinHole(part, pin.id));
    for (const hole of coveredHoles(part)) holes.add(hole);
  }
  for (const part of circuit.flexible) part.at.forEach((hole) => holes.add(hole));
  const wireEnds = (from: Circuit): MainHole[] =>
    from.wires.flatMap((w) => [w.from, w.to].flatMap((e) => mainFrom(e) ?? []));
  for (const hole of wireEnds(circuit)) holes.add(hole);

  let changed = false;
  const moveWires = (from: Circuit, place: (hole: MainHole) => MainHole | undefined): Circuit => {
    const end = (endpoint: Endpoint): Endpoint => {
      const hole = mainFrom(endpoint);
      const next = hole === null ? undefined : place(hole);
      if (hole === null || next === undefined) return endpoint;
      holes.move(hole, next);
      changed = true;
      return boardHole(SOLVE_BOARD_ID, next);
    };
    return { ...from, wires: from.wires.map((wire) => ({ ...wire, from: end(wire.from), to: end(wire.to) })) };
  };

  // A wire end under the body of a part that lies flat.
  const bodies = horizontalBodies(circuit.flexible);
  let next = moveWires(circuit, (hole) =>
    bodyBlocksHole(bodies, hole)
      ? rowsNear(hole.row)
          .map((row) => atRow(hole, row))
          .find((other) => holes.free(other) && !bodyBlocksHole(bodies, other))
      : undefined,
  );

  // A body that no wire could make room for moves itself.
  const ends = wireEnds(next);
  const clearOf = (item: FlexibleItem): FlexibleItem => {
    const [a, b] = item.at;
    const covers = (row: Row): boolean => {
      const body = horizontalBodies([{ ...item, at: [atRow(a as MainHole, row), atRow(b as MainHole, row)] }]);
      return ends.some((end) => bodyBlocksHole(body, end));
    };
    if (a.kind !== 'main' || b.kind !== 'main' || a.row !== b.row || !covers(a.row)) return item;
    const row = rowsNear(a.row).find((r) => holes.free(atRow(a, r)) && holes.free(atRow(b, r)) && !covers(r));
    if (row === undefined) return item;
    holes.move(a, atRow(a, row));
    holes.move(b, atRow(b, row));
    changed = true;
    return { ...item, at: [atRow(a, row), atRow(b, row)] };
  };
  next = { ...next, flexible: next.flexible.map(clearOf) };

  // A jumper's connector against the lead of a part in the neighbouring row.
  const leads = next.flexible.flatMap((item) => item.at.filter((hole) => hole.kind === 'main'));
  next = moveWires(next, (hole) => {
    const lead = leads.find((l) => isDupontAgainstFlexLead(hole, l));
    if (lead === undefined) return undefined;
    const rows = ROWS.filter((row) => isUpperRow(row) === isUpperRow(lead.row));
    return [roomiestRowNear(lead), ...(isUpperRow(lead.row) ? rows : rows.reverse())]
      .map((row) => atRow(lead, row))
      .find((other) => holes.free(other) && !leads.some((l) => isDupontAgainstFlexLead(other, l)));
  });
  return changed ? next : circuit;
};

/**
 * Écarte composants souples et route les Dupont sur la demi-colonne. Only rows change, never columns: a
 * column is an electrical node. For layouts the solver made; one a person wrote is read as it is.
 */
export const resolveClearance = (circuit: Circuit): Circuit => {
  let current = circuit;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const next = resolveOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
};
