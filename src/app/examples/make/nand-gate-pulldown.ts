// Makes "NAND gate (pull-down)": 74LS00, active-high buttons (pull-down + press to VCC), routed wires.
// Regenerate JSON: MAKE_NAND_PULLDOWN=1 npx vitest run tests/examples.test.ts -t nand-pulldown

import { boardSpec, RAIL_GRID_ROW, type RailName } from '../../../engine/breadboard';
import { LaneRouter } from '../../../engine/autoroute';
import { holeKey, type CircuitDoc, type HoleRef, type PartDoc, type WireColor } from '../../../engine/circuit';
import { dipPinHoles, PARTS, type DipDef } from '../../../engine/parts';
import { coveredHoles } from '../../../view/covered';

const spec = boardSpec('bb830');
const BOARD = 'b1';
/** Column (0-based) of the 74LS00's pin 1. */
const CHIP_COL = 23;
const IN_A = 14;
const IN_B = 18;
const LED_COL = 39;

const hole = (name: string): HoleRef => ({ board: BOARD, hole: name });
const at = (row: string, col: number): HoleRef => hole(`${row}${col + 1}`);

function strip(ref: HoleRef): HoleRef[] {
  const row = ref.hole[0];
  const col = ref.hole.slice(1);
  return (row <= 'e' ? 'abcde' : 'fghij').split('').map((r) => hole(r + col));
}

function pinRef(def: string, pin: number): HoleRef {
  const p = dipPinHoles(PARTS[def] as DipDef, CHIP_COL, false)[pin - 1];
  return at(p.row, p.col);
}

const railHoles = (name: RailName): HoleRef[] =>
  spec.holes.filter((h) => h.rail === name).map((h) => hole(h.name));

interface Need {
  from: HoleRef[];
  to: HoleRef[];
  color: WireColor;
}

export function nandGatePulldownDoc(cross = 8): CircuitDoc {
  const doc: CircuitDoc = {
    version: 1,
    name: 'Example: NAND gate (pull-down inputs)',
    boards: [{ id: BOARD, type: 'bb830', x: 0, z: 0 }],
    wires: [],
    parts: [],
    nextId: 1,
  };
  const id = (p: string): string => `${p}${doc.nextId++}`;
  const taken = new Set<string>();

  const part = (def: string, pins: HoleRef[], extra: Partial<PartDoc> = {}): void => {
    doc.parts.push({ id: id('p'), def, pins, ...extra });
  };

  /** Ground/VCC rail hole in the same column as a terminal (standing resistor into the rail). */
  const railAt = (name: RailName, col: number): HoleRef => {
    const h = spec.holeAt(col, RAIL_GRID_ROW[name]);
    if (!h) throw new Error(`No ${name} hole at column ${col + 1}`);
    const key = `${BOARD}:${h.name}`;
    if (taken.has(key)) throw new Error(`${h.name} already used`);
    taken.add(key);
    return hole(h.name);
  };

  part('power', [hole('T+1'), hole('T-1'), hole('B+1'), hole('B-1')], { state: 0 });
  part(
    '74LS00',
    dipPinHoles(PARTS['74LS00'] as DipDef, CHIP_COL, false).map((p) => at(p.row, p.col)),
  );
  part('led-red', [at('j', LED_COL), at('j', LED_COL + 1)]);
  // Cathode j41 / i41 same strip → 220 Ω straight into bottom − rail (not top + at col 41).
  part('resistor', [at('i', LED_COL + 1), railAt('B-', LED_COL + 1)], { value: 220 });

  // Pull-downs on a–e (e15 shares the net with f15 via the button). Input wires on f–j (h15 → pin 1).
  part('resistor', [at('a', IN_A), railAt('T-', IN_A)], { value: 10_000 });
  part('button', [at('e', IN_A), at('e', IN_A + 2), at('f', IN_A), at('f', IN_A + 2)]);
  part('resistor', [at('a', IN_B), railAt('T-', IN_B)], { value: 10_000 });
  part('button', [at('e', IN_B), at('e', IN_B + 2), at('f', IN_B), at('f', IN_B + 2)]);

  const under = coveredHoles(doc);
  const used = new Set(doc.parts.flatMap((p) => p.pins.map(holeKey)));
  const free = (refs: HoleRef[]): HoleRef[] => refs.filter((r) => !under.has(holeKey(r)) && !used.has(holeKey(r)));
  const needs: Need[] = [];
  const join = (a: HoleRef | HoleRef[], b: HoleRef | HoleRef[], color: WireColor): void => {
    const from = free(Array.isArray(a) ? a : strip(a));
    const to = free(Array.isArray(b) ? b : strip(b));
    if (!from.length || !to.length) throw new Error(`No free hole for wire`);
    needs.push({ from, to, color });
  };

  join(railHoles('T+').slice(0, 5), railHoles('B+').slice(0, 5), 'red');
  join(railHoles('T-').slice(0, 5), railHoles('B-').slice(0, 5), 'black');

  join(pinRef('74LS00', 14), railHoles('T+'), 'red');
  join(pinRef('74LS00', 7), railHoles('T-'), 'black');
  join(pinRef('74LS00', 3), at('h', LED_COL), 'blue');

  join(at('f', IN_A + 2), railHoles('T+'), 'red');
  join(at('h', IN_A), pinRef('74LS00', 1), 'green');
  join(at('f', IN_B + 2), railHoles('T+'), 'red');
  join(at('h', IN_B), pinRef('74LS00', 2), 'yellow');

  const router = new LaneRouter(doc, { cross });
  for (const p of doc.parts) {
    if (PARTS[p.def]?.kind !== 'dip') continue;
    const xs = p.pins.map((r) => position(doc, r).x);
    const zs = p.pins.map((r) => position(doc, r).z);
    router.avoid(Math.min(...xs) - 1.2, Math.max(...xs) + 1.2, Math.min(...zs) - 0.6, Math.max(...zs) + 0.6);
  }

  const reach = (n: Need): number => {
    let best = Infinity;
    for (const a of n.from)
      for (const b of n.to) {
        const p = position(doc, a);
        const q = position(doc, b);
        best = Math.min(best, Math.abs(p.x - q.x) + Math.abs(p.z - q.z));
      }
    return best;
  };
  const order = needs.map((n) => ({ n, reach: reach(n) })).sort((p, q) => q.reach - p.reach);
  for (const { n } of order)
    if (!router.lay(n.from, n.to))
      throw new Error(`No route for ${n.color} ${holeKey(n.from[0])} → ${holeKey(n.to[0])}`);
  router.relieve(20);
  router.wires.forEach((laid, k) =>
    doc.wires.push({
      id: id('w'),
      a: laid.a,
      b: laid.b,
      color: order[k].n.color,
      ...(laid.points.length ? { points: laid.points } : {}),
    }),
  );
  return doc;
}

function position(doc: CircuitDoc, r: HoleRef): { x: number; z: number } {
  const board = doc.boards.find((b) => b.id === r.board)!;
  const h = spec.hole(r.hole)!;
  return { x: board.x + h.x, z: board.z + h.z };
}