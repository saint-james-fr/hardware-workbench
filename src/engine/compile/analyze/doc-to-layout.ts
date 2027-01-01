import { formatHole, PERF_ROWS } from '../board/layout.js';
import type { CircuitDoc, HoleRef, PartDoc } from '../../circuit.js';
import { isDin5Pin, isJackTerminal } from '../../jack.js';
import { PARTS } from '../../parts.js';
import { bredbordNameToCompileHole } from '../emit/holes.js';
import { boardHole } from '../layout/board-endpoint.js';
import { footprintOfDeskDef } from '../catalog/registry.js';
import { CERAMIC_DISC, DIODE_AXIAL, LED_5MM, RESISTOR_QUARTER_WATT } from '../layout/parts-catalog.js';
import {
  ROW_SEQUENCE,
  pinHole,
  type FlexiblePart,
  type RigidPart,
  type RigidPlacement,
} from '../layout/parts-types.js';
import type { Circuit, Endpoint, FlexibleItem, OffBoardPart, WirePlacement } from '../layout/types.js';
import type { Hole } from '../board/layout.js';

const flexDefForBredbord = (defId: string): FlexiblePart | null => {
  switch (PARTS[defId]?.kind) {
    case 'resistor':
      return RESISTOR_QUARTER_WATT;
    case 'capacitor':
      return CERAMIC_DISC;
    case 'led':
      return LED_5MM;
    case 'diode':
      return DIODE_AXIAL;
    default:
      return null;
  }
};

const holeFromRef = (ref: HoleRef): Hole | null => {
  try {
    return bredbordNameToCompileHole(ref.hole);
  } catch {
    return null;
  }
};

const pinBoardId = (part: PartDoc, fallback: string): string => {
  const pin = part.pins[0];
  if (typeof pin === 'object' && pin !== null && 'board' in pin) return String(pin.board);
  return fallback;
};

const endpointFromRef = (ref: HoleRef, doc: CircuitDoc): Endpoint | null => {
  const hole = holeFromRef(ref);
  if (hole) return boardHole(ref.board, hole);
  const part = doc.parts.find((p) => p.id === ref.board);
  if (
    part &&
    PARTS[part.def]?.kind === 'jack' &&
    (part.def === 'din5-midi' ? isDin5Pin(ref.hole) : isJackTerminal(ref.hole))
  ) {
    return { kind: 'off-board', ref: `${ref.board}.${ref.hole}` };
  }
  return null;
};

/** Where a desk part's footprint is anchored, or null when its pins are not where the footprint puts them (turned around). */
export const rigidPlacementOf = (part: PartDoc, def: RigidPart): RigidPlacement | null => {
  const boardId = part.pins[0]?.board;
  const first = part.pins[0] === undefined ? null : holeFromRef(part.pins[0]);
  if (boardId === undefined || first === null || first.kind === 'rail') return null;
  if (part.pins.length !== def.pins.length || part.pins.some((pin) => pin.board !== boardId)) return null;
  const want = part.pins.map((pin) => {
    const hole = holeFromRef(pin);
    return hole === null ? '' : formatHole(hole);
  });
  const pin1 = def.pins[0]!;
  const col = first.col - pin1.dcol;
  // A perfboard has no channel, so there the anchor's row depends on the package's width: try them all.
  const anchors: RigidPlacement['anchor'][] =
    first.kind === 'perf'
      ? Array.from({ length: PERF_ROWS }, (_, i) => ({ kind: 'perf', col, row: i + 1 }))
      : ROW_SEQUENCE.filter((_, i) => i === ROW_SEQUENCE.indexOf(first.row) - pin1.drow).map((row) => ({
          kind: 'main',
          col,
          row,
        }));
  for (const anchor of anchors) {
    const placement: RigidPlacement = { ref: part.id, def, boardId, anchor };
    try {
      if (def.pins.every((pin, i) => formatHole(pinHole(placement, pin.id)) === want[i])) return placement;
    } catch {
      /* off the board from this anchor */
    }
  }
  return null;
};

/** Rebuild compile `Circuit` from a saved desk document (for pin trace / LVS UI). */
export const circuitFromDoc = (doc: CircuitDoc, mainBoardId = 'b1'): Circuit | null => {
  const main = doc.boards.find((b) => b.id === mainBoardId) ?? doc.boards[0];
  if (main === undefined) return null;
  const defaultBoardId = main.id;

  const rigid: RigidPlacement[] = [];
  const flexible: FlexibleItem[] = [];
  const offBoard: OffBoardPart[] = [];

  for (const part of doc.parts) {
    const def = PARTS[part.def];
    if (!def) continue;
    const partBoard = pinBoardId(part, defaultBoardId);
    const rigidDef = footprintOfDeskDef(part.def);
    if (rigidDef) {
      const placement = rigidPlacementOf(part, rigidDef);
      if (placement) rigid.push(placement);
      continue;
    }
    const flexDef = flexDefForBredbord(part.def);
    if (flexDef && part.pins.length === 2) {
      const a = holeFromRef(part.pins[0]!);
      const b = holeFromRef(part.pins[1]!);
      if (a && b) {
        const render =
          flexDef.type === 'resistor-axial'
            ? ({ kind: 'resistor', ohms: part.value ?? 470 } as const)
            : flexDef.type === 'cap-ceramic'
              ? ({ kind: 'cap', value: '100nF' } as const)
              : flexDef.type === DIODE_AXIAL.type
                ? ({ kind: 'diode' } as const)
                : ({ kind: 'led', color: 0x00ff00 } as const);
        flexible.push({
          ref: part.id,
          def: flexDef,
          boardId: partBoard,
          at: [a, b] as const,
          render,
        });
      }
      continue;
    }
    if (def.kind === 'jack' && part.x !== undefined && part.z !== undefined) {
      offBoard.push({
        ref: part.id,
        type: part.def === 'din5-midi' ? 'din5' : part.def === 'jack-6.35mm' ? 'jack-6.35mm' : 'jack-3.5mm',
        at: { x: part.x, y: 0, z: part.z },
        terminals: [...def.pinNames],
      });
    }
  }

  const wires: WirePlacement[] = [];
  for (const w of doc.wires) {
    const from = endpointFromRef(w.a, doc);
    const to = endpointFromRef(w.b, doc);
    if (from === null || to === null) continue;
    wires.push({ from, to, role: 'signal' });
  }

  if (rigid.length === 0 && flexible.length === 0 && offBoard.length === 0) return null;

  const meta = doc.compileMeta;
  const nets = (meta?.declaredNets ?? []).map((n) => ({ name: n.name, pins: [...n.pins] }));
  const unconnected = meta?.unconnected ? [...meta.unconnected] : [];

  return {
    name: doc.name ?? 'desk',
    source: meta?.source,
    rigid,
    flexible,
    offBoard,
    wires,
    nets,
    unconnected,
  };
};
