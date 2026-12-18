import type { BoardType } from '../../breadboard.js';
import { displayId, type LedColor } from '../../parts.js';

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

export const ledColorFromYaml = (color?: string): LedColor =>
  LED_COLOR_BY_NAME[color ?? 'rouge'] ?? 'red';

/** Map YAML `parts[].type` (+ optional `part`) to bredbord `PartDoc.def`. */
export const bredbordDefForYamlType = (type: string, part?: string, extras?: { color?: string }): string => {
  switch (type) {
    case 'pico-h':
      return 'pico';
    case 'dip':
      if (part === 'SN74AHCT125N') return '74AHCT125';
      if (part === 'SN74HC04N') return '74HC04';
      if (part === 'SN74LS04N') return '74LS04';
      return part ?? '74LS08';
    case 'b0505s':
      return 'b0505s';
    case 'tlp-optocoupler':
      return 'tlp-optocoupler';
    case 'potentiometer':
      return 'pot';
    case 'nmos-2n7000':
      return '2N7000';
    case 'lm78l05':
      return 'LM78L05';
    case 'lcd-1602':
      return 'lcd-1602';
    case '7seg-cc':
      return displayId('cathode', ledColorFromYaml(extras?.color));
    case '7seg-ca':
      return displayId('anode', ledColorFromYaml(extras?.color));
    case 'bargraph':
      return 'bargraph';
    case 'button':
      return 'button';
    case 'slide-switch':
      return 'slide-switch';
    case 'push-switch':
      return 'push-switch';
    case 'dip-switch-4':
      return 'dip-switch-4';
    case 'dip-switch-8':
      return 'dip-switch-8';
    case 'nano':
      return 'nano';
    case 'power':
      return 'power';
    case 'resistor':
      return 'resistor';
    case 'cap-ceramic':
      return 'cap-ceramic';
    case 'cap-electrolytic':
      return 'cap-electrolytic';
    case 'led-5mm':
      return `led-${ledColorFromYaml(extras?.color)}`;
    case 'diode':
      return part === '1N4007' ? '1N4007' : '1N4148';
    case 'jack-3.5mm':
      return 'jack-3.5mm';
    case 'jack-6.35mm':
      return 'jack-6.35mm';
    case 'din5':
      return 'din5-midi';
    default:
      throw new Error(`Type YAML sans correspondance bredbord : « ${type} »`);
  }
};

export type CompileMeta = {
  project?: string;
  board?: BoardType;
  desk?: { boards: { id: string; type: BoardType; x: number; z: number }[] };
};

export const defaultMeta = (): CompileMeta => ({
  board: 'bb830',
  desk: { boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }] },
});
