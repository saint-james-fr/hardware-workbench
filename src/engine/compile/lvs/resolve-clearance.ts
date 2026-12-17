import { formatHole, isUpperRow } from "../board/layout.js";
import { isDupontAgainstFlexLead, roomiestRowNear } from "../geometry/dupont-clearance.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import {
  anchorInBounds,
  bodyBlocksHole,
  flexMainLeads,
  horizontalBodies,
  moveMain,
  pickBodyRow,
  pickRowClearOfBodies,
  wireBlocksBodyOnRow,
  type HorizontalBody,
} from "./clearance-geometry.js";
import { boardHole, mainFrom } from "../layout/board-endpoint.js";
import { checkPlacement } from "./placement.js";
import { isBoardHole, type Circuit, type Endpoint, type FlexibleItem, type WirePlacement } from "../layout/types.js";
import type { Hole, MainHole } from "../board/layout.js";
import { ROWS, type Row } from "../board/spec.js";

const MAX_PASSES = 12;

const asMain = (endpoint: Endpoint): MainHole | null => mainFrom(endpoint);

const label = (endpoint: Endpoint): string =>
  isBoardHole(endpoint) ? formatHole(endpoint.hole) : endpoint.ref;

const mainHole = (hole: Hole): MainHole | null => (hole.kind === "main" ? hole : null);

const wireMainHolesByBoard = (circuit: Circuit): Map<string, MainHole[]> => {
  const byBoard = new Map<string, MainHole[]>();
  const add = (end: Endpoint) => {
    if (!isBoardHole(end)) return;
    const m = asMain(end);
    if (m === null) return;
    const list = byBoard.get(end.boardId) ?? [];
    list.push(m);
    byBoard.set(end.boardId, list);
  };
  for (const wire of circuit.wires) {
    add(wire.from);
    add(wire.to);
  }
  return byBoard;
};

const canPlaceRigid = (placement: RigidPlacement): boolean => {
  try {
    return placement.def.pins.every((pin) => {
      const hole = pinHole(placement, pin.id);
      return anchorInBounds(hole.col);
    });
  } catch {
    return false;
  }
};

const pinColumnsOf = (placement: RigidPlacement): Set<number> =>
  new Set(placement.def.pins.map((pin) => pinHole(placement, pin.id).col));

const shiftRigid = (circuit: Circuit, ref: string, dcol: number): Circuit | null => {
  const current = circuit.rigid.find((p) => p.ref === ref);
  if (current === undefined || current.anchor.kind !== "main") return null;

  const nextAnchor: MainHole = {
    kind: "main",
    col: current.anchor.col + dcol,
    row: current.anchor.row,
  };
  if (!anchorInBounds(nextAnchor.col)) return null;

  const nextPlacement: RigidPlacement = { ...current, anchor: nextAnchor };
  if (!canPlaceRigid(nextPlacement)) return null;

  const oldCols = pinColumnsOf(current);
  const remap = (endpoint: Endpoint): Endpoint => {
    const main = asMain(endpoint);
    if (
      main === null ||
      !isBoardHole(endpoint) ||
      endpoint.boardId !== current.boardId ||
      !oldCols.has(main.col)
    ) {
      return endpoint;
    }
    const col = main.col + dcol;
    if (!anchorInBounds(col)) return endpoint;
    return boardHole(endpoint.boardId, { kind: "main", col, row: main.row });
  };

  return {
    ...circuit,
    rigid: circuit.rigid.map((p) => (p.ref === ref ? nextPlacement : p)),
    wires: circuit.wires.map((wire) => ({
      ...wire,
      from: remap(wire.from),
      to: remap(wire.to),
    })),
  };
};

/** Holes strictly between a rigid package's two pin rows (e.g. d–g under Pico c–h) are covered by its body. */
const rigidCoveredHoles = (p: RigidPlacement): MainHole[] => {
  const holes: MainHole[] = [];
  if (p.anchor.kind !== "main") return holes;
  const pinHoles: MainHole[] = [];
  for (const pin of p.def.pins) {
    try {
      const h = pinHole(p, pin.id);
      if (h.kind === "main") pinHoles.push(h);
    } catch {
      /* out of bounds */
    }
  }
  if (pinHoles.length === 0) return holes;
  const colMin = Math.min(...pinHoles.map((h) => h.col));
  const colMax = Math.max(...pinHoles.map((h) => h.col));
  const rowIndices = pinHoles.map((h) => ROWS.indexOf(h.row));
  const rowMin = Math.min(...rowIndices);
  const rowMax = Math.max(...rowIndices);
  for (let col = colMin; col <= colMax; col++) {
    for (let r = rowMin + 1; r < rowMax; r++) {
      holes.push({ kind: "main", col, row: ROWS[r]! });
    }
  }
  // 9×9 mm square potentiometer body covers ±1 row and ±1 col around its center pin.
  if (p.def.type === "potentiometer") {
    const centerCol = p.anchor.col + 1;
    const centerRowIdx = ROWS.indexOf(p.anchor.row);
    for (let col = Math.max(1, centerCol - 1); col <= centerCol + 1; col++) {
      for (let r = Math.max(0, centerRowIdx - 1); r <= Math.min(ROWS.length - 1, centerRowIdx + 1); r++) {
        const h: MainHole = { kind: "main", col, row: ROWS[r]! };
        if (!pinHoles.some((ph) => ph.col === h.col && ph.row === h.row)) {
          holes.push(h);
        }
      }
    }
  }
  return holes;
};

