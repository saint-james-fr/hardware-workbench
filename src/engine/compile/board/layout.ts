import {
  BB830_PROFILE,
  type CompileBoardProfile,
} from "./profile.js";
import {
  COLUMNS,
  PITCH,
  RAIL_GROUP_GAP,
  RAIL_GROUP_SIZE,
  RAIL_HOLES,
  RAIL_PAIR_SPACING,
  RAIL_TO_MAIN,
  RAVINE_SPAN,
  ROWS,
  UPPER_ROWS,
  type Row,
} from "./spec.js";

export type Point3 = { x: number; y: number; z: number };

export type Bank = "top" | "bottom";
export type Polarity = "+" | "-";

export type MainHole = { kind: "main"; col: number; row: Row };
export type RailHole = { kind: "rail"; bank: Bank; polarity: Polarity; index: number };
/** Uniform 2.54 mm perfboard hole: col 1..26 (A..Z), row 1..18 (1 at top/-z, 18 at bottom/+z). */
export type PerfHole = { kind: "perf"; col: number; row: number };
export type Hole = MainHole | RailHole | PerfHole;

export const PERF_COL_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const PERF_COLS = 26;
export const PERF_ROWS = 18;

export const perfColLetter = (col: number): string => {
  const ch = PERF_COL_LETTERS[col - 1];
  if (ch === undefined) throw new RangeError(`Colonne perf ${col} hors de 1..${PERF_COLS}`);
  return ch;
};

export const perfColFromLetter = (letter: string): number => {
  const idx = PERF_COL_LETTERS.indexOf(letter);
  if (idx < 0) throw new RangeError(`Colonne perf inconnue : « ${letter} »`);
  return idx + 1;
};

/** Purely geometric halves around rows 9–10 (no electrical strip: every perf pad is isolated). */
export const isPerfUpperRow = (row: number): boolean => row >= 1 && row <= 8;
export const isPerfLowerRow = (row: number): boolean => row >= 11 && row <= 18;

/**
 * Identité électrique d'un trou. Deux trous qui partagent le même nœud sont
 * reliés par le clip métallique interne : c'est la seule chose que l'extracteur
 * a le droit de savoir du montage.
 */
export type NodeId = string;

/** Demi-largeur de la zone principale, de l'axe central au centre de la rangée `a`. */
const MAIN_HALF_SPAN = (ROWS.length / 2 - 1) * PITCH + RAVINE_SPAN / 2;

const RAIL_INNER_Z = MAIN_HALF_SPAN + RAIL_TO_MAIN;
const RAIL_OUTER_Z = RAIL_INNER_Z + RAIL_PAIR_SPACING;

const railSpan = (railHoles: number): number => {
  const railGroups = railHoles / RAIL_GROUP_SIZE;
  const railGroupPitch = (RAIL_GROUP_SIZE - 1) * PITCH + RAIL_GROUP_GAP;
  return (railGroups - 1) * railGroupPitch + (RAIL_GROUP_SIZE - 1) * PITCH;
};

const RAIL_GROUP_PITCH = (RAIL_GROUP_SIZE - 1) * PITCH + RAIL_GROUP_GAP;
const RAIL_SPAN_BB830 = railSpan(RAIL_HOLES);

export const isUpperRow = (row: Row): boolean =>
  (UPPER_ROWS as readonly string[]).includes(row);

export const rowZ = (row: Row): number => {
  const i = ROWS.indexOf(row);
  if (i < 0) throw new Error(`Rangée inconnue : ${row}`);
  return i < 5 ? MAIN_HALF_SPAN - i * PITCH : -MAIN_HALF_SPAN + (ROWS.length - 1 - i) * PITCH;
};

export const colX = (col: number, columns: number = COLUMNS): number => {
  if (!Number.isInteger(col) || col < 1 || col > columns) {
    throw new RangeError(`Colonne ${col} hors de 1..${columns}`);
  }
  return (col - 1 - (columns - 1) / 2) * PITCH;
};

export const railHoleX = (index: number, railHoles: number = RAIL_HOLES): number => {
  if (!Number.isInteger(index) || index < 1 || index > railHoles) {
    throw new RangeError(`Trou de rail ${index} hors de 1..${railHoles}`);
  }
  const span = railSpan(railHoles);
  const group = Math.floor((index - 1) / RAIL_GROUP_SIZE);
  const within = (index - 1) % RAIL_GROUP_SIZE;
  return -span / 2 + group * RAIL_GROUP_PITCH + within * PITCH;
};

