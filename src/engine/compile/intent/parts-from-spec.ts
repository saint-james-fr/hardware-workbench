import {
  BARGRAPH_10,
  B0505S_1WR3,
  BUTTON_6MM,
  CAP_ELECTROLYTIC,
  CERAMIC_DISC,
  DIODE_AXIAL,
  DIP_SWITCH_4,
  DIP_SWITCH_8,
  DISPLAY_7SEG,
  dip,
  LCD_1602,
  LED_5MM,
  LM78L05,
  NANO,
  NMOS_2N7000,
  OPA2134PA,
  PICO_H,
  POT_10K,
  POWER_MODULE,
  PT2399,
  PUSH_SWITCH_DPDT,
  RESISTOR_QUARTER_WATT,
  SLIDE_SWITCH,
  SN74AHCT125N,
  SN74HC04N,
  TL072CP,
  TLP_OPTO_MODULE,
  wideDip,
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

export const RIGID_TYPES = new Set([
  'pico-h',
  'dip',
  'b0505s',
  'tlp-optocoupler',
  'potentiometer',
  'nmos-2n7000',
  'lm78l05',
  // Desk palette parts that were previously missing from the YAML compiler.
  // Each maps 1:1 to its bredbord PartDef id in src/engine/parts.ts (see registry.ts):
  //   lcd-1602 -> lcd-1602, 7seg-cc/7seg-ca (+ optional `color`) -> 7seg-cc/7seg-ca[-color],
  //   bargraph -> bargraph, button -> button, slide-switch -> slide-switch,
  //   push-switch -> push-switch, dip-switch-4 -> dip-switch-4, dip-switch-8 -> dip-switch-8,
  //   nano -> nano, power -> power.
  'lcd-1602',
  '7seg-cc',
  '7seg-ca',
  'bargraph',
  'button',
  'slide-switch',
  'push-switch',
  'dip-switch-4',
  'dip-switch-8',
  'nano',
  'power',
]);

export const FLEXIBLE_TYPES = new Set(['resistor', 'cap-ceramic', 'cap-electrolytic', 'led-5mm', 'diode']);

export const OFFBOARD_TYPES = new Set(['jack-3.5mm', 'jack-6.35mm', 'din5']);

const pinNamesByNumber = (names: readonly string[]): Readonly<Record<number, string>> =>
  Object.fromEntries(names.map((name, index) => [index + 1, name]));

/** Build the compile footprint for a desk DIP definition (same pins/names/width). */
const deskDipRigid = (def: DipDef): RigidPart => {
  const names = pinNamesByNumber(def.pinNames);
  return def.wide ? wideDip(def.pins, names, def.label) : dip(def.pins, names, def.label);
};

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
  switch (spec.type) {
    case 'pico-h':
      return PICO_H;
    case 'dip': {
      if (spec.part !== undefined) {
        const known = KNOWN_DIPS[spec.part];
        if (known !== undefined) return known;
        const desk = PARTS[spec.part];
        if (desk?.kind === 'dip') {
          if (spec.pins !== undefined && spec.pins !== desk.pins) {
            fail(`${ref}: ${spec.part} has ${desk.pins} pins (the YAML says pins: ${spec.pins})`);
          }
          if (!symbolic || desk.pins % 2 === 0) return deskDipRigid(desk);
        }
      }
      const pins: number = spec.pins ?? fail(`${ref}: a generic DIP needs "pins:"`);
      const label = spec.part ?? `DIP-${pins}`;
      if (pins % 2 !== 0) {
        if (symbolic) return pinRow(pins, label);
        fail(`${ref}: ${label} has ${pins} pins, but a DIP on the breadboard needs an even number`);
      }
      return dip(pins, {}, label);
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
    case 'lcd-1602':
      return LCD_1602;
    case '7seg-cc':
    case '7seg-ca':
      // Common anode/cathode and colour only change the desk def id (see registry.ts),
      // not the 10-pin wide-DIP footprint.
      return DISPLAY_7SEG;
    case 'bargraph':
      return BARGRAPH_10;
    case 'button':
      return BUTTON_6MM;
    case 'slide-switch':
      return SLIDE_SWITCH;
    case 'push-switch':
      return PUSH_SWITCH_DPDT;
    case 'dip-switch-4':
      return DIP_SWITCH_4;
    case 'dip-switch-8':
      return DIP_SWITCH_8;
    case 'nano':
      return NANO;
    case 'power':
      return POWER_MODULE;
    default:
      return fail(`${ref}: unknown package type "${spec.type}"`);
  }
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

export const offBoardFromSpec = (ref: string, spec: PartSpec, symbolic = false): OffBoardPart => ({
  ref,
  type: spec.type,
  at: spec.offBoard ?? (symbolic ? { x: 0, y: 0, z: 0 } : null) ?? fail(`${ref}: an off-board part needs "offBoard:"`),
  terminals: spec.terminals ?? fail(`${ref}: an off-board part needs "terminals:"`),
});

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
