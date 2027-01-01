import { bredbordDefForYamlType, deskDipRigid, RIGID_PARTS } from '../catalog/registry.js';
import {
  CAP_ELECTROLYTIC,
  CERAMIC_DISC,
  DIODE_AXIAL,
  dip,
  LED_5MM,
  OPA2134PA,
  POT_10K,
  PT2399,
  RESISTOR_QUARTER_WATT,
  SN74AHCT125N,
  SN74HC04N,
  TL072CP,
} from '../layout/parts-catalog.js';
import type { FlexiblePart, RigidPart } from '../layout/parts-types.js';
import type { OffBoardPart, Render } from '../layout/types.js';
import { PARTS, type DipDef } from '../../parts.js';
import { NetlistError } from './errors.js';
import { parseOhms } from './values.js';

export type PartSpec = {
  type: string;
  part?: string;
  value?: string | number;
  color?: string;
  pins?: number;
  offBoard?: { x: number; y: number; z: number };
  terminals?: string[];
};

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

export const KNOWN_DIPS: Readonly<Record<string, RigidPart>> = {
  SN74AHCT125N,
  SN74HC04N,
  PT2399,
  TL072CP,
  OPA2134PA,
};

const LED_COLORS: Readonly<Record<string, number>> = {
  rouge: 0xe0392b,
  verte: 0x3cd04a,
  jaune: 0xe8c22e,
  bleue: 0x3aa0dd,
  blanche: 0xf2f2f2,
};

export const RIGID_TYPES = new Set(['dip', ...Object.keys(RIGID_PARTS)]);

export const FLEXIBLE_TYPES = new Set(['resistor', 'cap-ceramic', 'cap-electrolytic', 'led-5mm', 'diode']);

export const OFFBOARD_TYPES = new Set(['jack-3.5mm', 'jack-6.35mm', 'din5']);

/** A package that only needs its pin list (SOT-23, SIP…): `type: dip` in a netlist that is never placed. */
const pinRow = (pinCount: number, label: string): RigidPart => ({
  kind: 'rigid',
  type: `pins-${pinCount}`,
  label,
  pins: Array.from({ length: pinCount }, (_, i) => ({ id: String(i + 1), name: '', dcol: i, drow: 0 })),
  rowSpanMm: 0,
  body: { width: pinCount * 2.54, depth: 2.54, height: 3.4, color: 0x15151a },
});

/** `symbolic`: the netlist has no breadboard (PCB-only), so a DIP may have an odd number of pins. */
export const rigidDef = (ref: string, spec: PartSpec, symbolic = false): RigidPart => {
  if (spec.type === 'potentiometer' && spec.value !== undefined) return { ...POT_10K, label: `${spec.value} pot` };
  const fixed = RIGID_PARTS[spec.type];
  if (fixed !== undefined) return fixed.footprint;
  if (spec.type !== 'dip') fail(`${ref}: unknown package type "${spec.type}"`);

  if (spec.part !== undefined) {
    const known = KNOWN_DIPS[spec.part];
    const desk = PARTS[spec.part];
    const pinCount = known?.pins.length ?? (desk?.kind === 'dip' ? desk.pins : undefined);
    if (pinCount !== undefined && spec.pins !== undefined && spec.pins !== pinCount) {
      fail(`${ref}: ${spec.part} has ${pinCount} pins (the YAML says pins: ${spec.pins})`);
    }
    if (known !== undefined) return known;
    if (desk?.kind === 'dip' && (!symbolic || desk.pins % 2 === 0)) return deskDipRigid(desk);
  }
  const pins: number = spec.pins ?? fail(`${ref}: a generic DIP needs "pins:"`);
  const label = spec.part ?? `DIP-${pins}`;
  if (pins % 2 !== 0) {
    if (symbolic) return pinRow(pins, label);
    fail(`${ref}: ${label} has ${pins} pins, but a DIP on the breadboard needs an even number`);
  }
  return dip(pins, {}, label);
};

export const flexibleDef = (ref: string, spec: PartSpec): { def: FlexiblePart; render: Render } => {
  switch (spec.type) {
    case 'resistor':
      return {
        def: RESISTOR_QUARTER_WATT,
        render: {
          kind: 'resistor',
          ohms: parseOhms(spec.value ?? fail(`${ref}: a resistor needs "value:"`)),
        },
      };
    case 'cap-ceramic':
      return {
        def: CERAMIC_DISC,
        render: { kind: 'cap', value: String(spec.value ?? '') },
      };
    case 'cap-electrolytic':
      return {
        def: CAP_ELECTROLYTIC,
        render: { kind: 'cap', value: String(spec.value ?? '') },
      };
    case 'led-5mm':
      return {
        def: LED_5MM,
        render: { kind: 'led', color: LED_COLORS[spec.color ?? 'rouge'] ?? LED_COLORS['rouge']! },
      };
    case 'diode':
      return {
        def: DIODE_AXIAL,
        render: { kind: 'diode' },
      };
    default:
      return fail(`${ref}: unknown two-lead part type "${spec.type}"`);
  }
};

export const offBoardFromSpec = (ref: string, spec: PartSpec, symbolic = false): OffBoardPart => {
  const terminals = spec.terminals ?? fail(`${ref}: an off-board part needs "terminals:"`);
  if (!symbolic) {
    const def = PARTS[bredbordDefForYamlType(spec.type, spec.part)];
    const names = def?.kind === 'jack' ? def.pinNames : terminals;
    const unknown = terminals.find((terminal) => !names.includes(terminal));
    if (unknown !== undefined) {
      fail(`${ref}: a ${spec.type} has no terminal "${unknown}" (use ${names.join(', ')})`);
    }
  }
  const at = spec.offBoard ?? (symbolic ? { x: 0, y: 0, z: 0 } : fail(`${ref}: an off-board part needs "offBoard:"`));
  return { ref, type: spec.type, at, terminals };
};

/**
 * Catalog metadata for CLI/MCP tooling: YAML part types accepted by the compiler plus
 * the DIP ids known to the compile catalog and the desk palette.
 */
export const listYamlPartTypes = (): {
  rigid: string[];
  flexible: string[];
  offBoard: string[];
  knownDips: string[];
  deskDips: string[];
} => ({
  rigid: [...RIGID_TYPES],
  flexible: [...FLEXIBLE_TYPES],
  offBoard: [...OFFBOARD_TYPES],
  knownDips: Object.keys(KNOWN_DIPS),
  deskDips: Object.values(PARTS)
    .filter((p): p is DipDef => p.kind === 'dip')
    .map((p) => p.id),
});
