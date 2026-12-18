import type { BoardType } from '../../breadboard.js';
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
    case 'resistor':
      return 'resistor';
    case 'cap-ceramic':
      return 'cap-ceramic';
    case 'cap-electrolytic':
      return 'cap-electrolytic';
    case 'led-5mm': {
      const map: Record<string, string> = {
        rouge: 'led-red',
        verte: 'led-green',
        jaune: 'led-yellow',
        bleue: 'led-blue',
        blanche: 'led-white',
      };
      return map[extras?.color ?? 'rouge'] ?? 'led-red';
    }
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
