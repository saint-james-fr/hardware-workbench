import type { MainHole, PerfHole } from '../board/layout.js';
import type { CircuitDoc, HoleRef, PartDoc } from '../../circuit.js';
import { isDin5Pin, isJackTerminal } from '../../jack.js';
import { PARTS } from '../../parts.js';
import { bredbordNameToCompileHole } from '../emit/holes.js';
import { boardHole } from '../layout/board-endpoint.js';
import {
  B0505S_1WR3,
  CERAMIC_DISC,
  DIODE_AXIAL,
  LED_5MM,
  LM78L05,
  NMOS_2N7000,
  PICO_H,
  POT_10K,
  RESISTOR_QUARTER_WATT,
  SN74AHCT125N,
  SN74HC04N,
  TLP_OPTO_MODULE,
  dip,
} from '../layout/parts-catalog.js';
import { ROW_SEQUENCE, type FlexiblePart, type RigidPart, type RigidPlacement } from '../layout/parts-types.js';
import type { Circuit, Endpoint, FlexibleItem, OffBoardPart, WirePlacement } from '../layout/types.js';
import type { Hole } from '../board/layout.js';

const rigidDefForBredbord = (defId: string): RigidPart | null => {
  if (defId === 'pico' || defId === 'pico-h') return PICO_H;
  if (defId === '74AHCT125') return SN74AHCT125N;
  if (defId === '74LS04' || defId === '74HC04') return SN74HC04N;
  if (defId === 'b0505s') return B0505S_1WR3;
  if (defId === 'tlp-optocoupler') return TLP_OPTO_MODULE;
  if (defId === 'pot') return POT_10K;
  if (defId === '2N7000') return NMOS_2N7000;
  if (defId === 'LM78L05') return LM78L05;
  const def = PARTS[defId];
  if (def?.kind !== 'dip') return null;
  const names: Record<number, string> = {};
  def.pinNames.forEach((name, i) => {
    names[i + 1] = name;
  });
  return dip(def.pins, names, def.id);
};

const flexDefForBredbord = (defId: string): FlexiblePart | null => {
  if (defId === 'resistor') return RESISTOR_QUARTER_WATT;
  if (defId.startsWith('cap')) return CERAMIC_DISC;
  if (defId.startsWith('led')) return LED_5MM;
  if (PARTS[defId]?.kind === 'diode') return DIODE_AXIAL;
  return null;
};

const holeFromRef = (ref: HoleRef): Hole | null => {
  try {
    return bredbordNameToCompileHole(ref.hole);
  } catch {
    return null;
  }
};

const anchorHoleFromRef = (ref: HoleRef): MainHole | PerfHole | null => {
  const h = holeFromRef(ref);
  return h && (h.kind === 'main' || h.kind === 'perf') ? h : null;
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

const anchorFromPart = (part: PartDoc, rigid: RigidPart): MainHole | PerfHole | null => {
  const pin1 = rigid.pins.find((p) => p.id === '1');
  if (pin1 === undefined) return null;
  const hole = anchorHoleFromRef(part.pins[0]!);
  if (hole === null) return null;
  if (hole.kind === 'perf') {
    return { kind: 'perf', col: hole.col - pin1.dcol, row: hole.row - pin1.drow };
  }
  const rowIdx = ROW_SEQUENCE.indexOf(hole.row) - pin1.drow;
  const anchorRow = ROW_SEQUENCE[rowIdx];
  if (anchorRow === undefined) return null;
  return { kind: 'main', col: hole.col - pin1.dcol, row: anchorRow };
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
    const rigidDef = rigidDefForBredbord(part.def);
    if (rigidDef) {
      const anchor = anchorFromPart(part, rigidDef);
      if (anchor)
        rigid.push({
          ref: part.id,
          def: rigidDef,
          boardId: partBoard,
          anchor,
        });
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
