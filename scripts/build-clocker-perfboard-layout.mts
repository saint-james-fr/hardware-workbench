/**
 * Deterministic, strip-aware layout + routing builder for Clocker:
 *
 *   1) 3-board perfboard desk (`2× perma1609 + 1× bb400`):
 *        circuits/clocker/clocker-perfboard-{card-a,card-b,iso,desk}.yaml
 *   2) 2-board full-breadboard bench prototype (`2× bb830`, 63 cols each):
 *        circuits/clocker/clocker-breadboard-2x830.yaml
 *   2b) 2-board full Perma-Proto (#1606, 60 cols each):
 *        circuits/clocker/clocker-perma-full-2x.yaml
 *
 * Refuses by construction to place two different nets on the same strip or hole,
 * avoids placing anything under Pico (rows d–g), keeps galvanic isolation strictly
 * separated across the ravine on the ISO board, and runs full LVS + placement +
 * emitted-JSON geometry audits before finishing.
 *
 * Usage: npx tsx scripts/build-clocker-perfboard-layout.mts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import {
  formatHole,
  holePosition,
  isUpperRow,
  mainHolesOfNode,
  nodeId,
  PERF_COLS,
  PERF_ROWS,
  type BoardOptions,
  type Hole,
  type MainHole,
  type PerfHole,
  type RailHole,
} from '../src/engine/compile/board/layout.js';
import {
  BB400_PROFILE,
  BB830_PROFILE,
  PERF_AZ18_PROFILE,
  PERMA1609_PROFILE,
  PERMA_FULL_PROFILE,
  type CompileBoardProfile,
} from '../src/engine/compile/board/profile.js';
import { ROWS, type Row } from '../src/engine/compile/board/spec.js';
import { isDupontAgainstFlexLead } from '../src/engine/compile/geometry/dupont-clearance.js';
import { parseHole } from '../src/engine/compile/intent/hole-ref.js';
import {
  boardOptionsFromDoc,
  docToNetlist,
  type NetlistDoc,
  type PlacementValue,
} from '../src/engine/compile/intent/parse-doc.js';
import { boardHole } from '../src/engine/compile/layout/board-endpoint.js';
import {
  pinHole,
  type FlexiblePart,
  type RigidAnchor,
  type RigidPlacement,
} from '../src/engine/compile/layout/parts-types.js';
import {
  isBoardHole,
  type Circuit,
  type Endpoint,
  type FlexibleItem,
  type WirePlacement,
} from '../src/engine/compile/layout/types.js';
import { bodyBlocksHole, horizontalBodies } from '../src/engine/compile/lvs/clearance-geometry.js';
import { extractNets } from '../src/engine/compile/lvs/extract.js';
import { runLvs } from '../src/engine/compile/lvs/lvs.js';
import { checkPlacement } from '../src/engine/compile/lvs/placement.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { holeKey as circuitHoleKey } from '../src/engine/circuit.js';
import { readDoc } from '../src/engine/document.js';
import { Connectivity } from '../src/engine/netlist.js';
import { coveredHoles } from '../src/view/covered.js';

type RailMap = Partial<Record<'top+' | 'top-' | 'bottom+' | 'bottom-', string>>;

type PresetWire = { from: string; to: string; solder?: boolean };

type LayoutSpec = {
  profile: CompileBoardProfile;
  boardProfiles?: Readonly<Record<string, CompileBoardProfile>>;
  boards: readonly string[];
  isoBoards: ReadonlySet<string>;
  picoBoard?: string;
  picoColRange?: readonly [number, number];
  rigidAnchors: Readonly<Record<string, { board: string; at: string }>>;
  flexBoard: Readonly<Record<string, string>>;
  /** Optional explicit hole pairs for flexible parts (used on pad-per-hole perfboards for symmetric layout). */
  flexAnchors?: Readonly<Record<string, { board: string; at: readonly [string, string] }>>;
  /** Explicit planar underside solder traces & top-side perfboard wires before inter-board bridging. */
  presetWires?: readonly PresetWire[];
  /** Dedicated empty edge pads on perf-az18 for inter-board wires (e.g. from bb-mcu/bb-run). */
  perfLandingPads?: Readonly<Record<string, { board: string; hole: string }>>;
  boardRails: Readonly<Record<string, RailMap>>;
  /** Optional explicit board-local target X (mm) per flex ref (e.g. left-to-right output ordering). */
  flexTargetX?: Readonly<Record<string, number>>;
};

const NC_OWNER = '__NC__';

// ---- 1) 3-board perfboard spec (2× perma1609 + 1× bb400) ----

const PERF_RIGID: Readonly<Record<string, { board: string; at: string }>> = {
  A1: { board: 'card-a', at: '1h' },
  U1: { board: 'card-a', at: '21f' },
  RV1: { board: 'card-a', at: '28b' },

  U10: { board: 'card-b', at: '1f' },
  Q1: { board: 'card-b', at: '10g' },
  U8: { board: 'card-b', at: '15f' },
  U2: { board: 'card-b', at: '21f' },

  U9: { board: 'board-iso', at: '1f' },
  U3: { board: 'board-iso', at: '5f' },
  U4: { board: 'board-iso', at: '10f' },
  U5: { board: 'board-iso', at: '15f' },
  U6: { board: 'board-iso', at: '20f' },
  U7: { board: 'board-iso', at: '25f' },
};

const PERF_FLEX: Readonly<Record<string, string>> = {
  D1: 'card-a',
  R8: 'card-a',
  R21: 'card-a',
  R22: 'card-a',
  R23: 'card-a',
  R24: 'card-a',
  R27: 'card-a',
  C1: 'card-a',
  C14: 'card-a',
  C15: 'card-a',

  D2: 'card-b',
  R6: 'card-b',
  R7: 'card-b',
  R9: 'card-b',
  R10: 'card-b',
  R25: 'card-b',
  R26: 'card-b',
  R28: 'card-b',
  C2: 'card-b',
  C12: 'card-b',
  C13: 'card-b',
  C16: 'card-b',

  R1: 'board-iso',
  R2: 'board-iso',
  R3: 'board-iso',
  R4: 'board-iso',
  R5: 'board-iso',
  R11: 'board-iso',
  R12: 'board-iso',
  R13: 'board-iso',
  R14: 'board-iso',
  R15: 'board-iso',
  R29: 'board-iso',
  C3: 'board-iso',
  C4: 'board-iso',
  C5: 'board-iso',
  C6: 'board-iso',
  C7: 'board-iso',
  C8: 'board-iso',
  C9: 'board-iso',
  C10: 'board-iso',
  C11: 'board-iso',
};

const PERF_RAILS: Readonly<Record<string, RailMap>> = {
  'card-a': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
  'card-b': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
  'board-iso': { 'top+': '+5V_ISO', 'top-': 'GND_ISO', 'bottom+': 'VBUS', 'bottom-': 'GND' },
};

// ---- 2) 2-board full-breadboard bench prototype (2× bb830, 63 cols each) ----

const BB830_RIGID: Readonly<Record<string, { board: string; at: string }>> = {
  // bb-mcu: Pico cols 1–20, U1 23–29, U2 32–38, U10 41–47, Q1 49–51 lower, U8 54–57 (BOB-13655), RV1 59–61 row b
  A1: { board: 'bb-mcu', at: '1h' },
  U1: { board: 'bb-mcu', at: '23f' },
  U2: { board: 'bb-mcu', at: '32f' },
  U10: { board: 'bb-mcu', at: '41f' },
  Q1: { board: 'bb-mcu', at: '49g' },
  U8: { board: 'bb-mcu', at: '54f' },
  RV1: { board: 'bb-mcu', at: '59b' },

  // bb-iso: B0505S cols 3–4, 5× TLP2355 spaced cleanly every 10 columns across cols 10–52
  U9: { board: 'bb-iso', at: '3f' },
  U3: { board: 'bb-iso', at: '10f' },
  U4: { board: 'bb-iso', at: '20f' },
  U5: { board: 'bb-iso', at: '30f' },
  U6: { board: 'bb-iso', at: '40f' },
  U7: { board: 'bb-iso', at: '50f' },
};

const BB830_FLEX: Readonly<Record<string, string>> = {
  D1: 'bb-mcu',
  R8: 'bb-mcu',
  R21: 'bb-mcu',
  R22: 'bb-mcu',
  R23: 'bb-mcu',
  R24: 'bb-mcu',
  R27: 'bb-mcu',
  C1: 'bb-mcu',
  C14: 'bb-mcu',
  C15: 'bb-mcu',
  D2: 'bb-mcu',
  R6: 'bb-mcu',
  R7: 'bb-mcu',
  R9: 'bb-mcu',
  R10: 'bb-mcu',
  R25: 'bb-mcu',
  R26: 'bb-mcu',
  R28: 'bb-mcu',
  C2: 'bb-mcu',
  C12: 'bb-mcu',
  C13: 'bb-mcu',
  C16: 'bb-mcu',

  R1: 'bb-iso',
  R2: 'bb-iso',
  R3: 'bb-iso',
  R4: 'bb-iso',
  R5: 'bb-iso',
  R11: 'bb-iso',
  R12: 'bb-iso',
  R13: 'bb-iso',
  R14: 'bb-iso',
  R15: 'bb-iso',
  R29: 'bb-iso',
  C3: 'bb-iso',
  C4: 'bb-iso',
  C5: 'bb-iso',
  C6: 'bb-iso',
  C7: 'bb-iso',
  C8: 'bb-iso',
  C9: 'bb-iso',
  C10: 'bb-iso',
  C11: 'bb-iso',
};

