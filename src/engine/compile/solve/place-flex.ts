import {
  boardProfile,
  formatHole,
  isUpperRow,
  mainHolesOfNode,
  nodeId,
  railNear,
  type BoardOptions,
  type Hole,
  type MainHole,
  type RailHole,
} from "../board/layout.js";
import type { Row } from "../board/spec.js";
import type { FlexibleItem } from "../layout/types.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import { parsePinRef } from "../intent/hole-ref.js";
import type { Netlist } from "./netlist.js";
import { netOfPin } from "./pin-index.js";
import { dupontLanding } from "./landing.js";
import { Occupancy, spanMm } from "./occupancy.js";

const fail = (message: string): never => {
  throw new Error(message);
};

const SOLVE_BOARD_ID = "b1";

const narrowStartCol = (fromCol: number, columns: number, wideDefault: number): number =>
  columns <= 30 ? Math.min(columns - 3, Math.max(fromCol + 2, 24)) : Math.max(fromCol + 34, wideDefault);

const isGndFamily = (name: string): boolean => /^(GND|VSS|AGND|GND_ISO)/i.test(name);
const isPowerFamily = (name: string): boolean =>
  /^(VBUS|VCC|\+5V|VSYS|3V3|\+5V_ISO)/i.test(name);

const isRailDecoupleCap = (netA: string, netB: string): boolean => {
  const gnd = (name: string): boolean => /^(GND|VSS|AGND)$/i.test(name);
  const vbus = (name: string): boolean => /^(VBUS|VCC|\+5V|VSYS)$/i.test(name);
  return (gnd(netA) && vbus(netB)) || (gnd(netB) && vbus(netA));
};

const rigidPinHoles = (
  rigid: readonly RigidPlacement[],
  pinRefs: readonly string[],
): MainHole[] =>
  pinRefs.flatMap((ref) => {
    const { part, pin } = parsePinRef(ref);
    const placement = rigid.find((p) => p.ref === part);
    if (placement === undefined) return [];
    try {
      const h = pinHole(placement, pin);
      return h.kind === "main" ? [h] : [];
    } catch {
      return [];
    }
  });

const stripNeighbors = (hole: MainHole): MainHole[] =>
  mainHolesOfNode(hole.col, isUpperRow(hole.row) ? "u" : "l");

const expandMainEndpoints = (
  holes: readonly Hole[],
  occ: Occupancy,
  columns: number,
): MainHole[] => {
  const out = new Map<string, MainHole>();
  const taken = occ.snapshot();
  const add = (hole: MainHole): void => {
    out.set(formatHole(hole), hole);
  };
  for (const hole of holes) {
    if (hole.kind !== "main") continue;
    add(hole);
    for (const neighbor of stripNeighbors(hole)) add(neighbor);
    add(dupontLanding(hole, taken, columns));
  }
  return [...out.values()];
};

const spanOk = (
  def: FlexibleItem["def"],
  a: Hole,
  b: Hole,
  board: BoardOptions,
): boolean => {
  if (a.kind !== "main" || b.kind !== "main") return true;
  if (nodeId(a, board) === nodeId(b, board)) return false;
  const span = spanMm(a, b, board);
  return span + 0.01 >= def.minSpanMm && span - 0.01 <= def.maxSpanMm;
};

const railCandidates = (
  polarity: "+" | "-",
  railHoles: number,
  bank: "top" | "bottom" = "bottom",
): RailHole[] => {
  const holes: RailHole[] = [];
  for (let index = 1; index <= railHoles; index++) {
    holes.push({ kind: "rail", bank, polarity, index });
  }
  return holes;
};

