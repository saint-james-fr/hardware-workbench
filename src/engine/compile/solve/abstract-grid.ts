import type { Circuit } from '../layout/types.js';
import { PERMA_FULL_PROFILE } from '../board/profile.js';
import type { NetlistDoc } from '../intent/parse-doc.js';
import { docToNetlist } from '../intent/parse-doc.js';
import { solveNetlist } from './index.js';

/**
 * Best-effort breadboard geometry for desk-skipped netlists (schematic preview / compileMeta).
 * Uses a wide perma-full grid; returns an empty layout when the part count still exceeds the grid.
 */
export const circuitForDeskSkipped = (doc: NetlistDoc): Circuit => {
  const netlist = docToNetlist(doc, true);
  const widened = { ...netlist, board: { ...netlist.board, profile: PERMA_FULL_PROFILE } };
  try {
    return solveNetlist(widened);
  } catch {
    return {
      name: netlist.name,
      ...(netlist.source === undefined ? {} : { source: netlist.source }),
      rigid: [],
      flexible: [],
      offBoard: [...netlist.offBoard],
      wires: [],
      nets: [...netlist.nets],
      unconnected: [...netlist.unconnected],
    };
  }
};
