import { isUpperRow, type MainHole } from "../board/layout.js";
import { COLUMNS, ROWS, type Row } from "../board/spec.js";
import type { FlexibleItem } from "../layout/types.js";

export type HorizontalBody = {
  ref: string;
  row: Row;
  colLo: number;
  colHi: number;
};

const HORIZONTAL_FLEX = new Set(["resistor-axial", "led-5mm"]);

export const horizontalBodies = (flexible: readonly FlexibleItem[]): HorizontalBody[] =>
  flexible.flatMap((item) => {
    if (!HORIZONTAL_FLEX.has(item.def.type)) return [];
    const [a, b] = item.at;
    if (a.kind !== "main" || b.kind !== "main" || a.row !== b.row) return [];
    return [
      {
        ref: item.ref,
        row: a.row,
        colLo: Math.min(a.col, b.col),
        colHi: Math.max(a.col, b.col),
      },
    ];
  });

export const flexMainLeads = (flexible: readonly FlexibleItem[]): MainHole[] =>
  flexible.flatMap((item) =>
    item.at
      .map((hole) => (hole.kind === "main" ? hole : null))
      .filter((hole): hole is MainHole => hole !== null),
  );

export const wireBlocksBodyOnRow = (
  wires: readonly MainHole[],
  row: Row,
  colLo: number,
  colHi: number,
): boolean => wires.some((h) => h.row === row && h.col > colLo && h.col < colHi);

export const bodyBlocksHole = (bodies: readonly HorizontalBody[], hole: MainHole): boolean =>
  bodies.some(
    (body) =>
      hole.row === body.row && hole.col > body.colLo && hole.col < body.colHi,
  );

export const pickRowClearOfBodies = (
  col: number,
  upper: boolean,
  bodies: readonly HorizontalBody[],
  prefer: Row,
): Row | null => {
  const pool = ROWS.filter((row) => isUpperRow(row) === upper);
  const free = pool.filter((row) => !bodyBlocksHole(bodies, { kind: "main", col, row }));
  if (free.length === 0) return null;
  const origin = ROWS.indexOf(prefer);
  free.sort(
    (a, b) => Math.abs(ROWS.indexOf(a) - origin) - Math.abs(ROWS.indexOf(b) - origin),
  );
  return free[0]!;
};

export const pickBodyRow = (
  colLo: number,
  colHi: number,
  originalRow: Row,
  wires: readonly MainHole[],
): Row | null => {
  const upper = isUpperRow(originalRow);
  const pool = ROWS.filter((row) => isUpperRow(row) === upper);
  const free = pool.filter((row) => !wireBlocksBodyOnRow(wires, row, colLo, colHi));
  if (free.length === 0) return null;
  const origin = ROWS.indexOf(originalRow);
  free.sort(
    (a, b) => Math.abs(ROWS.indexOf(a) - origin) - Math.abs(ROWS.indexOf(b) - origin),
  );
  return free[0]!;
};

export const moveMain = (hole: MainHole, row: Row): MainHole => ({ kind: "main", col: hole.col, row });

export const anchorInBounds = (col: number, columns: number = COLUMNS): boolean =>
  col >= 1 && col <= columns;