const fixWiresUnderBodies = (
  circuit: Circuit,
  bodiesByBoard: ReadonlyMap<string, readonly HorizontalBody[]>,
  fixes: string[],
): WirePlacement[] => {
  const blockedByBoard = new Map<string, Set<string>>();
  for (const p of circuit.rigid) {
    const set = blockedByBoard.get(p.boardId) ?? new Set<string>();
    for (const pin of p.def.pins) {
      try {
        set.add(formatHole(pinHole(p, pin.id)));
      } catch {
        /* out of bounds */
      }
    }
    for (const h of rigidCoveredHoles(p)) set.add(formatHole(h));
    blockedByBoard.set(p.boardId, set);
  }
  return circuit.wires.map((wire) => {
    let from = wire.from;
    let to = wire.to;
    for (const end of [from, to] as Endpoint[]) {
      if (!isBoardHole(end)) continue;
      const bodies = bodiesByBoard.get(end.boardId);
      const main = asMain(end);
      if (bodies === undefined || main === null || !bodyBlocksHole(bodies, main)) continue;
      const row = pickRowClearOfBodies(main.col, isUpperRow(main.row), bodies, main.row);
      if (row === null || row === main.row) continue;
      const moved = moveMain(main, row);
      if (blockedByBoard.get(end.boardId)?.has(formatHole(moved))) continue;
      fixes.push(`fil : ${formatHole(main)} → ${formatHole(moved)} (sous le corps couché)`);
      const nextEnd = boardHole(end.boardId, moved);
      if (end === from) from = nextEnd;
      else to = nextEnd;
    }
    return from === wire.from && to === wire.to ? wire : { ...wire, from, to };
  });
};

const fixHorizontalBodies = (
  flexible: readonly FlexibleItem[],
  wiresByBoard: ReadonlyMap<string, readonly MainHole[]>,
  fixes: string[],
): FlexibleItem[] =>
  flexible.map((item) => {
    if (item.def.type !== "resistor-axial" && item.def.type !== "led-5mm") return item;
    const wires = wiresByBoard.get(item.boardId) ?? [];
    const [a, b] = item.at;
    const ma = mainHole(a);
    const mb = mainHole(b);
    if (ma === null || mb === null || ma.row !== mb.row) return item;
    const colLo = Math.min(ma.col, mb.col);
    const colHi = Math.max(ma.col, mb.col);
    if (!wireBlocksBodyOnRow(wires, ma.row, colLo, colHi)) return item;

    const row = pickBodyRow(colLo, colHi, ma.row, wires);
    if (row === null || row === ma.row) return item;

    fixes.push(
      `${item.ref} : corps au-dessus de fils sur ${ma.row} → rangée ${row} (${colLo}${row}–${colHi}${row})`,
    );
    return { ...item, at: [moveMain(ma, row), moveMain(mb, row)] };
  });

const nudgeDupontOffLeads = (
  hole: MainHole,
  leads: readonly MainHole[],
  occupied: ReadonlySet<string>,
): MainHole => {
  for (const lead of leads) {
    if (isDupontAgainstFlexLead(hole, lead)) {
      const candidates: Row[] = isUpperRow(lead.row)
        ? [roomiestRowNear(lead), "a", "b", "c", "d", "e"]
        : [roomiestRowNear(lead), "j", "i", "h", "g", "f"];
      for (const row of candidates) {
        const next: MainHole = { kind: "main", col: lead.col, row };
        if (occupied.has(formatHole(next))) continue;
        if (leads.some((l) => isDupontAgainstFlexLead(next, l))) continue;
        return next;
      }
      return hole;
    }
  }
  return hole;
};

