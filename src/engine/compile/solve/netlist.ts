import type { BoardOptions } from "../board/layout.js";
import type { DeclaredNet, OffBoardPart } from "../layout/types.js";
import type { FlexiblePart, RigidPart } from "../layout/parts-types.js";
import type { Render } from "../layout/types.js";

export type NetlistRigid = { ref: string; def: RigidPart; simPins?: Record<string, 0 | 1> };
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