import { formatHole, isUpperRow, type MainHole } from "../board/layout.js";
import { ROWS, type Row } from "../board/spec.js";

const rowOrder = (half: "u" | "l"): Row[] => {
  const pool = ROWS.filter((row) => isUpperRow(row) === (half === "u"));
  return half === "u" ? pool : [...pool].reverse();
};

/**
 * Où poser le connecteur Dupont : même demi-colonne que la patte (même nœud
 * électrique), sur un trou libre de la bande — en priorité le bord `a`/`j`.
 */
export const dupontLanding = (
  pin: MainHole,
  taken: ReadonlySet<string> = new Set(),
  columns = 63,
): MainHole => {
  const half = isUpperRow(pin.row) ? "u" : "l";
  const pinKey = formatHole(pin);

  for (let delta = 0; delta <= 3; delta++) {
    for (const col of [pin.col - delta, pin.col + delta]) {
      if (col < 1 || col > columns) continue;
      for (const row of rowOrder(half)) {
        const hole: MainHole = { kind: "main", col, row };
        const key = formatHole(hole);
        if (key === pinKey) continue;
        if (taken.has(key)) continue;
        return hole;
      }
    }
  }

  return pin;
};