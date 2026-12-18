import { LCD_PIN_NAMES, NANO_PIN_NAMES } from '../../parts.js';
import type { FlexiblePart, FootprintPin, RigidPart } from './parts-types.js';

/**
 * Brochage du Raspberry Pi Pico H. Les masses tombent toutes les cinq pattes
 * (3, 8, 13, 18, 23, 28, 38) ; la 33 est AGND.
 */
const PICO_PIN_NAMES: Readonly<Record<number, string>> = {
  1: 'GP0',
  2: 'GP1',
  3: 'GND',
  4: 'GP2',
  5: 'GP3',
  6: 'GP4',
  7: 'GP5',
  8: 'GND',
  9: 'GP6',
  10: 'GP7',
  11: 'GP8',
  12: 'GP9',
  13: 'GND',
  14: 'GP10',
  15: 'GP11',
  16: 'GP12',
  17: 'GP13',
  18: 'GND',
  19: 'GP14',
  20: 'GP15',
  21: 'GP16',
  22: 'GP17',
  23: 'GND',
  24: 'GP18',
  25: 'GP19',
  26: 'GP20',
  27: 'GP21',
  28: 'GND',
  29: 'GP22',
  30: 'RUN',
  31: 'GP26',
  32: 'GP27',
  33: 'AGND',
  34: 'GP28',
  35: 'ADC_VREF',
  36: '3V3',
  37: '3V3_EN',
  38: 'GND',
  39: 'VSYS',
  40: 'VBUS',
};

/**
 * Le Pico se pose USB vers les x négatifs : pattes 1→20 le long de la rangée
 * d'ancrage, 21→40 en retour sur la rangée d'en face. Les pattes 1 et 40 se
 * retrouvent donc dans la même colonne, comme sur la carte réelle.
 */
const picoPins = (): FootprintPin[] => {
  const pins: FootprintPin[] = [];
  for (let n = 1; n <= 20; n++) {
    pins.push({ id: String(n), name: PICO_PIN_NAMES[n]!, dcol: n - 1, drow: 0 });
  }
  for (let n = 21; n <= 40; n++) {
    pins.push({ id: String(n), name: PICO_PIN_NAMES[n]!, dcol: 40 - n, drow: -5 });
  }
  return pins;
};

export const PICO_H: RigidPart = {
  kind: 'rigid',
  type: 'pico-h',
  label: 'Pico H',
  pins: picoPins(),
  rowSpanMm: 17.78,
  body: { width: 51, depth: 21, height: 1.0, color: 0x1f6b3a },
};

const DIP_NARROW_BODY_DEPTH = 6.35;

/**
 * DIP à boîtier étroit, encoche vers les x négatifs : pattes 1→n/2 sur la rangée
 * d'ancrage, puis retour sur la rangée d'en face.
 */
export const dip = (pinCount: number, names: Readonly<Record<number, string>>, label: string): RigidPart => {
  if (pinCount % 2 !== 0) throw new Error('Un DIP a un nombre pair de pattes');
  const perSide = pinCount / 2;
  const pins: FootprintPin[] = [];
  for (let n = 1; n <= perSide; n++) {
    pins.push({ id: String(n), name: names[n] ?? '', dcol: n - 1, drow: 0 });
  }
  for (let n = perSide + 1; n <= pinCount; n++) {
    pins.push({ id: String(n), name: names[n] ?? '', dcol: pinCount - n, drow: -1 });
  }
  return {
    kind: 'rigid',
    type: `dip-${pinCount}`,
    label,
    pins,
    rowSpanMm: 7.62,
    body: {
      width: (perSide - 1) * 2.54 + 1.9,
      depth: DIP_NARROW_BODY_DEPTH,
      height: 3.4,
      color: 0x15151a,
    },
  };
};

export const SN74AHCT125N = dip(
  14,
  {
    1: '/1OE',
    2: '1A',
    3: '1Y',
    4: '/2OE',
    5: '2A',
    6: '2Y',
    7: 'GND',
    8: '3Y',
    9: '3A',
    10: '/3OE',
    11: '4Y',
    12: '4A',
    13: '/4OE',
    14: 'VCC',
  },
  'SN74AHCT125N',
);

export const SN74HC04N = dip(
  14,
  {
    1: '1A',
    2: '1Y',
    3: '2A',
    4: '2Y',
    5: '3A',
    6: '3Y',
    7: 'GND',
    8: '4Y',
    9: '4A',
    10: '5Y',
    11: '5A',
    12: '6Y',
    13: '6A',
    14: 'VCC',
  },
  'SN74HC04N',
);