const BB830_RAILS: Readonly<Record<string, RailMap>> = {
  'bb-mcu': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
  'bb-iso': { 'top+': '+5V_ISO', 'top-': 'GND_ISO', 'bottom+': 'VBUS', 'bottom-': 'GND' },
};

const BB830_OFF_BOARD_POS: Readonly<Record<string, { x: number; y: number; z: number }>> = {
  J1: { x: -53, y: 0, z: -120 },
  J2: { x: -28, y: 0, z: -120 },
  J3: { x: -3, y: 0, z: -120 },
  J4: { x: 22, y: 0, z: -120 },
  J5: { x: 47, y: 0, z: -120 },
  J6: { x: 108, y: 0, z: -16 },
  J7: { x: 108, y: 0, z: 16 },
};

const parseAnchorHole = (text: string, profile: CompileBoardProfile): RigidAnchor => {
  const h = parseHole(text, profile);
  if (h.kind === 'rail') throw new Error(`Invalid rigid anchor ${text}`);
  return h;
};

const solveDocument = (
  doc: NetlistDoc,
  spec: LayoutSpec,
): {
  placement: Record<string, PlacementValue>;
  wires: ([string, string] | [string, string, 'solder'])[];
} => {
  const profileOf = (board: string): CompileBoardProfile => spec.boardProfiles?.[board] ?? spec.profile;
  const optsOf = (board: string): BoardOptions => ({ profile: profileOf(board) });
  const opts: BoardOptions = { profile: spec.profile };
  const netlist = docToNetlist(doc);
  const multiBoard = spec.boards.length > 1;
  const deskBoards = doc.meta?.desk && typeof doc.meta.desk === 'object' ? (doc.meta.desk.boards ?? []) : [];
  const deskBoardPos = new Map<string, { x: number; z: number }>(deskBoards.map((b) => [b.id, { x: b.x, z: b.z }]));

  const distMm = (board: string, a: Hole, b: Hole): number => {
    const bo = optsOf(board);
    const pa = holePosition(a, bo);
    const pb = holePosition(b, bo);
    return Math.hypot(pa.x - pb.x, pa.z - pb.z);
  };
  const holeKey = (board: string, hole: Hole): string => `${board}:${formatHole(hole)}`;
  const stripKey = (board: string, hole: Hole): string => `${board}:${nodeId(hole, optsOf(board))}`;

  const isUnderPico = (board: string, hole: Hole): boolean => {
    if (board !== spec.picoBoard || !spec.picoColRange || hole.kind !== 'main') return false;
    const [cLo, cHi] = spec.picoColRange;
    if (hole.col < cLo || hole.col > cHi) return false;
    return hole.row === 'd' || hole.row === 'e' || hole.row === 'f' || hole.row === 'g';
  };

  const allBoardHoles = (board: string): Hole[] => {
    const bp = profileOf(board);
    const out: Hole[] = [];
    if (bp.kind === 'perf-az18') {
      for (let col = 1; col <= PERF_COLS; col++) {
        for (let row = 1; row <= PERF_ROWS; row++) {
          // Rows 9–10 are the 2-row galvanic isolation barrier gap under DIP packages.
          if (row === 9 || row === 10) continue;
          out.push({ kind: 'perf', col, row });
        }
      }
      return out;
    }
    for (let col = 1; col <= bp.columns; col++) {
      for (const row of ROWS) {
        const h: MainHole = { kind: 'main', col, row };
        if (!isUnderPico(board, h)) out.push(h);
      }
    }
    for (const bank of ['top', 'bottom'] as const) {
      for (const polarity of ['+', '-'] as const) {
        for (let index = 1; index <= bp.railHoles; index++) {
          out.push({ kind: 'rail', bank, polarity, index });
        }
      }
    }
    return out;
  };

  const powerBusNetsOf = (board: string): string[] => {
    const bp = profileOf(board);
    if (bp.kind === 'perf-az18') return [];
    return Object.values(spec.boardRails[board] ?? {}).filter((n): n is string => !!n);
  };

  const isRailPair = (board: string, netA: string, netB: string): boolean => {
    const rails = powerBusNetsOf(board);
    return rails.includes(netA) && rails.includes(netB);
  };

  const declaredNetOfPin = new Map<string, string>();
  for (const net of netlist.nets) {
    for (const pin of net.pins) declaredNetOfPin.set(pin, net.name);
  }
  const ncSet = new Set(netlist.unconnected);

  const stripOwner = new Map<string, string>();
  const usedHoles = new Set<string>();
  const blockedByBody = new Set<string>();
  const flexLeadsByBoard = new Map<string, MainHole[]>();
  const rigidPlacements: RigidPlacement[] = [];
  const flexPlacements: FlexibleItem[] = [];
  const boardHolesCache = new Map(spec.boards.map((b) => [b, allBoardHoles(b)]));

  /** Point-to-segment distance in XZ plane (mm) for checking axial/disc bodies over holes. */
  const pointToSegMm = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): number => {
    const dx = bx - ax;
    const dz = bz - az;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-6) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  };

  const holesCoveredByFlexSegment = (board: string, a: Hole, b: Hole): Hole[] => {
    const bo = optsOf(board);
    const pa = holePosition(a, bo);
    const pb = holePosition(b, bo);
    const minX = Math.min(pa.x, pb.x) - 1.5;
    const maxX = Math.max(pa.x, pb.x) + 1.5;
    const minZ = Math.min(pa.z, pb.z) - 1.5;
    const maxZ = Math.max(pa.z, pb.z) + 1.5;
    const out: Hole[] = [];
    const keyA = formatHole(a);
    const keyB = formatHole(b);
    for (const h of boardHolesCache.get(board) ?? []) {
      if (h.kind === 'rail') continue;
      const ph = holePosition(h, bo);
      if (ph.x < minX || ph.x > maxX || ph.z < minZ || ph.z > maxZ) continue;
      const fk = formatHole(h);
      if (fk === keyA || fk === keyB) continue;
      if (pointToSegMm(ph.x, ph.z, pa.x, pa.z, pb.x, pb.z) < 1.35) {
        out.push(h);
      }
    }
    return out;
  };

  const markRigidBodyBlocked = (placed: RigidPlacement) => {
    const pinHoles = placed.def.pins.map((pin) => pinHole(placed, pin.id));
    if (placed.anchor.kind === 'perf') {
      const perfPins = pinHoles.filter((h): h is PerfHole => h.kind === 'perf');
      const colMin = Math.min(...perfPins.map((h) => h.col));
      const colMax = Math.max(...perfPins.map((h) => h.col));
      const rowMin = Math.min(...perfPins.map((h) => h.row));
      const rowMax = Math.max(...perfPins.map((h) => h.row));
      for (let col = colMin; col <= colMax; col++) {
        for (let row = rowMin + 1; row < rowMax; row++) {
          blockedByBody.add(holeKey(placed.boardId, { kind: 'perf', col, row }));
        }
      }
      return;
    }
    const mainPins = pinHoles.filter((h): h is MainHole => h.kind === 'main');
    const bp = profileOf(placed.boardId);
    const colMin = Math.min(...mainPins.map((h) => h.col));
    const colMax = Math.max(...mainPins.map((h) => h.col));
    const rowIndices = mainPins.map((h) => ROWS.indexOf(h.row));
    const rowMin = Math.min(...rowIndices);
    const rowMax = Math.max(...rowIndices);
    // Interior rows between two pin rows (e.g. d–g under Pico).
    for (let col = colMin; col <= colMax; col++) {
      for (let r = rowMin + 1; r < rowMax; r++) {
        blockedByBody.add(holeKey(placed.boardId, { kind: 'main', col, row: ROWS[r]! }));
      }
    }
    // Potentiometer 9×9 mm square body covers ±1 row and ±1 col around its center pin.
    if (placed.def.type === 'potentiometer') {
      const centerCol = placed.anchor.col + 1;
      const centerRowIdx = ROWS.indexOf(placed.anchor.row);
      for (let col = Math.max(1, centerCol - 1); col <= Math.min(bp.columns, centerCol + 1); col++) {
        for (let r = Math.max(0, centerRowIdx - 1); r <= Math.min(ROWS.length - 1, centerRowIdx + 1); r++) {
          const h: MainHole = { kind: 'main', col, row: ROWS[r]! };
          if (!mainPins.some((ph) => ph.col === h.col && ph.row === h.row)) {
            blockedByBody.add(holeKey(placed.boardId, h));
          }
        }
      }
    }
  };

  // 1. Pre-claim power rails (pad-per-hole perf-az18 has zero rails).
  for (const board of spec.boards) {
    const bp = profileOf(board);
    if (bp.kind === 'perf-az18') continue;
    for (const [railTag, netName] of Object.entries(spec.boardRails[board] ?? {})) {
      if (!netName) continue;
      const bank = railTag.startsWith('top') ? 'top' : 'bottom';
      const polarity = railTag.endsWith('+') ? '+' : '-';
      const sample: RailHole = { kind: 'rail', bank, polarity, index: 1 };
      stripOwner.set(stripKey(board, sample), netName);
    }
  }

  const claimStrip = (board: string, hole: Hole, owner: string, why: string) => {
    const sk = stripKey(board, hole);
    const existing = stripOwner.get(sk);
    if (existing !== undefined && existing !== owner) {
      throw new Error(`Strip collision at ${sk}: ${existing} vs ${owner} (${why})`);
    }
    stripOwner.set(sk, owner);
  };

  // 2. Place all rigid parts.
  const placementOut: Record<string, PlacementValue> = {};
  for (const item of netlist.rigid) {
    const anchorSpec = spec.rigidAnchors[item.ref];
    if (!anchorSpec) throw new Error(`Missing rigid anchor for ${item.ref}`);
    const anchor = parseAnchorHole(anchorSpec.at, profileOf(anchorSpec.board));
    const placed: RigidPlacement = {
      ref: item.ref,
      def: item.def,
      boardId: anchorSpec.board,
      anchor,
    };
    rigidPlacements.push(placed);
    placementOut[item.ref] = multiBoard ? { board: anchorSpec.board, at: anchorSpec.at } : anchorSpec.at;

    for (const pin of item.def.pins) {
      const pinRef = `${item.ref}.${pin.id}`;
      const h = pinHole(placed, pin.id);
      const hk = holeKey(anchorSpec.board, h);
      if (usedHoles.has(hk)) throw new Error(`Hole collision at ${hk} for ${pinRef}`);
      usedHoles.add(hk);
      const net = declaredNetOfPin.get(pinRef);
      const owner = net ?? (ncSet.has(pinRef) ? NC_OWNER : `__UNDECLARED_${pinRef}__`);
      claimStrip(anchorSpec.board, h, owner, pinRef);
      if (ncSet.has(pinRef)) continue;
    }
    markRigidBodyBlocked(placed);
  }

  // 3. Place flexible parts with strip-aware search.

  const netStripsOnBoard = (board: string, net: string): Set<string> => {
    const out = new Set<string>();
    for (const [sk, owner] of stripOwner) {
      if (owner === net && sk.startsWith(`${board}:`)) out.add(sk);
    }
    return out;
  };

  const flexPriority = (item: (typeof netlist.flexible)[number]): number => {
    const board = spec.flexBoard[item.ref]!;
    const n0 = declaredNetOfPin.get(`${item.ref}.${item.def.leads[0]}`) ?? '';
    const n1 = declaredNetOfPin.get(`${item.ref}.${item.def.leads[1]}`) ?? '';
    if (isRailPair(board, n0, n1)) return 0;
    const h0 = netStripsOnBoard(board, n0).size > 0 ? 1 : 0;
    const h1 = netStripsOnBoard(board, n1).size > 0 ? 1 : 0;
    return 3 - (h0 + h1);
  };

  const sortedFlex = [...netlist.flexible].sort((a, b) => flexPriority(a) - flexPriority(b));

  const holesOfNetOrFree = (board: string, net: string, allowPowerBus: boolean): Hole[] => {
    const holes = boardHolesCache.get(board)!;
    const out: Hole[] = [];
    for (const h of holes) {
      const hk = holeKey(board, h);
      if (usedHoles.has(hk) || blockedByBody.has(hk)) continue;
      if (h.kind === 'rail' && !allowPowerBus) continue;
      const owner = stripOwner.get(stripKey(board, h));
      if (owner === net || owner === undefined) out.push(h);
    }
    return out;
  };

  const mainHorizontalBodies = (board: string) => horizontalBodies(flexPlacements.filter((f) => f.boardId === board));

  const spanIsLegal = (board: string, def: FlexiblePart, a: Hole, b: Hole): boolean => {
    const d = distMm(board, a, b);
    return d >= def.minSpanMm - 0.01 && d <= def.maxSpanMm + 0.01;
  };

  const rowCost = (h: Hole): number => {
    if (h.kind === 'rail') return 0;
    if (h.kind === 'perf') {
      return Math.min(Math.abs(h.row - 1), Math.abs(18 - h.row));
    }
    const pref: Record<Row, number> = {
      a: 1,
      b: 2,
      c: 4,
      d: 5,
      e: 6,
      f: 6,
      g: 5,
      h: 4,
      i: 2,
      j: 1,
    };
    return pref[h.row];
  };

  const pickFlexPair = (board: string, ref: string, def: FlexiblePart, net0: string, net1: string): [Hole, Hole] => {
    const bo = optsOf(board);
    const busNets = powerBusNetsOf(board);
    const allowRail0 = busNets.includes(net0);
    const allowRail1 = busNets.includes(net1);
    const existingBodies = mainHorizontalBodies(board);

    const cand0 = holesOfNetOrFree(board, net0, allowRail0);
    const cand1 = holesOfNetOrFree(board, net1, allowRail1);

    const prioritize = (cands: Hole[], net: string): Hole[] => {
      const owned = cands.filter((h) => stripOwner.get(stripKey(board, h)) === net);
      const free = cands.filter((h) => stripOwner.get(stripKey(board, h)) === undefined);
      const keepPerStrip = (list: Hole[], limit: number) => {
        const counts = new Map<string, number>();
        const out: Hole[] = [];
        for (const h of list.sort((a, b) => rowCost(a) - rowCost(b))) {
          const sk = stripKey(board, h);
          const c = counts.get(sk) ?? 0;
          if (c < limit) {
            counts.set(sk, c + 1);
            out.push(h);
          }
        }
        return out;
      };
      const stripLimit = profileOf(board).kind === 'perf-az18' ? 1 : 5;
      return [...keepPerStrip(owned, stripLimit), ...keepPerStrip(free, stripLimit)];
    };

    const list0 = prioritize(cand0, net0);
    const list1 = prioritize(cand1, net1);

    const anchorXs: number[] = [];
    for (const p of rigidPlacements) {
      if (p.boardId !== board) continue;
      for (const pin of p.def.pins) {
        const n = declaredNetOfPin.get(`${p.ref}.${pin.id}`);
        if (n === net0 || n === net1) {
          anchorXs.push(holePosition(pinHole(p, pin.id), bo).x);
        }
      }
    }
    const targetX =
      spec.flexTargetX?.[ref] ?? (anchorXs.length > 0 ? anchorXs.reduce((a, b) => a + b, 0) / anchorXs.length : 0);

    let best: { pair: [Hole, Hole]; score: number } | null = null;

    for (const a of list0) {
      const skA = stripKey(board, a);
      const ownedA = stripOwner.get(skA) === net0;
      if (a.kind === 'main' && bodyBlocksHole(existingBodies, a)) continue;
      for (const b of list1) {
        const skB = stripKey(board, b);
        if (skA === skB) continue;
        if (b.kind === 'main' && bodyBlocksHole(existingBodies, b)) continue;
        if (!spanIsLegal(board, def, a, b)) continue;

        // Avoid placing ANY axial/disc flex body over an already-used hole (horizontal, vertical, or diagonal).
        const coveredNow = holesCoveredByFlexSegment(board, a, b);
        if (coveredNow.some((h) => usedHoles.has(holeKey(board, h)))) continue;

        const ownedB = stripOwner.get(skB) === net1;
        const pa = holePosition(a, bo);
        const pb = holePosition(b, bo);
        const d = Math.hypot(pa.x - pb.x, pa.z - pb.z);
        const midX = (pa.x + pb.x) / 2;

        let isoPenalty = 0;
        if (spec.isoBoards.has(board)) {
          const isIsoNet = (n: string) => /(_ISO|_OUT)$/.test(n);
          const isUpperSide = (h: Hole) =>
            h.kind === 'perf' ? h.row <= 8 : h.kind === 'rail' ? h.bank === 'top' : isUpperRow(h.row);
          if (isIsoNet(net0) !== isUpperSide(a)) isoPenalty += 500;
          if (isIsoNet(net1) !== isUpperSide(b)) isoPenalty += 500;
        }

        const overlapBodyPenalty =
          profileOf(board).kind === 'perf-az18' && coveredNow.some((h) => blockedByBody.has(holeKey(board, h)))
            ? 30
            : 0;
        const reuseBonus = (ownedA ? -40 : 0) + (ownedB ? -40 : 0);
        const railCapBonus =
          (def.type === 'cap-ceramic' || def.type === 'cap-electrolytic') && a.kind === 'rail' && b.kind === 'rail'
            ? -60
            : 0;
        const aligned =
          (a.kind === 'main' && b.kind === 'main' && (a.row === b.row || a.col === b.col)) ||
          (a.kind === 'perf' && b.kind === 'perf' && (a.row === b.row || a.col === b.col));
        const alignmentBonus = aligned ? (profileOf(board).kind === 'perf-az18' ? -8 : -5) : 0;

        const score =
          isoPenalty +
          overlapBodyPenalty +
          reuseBonus +
          railCapBonus +
          alignmentBonus +
          d * 0.8 +
          Math.abs(midX - targetX) * 0.3 +
          rowCost(a) +
          rowCost(b);

        if (best === null || score < best.score) {
          best = { pair: [a, b], score };
        }
      }
    }

    if (best === null) {
      throw new Error(`No valid placement for ${ref} (${def.type}) on ${board} connecting ${net0} ↔ ${net1}`);
    }
    return best.pair;
  };

  for (const item of sortedFlex) {
    const board = spec.flexBoard[item.ref];
    if (!board) throw new Error(`Missing flexBoard entry for ${item.ref}`);
    const lead0 = `${item.ref}.${item.def.leads[0]}`;
    const lead1 = `${item.ref}.${item.def.leads[1]}`;
    const net0 = declaredNetOfPin.get(lead0) ?? (ncSet.has(lead0) ? `__NC_${lead0}__` : undefined);
    const net1 = declaredNetOfPin.get(lead1) ?? (ncSet.has(lead1) ? `__NC_${lead1}__` : undefined);
    if (!net0 || !net1) {
      throw new Error(`${item.ref}: lead missing from declared nets (${net0}, ${net1})`);
    }
    const explicitFlex = spec.flexAnchors?.[item.ref];
    const [h0, h1]: [Hole, Hole] = explicitFlex
      ? [
          parseHole(explicitFlex.at[0], profileOf(explicitFlex.board)),
          parseHole(explicitFlex.at[1], profileOf(explicitFlex.board)),
        ]
      : pickFlexPair(board, item.ref, item.def, net0, net1);
    if (usedHoles.has(holeKey(board, h0)) || usedHoles.has(holeKey(board, h1))) {
      throw new Error(`Flex hole collision for ${item.ref} on ${board}`);
    }
    const hk0 = holeKey(board, h0);
    const hk1 = holeKey(board, h1);
    usedHoles.add(hk0);
    usedHoles.add(hk1);
    for (const h of holesCoveredByFlexSegment(board, h0, h1)) {
      blockedByBody.add(holeKey(board, h));
    }
    claimStrip(board, h0, net0, lead0);
    claimStrip(board, h1, net1, lead1);
    if (h0.kind === 'main') {
      flexLeadsByBoard.set(board, [...(flexLeadsByBoard.get(board) ?? []), h0]);
    }
    if (h1.kind === 'main') {
      flexLeadsByBoard.set(board, [...(flexLeadsByBoard.get(board) ?? []), h1]);
    }

    flexPlacements.push({
      ref: item.ref,
      def: item.def,
      boardId: board,
      at: [h0, h1],
      render: item.render,
    });
    const atPair: [string, string] = [formatHole(h0), formatHole(h1)];
    placementOut[item.ref] = multiBoard ? { board, at: atPair } : atPair;
  }

  // 4. Route wires cleanly (with zero duplicate strip-to-rail wires!).
  const wires: WirePlacement[] = [];
  const addWire = (from: Endpoint, to: Endpoint, solder = false) => {
    if (!solder) {
      const reserve = (ep: Endpoint) => {
        if (!isBoardHole(ep)) return;
        const hk = holeKey(ep.boardId, ep.hole);
        if (usedHoles.has(hk)) throw new Error(`Top-side wire hole collision at ${hk}`);
        usedHoles.add(hk);
      };
      reserve(from);
      reserve(to);
    }
    wires.push({ from, to, role: 'signal', ...(solder ? { solder: true } : {}) });
  };

  const parsePresetEndpoint = (text: string): Endpoint => {
    if (text.includes('.')) return { kind: 'off-board', ref: text };
    const gt = text.indexOf('>');
    if (gt < 0) throw new Error(`Preset wire endpoint must be board>hole or ref.pin: ${text}`);
    const board = text.slice(0, gt);
    const hole = parseHole(text.slice(gt + 1), profileOf(board));
    return boardHole(board, hole);
  };

  for (const pw of spec.presetWires ?? []) {
    addWire(parsePresetEndpoint(pw.from), parsePresetEndpoint(pw.to), !!pw.solder);
  }

  const freeRailHole = (board: string, bank: 'top' | 'bottom', polarity: '+' | '-', preferIndex: number): RailHole => {
    const rCount = profileOf(board).railHoles;
    for (let delta = 0; delta < rCount; delta++) {
      for (const idx of [preferIndex - delta, preferIndex + delta]) {
        if (idx < 1 || idx > rCount) continue;
        const h: RailHole = { kind: 'rail', bank, polarity, index: idx };
        if (!usedHoles.has(holeKey(board, h))) return h;
      }
    }
    throw new Error(`No free rail hole on ${board}:${bank}${polarity}`);
  };

  // Strap top/bottom rails ONLY on MCU breadboards (NEVER on ISO boards or perf-az18!).
  for (const board of spec.boards) {
    if (spec.isoBoards.has(board) || profileOf(board).railHoles === 0) continue;
    const rCount = profileOf(board).railHoles;
    addWire(
      boardHole(board, freeRailHole(board, 'top', '+', rCount)),
      boardHole(board, freeRailHole(board, 'bottom', '+', rCount)),
    );
    addWire(
      boardHole(board, freeRailHole(board, 'top', '-', Math.max(1, rCount - 2))),
      boardHole(board, freeRailHole(board, 'bottom', '-', Math.max(1, rCount - 2))),
    );
  }

  const pinEndpoint = (pinRef: string): Endpoint => {
    const dot = pinRef.indexOf('.');
    const ref = pinRef.slice(0, dot);
    const pin = pinRef.slice(dot + 1);
    const r = rigidPlacements.find((p) => p.ref === ref);
    if (r) return boardHole(r.boardId, pinHole(r, pin));
    const f = flexPlacements.find((p) => p.ref === ref);
    if (f) {
      const idx = f.def.leads.indexOf(pin as (typeof f.def.leads)[number]);
      return boardHole(f.boardId, f.at[idx]!);
    }
    return { kind: 'off-board', ref: pinRef };
  };

  const endpointWorldX = (ep: Endpoint): number | undefined => {
    if (isBoardHole(ep)) {
      const b = deskBoardPos.get(ep.boardId) ?? { x: 0, z: 0 };
      return b.x + holePosition(ep.hole, optsOf(ep.boardId)).x;
    }
    const ref = ep.ref.slice(0, ep.ref.indexOf('.'));
    const off = netlist.offBoard.find((p) => p.ref === ref);
    return off?.at.x;
  };

  const bodiesByBoard = new Map(spec.boards.map((b) => [b, mainHorizontalBodies(b)]));

  const pickFreeHoleInStrip = (
    board: string,
    hole: Hole,
    allowAdjacentToFlex: boolean,
    preferWorldX?: number,
  ): Hole | null => {
    const bo = optsOf(board);
    const bPos = deskBoardPos.get(board) ?? { x: 0, z: 0 };
    if (hole.kind === 'rail') {
      const rCount = bo.profile!.railHoles;
      const free: RailHole[] = [];
      for (let i = 1; i <= rCount; i++) {
        const h: RailHole = { kind: 'rail', bank: hole.bank, polarity: hole.polarity, index: i };
        if (!usedHoles.has(holeKey(board, h))) free.push(h);
      }
      if (free.length === 0) return null;
      if (preferWorldX === undefined) return free[0]!;
      free.sort(
        (a, b) =>
          Math.abs(bPos.x + holePosition(a, bo).x - preferWorldX) -
          Math.abs(bPos.x + holePosition(b, bo).x - preferWorldX),
      );
      return free[0]!;
    }
    if (hole.kind === 'perf') {
      // Pad-per-hole perfboard: top-side wires must NEVER share a hole with a component pin or another wire.
      const hk = holeKey(board, hole);
      return usedHoles.has(hk) || blockedByBody.has(hk) ? null : hole;
    }
    const half = isUpperRow(hole.row) ? 'u' : 'l';
    const stripAll = mainHolesOfNode(hole.col, half);
    const occupiedRowsInStrip = stripAll
      .filter((h) => usedHoles.has(holeKey(board, h)) || blockedByBody.has(holeKey(board, h)))
      .map((h) => ROWS.indexOf(h.row));
    const candidates = stripAll.filter((h) => {
      const hk = holeKey(board, h);
      return !isUnderPico(board, h) && !usedHoles.has(hk) && !blockedByBody.has(hk);
    });
    const bodies = bodiesByBoard.get(board) ?? [];
    const leads = flexLeadsByBoard.get(board) ?? [];
    const scored = candidates
      .filter((h) => !bodyBlocksHole(bodies, h))
      .map((h) => {
        const adjacent = leads.some((l) => isDupontAgainstFlexLead(h, l));
        const rIdx = ROWS.indexOf(h.row);
        // Maximize minimum row distance from every occupied/body hole on this strip (exploit full 5-hole strip!).
        const minRowGap =
          occupiedRowsInStrip.length > 0 ? Math.min(...occupiedRowsInStrip.map((o) => Math.abs(rIdx - o))) : 4;
        return { h, adjacent, cost: (adjacent ? 100 : 0) - minRowGap * 12 + rowCost(h) };
      })
      .filter((c) => allowAdjacentToFlex || !c.adjacent)
      .sort((a, b) => a.cost - b.cost);
    return scored[0]?.h ?? null;
  };

  const islandMeanWorldX = (pins: readonly string[]): number | undefined => {
    const xs = pins.map((p) => endpointWorldX(pinEndpoint(p))).filter((x): x is number => x !== undefined);
    return xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined;
  };

  const endpointWorldXZ = (ep: Endpoint): { x: number; z: number } | undefined => {
    if (isBoardHole(ep)) {
      const b = deskBoardPos.get(ep.boardId) ?? { x: 0, z: 0 };
      const p = holePosition(ep.hole, optsOf(ep.boardId));
      // Desk Z is inverted from compile Z (compile +z = top, desk -z = top).
      return { x: b.x + p.x, z: b.z - p.z };
    }
    const ref = ep.ref.slice(0, ep.ref.indexOf('.'));
    const off = netlist.offBoard.find((p) => p.ref === ref);
    return off ? { x: off.at.x, z: off.at.z } : undefined;
  };

  const pickLandingForIsland = (
    pins: readonly string[],
    preferredBoard?: string,
    preferWorldX?: number,
    preferWorldZ?: number,
  ): Endpoint => {
    const eps = pins.map(pinEndpoint);
    const sortedBoardEps = eps.filter(isBoardHole).sort((a, b) => {
      const pa = preferredBoard && a.boardId === preferredBoard ? 0 : 1;
      const pb = preferredBoard && b.boardId === preferredBoard ? 0 : 1;
      if (pa !== pb) return pa - pb;
      const ra = a.hole.kind === 'rail' ? 0 : 1;
      const rb = b.hole.kind === 'rail' ? 0 : 1;
      if (ra !== rb) return ra - rb;
      if (preferWorldX !== undefined) {
        const wa = endpointWorldXZ(a) ?? { x: 0, z: 0 };
        const wb = endpointWorldXZ(b) ?? { x: 0, z: 0 };
        const da =
          preferWorldZ !== undefined
            ? Math.hypot(wa.x - preferWorldX, wa.z - preferWorldZ)
            : Math.abs(wa.x - preferWorldX);
        const db =
          preferWorldZ !== undefined
            ? Math.hypot(wb.x - preferWorldX, wb.z - preferWorldZ)
            : Math.abs(wb.x - preferWorldX);
        return da - db;
      }
      return 0;
    });

    for (const allowAdj of [false, true]) {
      for (const ep of sortedBoardEps) {
        const free = pickFreeHoleInStrip(ep.boardId, ep.hole, allowAdj, preferWorldX);
        if (free) return boardHole(ep.boardId, free);
      }
    }
    const off = eps.find((e) => !isBoardHole(e));
    if (off) return off;
    const netName = pins.map((p) => declaredNetOfPin.get(p)).find(Boolean);
    if (netName) {
      for (const board of spec.boards) {
        for (const [railTag, rn] of Object.entries(spec.boardRails[board] ?? {})) {
          if (rn !== netName) continue;
          const bank = railTag.startsWith('top') ? 'top' : 'bottom';
          const polarity = railTag.endsWith('+') ? '+' : '-';
          const rHole = freeRailHole(board, bank, polarity, 1);
          return boardHole(board, rHole);
        }
      }
      for (const board of spec.boards) {
        for (const h of boardHolesCache.get(board) ?? []) {
          if (h.kind === 'rail' || isUnderPico(board, h)) continue;
          if (h.kind === 'main' && board === spec.picoBoard && spec.picoColRange && h.col <= spec.picoColRange[1]) {
            continue;
          }
          const hk = holeKey(board, h);
          if (usedHoles.has(hk) || blockedByBody.has(hk)) continue;
          const owner = stripOwner.get(stripKey(board, h));
          if (owner !== undefined && owner !== netName && !owner.startsWith('__')) continue;
          return boardHole(board, h);
        }
      }
    }
    throw new Error(`No free landing hole for island {${pins.join(', ')}}`);
  };

  const currentCircuit = (): Circuit => ({
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid: rigidPlacements,
    flexible: flexPlacements,
    offBoard: [...netlist.offBoard],
    wires,
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  });

  // Connect each breadboard power strip ONCE to its board's nearest rail (perf-az18 has NO rails).
  const stripsWiredToRail = new Set<string>();
  for (const board of spec.boards) {
    const bp = profileOf(board);
    if (bp.kind === 'perf-az18') continue;

    for (const [railTag, netName] of Object.entries(spec.boardRails[board] ?? {})) {
      if (!netName) continue;
      const declared = netlist.nets.find((n) => n.name === netName);
      if (!declared) continue;
      const bank = railTag.startsWith('top') ? 'top' : 'bottom';
      const polarity = railTag.endsWith('+') ? '+' : '-';

      for (const pin of declared.pins) {
        const ep = pinEndpoint(pin);
        if (!isBoardHole(ep) || ep.boardId !== board || ep.hole.kind !== 'main') continue;
        const wantBank = isUpperRow(ep.hole.row) ? 'top' : 'bottom';
        if (!spec.isoBoards.has(board) && bank !== wantBank) continue;

        const sk = stripKey(board, ep.hole);
        if (stripsWiredToRail.has(sk)) continue;

        const landing = pickFreeHoleInStrip(board, ep.hole, false) ?? pickFreeHoleInStrip(board, ep.hole, true);
        if (!landing) continue;
        const nearIdx = Math.min(bp.railHoles, Math.max(1, Math.round((ep.hole.col / bp.columns) * bp.railHoles)));
        const rHole = freeRailHole(board, bank, polarity, nearIdx);
        addWire(boardHole(board, landing), boardHole(board, rHole));
        stripsWiredToRail.add(sk);
      }
    }
  }

  // Bridge all remaining disconnected islands of every declared net.
  for (const net of netlist.nets) {
    for (let guard = 0; guard < 80; guard++) {
      const ext = extractNets(currentCircuit(), opts);
      const groups = new Map<string, string[]>();
      for (const pin of net.pins) {
        const id = ext.netOfPin.get(pin);
        if (id === undefined) continue;
        groups.set(id, [...(groups.get(id) ?? []), pin]);
      }
      if (groups.size <= 1) break;

      const islands = [...groups.values()].sort((a, b) => {
        const aOnBoard = a.some((p) => isBoardHole(pinEndpoint(p))) ? 0 : 1;
        const bOnBoard = b.some((p) => isBoardHole(pinEndpoint(p))) ? 0 : 1;
        if (aOnBoard !== bOnBoard) return aOnBoard - bOnBoard;
        return b.length - a.length;
      });

      const primary = islands[0]!;
      const secondary = islands[1]!;

      // If either island lives on a perf-az18 board, land on its dedicated free edge pad!
      const landingFor = (
        island: readonly string[],
        prefBoard: string | undefined,
        preferX: number | undefined,
      ): Endpoint => {
        const perfSpec = spec.perfLandingPads?.[net.name];
        if (
          perfSpec &&
          island.some((p) => {
            const ep = pinEndpoint(p);
            return isBoardHole(ep) && ep.boardId === perfSpec.board;
          })
        ) {
          const h = parseHole(perfSpec.hole, profileOf(perfSpec.board));
          if (!usedHoles.has(holeKey(perfSpec.board, h))) {
            return boardHole(perfSpec.board, h);
          }
        }
        return pickLandingForIsland(island, prefBoard, preferX);
      };

      const primaryBoards = new Set(
        primary
          .map(pinEndpoint)
          .filter(isBoardHole)
          .map((e) => e.boardId),
      );
      const secondaryBoard = secondary
        .map(pinEndpoint)
        .filter(isBoardHole)
        .map((e) => e.boardId)[0];
      const prefBoard = secondaryBoard && primaryBoards.has(secondaryBoard) ? secondaryBoard : undefined;

      const secX = islandMeanWorldX(secondary);
      const priX = islandMeanWorldX(primary);
      const fromEp = landingFor(primary, prefBoard, secX);
      const fromX = endpointWorldX(fromEp) ?? priX;
      const toEp = landingFor(secondary, prefBoard, fromX);
      addWire(fromEp, toEp);
    }
  }

  const finalCircuit = currentCircuit();
  const lvs = runLvs(finalCircuit, boardOptionsFromDoc(doc));
  const placeFindings = checkPlacement(finalCircuit, boardOptionsFromDoc(doc)).filter((f) => f.severity === 'error');
  if (lvs.findings.length > 0 || placeFindings.length > 0) {
    const msgs = [
      ...lvs.findings.map((f) => `LVS ${f.severity} [${f.code}] ${f.ref}: ${f.message}`),
      ...placeFindings.map((f) => `PLACE ${f.severity} [${f.code}] ${f.ref}: ${f.message}`),
    ];
    throw new Error(`Verification failed for ${doc.name}:\n${msgs.join('\n')}`);
  }

  const formatEp = (ep: Endpoint): string => {
    if (!isBoardHole(ep)) return ep.ref;
    const h = formatHole(ep.hole);
    return multiBoard ? `${ep.boardId}>${h}` : h;
  };

  return {
    placement: placementOut,
    wires: wires.map((w) =>
      w.solder ? [formatEp(w.from), formatEp(w.to), 'solder'] : [formatEp(w.from), formatEp(w.to)],
    ),
  };
};

