import { PERF_COLS, PERF_ROWS, type Hole, type MainHole, type PerfHole } from "../board/layout.js";
import { PITCH, type Row } from "../board/spec.js";

/**
 * Une patte d'un boîtier rigide, repérée par un décalage en *créneaux* de grille
 * depuis l'ancre du composant : `dcol` en colonnes, `drow` en rangées (a→j).
 * Comme la séquence des rangées porte déjà la ravine, `drow: 1` depuis `e` vaut
 * exactement 7,62 mm — l'entraxe d'un DIP — sans aucun calcul à la main.
 */
export type FootprintPin = {
  id: string;
  name?: string;
  dcol: number;
  drow: number;
};

/** Boîtier à pattes solidaires : DIP, Pico, barrette. Une ancre suffit à tout poser. */
export type RigidPart = {
  kind: "rigid";
  type: string;
  label?: string;
  pins: FootprintPin[];
  /** Entraxe attendu entre les deux rangées de pattes, en mm. Vérifié à la pose. */
  rowSpanMm: number;
  body: { width: number; depth: number; height: number; color: number };
};

/**
 * Composant à deux pattes qu'on plie : résistance axiale, condensateur, LED.
 * Ses extrémités se posent dans deux trous quelconques, le corps suit.
 */
export type FlexiblePart = {
  kind: "flexible";
  type: string;
  label?: string;
  leads: readonly [string, string];
  /**
   * Écartement praticable, en mm. Le minimum compte autant que le maximum :
   * un corps de 6,3 mm plus ses deux coudes ne rentre pas dans 5 mm, il faut
   * alors monter la pièce debout.
   */
  minSpanMm: number;
  maxSpanMm: number;
};

export type PartDef = RigidPart | FlexiblePart;

export type RigidAnchor = MainHole | PerfHole;

export type RigidPlacement = {
  ref: string;
  def: RigidPart;
  boardId: string;
  anchor: RigidAnchor;
  /** Declared static GPIO levels carried from the netlist (`sim.pins`). */
  simPins?: Record<string, 0 | 1>;
};

export type FlexiblePlacement = {
  ref: string;
  def: FlexiblePart;
  boardId: string;
  at: readonly [Hole, Hole];
};

export type Placement = RigidPlacement | FlexiblePlacement;

export const ROW_SEQUENCE: readonly Row[] = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"];

export const offsetRow = (row: Row, drow: number): Row => {
  const index = ROW_SEQUENCE.indexOf(row) + drow;
  const next = ROW_SEQUENCE[index];
  if (next === undefined) throw new RangeError(`Rangée ${row}${drow >= 0 ? "+" : ""}${drow} hors planche`);
  return next;
};

export const pinHole = (placement: RigidPlacement, pinId: string): RigidAnchor => {
  const pin = placement.def.pins.find((p) => p.id === pinId);
  if (pin === undefined) throw new Error(`${placement.ref} n'a pas de patte « ${pinId} »`);
  if (placement.anchor.kind === "perf") {
    const col = placement.anchor.col + pin.dcol;
    // On a uniform 2.54 mm perfboard, a 2-row DIP/Pico's opposite row sits at exact pitch span.
    const rowDelta =
      pin.drow === 0
        ? 0
        : placement.def.rowSpanMm > 0
          ? Math.sign(pin.drow) * Math.round(placement.def.rowSpanMm / PITCH)
          : pin.drow;
    const row = placement.anchor.row + rowDelta;
    if (col < 1 || col > PERF_COLS || row < 1 || row > PERF_ROWS) {
      throw new RangeError(`Trou perf (${col}, ${row}) hors de 1..${PERF_COLS} × 1..${PERF_ROWS}`);
    }
    return { kind: "perf", col, row };
  }
  return {
    kind: "main",
    col: placement.anchor.col + pin.dcol,
    row: offsetRow(placement.anchor.row, pin.drow),
  };
};
