import { displayId, PARTS, type DipDef, type LedColor } from '../../parts.js';
import { NetlistError } from '../intent/errors.js';
import {
  B0505S_1WR3,
  BARGRAPH_10,
  BUTTON_6MM,
  DIP_SWITCH_4,
  DIP_SWITCH_8,
  DISPLAY_7SEG,
  dip,
  LCD_1602,
  LM78L05,
  NANO,
  NMOS_2N7000,
  PICO_H,
  POT_10K,
  POWER_MODULE,
  PUSH_SWITCH_DPDT,
  SLIDE_SWITCH,
  TLP_OPTO_MODULE,
  wideDip,
} from '../layout/parts-catalog.js';
import type { RigidPart } from '../layout/parts-types.js';

/** Accept both English desk colour names and the legacy French YAML names. */
const LED_COLOR_BY_NAME: Readonly<Record<string, LedColor>> = {
  rouge: 'red',
  red: 'red',
  verte: 'green',
  green: 'green',
  jaune: 'yellow',
  yellow: 'yellow',
  bleue: 'blue',
  blue: 'blue',
  blanche: 'white',
  white: 'white',
};

export const ledColorFromYaml = (color?: string): LedColor => LED_COLOR_BY_NAME[color ?? 'rouge'] ?? 'red';

type RigidType = { footprint: RigidPart; deskDef: (color?: string) => string };

const same = (footprint: RigidPart, deskDef: string): RigidType => ({ footprint, deskDef: () => deskDef });

/** Every package with a fixed footprint except DIPs: its YAML type, its pins on the grid, its desk part. */
export const RIGID_PARTS: Readonly<Record<string, RigidType>> = {
  'pico-h': same(PICO_H, 'pico'),
  b0505s: same(B0505S_1WR3, 'b0505s'),
  'tlp-optocoupler': same(TLP_OPTO_MODULE, 'tlp-optocoupler'),
  potentiometer: same(POT_10K, 'pot'),
  'nmos-2n7000': same(NMOS_2N7000, '2N7000'),
  lm78l05: same(LM78L05, 'LM78L05'),
  'lcd-1602': same(LCD_1602, 'lcd-1602'),
  // Common anode or cathode and the colour change the desk part only, not the 10-pin footprint.
  '7seg-cc': { footprint: DISPLAY_7SEG, deskDef: (color) => displayId('cathode', ledColorFromYaml(color)) },
  '7seg-ca': { footprint: DISPLAY_7SEG, deskDef: (color) => displayId('anode', ledColorFromYaml(color)) },
  bargraph: same(BARGRAPH_10, 'bargraph'),
  button: same(BUTTON_6MM, 'button'),
  'slide-switch': same(SLIDE_SWITCH, 'slide-switch'),
  'push-switch': same(PUSH_SWITCH_DPDT, 'push-switch'),
  'dip-switch-4': same(DIP_SWITCH_4, 'dip-switch-4'),
  'dip-switch-8': same(DIP_SWITCH_8, 'dip-switch-8'),
  nano: same(NANO, 'nano'),
  power: same(POWER_MODULE, 'power'),
};

/** Compile footprint of a desk DIP (same pins, names and width). */
export const deskDipRigid = (def: DipDef): RigidPart => {
  const names = Object.fromEntries(def.pinNames.map((name, index) => [index + 1, name]));
  return def.wide ? wideDip(def.pins, names, def.label) : dip(def.pins, names, def.label);
};

const FOOTPRINT_BY_DESK_DEF = new Map(
  Object.values(RIGID_PARTS).map(({ footprint, deskDef }) => [deskDef(), footprint]),
);

/** The other way round: the footprint of a part on the desk, or null for one without a rigid footprint. */
export const footprintOfDeskDef = (defId: string): RigidPart | null => {
  const def = PARTS[defId];
  if (def?.kind === 'dip') return deskDipRigid(def);
  if (def?.kind === 'display') return DISPLAY_7SEG;
  return FOOTPRINT_BY_DESK_DEF.get(defId) ?? null;
};

/** Map YAML `parts[].type` (+ optional `part`) to bredbord `PartDoc.def`. */
export const bredbordDefForYamlType = (type: string, part?: string, extras?: { color?: string }): string => {
  const rigid = Object.hasOwn(RIGID_PARTS, type) ? RIGID_PARTS[type] : undefined;
  if (rigid !== undefined) return rigid.deskDef(extras?.color);
  switch (type) {
    case 'dip':
      if (part === 'SN74AHCT125N') return '74AHCT125';
      if (part === 'SN74HC04N') return '74HC04';
      if (part === 'SN74LS04N') return '74LS04';
      return part ?? '74LS08';
    case 'resistor':
    case 'cap-ceramic':
    case 'cap-electrolytic':
      return type;
    case 'led-5mm':
      return `led-${ledColorFromYaml(extras?.color)}`;
    case 'diode':
      return part === '1N4007' ? '1N4007' : '1N4148';
    case 'jack-3.5mm':
    case 'jack-6.35mm':
      return type;
    case 'din5':
      return 'din5-midi';
    default:
      throw new NetlistError(`Part type "${type}" has no 3D desk part`);
  }
};