/** PT2399 pinout (Princeton PT2399 V1.9, March 2022, 16-pin DIP 300 mil). */
export const PT2399 = dip(
  16,
  {
    1: 'VCC',
    2: 'REF',
    3: 'AGND',
    4: 'DGND',
    5: 'CLK_O',
    6: 'VCO',
    7: 'CC1',
    8: 'CC0',
    9: 'OP1-OUT',
    10: 'OP1-IN',
    11: 'OP2-IN',
    12: 'OP2-OUT',
    13: 'LPF2-IN',
    14: 'LPF2-OUT',
    15: 'LPF1-OUT',
    16: 'LPF1-IN',
  },
  'PT2399',
);

/** Standard dual op-amp DIP-8 pinout (TL072CP, OPA2134PA, siblings). */
const DUAL_OPAMP_DIP8 = {
  1: '1OUT',
  2: '1IN-',
  3: '1IN+',
  4: 'VCC-',
  5: '2IN+',
  6: '2IN-',
  7: '2OUT',
  8: 'VCC+',
} as const;

export const TL072CP = dip(8, DUAL_OPAMP_DIP8, 'TL072CP');
export const OPA2134PA = dip(8, DUAL_OPAMP_DIP8, 'OPA2134PA');

/** UA78L05/LM78L05-style TO-92 5 V regulator: 1=OUT, 2=GND, 3=IN (flat face). */
export const LM78L05: RigidPart = {
  kind: 'rigid',
  type: 'lm78l05',
  label: 'LM78L05',
  pins: [
    { id: '1', name: 'OUT', dcol: 0, drow: 0 },
    { id: '2', name: 'GND', dcol: 1, drow: 0 },
    { id: '3', name: 'IN', dcol: 2, drow: 0 },
  ],
  rowSpanMm: 0,
  body: { width: 5, depth: 4, height: 8, color: 0x1c1c22 },
};

/** Mornsun B0505S-1WR3 SIP-4 (datasheet: 11.60×6.00×10.16 mm, 2.54 mm pitch; 1=GND/−VIN, 2=Vin/+VIN, 3=0V/−VOUT, 4=+Vo/+VOUT). */
export const B0505S_1WR3: RigidPart = {
  kind: 'rigid',
  type: 'b0505s',
  label: 'B0505S',
  pins: [
    { id: '1', name: '-VIN', dcol: 0, drow: 0 },
    { id: '2', name: '+VIN', dcol: 1, drow: 0 },
    { id: '3', name: '-VOUT', dcol: 2, drow: 0 },
    { id: '4', name: '+VOUT', dcol: 3, drow: 0 },
  ],
  rowSpanMm: 0,
  body: { width: 11.6, depth: 6.0, height: 10.16, color: 0x2c2c32 },
};

/**
 * TLP2355/2361 (SOIC-6) on SparkFun BOB-13655 (8-pin DIP, 4 holes per side).
 * Netlist uses breakout numbers 1, 3, 6, 7, 8 (2, 4, 5 NC).
 * The Toshiba 11-4L1S detector leads 4/5/6 land on BOB pads 6/7/8 (GND/VO/VCC).
 */
export const TLP_OPTO_MODULE: RigidPart = {
  kind: 'rigid',
  type: 'tlp-optocoupler',
  label: 'TLP opto',
  pins: [
    { id: '1', name: 'A', dcol: 0, drow: 0 },
    { id: '2', name: 'NC', dcol: 1, drow: 0 },
    { id: '3', name: 'K', dcol: 2, drow: 0 },
    { id: '4', name: 'NC', dcol: 3, drow: 0 },
    { id: '5', name: 'NC', dcol: 3, drow: -1 },
    { id: '6', name: 'GND', dcol: 2, drow: -1 },
    { id: '7', name: 'VO', dcol: 1, drow: -1 },
    { id: '8', name: 'VCC', dcol: 0, drow: -1 },
  ],
  rowSpanMm: 7.62,
  body: { width: 12.7, depth: 6.35, height: 5, color: 0x12141a },
};

export const POT_10K: RigidPart = {
  kind: 'rigid',
  type: 'potentiometer',
  label: '10k pot',
  pins: [
    { id: '1', name: '1', dcol: 0, drow: 0 },
    { id: '2', name: '2', dcol: 1, drow: 0 },
    { id: '3', name: '3', dcol: 2, drow: 0 },
  ],
  rowSpanMm: 0,
  body: { width: 9, depth: 9, height: 5, color: 0x333338 },
};

export const CAP_ELECTROLYTIC: FlexiblePart = {
  kind: 'flexible',
  type: 'cap-electrolytic',
  leads: ['1', '2'],
  minSpanMm: 2.54,
  maxSpanMm: 10,
};

