import { formatHole } from '../board/layout.js';
import type { Hole } from '../board/layout.js';
import { compileHoleToBredbordName } from '../emit/holes.js';
import { parseHole } from '../intent/hole-ref.js';

export const HOLE_OFF_BOARD = 'off board';
export const HOLE_UNPLACED = 'unplaced';

export const displayHoleLabel = (label: string): string => {
  if (label === 'hors planche') return HOLE_OFF_BOARD;
  if (label === 'non posée') return HOLE_UNPLACED;
  if (label === HOLE_OFF_BOARD || label === HOLE_UNPLACED || label === '—') return label;
  if (/^\w+\.\w+$/.test(label)) return label;
  try {
    return compileHoleToBredbordName(parseHole(label));
  } catch {
    return label;
  }
};

export const isOffBoardLabel = (label: string): boolean =>
  label === HOLE_OFF_BOARD || label === 'hors planche';

export const isUnplacedLabel = (label: string): boolean =>
  label === HOLE_UNPLACED || label === 'non posée';

export const compileEndpointLabel = (endpoint: Hole | { kind: 'off-board'; ref: string }): string =>
  endpoint.kind === 'off-board' ? endpoint.ref : formatHole(endpoint);