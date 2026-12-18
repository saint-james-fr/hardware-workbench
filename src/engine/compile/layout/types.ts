import type { Hole } from "../board/layout.js";
import type { FlexiblePlacement, RigidPlacement } from "../layout/parts-types.js";
import type { WireRole } from "./wire-roles.js";

/** Une borne qui ne vit pas sur la planche : cosse de jack, pince, sonde. */
export type OffBoardTerminal = { kind: "off-board"; ref: string };

/** Trous d'une planche précise (desk multi-board). */
export type BoardHole = { kind: "board-hole"; boardId: string; hole: Hole };

export type Endpoint = BoardHole | OffBoardTerminal;

export type WirePlacement = {
  from: Endpoint;
  to: Endpoint;
  role: WireRole;
  /** Underside solder bridge / tinned trace on a pad-per-hole perfboard (not a top-side jumper in the hole). */
  solder?: boolean;
};

export type Render =
  | { kind: "resistor"; ohms: number }
  | { kind: "cap"; value: string }
  | { kind: "led"; color: number }
  | { kind: "diode" };

export type FlexibleItem = FlexiblePlacement & { render: Render };

/** Pièce posée à côté de la planche, reliée par des fils volants. */
export type OffBoardPart = {
  ref: string;
  type: string;
  at: { x: number; y: number; z: number };
  terminals: readonly string[];
};

/** Un net tel que tu l'as écrit : un nom, et les pattes qu'il doit relier. */
export type DeclaredNet = { name: string; pins: readonly string[] };

/**
 * Tout le montage en une donnée. `nets` est l'intention, le reste est la
 * réalisation physique ; la vérification confronte les deux.
 */
export type Circuit = {
  readonly name: string;
  readonly source?: string;
  readonly rigid: readonly RigidPlacement[];
  readonly flexible: readonly FlexibleItem[];
  readonly offBoard: readonly OffBoardPart[];
  readonly wires: readonly WirePlacement[];
  readonly nets: readonly DeclaredNet[];
  readonly unconnected: readonly string[];
  /** Ajustements géométriques appliqués à la lecture du YAML (encombrement 3D). */
  readonly autoFixes?: readonly string[];
  /** What reconciling a desk-pinned layout with an edited netlist changed (placed, dropped). */
  readonly reconciled?: readonly string[];
};

export const isBoardHole = (endpoint: Endpoint): endpoint is BoardHole =>
  endpoint.kind === "board-hole";

/** @deprecated Préférer {@link isBoardHole} et {@link holeFrom}. */
export const isHole = (endpoint: Endpoint): endpoint is BoardHole => isBoardHole(endpoint);