export const DIODE_AXIAL: FlexiblePart = {
  kind: 'flexible',
  type: 'diode',
  leads: ['a', 'k'],
  minSpanMm: 2.54,
  maxSpanMm: 12,
};

/** TO-92 viewed from front: G, D, S (2N7000 pinout). */
export const NMOS_2N7000: RigidPart = {
  kind: 'rigid',
  type: 'nmos-2n7000',
  label: '2N7000',
  pins: [
    { id: '1', name: 'S', dcol: 0, drow: 0 },
    { id: '2', name: 'G', dcol: 1, drow: 0 },
    { id: '3', name: 'D', dcol: 2, drow: 0 },
  ],
  rowSpanMm: 0,
  body: { width: 5, depth: 4, height: 4, color: 0x1a1a1a },
};

/** Yageo CFR 1/4 W : corps 6,3 × 2,4 mm, pattes assez longues pour ~30 mm d'écart. */
export const RESISTOR_QUARTER_WATT: FlexiblePart = {
  kind: 'flexible',
  type: 'resistor-axial',
  leads: ['1', '2'],
  minSpanMm: 8.9,
  maxSpanMm: 30,
};

export const CERAMIC_DISC: FlexiblePart = {
  kind: 'flexible',
  type: 'cap-ceramic',
  leads: ['1', '2'],
  minSpanMm: 2.54,
  maxSpanMm: 10,
};

export const LED_5MM: FlexiblePart = {
  kind: 'flexible',
  type: 'led-5mm',
  leads: ['a', 'k'],
  minSpanMm: 2.54,
  maxSpanMm: 7.62,
};

/**
 * DIP large (0,6") : pattes 1→n/2 sur la rangée d'ancrage, retour sur la rangée d'en face
 * à quatre crans (même géométrie que le desk : rangées h et d, 15,24 mm entre rangées).
 */
export const wideDip = (
  pinCount: number,
  names: Readonly<Record<number, string>>,
  label: string,
  body?: RigidPart['body'],
): RigidPart => {
  if (pinCount % 2 !== 0) throw new Error('Un DIP a un nombre pair de pattes');
  const perSide = pinCount / 2;
  const pins: FootprintPin[] = [];
  for (let n = 1; n <= perSide; n++) {
    pins.push({ id: String(n), name: names[n] ?? '', dcol: n - 1, drow: 0 });
  }
  for (let n = perSide + 1; n <= pinCount; n++) {
    pins.push({ id: String(n), name: names[n] ?? '', dcol: pinCount - n, drow: -4 });
  }
  return {
    kind: 'rigid',
    type: `dip-wide-${pinCount}`,
    label,
    pins,
    rowSpanMm: 15.24,
    body: body ?? {
      width: (perSide - 1) * 2.54 + 1.9,
      depth: 13.97,
      height: 3.4,
      color: 0x15151a,
    },
  };
};

const pinNamesRecord = (names: readonly string[]): Readonly<Record<number, string>> =>
  Object.fromEntries(names.map((name, index) => [index + 1, name]));

/** 5161AS-like 10-pin seven-segment DIP: a–g/dp on pins 7,6,4,2,1,9,10,5; commons 3 and 8. */
const DISPLAY_7SEG_NAMES: Readonly<Record<number, string>> = {
  1: 'e',
  2: 'd',
  3: 'COM',
  4: 'c',
  5: 'dp',
  6: 'b',
  7: 'a',
  8: 'COM',
  9: 'f',
  10: 'g',
};

export const DISPLAY_7SEG = wideDip(10, DISPLAY_7SEG_NAMES, '7-seg display', {
  width: 12.7,
  depth: 15.24,
  height: 8,
  color: 0x1a1a1e,
});

/** 10-segment LED bar graph: pins 1–10 are anodes, pin 20 down to 11 the cathodes straight across. */
const BARGRAPH_NAMES: Readonly<Record<number, string>> = Object.fromEntries([
  ...Array.from({ length: 10 }, (_, i) => [i + 1, `A${i + 1}`]),
  ...Array.from({ length: 10 }, (_, i) => [11 + i, `K${10 - i}`]),
]);

export const BARGRAPH_10 = dip(20, BARGRAPH_NAMES, 'LED bar graph');

/** 16×2 HD44780 LCD on a single row of 16 header pins (VSS…K), matching desk LCD_PIN_NAMES. */
export const LCD_1602: RigidPart = {
  kind: 'rigid',
  type: 'lcd-1602',
  label: 'LCD 1602',
  pins: LCD_PIN_NAMES.map((name, i) => ({ id: String(i + 1), name, dcol: i, drow: 0 })),
  rowSpanMm: 0,
  body: { width: 80, depth: 36, height: 9, color: 0x1d5a2f },
};

