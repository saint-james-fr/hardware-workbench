import {
  allMainHoles,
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
} from '../board/layout.js';
import type { Row } from '../board/spec.js';
import type { FlexibleItem } from '../layout/types.js';
import { ROW_SEQUENCE, pinHole, type RigidPlacement } from '../layout/parts-types.js';
import { parsePinRef } from '../intent/hole-ref.js';
import type { Netlist } from './netlist.js';
import { netOfPin } from './pin-index.js';
import { dupontLanding } from './landing.js';
import { Occupancy, spanMm } from './occupancy.js';

const fail = (message: string): never => {
  throw new Error(message);
};

const SOLVE_BOARD_ID = 'b1';

const narrowStartCol = (fromCol: number, columns: number, wideDefault: number): number =>
  columns <= 30 ? Math.min(columns - 3, Math.max(fromCol + 2, 24)) : Math.max(fromCol + 34, wideDefault);

const isGndFamily = (name: string): boolean => /^(GND|VSS|AGND|GND_ISO)/i.test(name);
const isPowerFamily = (name: string): boolean => /^(VBUS|VCC|\+5V|VSYS|3V3|\+5V_ISO)/i.test(name);

const isRailDecoupleCap = (netA: string, netB: string): boolean => {
  const gnd = (name: string): boolean => /^(GND|VSS|AGND)$/i.test(name);
  const vbus = (name: string): boolean => /^(VBUS|VCC|\+5V|VSYS)$/i.test(name);
  return (gnd(netA) && vbus(netB)) || (gnd(netB) && vbus(netA));
};

const rigidPinHoles = (rigid: readonly RigidPlacement[], pinRefs: readonly string[]): MainHole[] =>
  pinRefs.flatMap((ref) => {
    const { part, pin } = parsePinRef(ref);
    const placement = rigid.find((p) => p.ref === part);
    if (placement === undefined) return [];
    try {
      const h = pinHole(placement, pin);
      return h.kind === 'main' ? [h] : [];
    } catch {
      return [];
    }
  });

const stripNeighbors = (hole: MainHole): MainHole[] => mainHolesOfNode(hole.col, isUpperRow(hole.row) ? 'u' : 'l');

const expandMainEndpoints = (holes: readonly Hole[], occ: Occupancy, columns: number): MainHole[] => {
  const out = new Map<string, MainHole>();
  const taken = occ.snapshot();
  const add = (hole: MainHole): void => {
    out.set(formatHole(hole), hole);
  };
  for (const hole of holes) {
    if (hole.kind !== 'main') continue;
    add(hole);
    for (const neighbor of stripNeighbors(hole)) add(neighbor);
    add(dupontLanding(hole, taken, columns));
  }
  return [...out.values()];
};

const spanOk = (def: FlexibleItem['def'], a: Hole, b: Hole, board: BoardOptions): boolean => {
  if (a.kind !== 'main' || b.kind !== 'main') return true;
  if (nodeId(a, board) === nodeId(b, board)) return false;
  const span = spanMm(a, b, board);
  return span + 0.01 >= def.minSpanMm && span - 0.01 <= def.maxSpanMm;
};

const railCandidates = (polarity: '+' | '-', railHoles: number, bank: 'top' | 'bottom' = 'bottom'): RailHole[] => {
  const holes: RailHole[] = [];
  for (let index = 1; index <= railHoles; index++) {
    holes.push({ kind: 'rail', bank, polarity, index });
  }
  return holes;
};