const placeCapAcrossRails = (
  netlist: Netlist,
  item: Netlist["flexible"][number],
  rigid: readonly RigidPlacement[],
  occ: Occupancy,
): FlexibleItem => {
  const vbusPins = netlist.nets.find((n) => isPowerFamily(n.name))?.pins ?? [];
  const anchors = rigidPinHoles(rigid, vbusPins);
  const cols = anchors.map((h) => h.col);
  const { columns } = boardProfile(netlist.board);
  const col = cols.length > 0 ? Math.max(...cols) : Math.min(30, columns);
  const plus = railNear("top", "+", col, netlist.board);
  const minus = railNear("top", "-", col, netlist.board);
  if (occ.has(plus) || occ.has(minus)) {
    return fail(`placeur : pas de place pour ${item.ref} sur les rails en colonne ${col}`);
  }
  return {
    ref: item.ref,
    def: item.def,
    boardId: SOLVE_BOARD_ID,
    at: [plus, minus],
    render: item.render,
  };
};

const placeDiagonalToRail = (
  netlist: Netlist,
  item: Netlist["flexible"][number],
  rigid: readonly RigidPlacement[],
  pinNets: Map<string, string>,
  occ: Occupancy,
  signalNet: string,
): FlexibleItem => {
  const anchors = rigidPinHoles(
    rigid,
    [...pinNets.entries()].filter(([, n]) => n === signalNet).map(([p]) => p),
  );
  const board = netlist.board;
  const { railHoles } = boardProfile(board);
  const rail = railCandidates("-", railHoles, "bottom");
  for (const anchor of anchors) {
    for (const lead of stripNeighbors(anchor)) {
      for (const r of rail) {
        const candidate: FlexibleItem = {
          ref: item.ref,
          def: item.def,
          boardId: SOLVE_BOARD_ID,
          at: [lead, r],
          render: item.render,
        };
        if (!spanOk(item.def, lead, r, board)) continue;
        if (occ.has(lead) || occ.has(r)) continue;
        return candidate;
      }
    }
  }
  return fail(`placeur : pas de place pour ${item.ref} (tirage vers la masse)`);
};

const placeHorizontalResistor = (
  item: Netlist["flexible"][number],
  start: MainHole,
  occ: Occupancy,
  row: Row,
  colDelta: number,
  columns: number,
  board: BoardOptions,
): FlexibleItem => {
  const a: MainHole = { kind: "main", col: start.col, row };
  const b: MainHole = { kind: "main", col: start.col + colDelta, row };
  if (a.col < 1 || b.col > columns) fail(`placeur : ${item.ref} déborde`);
  if (occ.has(a) || occ.has(b)) fail(`placeur : ${item.ref} mord un voisin`);
  if (!spanOk(item.def, a, b, board)) fail(`placeur : ${item.ref} entraxe incompatible`);
  return {
    ref: item.ref,
    def: item.def,
    boardId: SOLVE_BOARD_ID,
    at: [a, b],
    render: item.render,
  };
};

const tryHorizontalNear = (
  item: Netlist["flexible"][number],
  anchor: MainHole,
  occ: Occupancy,
  columns: number,
  board: BoardOptions,
): FlexibleItem | null => {
  const taken = occ.snapshot();
  const land = dupontLanding(anchor, taken, columns);
  const rows: Row[] = [anchor.row, land.row, "i", "j", "h", "g", "a", "b"];
  const seenRows = new Set<string>();
  for (const row of rows) {
    const key = row;
    if (seenRows.has(key)) continue;
    seenRows.add(key);
    for (const delta of [1, 2, 3, 4, 5, 6, 7]) {
      for (const start of [anchor, land]) {
        try {
          return placeHorizontalResistor(item, start, occ, row, delta, columns, board);
        } catch {
          continue;
        }
      }
    }
  }
  return null;
};