/** Full post-compile audit on the emitted CircuitDoc: 0 LVS, 0 hole collisions, 0 wires under Pico. */
const auditEmittedYaml = (yamlText: string, label: string, spec: LayoutSpec): void => {
  const { doc, lvs, layout } = compileFromYaml(yamlText);
  if (lvs.findings.length > 0) {
    throw new Error(`${label}: LVS findings after compileFromYaml`);
  }
  const placeErrors = checkPlacement(layout, { profile: spec.profile }).filter((f) => f.severity === 'error');
  if (placeErrors.length > 0) {
    throw new Error(
      `${label}: placement errors after compileFromYaml:\n${placeErrors.map((f) => f.message).join('\n')}`,
    );
  }
  const holes = new Map<string, string[]>();
  for (const p of doc.parts) {
    p.pins.forEach((pin, i) => {
      if (/^J\d/.test(pin.board)) return;
      const k = `${pin.board}:${pin.hole}`;
      holes.set(k, [...(holes.get(k) ?? []), `${p.id}[${i}]`]);
    });
  }
  for (const w of doc.wires) {
    if (w.solder) continue;
    for (const end of [w.a, w.b]) {
      if (/^J\d/.test(end.board)) continue;
      const k = `${end.board}:${end.hole}`;
      holes.set(k, [...(holes.get(k) ?? []), w.id]);
      if (spec.picoBoard && spec.picoColRange && end.board === spec.picoBoard) {
        const m = /^([d-g])(\d+)$/.exec(end.hole);
        if (m && Number(m[2]) >= spec.picoColRange[0] && Number(m[2]) <= spec.picoColRange[1]) {
          throw new Error(`${label}: wire ${w.id} landed under Pico at ${end.board}:${end.hole}`);
        }
      }
    }
  }
  const collisions = [...holes.entries()].filter(([, users]) => users.length > 1);
  if (collisions.length > 0) {
    throw new Error(
      `${label}: hole collisions in emitted JSON: ${collisions.map(([k, u]) => `${k}=${u.join(',')}`).join('; ')}`,
    );
  }

  // Planar single-sided solder-trace audit on perf-az18: no two underside traces of DIFFERENT nets
  // may share or cross any intermediate pad.
  const connAudit = new Connectivity(doc);
  const solderNetAtPad = new Map<string, number>();
  for (const w of doc.wires) {
    if (!w.solder) continue;
    if (w.a.board !== w.b.board) {
      throw new Error(`${label}: solder trace ${w.id} spans two boards`);
    }
    const ha = parseHole(w.a.hole, PERF_AZ18_PROFILE);
    const hb = parseHole(w.b.hole, PERF_AZ18_PROFILE);
    if (ha.kind !== 'perf' || hb.kind !== 'perf') {
      throw new Error(`${label}: solder trace ${w.id} must be on a perf-az18 board`);
    }
    if (ha.col !== hb.col && ha.row !== hb.row) {
      throw new Error(`${label}: solder trace ${w.id} (${w.a.hole}→${w.b.hole}) must be horizontal or vertical`);
    }
    const net = connAudit.netOf(w.a);
    const dc = Math.sign(hb.col - ha.col);
    const dr = Math.sign(hb.row - ha.row);
    for (let col = ha.col, row = ha.row; ; col += dc, row += dr) {
      const padKey = `${w.a.board}:${col},${row}`;
      const prev = solderNetAtPad.get(padKey);
      if (prev !== undefined && prev !== net) {
        throw new Error(`${label}: planar solder-trace crossing at ${padKey} (wire ${w.id})`);
      }
      solderNetAtPad.set(padKey, net);
      if (col === hb.col && row === hb.row) break;
    }
  }

  // Real 3D body-clearance audit using bredbord's own coveredHoles() engine!
  const covered = coveredHoles(doc);
  const bodyViolations: string[] = [];
  for (const w of doc.wires) {
    for (const end of [w.a, w.b]) {
      const k = circuitHoleKey(end);
      if (covered.has(k)) bodyViolations.push(`wire ${w.id} at ${k} pokes through ${covered.get(k)}`);
    }
  }
  for (const p of doc.parts) {
    for (const pin of p.pins) {
      const k = circuitHoleKey(pin);
      if (covered.has(k) && covered.get(k) !== p.id) {
        bodyViolations.push(`part ${p.id} at ${k} pokes through ${covered.get(k)}`);
      }
    }
  }
  if (bodyViolations.length > 0) {
    throw new Error(`${label}: 3D coveredHoles violations:\n${bodyViolations.join('\n')}`);
  }

  // Round-trip through bredbord's own readDoc() + Connectivity engine: 0 notes, all parts & wires intact.
  const loaded = readDoc(JSON.parse(JSON.stringify(doc)));
  if ('error' in loaded) {
    throw new Error(`${label}: readDoc failed: ${loaded.error}`);
  }
  if (loaded.notes.length > 0) {
    throw new Error(`${label}: readDoc notes: ${loaded.notes.join('; ')}`);
  }
  if (loaded.doc.parts.length !== doc.parts.length || loaded.doc.wires.length !== doc.wires.length) {
    throw new Error(
      `${label}: readDoc dropped items (${loaded.doc.parts.length}/${doc.parts.length} parts, ${loaded.doc.wires.length}/${doc.wires.length} wires)`,
    );
  }
  const u9 = loaded.doc.parts.find((p) => p.id === 'U9');
  if (u9 && u9.pins.length >= 4) {
    const conn = new Connectivity(loaded.doc);
    if (conn.connected(u9.pins[0]!, u9.pins[2]!) || conn.connected(u9.pins[1]!, u9.pins[3]!)) {
      throw new Error(`${label}: Connectivity violated galvanic isolation across U9`);
    }
  }
};