/**
 * 6 mm tactile switch: two columns two holes apart, pins 1/3 on the far row and 2/4 on the
 * anchor row, so each column pair (1–2, 3–4) is internally joined as on the desk.
 */
export const BUTTON_6MM: RigidPart = {
  kind: 'rigid',
  type: 'button',
  label: '6 mm button',
  pins: [
    { id: '1', name: 'E1', dcol: 0, drow: -1 },
    { id: '2', name: 'F1', dcol: 0, drow: 0 },
    { id: '3', name: 'E2', dcol: 2, drow: -1 },
    { id: '4', name: 'F2', dcol: 2, drow: 0 },
  ],
  rowSpanMm: 7.62,
  body: { width: 6, depth: 6, height: 5, color: 0x222226 },
};

/** SPDT slide switch: three legs in a row: end (1), common (2), end (3). */
export const SLIDE_SWITCH: RigidPart = {
  kind: 'rigid',
  type: 'slide-switch',
  label: 'Slide switch',
  pins: [
    { id: '1', name: 'A', dcol: 0, drow: 0 },
    { id: '2', name: 'COM', dcol: 1, drow: 0 },
    { id: '3', name: 'B', dcol: 2, drow: 0 },
  ],
  rowSpanMm: 0,
  body: { width: 8, depth: 4, height: 4, color: 0x222226 },
};

/** Latching DPDT push switch across the channel, pinned like DIP-6 (commons 2 and 5). */
export const PUSH_SWITCH_DPDT: RigidPart = {
  ...dip(6, { 1: '1', 2: 'COM1', 3: '3', 4: '4', 5: 'COM2', 6: '6' }, 'Push switch'),
  type: 'push-switch',
  body: { width: 8, depth: 7.62, height: 5, color: 0x222226 },
};

const dipSwitchNames = (positions: number): Readonly<Record<number, string>> => {
  const names: Record<number, string> = {};
  for (let s = 0; s < positions; s++) {
    names[s + 1] = `SW${s + 1}A`;
    names[2 * positions - s] = `SW${s + 1}B`;
  }
  return names;
};

/** DIP switch: switch k joins pin k to the pin straight across (pin 2N+1−k). */
export const DIP_SWITCH_4 = dip(8, dipSwitchNames(4), 'DIP switch (4)');
export const DIP_SWITCH_8 = dip(16, dipSwitchNames(8), 'DIP switch (8)');

/** Arduino Nano on a wide 0.6" DIP-30 footprint, pin order from desk NANO_PIN_NAMES. */
export const NANO: RigidPart = wideDip(30, pinNamesRecord(NANO_PIN_NAMES), 'Arduino Nano', {
  width: 45,
  depth: 15.24,
  height: 8,
  color: 0x0f5f8a,
});

/**
 * MB102-style 4-pin power module: pins 1/2 = top +/−, 3/4 = bottom +/− (same net order as desk).
 * Compile cannot anchor rigid parts in rail holes, so it is laid out as a 4-pin 2×2 block across
 * the channel; the emitted desk part still drives the declared rails/nets in simulation.
 */
export const POWER_MODULE: RigidPart = {
  kind: 'rigid',
  type: 'power',
  label: 'Power module',
  pins: [
    { id: '1', name: 'T+', dcol: 0, drow: 0 },
    { id: '2', name: 'T-', dcol: 1, drow: 0 },
    { id: '3', name: 'B+', dcol: 0, drow: -1 },
    { id: '4', name: 'B-', dcol: 1, drow: -1 },
  ],
  rowSpanMm: 7.62,
  body: { width: 14, depth: 10, height: 9, color: 0x2a2a2e },
};

/** Codes couleur des anneaux, indexés par chiffre puis multiplicateur. */
export const BAND_COLORS = [
  0x111111, 0x6b3f1d, 0xc0392b, 0xe07b20, 0xe3c01c, 0x3c9b3c, 0x2c5aa0, 0x7d4b9e, 0x9a9a9a, 0xf0f0f0,
] as const;

export const GOLD_BAND = 0xc9a227;

/** `1k` → anneaux marron-noir-rouge-or. */
export const resistorBands = (ohms: number): number[] => {
  const exponent = Math.max(0, Math.floor(Math.log10(ohms)) - 1);
  const significant = Math.round(ohms / 10 ** exponent);
  const first = Math.floor(significant / 10);
  const second = significant % 10;
  return [BAND_COLORS[first]!, BAND_COLORS[second]!, BAND_COLORS[exponent]!, GOLD_BAND];
};