export const railZ = (bank: Bank, polarity: Polarity): number => {
  const magnitude = polarity === "+" ? RAIL_OUTER_Z : RAIL_INNER_Z;
  return bank === "top" ? magnitude : -magnitude;
};

export const holePosition = (hole: Hole, options: BoardOptions = {}): Point3 => {
  if (hole.kind === "perf") {
    return {
      x: (hole.col - 1 - (PERF_COLS - 1) / 2) * PITCH,
      y: 0,
      z: ((PERF_ROWS - 1) / 2 - (hole.row - 1)) * PITCH,
    };
  }
  const profile = boardProfile(options);
  return hole.kind === "main"
    ? { x: colX(hole.col, profile.columns), y: 0, z: rowZ(hole.row) }
    : {
        x: railHoleX(hole.index, profile.railHoles),
        y: 0,
        z: railZ(hole.bank, hole.polarity),
      };
};

/**
 * Les rails d'une planche pleine taille sont souvent coupés en leur milieu : les
 * deux moitiés ne sont alors pas reliées. Piège de debug classique, donc le
 * modèle le porte explicitement plutôt que de le supposer.
 */
export type BoardOptions = { splitRails?: boolean; profile?: CompileBoardProfile };

export const boardProfile = (options: BoardOptions = {}): CompileBoardProfile =>
  options.profile ?? BB830_PROFILE;

export const nodeId = (hole: Hole, options: BoardOptions = {}): NodeId => {
  if (hole.kind === "perf") {
    return `perf:${hole.col}r${hole.row}`;
  }
  if (hole.kind === "main") {
    return `${hole.col}${isUpperRow(hole.row) ? "u" : "l"}`;
  }
  const { railHoles } = boardProfile(options);
  const segment =
    options.splitRails === true ? (hole.index <= railHoles / 2 ? "L" : "R") : "";
  return `rail:${hole.bank}${hole.polarity}${segment}`;
};

export const sameNode = (a: Hole, b: Hole, options: BoardOptions = {}): boolean =>
  nodeId(a, options) === nodeId(b, options);

export const mainHolesOfNode = (col: number, half: "u" | "l"): MainHole[] =>
  (half === "u" ? UPPER_ROWS : ROWS.slice(5))
    .map((row) => ({ kind: "main", col, row }) as MainHole);

export const allMainHoles = function* (): Generator<MainHole> {
  for (let col = 1; col <= COLUMNS; col++) {
    for (const row of ROWS) yield { kind: "main", col, row };
  }
};

export const allRailHoles = function* (): Generator<RailHole> {
  for (const bank of ["top", "bottom"] as const) {
    for (const polarity of ["+", "-"] as const) {
      for (let index = 1; index <= RAIL_HOLES; index++) {
        yield { kind: "rail", bank, polarity, index };
      }
    }
  }
};

/** Le trou de rail le plus proche d'une abscisse : on branche en face, pas au hasard. */
export const nearestRailHole = (
  bank: Bank,
  polarity: Polarity,
  x: number,
  options: BoardOptions = {},
): RailHole => {
  const { railHoles } = boardProfile(options);
  let best = 1;
  let bestDistance = Infinity;
  for (let index = 1; index <= railHoles; index++) {
    const distance = Math.abs(railHoleX(index, railHoles) - x);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = index;
    }
  }
  return { kind: "rail", bank, polarity, index: best };
};

export const railNear = (
  bank: Bank,
  polarity: Polarity,
  col: number,
  options: BoardOptions = {},
): RailHole => {
  const { columns } = boardProfile(options);
  return nearestRailHole(bank, polarity, colX(col, columns), options);
};

export const formatHole = (hole: Hole): string =>
  hole.kind === "perf"
    ? `${perfColLetter(hole.col)}${hole.row}`
    : hole.kind === "main"
      ? `${hole.col}${hole.row}`
      : `${hole.bank}${hole.polarity}${hole.index}`;

export const BOARD_GEOMETRY = {
  MAIN_HALF_SPAN,
  RAIL_INNER_Z,
  RAIL_OUTER_Z,
  RAIL_SPAN: RAIL_SPAN_BB830,
} as const;