const fixDupontCrowding = (
  circuit: Circuit,
  leadsByBoard: ReadonlyMap<string, readonly MainHole[]>,
  fixes: string[],
): WirePlacement[] => {
  const occupiedByBoard = new Map<string, Set<string>>();
  const claim = (boardId: string, hole: Hole) => {
    if (hole.kind !== "main") return;
    const set = occupiedByBoard.get(boardId) ?? new Set<string>();
    set.add(formatHole(hole));
    occupiedByBoard.set(boardId, set);
  };
  for (const p of circuit.rigid) {
    for (const pin of p.def.pins) {
      try {
        claim(p.boardId, pinHole(p, pin.id));
      } catch {
        /* out of bounds */
      }
    }
    for (const h of rigidCoveredHoles(p)) claim(p.boardId, h);
  }
  for (const f of circuit.flexible) {
    for (const h of f.at) claim(f.boardId, h);
  }
  for (const w of circuit.wires) {
    if (isBoardHole(w.from)) claim(w.from.boardId, w.from.hole);
    if (isBoardHole(w.to)) claim(w.to.boardId, w.to.hole);
  }

  return circuit.wires.map((wire) => {
    const map = (endpoint: Endpoint): Endpoint => {
      const main = asMain(endpoint);
      if (main === null || !isBoardHole(endpoint)) return endpoint;
      const leads = leadsByBoard.get(endpoint.boardId) ?? [];
      const occupied = occupiedByBoard.get(endpoint.boardId) ?? new Set<string>();
      const next = nudgeDupontOffLeads(main, leads, occupied);
      if (formatHole(next) !== formatHole(main)) {
        occupied.delete(formatHole(main));
        occupied.add(formatHole(next));
      }
      return boardHole(endpoint.boardId, next);
    };
    const from = map(wire.from);
    const to = map(wire.to);
    for (const [before, after] of [
      [wire.from, from],
      [wire.to, to],
    ] as const) {
      if (label(before) !== label(after)) {
        fixes.push(`fil : connecteur ${label(before)} → ${label(after)} (dégagement patte)`);
      }
    }
    return from === wire.from && to === wire.to ? wire : { ...wire, from, to };
  });
};

const trouOccupeCount = (circuit: Circuit): number =>
  checkPlacement(circuit).filter((f) => f.code === "trou-occupé").length;

const fixRigidOverlap = (circuit: Circuit, fixes: string[]): Circuit => {
  if (trouOccupeCount(circuit) === 0) return circuit;

  for (const rigid of circuit.rigid) {
    const before = trouOccupeCount(circuit);
    for (const delta of [1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
      const shifted = shiftRigid(circuit, rigid.ref, delta);
      if (shifted === null) continue;
      const after = trouOccupeCount(shifted);
      if (after < before && checkPlacement(shifted).every((f) => f.code !== "ravine" && f.code !== "entraxe")) {
        fixes.push(
          `${rigid.ref} : ancre colonne ${rigid.anchor.col} → ${rigid.anchor.col + delta} (trou occupé)`,
        );
        return shifted;
      }
    }
  }
  return circuit;
};

const resolveOnce = (circuit: Circuit, fixes: string[]): Circuit => {
  const boardIds = new Set(circuit.flexible.map((f) => f.boardId));
  const bodiesByBoard = new Map<string, HorizontalBody[]>();
  for (const boardId of boardIds) {
    bodiesByBoard.set(
      boardId,
      horizontalBodies(circuit.flexible.filter((f) => f.boardId === boardId)),
    );
  }

  let next: Circuit = {
    ...circuit,
    wires: fixWiresUnderBodies(circuit, bodiesByBoard, fixes),
  };

  const wires2 = wireMainHolesByBoard(next);
  const flexible = fixHorizontalBodies(next.flexible, wires2, fixes);
  next = { ...next, flexible };

  const leadsByBoard = new Map<string, MainHole[]>();
  for (const boardId of new Set(next.flexible.map((f) => f.boardId))) {
    leadsByBoard.set(
      boardId,
      flexMainLeads(next.flexible.filter((f) => f.boardId === boardId)),
    );
  }
  next = { ...next, wires: fixDupontCrowding(next, leadsByBoard, fixes) };

  return fixRigidOverlap(next, fixes);
};

/**
 * Écarte composants souples, route les Dupont sur la demi-colonne, glisse les
 * boîtiers si un trou est pris deux fois. Colonnes = nœuds électriques du modèle.
 */
export const resolveClearance = (
  circuit: Circuit,
): { circuit: Circuit; fixes: readonly string[] } => {
  const fixes: string[] = [];
  let current = circuit;

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const before = fixes.length;
    current = resolveOnce(current, fixes);
    if (fixes.length === before) break;
  }

  return fixes.length === 0 ? { circuit, fixes } : { circuit: current, fixes };
};