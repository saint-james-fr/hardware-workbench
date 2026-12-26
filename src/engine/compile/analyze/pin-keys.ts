import type { CircuitDoc, PartDoc } from '../../circuit.js';
import type { PartDef } from '../../parts.js';
import type { Hole } from '../board/layout.js';
import { boardHole, boardIdsInCircuit, endpointLabel } from '../layout/board-endpoint.js';
import { pinHole } from '../layout/parts-types.js';
import type { Circuit } from '../layout/types.js';
import { HOLE_OFF_BOARD, HOLE_UNPLACED } from './hole-labels.js';

/** Compile/LVS pin reference (`PICO.40`, `Rpd.1`, `J1.tip`). */
export const compilePinKey = (part: PartDoc, def: PartDef, pinIndex: number): string => {
  switch (def.kind) {
    case 'dip':
    case 'nano':
    case 'sip':
    case 'lcd':
      return `${part.id}.${pinIndex + 1}`;
    case 'jack':
      return `${part.id}.${def.pinNames[pinIndex]}`;
    case 'led':
    case 'diode':
      return `${part.id}.${pinIndex === 0 ? 'a' : 'k'}`;
    case 'resistor':
    case 'capacitor':
    case 'transistor':
    case 'network':
      return `${part.id}.${pinIndex + 1}`;
    default:
      return `${part.id}.${pinIndex + 1}`;
  }
};

/** Net name from imported YAML/`compileMeta` for this pin (not the merged extracted label). */
export const declaredNetForPin = (doc: CircuitDoc, pinKey: string): string | null => {
  for (const net of doc.compileMeta?.declaredNets ?? []) {
    if (net.pins.includes(pinKey)) return net.name;
  }
  return null;
};

/** Where a pin is: `30f`, or `board>30f` when the circuit uses several boards. */
export const holeLabelForPinKey = (circuit: Circuit, pinKey: string): string => {
  const dot = pinKey.indexOf('.');
  if (dot < 0) return '—';
  const ref = pinKey.slice(0, dot);
  const tail = pinKey.slice(dot + 1);
  const label = (boardId: string, hole: Hole): string =>
    endpointLabel(boardHole(boardId, hole), boardIdsInCircuit(circuit).size > 1);
  const rigid = circuit.rigid.find((p) => p.ref === ref);
  if (rigid) {
    try {
      return label(rigid.boardId, pinHole(rigid, tail));
    } catch {
      return HOLE_UNPLACED;
    }
  }
  const flex = circuit.flexible.find((p) => p.ref === ref);
  if (flex) {
    const i = flex.def.leads.indexOf(tail);
    if (i >= 0) return label(flex.boardId, flex.at[i]!);
    return '—';
  }
  if (circuit.offBoard.some((p) => p.ref === ref)) return HOLE_OFF_BOARD;
  return '—';
};
