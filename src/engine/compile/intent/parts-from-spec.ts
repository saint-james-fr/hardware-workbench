import {
  B0505S_1WR3,
  CAP_ELECTROLYTIC,
  CERAMIC_DISC,
  DIODE_AXIAL,
  dip,
  LED_5MM,
  LM78L05,
  NMOS_2N7000,
  OPA2134PA,
  PICO_H,
  POT_10K,
  PT2399,
  RESISTOR_QUARTER_WATT,
  SN74AHCT125N,
  SN74HC04N,
  TL072CP,
  TLP_OPTO_MODULE,
} from '../layout/parts-catalog.js';
import type { FlexiblePart, RigidPart } from '../layout/parts-types.js';
import type { OffBoardPart, Render } from '../layout/types.js';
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
  /** Static MCU pin levels for simulation (Pico option a). */
  sim?: { pins?: Record<string, number | boolean | string> };
};

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

const KNOWN_DIPS: Readonly<Record<string, RigidPart>> = {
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

export const RIGID_TYPES = new Set([
  'pico-h',
  'dip',
  'b0505s',
  'tlp-optocoupler',
  'potentiometer',
  'nmos-2n7000',
  'lm78l05',
]);

export const FLEXIBLE_TYPES = new Set(['resistor', 'cap-ceramic', 'cap-electrolytic', 'led-5mm', 'diode']);

export const OFFBOARD_TYPES = new Set(['jack-3.5mm', 'jack-6.35mm', 'din5']);

export const rigidDef = (ref: string, spec: PartSpec): RigidPart => {
  switch (spec.type) {
    case 'pico-h':
      return PICO_H;
    case 'dip': {
      if (spec.part !== undefined && KNOWN_DIPS[spec.part] !== undefined) {
        return KNOWN_DIPS[spec.part]!;
      }
      const pins = spec.pins ?? fail(`${ref} : un DIP générique demande « pins: »`);
      return dip(pins as number, {}, spec.part ?? `DIP-${pins}`);
    }
    case 'b0505s':
      return B0505S_1WR3;
    case 'tlp-optocoupler':
      return TLP_OPTO_MODULE;
    case 'potentiometer':
      return spec.value !== undefined
        ? { ...POT_10K, label: `${typeof spec.value === 'number' ? spec.value : String(spec.value)} pot` }
        : POT_10K;
    case 'nmos-2n7000':
      return NMOS_2N7000;
    case 'lm78l05':
      return LM78L05;
    default:
      return fail(`${ref} : type de boîtier rigide inconnu « ${spec.type} »`);
  }
};

export const flexibleDef = (ref: string, spec: PartSpec): { def: FlexiblePart; render: Render } => {
  switch (spec.type) {
    case 'resistor':
      return {
        def: RESISTOR_QUARTER_WATT,
        render: {
          kind: 'resistor',
          ohms: parseOhms(spec.value ?? fail(`${ref} : une résistance demande « value: »`)),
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
      return fail(`${ref} : type de composant souple inconnu « ${spec.type} »`);
  }
};

export const offBoardFromSpec = (ref: string, spec: PartSpec): OffBoardPart => ({
  ref,
  type: spec.type,
  at: spec.offBoard ?? fail(`${ref} : une pièce hors planche demande « offBoard: »`),
  terminals: spec.terminals ?? fail(`${ref} : une pièce hors planche demande « terminals: »`),
});
