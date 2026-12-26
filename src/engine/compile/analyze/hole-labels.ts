import { compileHoleToBredbordName } from '../emit/holes.js';
import { parseHole } from '../intent/hole-ref.js';

export const HOLE_OFF_BOARD = 'off board';
export const HOLE_UNPLACED = 'unplaced';

/** `board>30f` (several boards) → its board and hole; `30f` has no board. */
export const splitHoleLabel = (label: string): { board: string | null; hole: string } => {
  const scoped = /^([a-z][a-z0-9-]*)>(.+)$/i.exec(label);
  return scoped ? { board: scoped[1]!, hole: scoped[2]! } : { board: null, hole: label };
};

/** As printed on the desk: `f30`, or `f30 (board)` when the circuit uses several boards. */
export const displayHoleLabel = (label: string): string => {
  if (label === 'hors planche') return HOLE_OFF_BOARD;
  if (label === 'non posée') return HOLE_UNPLACED;
  if (label === HOLE_OFF_BOARD || label === HOLE_UNPLACED || label === '—') return label;
  if (/^\w+\.\w+$/.test(label)) return label;
  const scoped = splitHoleLabel(label);
  if (scoped.board !== null) return `${displayHoleLabel(scoped.hole)} (${scoped.board})`;
  try {
    return compileHoleToBredbordName(parseHole(label));
  } catch {
    return label;
  }
};

export const isOffBoardLabel = (label: string): boolean => label === HOLE_OFF_BOARD || label === 'hors planche';

export const isUnplacedLabel = (label: string): boolean => label === HOLE_UNPLACED || label === 'non posée';
