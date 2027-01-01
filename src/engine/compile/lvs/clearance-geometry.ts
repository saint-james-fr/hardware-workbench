import type { MainHole } from '../board/layout.js';
import type { Row } from '../board/spec.js';
import type { FlexibleItem } from '../layout/types.js';

export type HorizontalBody = {
  ref: string;
  row: Row;
  colLo: number;
  colHi: number;
};

const HORIZONTAL_FLEX = new Set(['resistor-axial', 'led-5mm']);

export const horizontalBodies = (flexible: readonly FlexibleItem[]): HorizontalBody[] =>
  flexible.flatMap((item) => {
    if (!HORIZONTAL_FLEX.has(item.def.type)) return [];
    const [a, b] = item.at;
    if (a.kind !== 'main' || b.kind !== 'main' || a.row !== b.row) return [];
    return [
      {
        ref: item.ref,
        row: a.row,
        colLo: Math.min(a.col, b.col),
        colHi: Math.max(a.col, b.col),
      },
    ];
  });

export const bodyBlocksHole = (bodies: readonly HorizontalBody[], hole: MainHole): boolean =>
  bodies.some((body) => hole.row === body.row && hole.col > body.colLo && hole.col < body.colHi);