const root = resolve(import.meta.dirname, '..');

// ---- Build 3-board perfboard layouts ----
const perfTargets: { inFile: string; outFile: string; boards: string[]; title: string }[] = [
  {
    inFile: 'circuits/clocker/clocker-perfboard-card-a.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-card-a.yaml',
    boards: ['card-a'],
    title: 'clocker-perfboard — card A (layout)',
  },
  {
    inFile: 'circuits/clocker/clocker-perfboard-card-b.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-card-b.yaml',
    boards: ['card-b'],
    title: 'clocker-perfboard — card B (layout)',
  },
  {
    inFile: 'circuits/clocker/clocker-perfboard-iso.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-iso.yaml',
    boards: ['board-iso'],
    title: 'clocker-perfboard — board ISO (layout)',
  },
  {
    inFile: 'circuits/clocker/clocker-perfboard.netlist.yaml',
    outFile: 'circuits/clocker/clocker-perfboard-desk.yaml',
    boards: ['card-a', 'card-b', 'board-iso'],
    title: 'clocker-perfboard (3 boards: A + B + ISO)',
  },
];

if (process.env.CLOCKER_LAYOUT_SKIP_PERF !== '1') {
  for (const target of perfTargets) {
    const doc = parseYaml(readFileSync(resolve(root, target.inFile), 'utf8')) as NetlistDoc;
    const spec: LayoutSpec = {
      profile: PERMA1609_PROFILE,
      boards: target.boards,
      isoBoards: new Set(['board-iso']),
      picoBoard: target.boards.includes('card-a') ? 'card-a' : undefined,
      picoColRange: [1, 20],
      rigidAnchors: PERF_RIGID,
      flexBoard: PERF_FLEX,
      boardRails: PERF_RAILS,
    };
    const { placement, wires } = solveDocument(doc, spec);
    const outDoc: NetlistDoc = { ...doc, name: target.title, placement, wires };
    const yamlText = stringifyYaml(outDoc, { lineWidth: 0 });
    auditEmittedYaml(yamlText, target.outFile, spec);
    writeFileSync(resolve(root, target.outFile), yamlText);
    console.log(
      `OK ${target.outFile} — ${Object.keys(placement).length} placed parts, ${wires.length} wires (audited clean)`,
    );
  }
}

