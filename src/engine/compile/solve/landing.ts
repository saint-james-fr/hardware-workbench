import { formatHole, isUpperRow, type MainHole } from '../board/layout.js';
import { ROWS, type Row } from '../board/spec.js';

const rowOrder = (half: 'u' | 'l'): Row[] => {
  const pool = ROWS.filter((row) => isUpperRow(row) === (half === 'u'));
  return half === 'u' ? pool : [...pool].reverse();
};

/**
 * Où poser le connecteur Dupont : même demi-colonne que la patte (même nœud
 * électrique), sur un trou libre de la bande — en priorité le bord `a`/`j`.
 */
export const dupontLanding = (pin: MainHole, taken: ReadonlySet<string> = new Set(), columns = 63): MainHole => {
  const half = isUpperRow(pin.row) ? 'u' : 'l';
  const pinKey = formatHole(pin);

  // A Dupont landing must stay in the same half-column: neighbouring columns are
  // different electrical nodes, so drifting there would short two nets.
  if (pin.col >= 1 && pin.col <= columns) {
    for (const row of rowOrder(half)) {
      const hole: MainHole = { kind: 'main', col: pin.col, row };
      const key = formatHole(hole);
      if (key === pinKey) continue;
      if (taken.has(key)) continue;
      return hole;
    }
  }

  return pin;
};
