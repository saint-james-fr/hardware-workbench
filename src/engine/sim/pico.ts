// Static behavioural model for the Raspberry Pi Pico H (option a from research lane 04):
// power pins are USB-fed (VBUS 5 V, 3V3 3.3 V, GNDs 0 V), GPIOs drive only the levels declared
// in the netlist (`sim.pins`), and 3.3 V overvoltage is flagged as a problem.

import type { ChipIO, ChipModel, FamilyTraits } from './chips';

/** Pico H header pin numbers (1-based, as on the silk). */
export const PICO_POWER = {
  vbus: 40,
  v3: 36,
  run: 30,
  /** GND pins plus AGND (pin 33). */
  gnd: [3, 8, 13, 18, 23, 28, 33, 38] as const,
} as const;

export const PICO_VBUS = 5;
export const PICO_3V3 = 3.3;
/** Absolute maximum on a 3.3 V GPIO / 3V3 rail: anything above ~3.8 V is an overvoltage problem. */
export const PICO_GPIO_LIMIT = 3.8;

/** Header pin for each RP2040 GPIO exposed on the Pico H. */
export const PICO_GPIO_PINS = {
  GP0: 1,
  GP1: 2,
  GP2: 4,
  GP3: 5,
  GP4: 6,
  GP5: 7,
  GP6: 9,
  GP7: 10,
  GP8: 11,
  GP9: 12,
  GP10: 14,
  GP11: 15,
  GP12: 16,
  GP13: 17,
  GP14: 19,
  GP15: 20,
  GP16: 21,
  GP17: 22,
  GP18: 24,
  GP19: 25,
  GP20: 26,
  GP21: 27,
  GP22: 29,
  GP26: 31,
  GP27: 32,
  GP28: 34,
} as const;

export type PicoGpioName = keyof typeof PICO_GPIO_PINS;
export const PICO_GPIO_NAMES: Readonly<Record<number, PicoGpioName>> = Object.fromEntries(
  Object.entries(PICO_GPIO_PINS).map(([name, pin]) => [pin, name as PicoGpioName]),
);
export const PICO_GPIO_NUMBERS: readonly number[] = Object.values(PICO_GPIO_PINS);

/** RP2040 electrical traits (upstream qs-1/bredbord + datasheet): 3.3 V rail-to-rail, ~75 Ω high, ~60 Ω low. */
export const RP2040_TRAITS: FamilyTraits = {
  voh: () => PICO_3V3,
  roh: 75,
  vol: 0,
  rol: 60,
  input: null,
  threshold: 1.65,
};

/** Static GPIO drive from part.simPins, keyed by `GP2` or by header pin number (`4`). */
const declaredDrive = (io: ChipIO, pin: number, name: PicoGpioName): 0 | 1 | null => {
  const pins = io.part.simPins;
  if (!pins) return null;
  const raw = pins[name] ?? pins[String(pin)];
  if (raw === 0 || raw === 1) return raw;
  return null;
};

export const PICO_MODEL: ChipModel = {
  family: 'RP2040',
  vcc: PICO_POWER.vbus,
  gnd: PICO_POWER.gnd[0],
  inputs: [PICO_POWER.run, ...PICO_GPIO_NUMBERS],
  outputs: PICO_GPIO_NUMBERS,
  // RUN is pulled up to 3.3 V through ~50 kΩ on the Pico board.
  bias: [{ pin: PICO_POWER.run, volts: () => PICO_3V3, g: 1 / 50000 }],
  // Schmitt inputs: rise 1.8 V, fall 1.45 V.
  schmitt: { rise: 1.8, fall: 1.45 },
  eval(io) {
    const running = io.get(PICO_POWER.run) === 1;
    for (const [name, pin] of Object.entries(PICO_GPIO_PINS) as [PicoGpioName, number][]) {
      const drive = running ? declaredDrive(io, pin, name) : null;
      io.set(pin, drive);
    }
  },
};
export type { ChipIO };
