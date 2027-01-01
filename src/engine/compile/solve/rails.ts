import { boardProfile, formatHole, nodeId, type BoardOptions, type Hole, type RailHole } from '../board/layout.js';
import { boardHole, boardIdsInCircuit, endpointLabel } from '../layout/board-endpoint.js';
import { pinHole } from '../layout/parts-types.js';
import { isBoardHole, type Circuit, type DeclaredNet, type Endpoint } from '../layout/types.js';
import { extractNets } from '../lvs/extract.js';
import { SOLVE_BOARD_ID } from './netlist.js';

export const isGndFamily = (name: string): boolean => /^(GND|VSS|AGND|GND_ISO)/i.test(name);
export const isPowerFamily = (name: string): boolean => /^(VBUS|VCC|\+5V|VSYS|3V3|\+5V_ISO)/i.test(name);

/** Nets that are meant for the long rails. Never GND_ISO / +5V_ISO: strapping those would undo the isolation. */
export const mainRailPolarity = (netName: string): '+' | '-' | null => {
  if (/^(GND|VSS|AGND)$/i.test(netName)) return '-';
  if (/^(VBUS|VCC|\+5V|VSYS)$/i.test(netName)) return '+';
  return null;
};

const allRailHoles = (options: BoardOptions): RailHole[] =>
  (['top', 'bottom'] as const).flatMap((bank) =>
    (['+', '-'] as const).flatMap((polarity) =>
      Array.from({ length: boardProfile(options).railHoles }, (_, i): RailHole => ({
        kind: 'rail',
        bank,
        polarity,
        index: i + 1,
      })),
    ),
  );

/** A rail in use by something that is in no declared net: no net may join it. */
const UNKNOWN = '__unknown__';

/**
 * Which net each rail belongs to (by node id). One rail carries one net: with VCC and VSYS both declared,
 * only the larger one gets the + rails and the other is wired point to point. Rails that a pinned layout
 * already uses keep the net they carry there.
 */
export const railOwners = (
  nets: readonly DeclaredNet[],
  options: BoardOptions,
  pinned?: Circuit,
): ReadonlyMap<string, string> => {
  const largest = (fits: (name: string) => boolean): string | undefined =>
    nets.filter((n) => fits(n.name)).sort((a, b) => b.pins.length - a.pins.length)[0]?.name;
  const plus = largest((n) => mainRailPolarity(n) === '+') ?? largest(isPowerFamily);
  const minus = largest((n) => mainRailPolarity(n) === '-') ?? largest(isGndFamily);

  const owners = new Map<string, string>();
  for (const [node, net] of pinned === undefined ? [] : pinnedRailNets(nets, options, pinned)) owners.set(node, net);
  for (const hole of allRailHoles(options)) {
    const node = nodeId(hole, options);
    const net = hole.polarity === '+' ? plus : minus;
    if (net !== undefined && !owners.has(node)) owners.set(node, net);
  }
  return owners;
};

const pinnedRailNets = (nets: readonly DeclaredNet[], options: BoardOptions, pinned: Circuit): Map<string, string> => {
  const { netOfPin, netOfNode } = extractNets(pinned, options);
  const nameOf = new Map(
    nets.flatMap((net) =>
      net.pins.flatMap((pin) => {
        const id = netOfPin.get(pin);
        return id === undefined ? [] : [[id, net.name] as const];
      }),
    ),
  );
  const scoped = boardIdsInCircuit(pinned).size > 1;
  const found = new Map<string, string>();
  const see = (end: Endpoint): void => {
    if (!isBoardHole(end) || end.boardId !== SOLVE_BOARD_ID || end.hole.kind !== 'rail') return;
    const id = netOfNode.get(endpointLabel(end, scoped));
    found.set(nodeId(end.hole, options), (id === undefined ? undefined : nameOf.get(id)) ?? UNKNOWN);
  };
  for (const wire of pinned.wires) [wire.from, wire.to].forEach(see);
  for (const part of pinned.flexible) part.at.forEach((hole) => see(boardHole(part.boardId, hole)));
  return found;
};

/** The holes that something is already in, board by board. */
export type TakenHoles = ReadonlyMap<string, Set<string>>;

export const takenHoles = (circuit: Circuit): TakenHoles => {
  const taken = new Map<string, Set<string>>();
  const take = (boardId: string, hole: Hole): void => {
    const holes = taken.get(boardId) ?? new Set<string>();
    taken.set(boardId, holes.add(formatHole(hole)));
  };
  for (const part of circuit.rigid) {
    for (const pin of part.def.pins) {
      try {
        take(part.boardId, pinHole(part, pin.id));
      } catch {
        /* off the board: LVS reports it */
      }
    }
  }
  for (const part of circuit.flexible) part.at.forEach((hole) => take(part.boardId, hole));
  for (const wire of circuit.wires) {
    for (const end of [wire.from, wire.to]) if (isBoardHole(end)) take(end.boardId, end.hole);
  }
  return taken;
};