const placeCapAcrossRails = (
  netlist: Netlist,
  item: Netlist['flexible'][number],
  rigid: readonly RigidPlacement[],
  occ: Occupancy,
): FlexibleItem => {
  const vbusPins = netlist.nets.find((n) => isPowerFamily(n.name))?.pins ?? [];
  const anchors = rigidPinHoles(rigid, vbusPins);
  const cols = anchors.map((h) => h.col);
  const { columns } = boardProfile(netlist.board);
  const col = cols.length > 0 ? Math.max(...cols) : Math.min(30, columns);
  const plus = railNear('top', '+', col, netlist.board);
  const minus = railNear('top', '-', col, netlist.board);
  if (occ.has(plus) || occ.has(minus)) {
    return fail(`auto-placement: no room for ${item.ref} on the rails at column ${col}`);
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
  item: Netlist['flexible'][number],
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
  const rail = railCandidates('-', railHoles, 'bottom');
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
  return fail(`auto-placement: no room for ${item.ref} (pull-down to ground)`);
};

const placeHorizontalResistor = (
  item: Netlist['flexible'][number],
  start: MainHole,
  occ: Occupancy,
  row: Row,
  colDelta: number,
  columns: number,
  board: BoardOptions,
): FlexibleItem => {
  const a: MainHole = { kind: 'main', col: start.col, row };
  const b: MainHole = { kind: 'main', col: start.col + colDelta, row };
  if (a.col < 1 || b.col > columns) fail(`auto-placement: ${item.ref} runs off the board`);
  if (occ.has(a) || occ.has(b)) fail(`auto-placement: ${item.ref} overlaps another part`);
  if (!spanOk(item.def, a, b, board)) fail(`auto-placement: the leads of ${item.ref} do not fit these holes`);
  return {
    ref: item.ref,
    def: item.def,
    boardId: SOLVE_BOARD_ID,
    at: [a, b],
    render: item.render,
  };
};

const tryHorizontalNear = (
  item: Netlist['flexible'][number],
  anchor: MainHole,
  occ: Occupancy,
  columns: number,
  board: BoardOptions,
): FlexibleItem | null => {
  const taken = occ.snapshot();
  const land = dupontLanding(anchor, taken, columns);
  const rows: Row[] = [anchor.row, land.row, 'i', 'j', 'h', 'g', 'a', 'b'];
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
    if (hole.kind === 'main') {
      for (const neighbor of stripNeighbors(hole)) {
        if (!out.some((h) => h.kind === 'main' && h.col === neighbor.col && h.row === neighbor.row)) {
          out.push(neighbor);
        }
      }
    }
  }
  const { railHoles } = boardProfile(board);
  const railPolarity = (name: string): '+' | '-' | null => {
    if (isPowerFamily(name)) return '+';
    if (isGndFamily(name)) return '-';
    return null;
  };
  const pol = railPolarity(netName);
  if (pol !== null) {
    for (const bank of ['top', 'bottom'] as const) {
      for (let index = 1; index <= railHoles; index++) {
        out.push({ kind: 'rail', bank, polarity: pol, index });
      }
    }
  }
  return out;
};

