import { holePosition, isUpperRow, type MainHole } from '../board/layout.js';
import { PITCH, ROWS, type Row } from '../board/spec.js';

/** Même colonne, rangées voisines : électriquement une demi-colonne, géométrie Dupont ≠ patte pliée. */
export const isDupontAgainstFlexLead = (dupont: MainHole, flex: MainHole): boolean =>
  dupont.col === flex.col &&
  isUpperRow(dupont.row) === isUpperRow(flex.row) &&
  Math.abs(ROWS.indexOf(dupont.row) - ROWS.indexOf(flex.row)) === 1;

/**
 * Où déplacer le fil : la rangée la plus éloignée de la patte **dans la même
 * demi-colonne**. Changer de colonne le mettrait sur un autre nœud.
 */
export const roomiestRowNear = (flex: MainHole): Row => {
  const half = ROWS.filter((row) => isUpperRow(row) === isUpperRow(flex.row));
  const distance = (row: Row) => Math.abs(ROWS.indexOf(row) - ROWS.indexOf(flex.row));
  return half.reduce((best, row) => (distance(row) > distance(best) ? row : best));
};

/** Décale le boîtier noir du Dupont pour ne pas mordre la patte sur la rangée voisine. */
export const dupontHousingOffsetZ = (dupont: MainHole, flex: MainHole): number => {
  if (!isDupontAgainstFlexLead(dupont, flex)) return 0;
  const dupontZ = holePosition(dupont).z;
  const flexZ = holePosition(flex).z;
  const away = Math.sign(dupontZ - flexZ);
  return away * PITCH * 0.22;
};
