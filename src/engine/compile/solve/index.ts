import { resolveClearance } from "../lvs/resolve-clearance.js";
import type { Circuit } from "../layout/types.js";
import type { Netlist } from "./netlist.js";
import { placeFlexibleParts } from "./place-flex.js";
import { placeRigidParts } from "./place-rigid.js";
import { routeWires } from "./route.js";

export class SolveError extends Error {
  override name = "SolveError";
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