/** Recherche exhaustive sur petites planches : une paire de trous libres par net. */
const placeBySearch = (
  item: Netlist['flexible'][number],
  netA: string,
  netB: string,
  netlist: Netlist,
  rigid: readonly RigidPlacement[],
  pinNets: Map<string, string>,
  occ: Occupancy,
  columns: number,
  board: BoardOptions,
): FlexibleItem | null => {
  const allMainHoles = (): Hole[] => {
    const holes: Hole[] = [];
    for (let col = 1; col <= columns; col++) {
      for (const row of ROW_SEQUENCE) {
        holes.push({ kind: 'main', col, row });
      }
    }
    return holes;
  };
  // A net that only reaches an off-board terminal (jack tip, test lead) has no board
  // pins yet; let the lead land anywhere free and the router will wire it off-board.
  let endsA = endpointsForNet(netA, netlist, rigid, pinNets, board);
  let endsB = endpointsForNet(netB, netlist, rigid, pinNets, board);
  if (endsA.length === 0) endsA = allMainHoles();
  if (endsB.length === 0) endsB = allMainHoles();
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
  allRigid: readonly RigidPlacement[],
  /** Flexible parts already on the board (a pinned desk layout): kept, and their holes stay taken. */
  fixed: readonly FlexibleItem[] = [],
  /** Wire ends already on the solve board: their holes and strips are off-limits to new leads. */
  wireHoles: readonly Hole[] = [],
): FlexibleItem[] => {
  const pinNets = netOfPin(netlist.nets);
  const board = netlist.board;
  const { columns } = boardProfile(board);
  const occ = new Occupancy();
  // Only the solve board takes part: the occupancy is keyed by hole name alone.
  const rigid = allRigid.filter((p) => p.boardId === SOLVE_BOARD_ID);
  for (const p of rigid) occ.claimRigid(p);
  const onSolveBoard = fixed.filter((f) => f.boardId === SOLVE_BOARD_ID);
  for (const f of onSolveBoard) occ.claimFlexible(f);
  const fixedRefs = new Set(fixed.map((f) => f.ref));

  const nodeKey = (hole: Hole): string => (hole.kind === 'rail' ? `rail:${hole.polarity}` : nodeId(hole, board));
  const nodeOwners = new Map<string, string>();
  const claimNode = (hole: Hole, net: string | undefined): void => {
    if (net === undefined) return;
    const key = nodeKey(hole);
    const existing = nodeOwners.get(key);
    if (existing === undefined) nodeOwners.set(key, net);
  };
  const nodeAllowed = (hole: Hole, net: string): boolean => {
    const owner = nodeOwners.get(nodeKey(hole));
    return owner === undefined || owner === net;
  };
  for (const p of rigid) {
    for (const pin of p.def.pins) {
      try {
        const pinRef = `${p.ref}.${pin.id}`;
        // An unconnected rigid pin still occupies its half-column strip: give its node a
        // unique owner so no flexible lead can land on the same strip and short to it.
        const net = pinNets.get(pinRef) ?? `__unconnected__:${pinRef}`;
        claimNode(pinHole(p, pin.id), net);
      } catch {
        /* pin outside board: placement check reports it */
      }
    }
  }
  for (const f of onSolveBoard) {
    f.at.forEach((hole, i) => {
      const pinRef = `${f.ref}.${f.def.leads[i]}`;
      claimNode(hole, pinNets.get(pinRef) ?? `__unconnected__:${pinRef}`);
    });
  }
  wireHoles.forEach((hole, i) => {
    if (!occ.has(hole)) occ.claim(hole, `wire #${i + 1}`);
    // A strip only a wire reaches carries an unknown net: no new lead lands there.
    if (hole.kind !== 'rail') claimNode(hole, `__wire__:${i}`);
  });

  const u1 = rigid.find((p) => p.ref === 'U1');
  const pico = rigid.find((p) => p.ref === 'PICO' || p.ref === 'A1');
  const narrow = columns <= 30;
  const items: FlexibleItem[] = [];

  const flexConstraint = (spec: Netlist['flexible'][number]): number => {
    const leadA = `${spec.ref}.${spec.def.leads[0]}`;
    const leadB = `${spec.ref}.${spec.def.leads[1]}`;
    const netA = pinNets.get(leadA);
    const netB = pinNets.get(leadB);
    if (netA === undefined || netB === undefined) return Number.MAX_SAFE_INTEGER;
    const endsA = expandMainEndpoints(endpointsForNet(netA, netlist, rigid, pinNets, board), occ, columns);
    const endsB = expandMainEndpoints(endpointsForNet(netB, netlist, rigid, pinNets, board), occ, columns);
    return endsA.length * endsB.length;
  };

  const flexOrder = netlist.flexible
    .filter((spec) => !fixedRefs.has(spec.ref))
    .sort((a, b) => flexConstraint(a) - flexConstraint(b));

  const placementAllowed = (item: FlexibleItem, netA: string, netB: string): boolean => {
    const [a, b] = item.at;
    if (a === undefined || b === undefined) return false;
    if (nodeKey(a) === nodeKey(b)) return false;
    if (!nodeAllowed(a, netA) || !nodeAllowed(b, netB)) return false;
    if (occ.has(a) || occ.has(b)) return false;
    if (a.kind === 'main' && b.kind === 'main' && !spanOk(item.def, a, b, board)) return false;
    return true;
  };

  /** Net-aware search over free nodes, used when a heuristic would short or collide. */
  const searchSafe = (spec: Netlist['flexible'][number], netA: string, netB: string): FlexibleItem | null => {
    if (netA === netB) return null;
    const candidatesFor = (net: string): Hole[] => {
      const out: Hole[] = [];
      const seenUnowned = new Set<string>();
      for (const hole of allMainHoles()) {
        if (hole.kind !== 'main') continue;
        const key = nodeKey(hole);
        const owner = nodeOwners.get(key);
        if (owner !== undefined && owner !== net) continue;
        if (occ.has(hole)) continue;
        if (owner === undefined) {
          if (seenUnowned.has(key)) continue;
          seenUnowned.add(key);
        }
        out.push(hole);
      }
      if (isGndFamily(net) || isPowerFamily(net)) {
        const polarity: '+' | '-' = isGndFamily(net) ? '-' : '+';
        for (const bank of ['top', 'bottom'] as const) {
          for (const hole of railCandidates(polarity, boardProfile(board).railHoles, bank)) {
            const key = nodeKey(hole);
            const owner = nodeOwners.get(key);
            if (owner !== undefined && owner !== net) continue;
            if (occ.has(hole)) continue;
            out.push(hole);
          }
        }
      }
      const existing = nodeOwners.get(net) === undefined ? 0 : 1;
      if (existing === 0) return out;
      // Prefer holes in nodes already on this net (fewer jumpers) while keeping free fallbacks.
      return [...out].sort((a, _b) => (nodeOwners.get(nodeKey(a)) === net ? -1 : 0));
    };
    const endsA = candidatesFor(netA);
    const endsB = candidatesFor(netB);
    for (const a of endsA) {
      for (const b of endsB) {
        if (nodeKey(a) === nodeKey(b)) continue;
        if (occ.has(a) || occ.has(b)) continue;
        if (!spanOk(spec.def, a, b, board)) continue;
        return {
          ref: spec.ref,
          def: spec.def,
          boardId: SOLVE_BOARD_ID,
          at: [a, b],
          render: spec.render,
        };
      }
    }
    return null;
  };

  for (const spec of flexOrder) {
    const leadA = `${spec.ref}.${spec.def.leads[0]}`;
    const leadB = `${spec.ref}.${spec.def.leads[1]}`;
    const netA = pinNets.get(leadA);
    const netB = pinNets.get(leadB);
    if (netA === undefined || netB === undefined) {
      fail(`auto-placement: the pins of ${spec.ref} are in no net`);
    }
    const netLeft = netA as string;
    const netRight = netB as string;

    if (narrow) {
      const searched = placeBySearch(spec, netLeft, netRight, netlist, rigid, pinNets, occ, columns, board);
      if (searched !== null && placementAllowed(searched, netLeft, netRight)) {
        occ.claimFlexible(searched);
        claimNode(searched.at[0], netLeft);
        claimNode(searched.at[1], netRight);
        items.push(searched);
        continue;
      }
    }

    let placed: FlexibleItem | null = null;
    let heuristicError: unknown = null;

    try {
      if (spec.def.type === 'cap-ceramic' || spec.def.type === 'cap-electrolytic') {
        try {
          if (!isRailDecoupleCap(netLeft, netRight)) {
            throw new Error('not a VBUS/GND rail cap');
          }
          placed = placeCapAcrossRails(netlist, spec, rigid, occ);
        } catch {
          const vPins =
            netlist.nets.find((n) => isPowerFamily(n.name))?.pins ??
            netlist.nets.find((n) => isGndFamily(n.name))?.pins ??
            [];
          const anchors = rigidPinHoles(rigid, vPins);
          const start = anchors[0] ?? { kind: 'main' as const, col: 25, row: 'j' as Row };
          placed = placeHorizontalResistor(spec, start, occ, start.row, 2, columns, board);
        }
      } else if (spec.def.type === 'resistor-axial' && isGndFamily(netLeft) !== isGndFamily(netRight)) {
        const signal = isGndFamily(netLeft) ? netRight : netLeft;
        placed = placeDiagonalToRail(netlist, spec, rigid, pinNets, occ, signal);
      } else if (spec.ref === 'Rs' && u1 !== undefined) {
        const pin3 = pinHole(u1, '3');
        if (pin3.kind === 'main') {
          const near = dupontLanding(pin3, occ.snapshot(), columns);
          placed = placeHorizontalResistor(spec, near, occ, 'h', 6, columns, board);
        }
      } else if (spec.ref === 'Rled' && pico !== undefined) {
        const gpio = pinHole(pico, '9');
        const startCol = narrowStartCol(gpio.col, columns, 44);
        placed = placeHorizontalResistor(
          spec,
          { kind: 'main', col: startCol, row: 'j' },
          occ,
          'j',
          Math.min(4, columns - startCol - 1),
          columns,
          board,
        );
      } else if (spec.ref === 'D1') {
        const ledRow: Row = 'i';
        const col = items.find((i) => i.ref === 'Rled')?.at[1];
        const startCol = col !== undefined && col.kind === 'main' ? col.col + 1 : Math.min(28, columns - 2);
        placed = placeHorizontalResistor(
          spec,
          { kind: 'main', col: startCol, row: ledRow },
          occ,
          ledRow,
          1,
          columns,
          board,
        );
      } else if (spec.def.type === 'resistor-axial') {
        const pinsA = rigidPinHoles(
          rigid,
          [...pinNets.entries()].filter(([, n]) => n === netLeft).map(([p]) => p),
        );
        const pinsB = rigidPinHoles(
          rigid,
          [...pinNets.entries()].filter(([, n]) => n === netRight).map(([p]) => p),
        );
        const anchor = pinsA[0] ?? pinsB[0];
        if (anchor === undefined) fail(`auto-placement: ${spec.ref} is not connected to a placed part`);
        const near = tryHorizontalNear(spec, anchor, occ, columns, board);
        if (near !== null) {
          placed = near;
        } else {
          const delta = Math.min(6, Math.max(1, (pinsB[0]?.col ?? anchor.col + 4) - anchor.col));
          placed = placeHorizontalResistor(spec, anchor, occ, anchor.row, delta, columns, board);
        }
      } else {
        fail(`auto-placement: ${spec.ref} is not supported yet, give it a placement`);
      }
    } catch (error) {
      heuristicError = error;
    }

    if (placed !== null && !placementAllowed(placed, netLeft, netRight)) {
      placed = null;
    }
    if (placed === null) {
      placed = searchSafe(spec, netLeft, netRight);
    }
    if (placed === null) {
      if (heuristicError instanceof Error) throw heuristicError;
      throw new Error(`auto-placement: no room for ${spec.ref}`);
    }

    occ.claimFlexible(placed);
    claimNode(placed.at[0], netLeft);
    claimNode(placed.at[1], netRight);
    items.push(placed);
  }

  return [...fixed, ...items];
};