// ---- Build 2× bb830 full-breadboard bench prototype ----
if (process.env.CLOCKER_LAYOUT_SKIP_BB830 !== '1') {
  const combined = parseYaml(
    readFileSync(resolve(root, 'circuits/clocker/clocker-perfboard.netlist.yaml'), 'utf8'),
  ) as NetlistDoc;

  const parts = Object.fromEntries(
    Object.entries(combined.parts ?? {}).map(([ref, spec]) => {
      if (spec.offBoard !== undefined && ref in BB830_OFF_BOARD_POS) {
        return [ref, { ...spec, offBoard: BB830_OFF_BOARD_POS[ref] }];
      }
      return [ref, spec];
    }),
  );

  const bbDoc: NetlistDoc = {
    ...combined,
    name: 'clocker — full breadboard prototype (2× bb830)',
    meta: {
      project: 'clocker',
      board: 'bb830',
      desk: {
        boards: [
          { id: 'bb-mcu', type: 'bb830', x: 0, z: 0 },
          { id: 'bb-iso', type: 'bb830', x: 0, z: -80 },
        ],
      },
    },
    board: { kind: 'bb830' },
    parts,
  };

  const bbSpec: LayoutSpec = {
    profile: BB830_PROFILE,
    boards: ['bb-mcu', 'bb-iso'],
    isoBoards: new Set(['bb-iso']),
    picoBoard: 'bb-mcu',
    picoColRange: [1, 20],
    rigidAnchors: BB830_RIGID,
    flexBoard: BB830_FLEX,
    boardRails: BB830_RAILS,
  };

  const { placement, wires } = solveDocument(bbDoc, bbSpec);
  const outDoc: NetlistDoc = { ...bbDoc, placement, wires };
  const yamlText = stringifyYaml(outDoc, { lineWidth: 0 });
  const outFile = 'circuits/clocker/clocker-breadboard-2x830.yaml';
  auditEmittedYaml(yamlText, outFile, bbSpec);
  writeFileSync(resolve(root, outFile), yamlText);
  console.log(`OK ${outFile} — ${Object.keys(placement).length} placed parts, ${wires.length} wires (audited clean)`);
}

