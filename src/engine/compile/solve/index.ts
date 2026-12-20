import { resolveClearance } from '../lvs/resolve-clearance.js';
import { nodeId, type Hole } from '../board/layout.js';
import type { RigidPlacement } from '../layout/parts-types.js';
import {
  isBoardHole,
  type Circuit,
  type FlexibleItem,
  type OffBoardPart,
  type WirePlacement,
} from '../layout/types.js';
import type { Netlist } from './netlist.js';
import { placeFlexibleParts } from './place-flex.js';
import { placeRigidParts } from './place-rigid.js';
import { routeWires } from './route.js';

/** The board every solver works on; a reconciled layout maps its main board onto it. */
export const SOLVE_BOARD_ID = 'b1';

export class SolveError extends Error {
  override name = 'SolveError';
}

/**
 * Netlist → montage physique. v1 : heuristiques + étoile de routage ; le score
 * multi-critères (longueur, croisements, blocs fonctionnels) viendra ensuite.
 */
export const solveNetlist = (netlist: Netlist): Circuit => {
  const rigid = placeRigidParts(netlist);
  const flexible = placeFlexibleParts(netlist, rigid);
  const base: Circuit = {
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid,
    flexible,
    offBoard: [...netlist.offBoard],
    wires: [],
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  };

  const wires = routeWires(base, netlist.board);
  const { circuit, fixes } = resolveClearance({ ...base, wires });
  return fixes.length === 0 ? circuit : { ...circuit, autoFixes: fixes };
};

/** What a pinned (hand-edited) layout already has on the desk. Board ids are solve ids (`b1`). */
export type FixedLayout = {
  rigid: readonly RigidPlacement[];
  flexible: readonly FlexibleItem[];
  wires: readonly WirePlacement[];
  /** Off-board parts with the positions the layout gives them (others come from the netlist). */
  offBoard?: readonly OffBoardPart[];
};

/**
 * Netlist + a pinned layout → montage: what's already placed and wired stays exactly where it
 * is; parts missing from the layout are placed around it and nets it doesn't join yet are routed.
 * This is how an agent's netlist edit lands on a breadboard a human has arranged by hand.
 */
export const solveIncremental = (netlist: Netlist, fixed: FixedLayout): Circuit => {
  const blocked = new Set<string>();
  const wireHoles: Hole[] = [];
  for (const f of fixed.flexible) {
    if (f.boardId !== SOLVE_BOARD_ID) continue;
    for (const hole of f.at) if (hole.kind !== 'rail') blocked.add(nodeId(hole, netlist.board));
  }
  for (const w of fixed.wires) {
    for (const end of [w.from, w.to]) {
      if (!isBoardHole(end) || end.boardId !== SOLVE_BOARD_ID) continue;
      wireHoles.push(end.hole);
      if (end.hole.kind !== 'rail') blocked.add(nodeId(end.hole, netlist.board));
    }
  }
  const rigid = placeRigidParts(netlist, fixed.rigid, blocked);
  const flexible = placeFlexibleParts(netlist, rigid, fixed.flexible, wireHoles);
  const placedRefs = new Set([...fixed.rigid.map((p) => p.ref), ...fixed.flexible.map((f) => f.ref)]);
  const newRefs = new Set(
    [...rigid.map((p) => p.ref), ...flexible.map((f) => f.ref)].filter((ref) => !placedRefs.has(ref)),
  );
  const offPos = new Map((fixed.offBoard ?? []).map((o) => [o.ref, o]));
  const offBoard = netlist.offBoard.map((o) => offPos.get(o.ref) ?? o);
  const base: Circuit = {
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid,
    flexible,
    offBoard,
    wires: [],
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  };
  const wires = routeWires(base, netlist.board, fixed.wires, newRefs);
  const { circuit, fixes } = resolveClearance({ ...base, wires });
  return fixes.length === 0 ? circuit : { ...circuit, autoFixes: fixes };
};