const endpointsForNet = (
  netName: string,
  _netlist: Netlist,
  rigid: readonly RigidPlacement[],
  pinNets: Map<string, string>,
  board: BoardOptions,
): Hole[] => {
  const pinRefs = [...pinNets.entries()].filter(([, n]) => n === netName).map(([p]) => p);
  const out: Hole[] = rigidPinHoles(rigid, pinRefs);
  for (const hole of [...out]) {
    if (hole.kind === "main") {
      for (const neighbor of stripNeighbors(hole)) {
        if (!out.some((h) => h.kind === "main" && h.col === neighbor.col && h.row === neighbor.row)) {
          out.push(neighbor);
        }
      }
    }
  }
  const { railHoles } = boardProfile(board);
  const railPolarity = (name: string): "+" | "-" | null => {
    if (isPowerFamily(name)) return "+";
    if (isGndFamily(name)) return "-";
    return null;
  };
  const pol = railPolarity(netName);
  if (pol !== null) {
    for (const bank of ["top", "bottom"] as const) {
      for (let index = 1; index <= railHoles; index++) {
        out.push({ kind: "rail", bank, polarity: pol, index });
      }
    }
  }
  return out;
};

/** Recherche exhaustive sur petites planches : une paire de trous libres par net. */
const placeBySearch = (
  item: Netlist["flexible"][number],
  netA: string,
  netB: string,
  netlist: Netlist,
  rigid: readonly RigidPlacement[],
  pinNets: Map<string, string>,
  occ: Occupancy,
  columns: number,
  board: BoardOptions,
): FlexibleItem | null => {
  const endsA = endpointsForNet(netA, netlist, rigid, pinNets, board);
  const endsB = endpointsForNet(netB, netlist, rigid, pinNets, board);
  const [lead0, lead1] = item.def.leads;
  if (lead0 === undefined || lead1 === undefined) return null;

  const tryPair = (a: Hole, b: Hole): FlexibleItem | null => {
    if (occ.has(a) || occ.has(b)) return null;
    if (!spanOk(item.def, a, b, board)) return null;
    return {
      ref: item.ref,
      def: item.def,
      boardId: SOLVE_BOARD_ID,
      at: [a, b],
      render: item.render,
    };
  };

  for (const a of endsA) {
    for (const b of endsB) {
      const hit = tryPair(a, b);
      if (hit !== null) return hit;
    }
  }

  const mainsA = expandMainEndpoints(endsA, occ, columns);
  const mainsB = expandMainEndpoints(endsB, occ, columns);
  for (const a of mainsA) {
    for (const b of mainsB) {
      const hit = tryPair(a, b);
      if (hit !== null) return hit;
    }
  }

  for (const a of mainsA) {
    for (const row of stripNeighbors(a)) {
      const hit = tryPair(a, row);
      if (hit !== null) return hit;
    }
  }

  return null;
};

