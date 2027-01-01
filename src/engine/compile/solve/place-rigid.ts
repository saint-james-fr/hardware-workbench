import { boardProfile, holeExists, nodeId, type BoardOptions, type MainHole } from '../board/layout.js';
import type { Row } from '../board/spec.js';
import { pinHole, type RigidPlacement } from '../layout/parts-types.js';
import { SOLVE_BOARD_ID, type Netlist } from './netlist.js';
import { Occupancy } from './occupancy.js';

const fail = (message: string): never => {
  throw new Error(message);
};

const overlaps = (a: RigidPlacement, b: RigidPlacement, board: BoardOptions): boolean => {
  if (a.boardId !== b.boardId) return false;
  const stripA = new Set(a.def.pins.map((pin) => nodeId(pinHole(a, pin.id), board)));
  const holeA = new Set(
    a.def.pins.map((pin) => {
      const h = pinHole(a, pin.id);
      return `${h.col}${h.row}`;
    }),
  );
  return b.def.pins.some((pin) => {
    const h = pinHole(b, pin.id);
    return holeA.has(`${h.col}${h.row}`) || stripA.has(nodeId(h, board));
  });
};

/** Every pin in a hole of the board, and no two rows of pins on the same strips (a DIP all in one half). */
const fitsBoard = (placement: RigidPlacement, board: BoardOptions): boolean => {
  try {
    const holes = placement.def.pins.map((pin) => pinHole(placement, pin.id));
    if (!holes.every((hole) => holeExists(placement.boardId, hole, board))) return false;
    return new Set(holes.map((hole) => nodeId(hole, board))).size === holes.length;
  } catch {
    return false;
  }
};

/** Essaie une ancre ; retourne null si le boîtier déborde ou mord un voisin. */
const tryAnchor = (
  item: Netlist['rigid'][number],
  anchor: MainHole,
  placed: readonly RigidPlacement[],
  board: BoardOptions,
  blockedNodes: ReadonlySet<string>,
): RigidPlacement | null => {
  const candidate: RigidPlacement = {
    ref: item.ref,
    def: item.def,
    boardId: SOLVE_BOARD_ID,
    anchor,
  };
  if (!fitsBoard(candidate, board)) return null;
  if (placed.some((other) => overlaps(candidate, other, board))) return null;
  if (
    blockedNodes.size > 0 &&
    candidate.def.pins.some((pin) => blockedNodes.has(nodeId(pinHole(candidate, pin.id), board)))
  )
    return null;
  return candidate;
};

const scanAnchor = (
  item: Netlist['rigid'][number],
  placed: readonly RigidPlacement[],
  rows: readonly Row[],
  colFrom: number,
  colTo: number,
  board: BoardOptions,
  blockedNodes: ReadonlySet<string>,
): RigidPlacement =>
  (() => {
    for (let col = colFrom; col <= colTo; col++) {
      for (const row of rows) {
        const hit = tryAnchor(item, { kind: 'main', col, row }, placed, board, blockedNodes);
        if (hit !== null) return hit;
      }
    }
    return fail(`auto-placement: no room for ${item.ref} (columns ${colFrom} to ${colTo})`);
  })();

/**
 * Ordre et fenêtres de recherche : MCU à gauche, logique au centre, marge à
 * droite pour la LED et les fils vers le jack.
 */
export const placeRigidParts = (
  netlist: Netlist,
  /** Parts already on the board (a pinned desk layout): kept as they are, new parts go around them. */
  fixed: readonly RigidPlacement[] = [],
  /** Strips (solve board node ids) a new part must not touch: fixed flexible leads and wire ends. */
  blockedNodes: ReadonlySet<string> = new Set(),
): RigidPlacement[] => {
  const placed: RigidPlacement[] = [...fixed];
  const fixedRefs = new Set(fixed.map((p) => p.ref));
  const order = netlist.rigid
    .filter((r) => !fixedRefs.has(r.ref))
    .sort((a, b) => {
      const rank = (type: string): number => {
        if (type === 'pico-h') return 0;
        if (type === 'b0505s') return 1;
        if (type === 'dip') return 2;
        if (type === 'tlp-optocoupler') return 3;
        return 4;
      };
      const byRank = rank(a.def.type) - rank(b.def.type);
      return byRank !== 0 ? byRank : a.ref.localeCompare(b.ref);
    });

  const maxRigidCol = (parts: readonly RigidPlacement[]): number =>
    parts.length === 0 ? 0 : Math.max(...parts.flatMap((p) => p.def.pins.map((pin) => pinHole(p, pin.id).col)));

  const { columns } = boardProfile(netlist.board);
  const narrow = columns <= 30;

  const hasPico = netlist.rigid.some((r) => r.def.type === 'pico-h');

  const placementWindow = (item: Netlist['rigid'][number]): { rows: readonly Row[]; from: number; to: number } => {
    if (item.def.type === 'pico-h') {
      return { rows: ['h'], from: narrow ? 1 : 2, to: narrow ? 1 : 14 };
    }
    if (item.def.type === 'b0505s') {
      // SIP-4 sits in one row on the MCU (bottom) half; isolation is inside the package.
      return { rows: ['f'], from: narrow ? 1 : 2, to: columns - 4 };
    }
    if (item.def.type === 'tlp-optocoupler') {
      // Ancre en f : drow −1 → rangée e (autre demi-colonne électrique).
      if (narrow && hasPico) return { rows: ['f'], from: 8, to: 18 };
      return { rows: ['f'], from: narrow ? 22 : 24, to: columns - 1 };
    }
    if (item.def.type === 'potentiometer') {
      return { rows: ['j', 'i'], from: narrow ? 18 : 22, to: columns - 3 };
    }
    if (item.def.type === 'nmos-2n7000') {
      return { rows: ['f', 'g'], from: 1, to: columns - 3 };
    }
    const dipFrom = narrow
      ? hasPico
        ? 21
        : 1
      : hasPico
        ? Math.max(22, maxRigidCol(placed) + 4)
        : Math.max(1, maxRigidCol(placed) + 2);
    const dipTo = narrow && hasPico ? columns - 2 : columns - 1;
    return { rows: ['f', 'e'], from: dipFrom, to: dipTo };
  };

  for (const item of order) {
    const win = placementWindow(item);
    // An incremental solve may find the usual window full: fall back to the whole board.
    let placement: RigidPlacement;
    try {
      placement = scanAnchor(item, placed, win.rows, win.from, win.to, netlist.board, blockedNodes);
    } catch (error) {
      if (fixed.length === 0) throw error;
      placement = scanAnchor(item, placed, ['f', 'e', 'g', 'd'], 1, columns, netlist.board, blockedNodes);
    }
    const occ = new Occupancy();
    for (const p of placed.filter((q) => q.boardId === SOLVE_BOARD_ID)) occ.claimRigid(p);
    occ.claimRigid(placement);
    placed.push(placement);
  }
  return placed;
};
