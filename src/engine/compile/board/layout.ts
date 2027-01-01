import { BB830_PROFILE, compileProfileOf, type CompileBoardProfile } from './profile.js';
import { boardSpec, type BoardType } from '../../breadboard.js';
import { ROWS, UPPER_ROWS, type Row } from './spec.js';

export type Bank = 'top' | 'bottom';
export type Polarity = '+' | '-';

export type MainHole = { kind: 'main'; col: number; row: Row };
export type RailHole = { kind: 'rail'; bank: Bank; polarity: Polarity; index: number };
/** Uniform 2.54 mm perfboard hole: col 1..26 (A..Z), row 1..18 (1 at top/-z, 18 at bottom/+z). */
export type PerfHole = { kind: 'perf'; col: number; row: number };
export type Hole = MainHole | RailHole | PerfHole;

export const PERF_COL_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const PERF_COLS = 26;
export const PERF_ROWS = 18;

export const perfColLetter = (col: number): string => {
  const ch = PERF_COL_LETTERS[col - 1];
  if (ch === undefined) throw new RangeError(`Perfboard column ${col} is outside 1..${PERF_COLS}`);
  return ch;
};

export const perfColFromLetter = (letter: string): number => {
  const idx = PERF_COL_LETTERS.indexOf(letter);
  if (idx < 0) throw new RangeError(`Unknown perfboard column "${letter}"`);
  return idx + 1;
};

/**
 * Identité électrique d'un trou. Deux trous qui partagent le même nœud sont
 * reliés par le clip métallique interne : c'est la seule chose que l'extracteur
 * a le droit de savoir du montage.
 */
export type NodeId = string;

export const isUpperRow = (row: Row): boolean => (UPPER_ROWS as readonly string[]).includes(row);

/** `30f` (compile YAML) → `f30` (bredbord saved hole name); `perf-az18` stays `A1`..`Z18`. */
export const compileHoleToBredbordName = (hole: Hole): string => {
  if (hole.kind === 'perf') return `${perfColLetter(hole.col)}${hole.row}`;
  if (hole.kind === 'main') return `${hole.row}${hole.col}`;
  return `${hole.bank === 'top' ? 'T' : 'B'}${hole.polarity}${hole.index}`;
};

/** Where the desk has this hole, in mm from the middle of the board. */
export const holePosition = (hole: Hole, options: BoardOptions = {}): { x: number; z: number } => {
  const { kind } = boardProfile(options);
  const found = boardSpec(kind).hole(compileHoleToBredbordName(hole));
  if (found === undefined) throw new RangeError(`There is no hole ${formatHole(hole)} on a ${kind} board`);
  return { x: found.x, z: found.z };
};

/**
 * Les rails d'une planche pleine taille sont souvent coupés en leur milieu : les
 * deux moitiés ne sont alors pas reliées. Piège de debug classique, donc le
 * modèle le porte explicitement plutôt que de le supposer.
 */
export type BoardOptions = {
  splitRails?: boolean;
  /** The board the solver works on. */
  profile?: CompileBoardProfile;
  /** Every board of the desk by id: with this given, a hole on any other board does not exist. */
  boards?: ReadonlyMap<string, BoardType>;
};

export const boardProfile = (options: BoardOptions = {}): CompileBoardProfile => options.profile ?? BB830_PROFILE;

/** The same options as they are for one board of the desk. */
export const optionsForBoard = (options: BoardOptions, boardId: string): BoardOptions => {
  const type = options.boards?.get(boardId);
  if (type === undefined) return options;
  return {
    splitRails: options.splitRails === true || boardSpec(type).splitRails,
    profile: compileProfileOf(type) ?? boardProfile(options),
  };
};

export const holeExists = (boardId: string, hole: Hole, options: BoardOptions): boolean => {
  const type = options.boards === undefined ? boardProfile(options).kind : options.boards.get(boardId);
  if (type === undefined || (hole.kind === 'perf' && (hole.col < 1 || hole.col > PERF_COLS))) return false;
  return boardSpec(type).hole(compileHoleToBredbordName(hole)) !== undefined;
};

export const nodeId = (hole: Hole, options: BoardOptions = {}): NodeId => {
  if (hole.kind === 'perf') {
    return `perf:${hole.col}r${hole.row}`;
  }
  if (hole.kind === 'main') {
    return `${hole.col}${isUpperRow(hole.row) ? 'u' : 'l'}`;
  }
  const { railHoles } = boardProfile(options);
  const segment = options.splitRails === true ? (hole.index <= railHoles / 2 ? 'L' : 'R') : '';
  return `rail:${hole.bank}${hole.polarity}${segment}`;
};

export const mainHolesOfNode = (col: number, half: 'u' | 'l'): MainHole[] =>
  (half === 'u' ? UPPER_ROWS : ROWS.slice(5)).map((row) => ({ kind: 'main', col, row }) as MainHole);

export const allMainHoles = function* (columns: number): Generator<MainHole> {
  for (let col = 1; col <= columns; col++) {
    for (const row of ROWS) yield { kind: 'main', col, row };
  }
};

/** The rail hole nearest to a column, among those that are free; the nearest one when none is. */
export const railNear = (
  bank: Bank,
  polarity: Polarity,
  col: number,
  options: BoardOptions = {},
  isTaken: (hole: RailHole) => boolean = () => false,
): RailHole => {
  const { columns, railHoles } = boardProfile(options);
  const { x } = holePosition({ kind: 'main', col: Math.min(col, columns), row: 'a' }, options);
  const holes = Array.from({ length: railHoles }, (_, i): RailHole => ({ kind: 'rail', bank, polarity, index: i + 1 }));
  const away = (hole: RailHole): number => Math.abs(holePosition(hole, options).x - x);
  holes.sort((a, b) => away(a) - away(b));
  return holes.find((hole) => !isTaken(hole)) ?? holes[0]!;
};

export const formatHole = (hole: Hole): string =>
  hole.kind === 'perf'
    ? `${perfColLetter(hole.col)}${hole.row}`
    : hole.kind === 'main'
      ? `${hole.col}${hole.row}`
      : `${hole.bank}${hole.polarity}${hole.index}`;