// ---- 2b) 2× Adafruit Perma-Proto Full (60 cols): same partition as bb830, RV1 shifted inboard ----

const PERMA_FULL_RIGID: Readonly<Record<string, { board: string; at: string }>> = Object.fromEntries(
  Object.entries(BB830_RIGID).map(([ref, v]) => [
    ref,
    {
      board: v.board === 'bb-mcu' ? 'perma-mcu' : 'perma-iso',
      // 60-col perma: RV1 at 58b (pins 58–60); U8 @ 54f still uses col 57 — keep one column gap.
      at: ref === 'RV1' ? '58b' : v.at,
    },
  ]),
);

const PERMA_FULL_FLEX: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(BB830_FLEX).map(([ref, board]) => [ref, board === 'bb-mcu' ? 'perma-mcu' : 'perma-iso']),
);

const PERMA_FULL_RAILS: Readonly<Record<string, RailMap>> = {
  'perma-mcu': BB830_RAILS['bb-mcu'],
  'perma-iso': BB830_RAILS['bb-iso'],
};

if (process.env.CLOCKER_LAYOUT_SKIP_PERMA !== '1') {
  const combined = parseYaml(
    readFileSync(resolve(root, 'circuits/clocker/clocker-perfboard.netlist.yaml'), 'utf8'),
  ) as NetlistDoc;

  const parts = Object.fromEntries(
    Object.entries(combined.parts ?? {}).map(([ref, spec]) => {
      if (spec.offBoard !== undefined && ref in BB830_OFF_BOARD_POS) {
        return [ref, { ...spec, offBoard: BB830_OFF_BOARD_POS[ref] }];
      }
      return [ref, spec];
    }),
  );

  const permaDoc: NetlistDoc = {
    ...combined,
    name: 'clocker — 2× Perma-Proto Full (#1606)',
    meta: {
      project: 'clocker',
      board: 'perma-full',
      desk: {
        boards: [
          { id: 'perma-mcu', type: 'perma-full', x: 0, z: 0 },
          { id: 'perma-iso', type: 'perma-full', x: 0, z: -80 },
        ],
      },
    },
    board: { kind: 'perma-full' },
    parts,
  };

  const permaSpec: LayoutSpec = {
    profile: PERMA_FULL_PROFILE,
    boards: ['perma-mcu', 'perma-iso'],
    isoBoards: new Set(['perma-iso']),
    picoBoard: 'perma-mcu',
    picoColRange: [1, 20],
    rigidAnchors: PERMA_FULL_RIGID,
    flexBoard: PERMA_FULL_FLEX,
    boardRails: PERMA_FULL_RAILS,
  };

  const { placement, wires } = solveDocument(permaDoc, permaSpec);
  const outDoc: NetlistDoc = { ...permaDoc, placement, wires };
  const yamlText = stringifyYaml(outDoc, { lineWidth: 0 });
  const outFile = 'circuits/clocker/clocker-perma-full-2x.yaml';
  auditEmittedYaml(yamlText, outFile, permaSpec);
  writeFileSync(resolve(root, outFile), yamlText);
  const { doc } = compileFromYaml(yamlText);
  const jsonText = `${JSON.stringify(doc, null, 2)}\n`;
  for (const dir of ['agent-out', 'public/circuits']) {
    const output = resolve(root, dir);
    mkdirSync(output, { recursive: true });
    writeFileSync(resolve(output, 'clocker-perma-full-2x.breadboard.json'), jsonText);
  }
  console.log(`OK ${outFile} — ${Object.keys(placement).length} placed parts, ${wires.length} wires (audited clean)`);
}