export const placeFlexibleParts = (
  netlist: Netlist,
  rigid: readonly RigidPlacement[],
): FlexibleItem[] => {
  const pinNets = netOfPin(netlist.nets);
  const { columns } = boardProfile(netlist.board);
  const occ = new Occupancy();
  for (const p of rigid) occ.claimRigid(p);

  const u1 = rigid.find((p) => p.ref === "U1");
  const pico = rigid.find((p) => p.ref === "PICO" || p.ref === "A1");
  const narrow = columns <= 30;
  const items: FlexibleItem[] = [];

  const flexConstraint = (spec: Netlist["flexible"][number]): number => {
    const leadA = `${spec.ref}.${spec.def.leads[0]}`;
    const leadB = `${spec.ref}.${spec.def.leads[1]}`;
    const netA = pinNets.get(leadA);
    const netB = pinNets.get(leadB);
    if (netA === undefined || netB === undefined) return Number.MAX_SAFE_INTEGER;
    const endsA = expandMainEndpoints(
      endpointsForNet(netA, netlist, rigid, pinNets, netlist.board),
      occ,
      columns,
    );
    const endsB = expandMainEndpoints(
      endpointsForNet(netB, netlist, rigid, pinNets, netlist.board),
      occ,
      columns,
    );
    return endsA.length * endsB.length;
  };

  const flexOrder = [...netlist.flexible].sort((a, b) => flexConstraint(a) - flexConstraint(b));

  for (const spec of flexOrder) {
    const leadA = `${spec.ref}.${spec.def.leads[0]}`;
    const leadB = `${spec.ref}.${spec.def.leads[1]}`;
    const netA = pinNets.get(leadA);
    const netB = pinNets.get(leadB);
    if (netA === undefined || netB === undefined) {
      fail(`placeur : pattes de ${spec.ref} absentes des nets`);
    }
    const netLeft = netA as string;
    const netRight = netB as string;

    if (narrow) {
      const searched = placeBySearch(
        spec,
        netLeft,
        netRight,
        netlist,
        rigid,
        pinNets,
        occ,
        columns,
        netlist.board,
      );
      if (searched !== null) {
        occ.claimFlexible(searched);
        items.push(searched);
        continue;
      }
    }

    let placed!: FlexibleItem;

    if (spec.def.type === "cap-ceramic" || spec.def.type === "cap-electrolytic") {
      try {
        if (!isRailDecoupleCap(netLeft, netRight)) {
          throw new Error("not a VBUS/GND rail cap");
        }
        placed = placeCapAcrossRails(netlist, spec, rigid, occ);
      } catch {
        const vPins =
          netlist.nets.find((n) => isPowerFamily(n.name))?.pins ??
          netlist.nets.find((n) => isGndFamily(n.name))?.pins ??
          [];
        const anchors = rigidPinHoles(rigid, vPins);
        const start = anchors[0] ?? { kind: "main" as const, col: 25, row: "j" as Row };
        placed = placeHorizontalResistor(spec, start, occ, start.row, 2, columns, netlist.board);
      }
    } else if (
      spec.def.type === "resistor-axial" &&
      isGndFamily(netLeft) !== isGndFamily(netRight)
    ) {
      const signal = isGndFamily(netLeft) ? netRight : netLeft;
      placed = placeDiagonalToRail(netlist, spec, rigid, pinNets, occ, signal);
    } else if (spec.ref === "Rs" && u1 !== undefined) {
      const pin3 = pinHole(u1, "3");
      if (pin3.kind === "main") {
        const near = dupontLanding(pin3, occ.snapshot(), columns);
        placed = placeHorizontalResistor(spec, near, occ, "h", 6, columns, netlist.board);
      }
    } else if (spec.ref === "Rled" && pico !== undefined) {
      const gpio = pinHole(pico, "9");
      const startCol = narrowStartCol(gpio.col, columns, 44);
      placed = placeHorizontalResistor(
        spec,
        { kind: "main", col: startCol, row: "j" },
        occ,
        "j",
        Math.min(4, columns - startCol - 1),
        columns,
        netlist.board,
      );
    } else if (spec.ref === "D1") {
      const ledRow: Row = "i";
      const col = items.find((i) => i.ref === "Rled")?.at[1];
      const startCol =
        col !== undefined && col.kind === "main" ? col.col + 1 : Math.min(28, columns - 2);
      placed = placeHorizontalResistor(
        spec,
        { kind: "main", col: startCol, row: ledRow },
        occ,
        ledRow,
        1,
        columns,
        netlist.board,
      );
    } else if (spec.def.type === "resistor-axial") {
      const pinsA = rigidPinHoles(
        rigid,
        [...pinNets.entries()].filter(([, n]) => n === netLeft).map(([p]) => p),
      );
      const pinsB = rigidPinHoles(
        rigid,
        [...pinNets.entries()].filter(([, n]) => n === netRight).map(([p]) => p),
      );
      const anchor = pinsA[0] ?? pinsB[0];
      if (anchor === undefined) fail(`placeur : ${spec.ref} sans ancrage rigide`);
      const near = tryHorizontalNear(spec, anchor, occ, columns, netlist.board);
      if (near !== null) {
        placed = near;
      } else {
        const delta = Math.min(6, Math.max(1, (pinsB[0]?.col ?? anchor.col + 4) - anchor.col));
        placed = placeHorizontalResistor(spec, anchor, occ, anchor.row, delta, columns, netlist.board);
      }
    } else {
      fail(`placeur : pas encore de stratégie pour ${spec.ref}`);
    }

    occ.claimFlexible(placed);
    items.push(placed);
  }

  return items;
};