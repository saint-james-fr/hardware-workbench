import type { BoardOptions } from '../board/layout.js';
import type { DeclaredNet, OffBoardPart } from '../layout/types.js';
import type { FlexiblePart, RigidPart } from '../layout/parts-types.js';
import type { Render } from '../layout/types.js';

/** The board every solver works on; the loader maps the document's main board onto it and back. */
export const SOLVE_BOARD_ID = 'b1';

export type NetlistRigid = { ref: string; def: RigidPart };
export type NetlistFlexible = { ref: string; def: FlexiblePart; render: Render };
export type NetlistOffBoard = OffBoardPart;

/**
 * Ce qu'on écrit dans le YAML : les pièces et les nets, sans géométrie. Le
 * placeur-routeur produit la réalisation (`Circuit`).
 */
export type Netlist = {
  name: string;
  source?: string;
  board: BoardOptions;
  rigid: readonly NetlistRigid[];
  flexible: readonly NetlistFlexible[];
  offBoard: readonly NetlistOffBoard[];
  nets: readonly DeclaredNet[];
  unconnected: readonly string[];
};