// ---- 3) 3-board bench prototype (2× bb400 + 1× perf-az18 A–Z × 1–18) ----
if (process.env.CLOCKER_LAYOUT_SKIP_3X30 !== '1') {
  const combined = parseYaml(
    readFileSync(resolve(root, 'circuits/clocker/clocker-perfboard.netlist.yaml'), 'utf8'),
  ) as NetlistDoc;

  const BENCH_3X30_OFF_BOARD_POS: Readonly<Record<string, { x: number; y: number; z: number }>> = {
    J1: { x: -34, y: 0, z: -92 },
    J2: { x: -17, y: 0, z: -92 },
    J3: { x: 0, y: 0, z: -92 },
    J4: { x: 17, y: 0, z: -92 },
    J5: { x: 34, y: 0, z: -92 },
    J6: { x: 116, y: 0, z: 20 },
    J7: { x: 116, y: 0, z: 50 },
  };

  const BENCH_3X30_RIGID: Readonly<Record<string, { board: string; at: string }>> = {
    // bb-mcu (bb400, 30 cols): Pico 1..20, U1 21..27, RV1 28..30
    A1: { board: 'bb-mcu', at: '1h' },
    U1: { board: 'bb-mcu', at: '21f' },
    RV1: { board: 'bb-mcu', at: '28b' },

    // bb-run (bb400, 30 cols): U10 1..7, Q1 10..12, U8 15..18 (BOB-13655), U2 21..27
    U10: { board: 'bb-run', at: '1f' },
    Q1: { board: 'bb-run', at: '10g' },
    U8: { board: 'bb-run', at: '15f' },
    U2: { board: 'bb-run', at: '21f' },

    // bb-iso (perf-az18, A..Z × 1..18): all 6 ICs neatly spaced along A–Z straddling rows 8 & 11 (galvanic gap rows 9–10)
    U9: { board: 'bb-iso', at: 'A11' },
    U3: { board: 'bb-iso', at: 'E11' },
    U4: { board: 'bb-iso', at: 'I11' },
    U5: { board: 'bb-iso', at: 'M11' },
    U6: { board: 'bb-iso', at: 'Q11' },
    U7: { board: 'bb-iso', at: 'U11' },
  };

  const BENCH_3X30_FLEX: Readonly<Record<string, string>> = {
    D1: 'bb-mcu',
    R8: 'bb-mcu',
    R21: 'bb-mcu',
    R22: 'bb-mcu',
    R23: 'bb-mcu',
    R24: 'bb-mcu',
    R27: 'bb-mcu',
    C1: 'bb-mcu',
    C14: 'bb-mcu',
    C15: 'bb-mcu',

    D2: 'bb-run',
    R6: 'bb-run',
    R7: 'bb-run',
    R9: 'bb-run',
    R10: 'bb-run',
    R25: 'bb-run',
    R26: 'bb-run',
    R28: 'bb-run',
    C2: 'bb-run',
    C12: 'bb-run',
    C13: 'bb-run',
    C16: 'bb-run',

    R1: 'bb-iso',
    R2: 'bb-iso',
    R3: 'bb-iso',
    R4: 'bb-iso',
    R5: 'bb-iso',
    R11: 'bb-iso',
    R12: 'bb-iso',
    R13: 'bb-iso',
    R14: 'bb-iso',
    R15: 'bb-iso',
    R29: 'bb-iso',
    C3: 'bb-iso',
    C4: 'bb-iso',
    C5: 'bb-iso',
    C6: 'bb-iso',
    C7: 'bb-iso',
    C8: 'bb-iso',
    C9: 'bb-iso',
    C10: 'bb-iso',
    C11: 'bb-iso',
  };

  const BENCH_3X30_RAILS: Readonly<Record<string, RailMap>> = {
    'bb-mcu': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
    'bb-run': { 'top+': 'VBUS', 'top-': 'GND', 'bottom+': 'VBUS', 'bottom-': 'GND' },
  };

  // Explicit symmetric pad-per-hole layout on bb-iso (A–Z × 1–18, zero internal rails or strips):
  //   Strict 1-lead-per-hole rule everywhere! Every component pin and every top-side jumper wire
  //   has its own exclusive pad; connections between pads are 100% planar underside solder traces.
  //   ISO side (rows 1–8): R11..R15 bodies bridge over row 6 (+5V_ISO) & row 4 (GND_ISO) solder buses.
  //   Barrier (rows 9–10): empty galvanic clearance gap under U9 & U3..U7.
  //   MCU side (rows 11–18): row 18 GND solder bus + dedicated empty edge pads for incoming wires.
  const BENCH_3X30_FLEX_ANCHORS: Readonly<Record<string, { board: string; at: readonly [string, string] }>> = {
    // U9 ISO output decoupling + dummy load (1=+5V_ISO on row 6, 2=GND_ISO on row 4/2)
    R29: { board: 'bb-iso', at: ['A6', 'A2'] },
    C10: { board: 'bb-iso', at: ['B6', 'B4'] },
    C11: { board: 'bb-iso', at: ['D6', 'D4'] },
    // 5× TLP2355 ISO decoupling caps (1=+5V_ISO on row 6, 2=GND_ISO on row 4)
    C3: { board: 'bb-iso', at: ['E6', 'E4'] },
    C4: { board: 'bb-iso', at: ['I6', 'I4'] },
    C5: { board: 'bb-iso', at: ['M6', 'M4'] },
    C6: { board: 'bb-iso', at: ['Q6', 'Q4'] },
    C7: { board: 'bb-iso', at: ['U6', 'U4'] },
    // 5× 1 kΩ output resistors (1=CLKk_ISO on row 7, 2=CLKk_OUT on row 3; body flies over rows 6..4!)
    R11: { board: 'bb-iso', at: ['F7', 'F3'] },
    R12: { board: 'bb-iso', at: ['J7', 'J3'] },
    R13: { board: 'bb-iso', at: ['N7', 'N3'] },
    R14: { board: 'bb-iso', at: ['R7', 'R3'] },
    R15: { board: 'bb-iso', at: ['V7', 'V3'] },
    // U9 MCU input decoupling — clear of SIP body at A11 (B11=+VIN, A11=GND)
    C8: { board: 'bb-iso', at: ['V15', 'W15'] },
    C9: { board: 'bb-iso', at: ['V17', 'W17'] },
    // 5× 680 Ω LED input resistors (1=BUFFERED row 16, 2=LED_A row 12 right next to pin 1 on row 11)
    R1: { board: 'bb-iso', at: ['E16', 'E12'] },
    R2: { board: 'bb-iso', at: ['I16', 'I12'] },
    R3: { board: 'bb-iso', at: ['M16', 'M12'] },
    R4: { board: 'bb-iso', at: ['Q16', 'Q12'] },
    R5: { board: 'bb-iso', at: ['U16', 'U12'] },
  };

  const s = (a: string, b: string): PresetWire => ({ from: `bb-iso>${a}`, to: `bb-iso>${b}`, solder: true });
  const j = (from: string, to: string): PresetWire => ({ from, to, solder: false });

  const BENCH_3X30_PRESET_WIRES: readonly PresetWire[] = [
    // --- ISO side underside solder traces (100% planar, zero crossings!) ---
    // +5V_ISO spine along row 6 + column drops from BOB DIP 8 (VCC).
    s('A6', 'B6'),
    s('B6', 'D6'),
    s('D6', 'E6'),
    s('E6', 'G6'),
    s('G6', 'I6'),
    s('I6', 'K6'),
    s('K6', 'M6'),
    s('M6', 'O6'),
    s('O6', 'Q6'),
    s('Q6', 'S6'),
    s('S6', 'U6'),
    s('U6', 'W6'),
    s('E8', 'E6'),
    s('I8', 'I6'),
    s('M8', 'M6'),
    s('Q8', 'Q6'),
    s('U8', 'U6'),
    // GND_ISO spine along row 4 + R29 drop (A2→B2→B4 around R29) + jack sleeve pads on row 2.
    s('A2', 'B2'),
    s('B2', 'B4'),
    s('B4', 'C4'),
    s('C4', 'D4'),
    s('D4', 'E4'),
    s('E4', 'G4'),
    s('G4', 'I4'),
    s('I4', 'K4'),
    s('K4', 'M4'),
    s('M4', 'O4'),
    s('O4', 'Q4'),
    s('Q4', 'S4'),
    s('S4', 'U4'),
    s('U4', 'W4'),
    s('E4', 'E2'),
    s('I4', 'I2'),
    s('M4', 'M2'),
    s('Q4', 'Q2'),
    s('U4', 'U2'),
    s('C11', 'C8'),
    // BOB DIP 6 (GND_ISO) → dedicated top-side jumper pads on row 7.
    s('G8', 'G7'),
    s('K8', 'K7'),
    s('O8', 'O7'),
    s('S8', 'S7'),
    s('W8', 'W7'),
    // BOB DIP 7 (VO, row 8) → R11..R15.1 (row 7), R11..R15.2 (row 3) → jack tip pads (row 2).
    s('F8', 'F7'),
    s('J8', 'J7'),
    s('N8', 'N7'),
    s('R8', 'R7'),
    s('V8', 'V7'),
    s('F3', 'F2'),
    s('J3', 'J2'),
    s('N3', 'N2'),
    s('R3', 'R2'),
    s('V3', 'V2'),

    // --- MCU side underside solder traces (100% planar, zero crossings!) ---
    // VBUS / MCU GND off U9 SIP pins via underside only (top-side wires never share pin holes)
    s('B11', 'B13'),
    s('V12', 'V15'),
    s('V15', 'V16'),
    s('V16', 'V17'),
    s('A11', 'A13'),
    s('A13', 'A18'),
    s('D11', 'D6'),
    // GND column drops (G, K, O, S, W) → unobstructed row 18 bus; decoupler GND at Z14/Z16
    s('W15', 'W18'),
    s('W17', 'W18'),
    s('A18', 'B18'),
    s('G11', 'G18'),
    s('K11', 'K18'),
    s('O11', 'O18'),
    s('S11', 'S18'),
    s('W11', 'W18'),
    s('B18', 'D18'),
    s('D18', 'G18'),
    s('G18', 'K18'),
    s('K18', 'O18'),
    s('O18', 'S18'),
    s('S18', 'W18'),
    // 1-pad solder bridges: LED anode (pin 1, row 11) → R1..R5.2 (row 12), R1..R5.1 (row 16) → input pads (row 17)
    s('E11', 'E12'),
    s('I11', 'I12'),
    s('M11', 'M12'),
    s('Q11', 'Q12'),
    s('U11', 'U12'),
    s('E16', 'E17'),
    s('I16', 'I17'),
    s('M16', 'M17'),
    s('Q16', 'Q17'),
    s('U16', 'U17'),

    // --- Top-side insulated jumpers on bb-iso (every end in its OWN exclusive empty hole!) ---
    j('bb-iso>B13', 'bb-iso>V12'),
    j('bb-iso>C8', 'bb-iso>C4'),
    // 5 short black jumpers bridging GND_ISO cleanly OVER the row 6 +5V_ISO underside bus
    j('bb-iso>G7', 'bb-iso>G4'),
    j('bb-iso>K7', 'bb-iso>K4'),
    j('bb-iso>O7', 'bb-iso>O4'),
    j('bb-iso>S7', 'bb-iso>S4'),
    j('bb-iso>W7', 'bb-iso>W4'),
    // 10 straight panel jack leads from row 2 dedicated empty pads to J1..J5
    j('bb-iso>E2', 'J1.sleeve'),
    j('bb-iso>F2', 'J1.tip'),
    j('bb-iso>I2', 'J2.sleeve'),
    j('bb-iso>J2', 'J2.tip'),
    j('bb-iso>M2', 'J3.sleeve'),
    j('bb-iso>N2', 'J3.tip'),
    j('bb-iso>Q2', 'J4.sleeve'),
    j('bb-iso>R2', 'J4.tip'),
    j('bb-iso>U2', 'J5.sleeve'),
    j('bb-iso>V2', 'J5.tip'),
  ];

  const BENCH_3X30_PERF_LANDING_PADS: Readonly<Record<string, { board: string; hole: string }>> = {
    VBUS: { board: 'bb-iso', hole: 'V16' },
    GND: { board: 'bb-iso', hole: 'D18' },
    CLK1_BUFFERED: { board: 'bb-iso', hole: 'E17' },
    CLK2_BUFFERED: { board: 'bb-iso', hole: 'I17' },
    CLK3_BUFFERED: { board: 'bb-iso', hole: 'M17' },
    CLK4_BUFFERED: { board: 'bb-iso', hole: 'Q17' },
    RUN_BUFFERED: { board: 'bb-iso', hole: 'U17' },
  };

  const parts = Object.fromEntries(
    Object.entries(combined.parts ?? {}).map(([ref, spec]) => {
      if (spec.offBoard !== undefined && ref in BENCH_3X30_OFF_BOARD_POS) {
        return [ref, { ...spec, offBoard: BENCH_3X30_OFF_BOARD_POS[ref] }];
      }
      return [ref, spec];
    }),
  );

  const benchDoc: NetlistDoc = {
    ...combined,
    name: 'clocker — 3-board bench (2× bb400 + A–Z×18 perfboard)',
    meta: {
      project: 'clocker',
      board: 'bb400',
      desk: {
        boards: [
          { id: 'bb-mcu', type: 'bb400', x: -52, z: 36 },
          { id: 'bb-run', type: 'bb400', x: 52, z: 36 },
          { id: 'bb-iso', type: 'perf-az18', x: 0, z: -40 },
        ],
      },
    },
    board: { kind: 'bb400' },
    parts,
  };

  const benchSpec: LayoutSpec = {
    profile: BB400_PROFILE,
    boardProfiles: {
      'bb-mcu': BB400_PROFILE,
      'bb-run': BB400_PROFILE,
      'bb-iso': PERF_AZ18_PROFILE,
    },
    boards: ['bb-mcu', 'bb-run', 'bb-iso'],
    isoBoards: new Set(['bb-iso']),
    picoBoard: 'bb-mcu',
    picoColRange: [1, 20],
    rigidAnchors: BENCH_3X30_RIGID,
    flexBoard: BENCH_3X30_FLEX,
    flexAnchors: BENCH_3X30_FLEX_ANCHORS,
    presetWires: BENCH_3X30_PRESET_WIRES,
    perfLandingPads: BENCH_3X30_PERF_LANDING_PADS,
    boardRails: BENCH_3X30_RAILS,
    // Guide output resistors R11..R15 left-to-right under J1..J5 for clean non-crossing jack leads.
    flexTargetX: {
      R11: -28,
      R12: -14,
      R13: -4,
      R14: 10,
      R15: 26,
    },
  };

  const { placement, wires } = solveDocument(benchDoc, benchSpec);
  const outDoc: NetlistDoc = { ...benchDoc, placement, wires };
  const yamlText = stringifyYaml(outDoc, { lineWidth: 0 });
  const outYaml = 'circuits/clocker/clocker-breadboard-3x30.yaml';
  auditEmittedYaml(yamlText, outYaml, benchSpec);

  const { doc: compiledDoc } = compileFromYaml(yamlText);
  const jsonText = `${JSON.stringify(compiledDoc, null, 2)}\n`;

  for (const [rel, content] of [
    [outYaml, yamlText],
    ['agent-out/clocker-breadboard-3x30.breadboard.json', jsonText],
    ['public/circuits/clocker-breadboard-3x30.yaml', yamlText],
    ['public/circuits/clocker-breadboard-3x30.breadboard.json', jsonText],
  ] as const) {
    const abs = resolve(root, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  console.log(
    `OK ${outYaml} — ${Object.keys(placement).length} placed parts, ${wires.length} wires (audited clean + JSON emitted)`,
  );
}
