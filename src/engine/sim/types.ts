// Shared simulator chip/IO/state types. Kept leaf-level so chips.ts, lcd.ts and pico/chip.ts
// can all import it without circular dependencies.

import type { Cpu65 } from './cpu65';
import type { PartDoc } from '../circuit';

export type Bit = 0 | 1;
/** What an output pin is doing: driving low, driving high, or letting go (high impedance). */
export type Drive = Bit | null;
export type Family = 'LS' | 'HC' | 'AHCT' | 'CMOS' | 'NE555' | 'AVR' | 'C02' | 'RP2040' | 'OPTO';

export interface FamilyTraits {
  /** High output level for a given supply voltage, and its source resistance. */
  voh: (vcc: number) => number;
  roh: number;
  vol: number;
  rol: number;
  /**
   * Bipolar TTL inputs: source ~0.4 mA when pulled low (g = 1/4kΩ to 1.6 V).
   * Above 1.6 V the junction is reverse-biased, so only a tiny leak current flows.
   */
  input: { volts: number; g: number; leak: number } | null;
  /** Input switching point, volts above the chip's ground. */
  threshold: number;
  /** Internal pull resistors, ohms; pull-ups go to the high output level. */
  pull: number;
}

export interface LcdState {
  /** Display data RAM, by address (0x00–0x27 and 0x40–0x67 in two-line mode). */
  ddram: Uint8Array;
  /** Character generator RAM: 8 user characters of 8 rows, 5 dots each (bit 4 is the left dot). */
  cgram: Uint8Array;
  /** Address counter, and whether it points into CGRAM rather than DDRAM. */
  ac: number;
  cg: boolean;
  /** Entry mode: count up (I/D) and shift the display on each write (S). */
  increment: boolean;
  shiftOnWrite: boolean;
  /** Display control: display on (D), underline cursor (C), blinking block (B). */
  display: boolean;
  cursor: boolean;
  blink: boolean;
  /** Function set: 8-bit bus (DL), two lines (N). */
  eightBit: boolean;
  twoLines: boolean;
  /** Left shifts of the display, so column c shows address c + shift along its line. */
  shift: number;
  /** A program has sent a function set since power-up (until then the top row shows as blocks). */
  configured: boolean;
  /** 4-bit mode: the high nibble waiting for its low half, and which half a read is on. */
  nibble: number | null;
  readLow: boolean;
  /** Circuit time the current instruction finishes. */
  busyUntil: number;
}

/** Minimal Pico runtime surface stored on ChipState.pico (implemented by PicoRun). */
export interface PicoState {
  readonly key: string;
  serial: string;
  fault: string;
  progress?: number;
  error: { line: number; text: string } | null;
  readonly led: boolean;
  type(text: string | Uint8Array): void;
  close(): void;
  step(io: ChipIO): number;
}

export interface ChipIO {
  readonly vcc: number;
  /** Circuit time, seconds. */
  readonly now: number;
  /** The part being run, for chips with settings (a microcontroller's sketch). */
  readonly part: PartDoc;
  get(pin: number): Bit;
  rose(pin: number): boolean;
  fell(pin: number): boolean;
  /** Pin voltage above the chip's ground; NaN if nothing connects to it. */
  volts(pin: number): number;
  /** Where the pin's voltage is heading, ignoring capacitors that are still charging. */
  steady(pin: number): number;
  set(pin: number, value: Drive): void;
  pull?(pin: number, enabled: boolean): void;
  /** A pull-down, for chips that have them; with a pull-up as well it holds the pin as it is (a bus keeper). */
  pullDown?(pin: number, enabled: boolean): void;
  /** Circuit time of the next thing due to happen in the rest of the circuit by itself (Infinity: nothing). */
  horizon?(): number;
  /**
   * Whether a change this chip makes on `pin` can come back to it: whether another chip's input, or
   * another of its own, is on the pin's net or joined to it through parts that aren't chips (a resistor,
   * a capacitor), short of the power rails.
   */
  answers?(pin: number): boolean;
  /** Whether anything but this pin is on its net: another part's pin. */
  connected?(pin: number): boolean;
  /** Memory that keeps its contents without power (an EEPROM) was written. */
  wrote(): void;
}

export interface ChipState {
  q: number;
  latch: number;
  addr: number;
  mem?: Uint8Array;
  /** Circuit time a microcontroller next does something by itself. */
  wake?: number;
  /** A microcontroller's running sketch. */
  run?: SketchRun;
  avr?: AvrRun;
  /** What it had printed when its reset pin last stopped it: the serial monitor still shows it. */
  said?: string;
  /** A 6502 mid-program. */
  cpu?: Cpu65;
  /** A CPU's bus log, one row per clock cycle (see `ChipModel.bus`). */
  bus?: BusRecord[];
  /** Clock cycles logged since the power came on. */
  cycles?: number;
  /** A character LCD's controller. */
  lcd?: LcdState;
  /** A Raspberry Pi Pico's RP2040. */
  pico?: PicoState;
}

/** Which pins make up a CPU's bus, so the simulator can log it for the bus trace panel. */
export interface BusTap {
  clock: number;
  addr: readonly number[];
  data: readonly number[];
  rw: number;
  sync?: number;
}

/** One clock cycle on a CPU's bus. */
export interface BusRecord {
  t: number;
  /** Which clock cycle since the power came on, counting from 1. */
  n?: number;
  addr: number;
  data: number;
  read: boolean;
  sync: boolean;
}

/** A sketch part way through: what it was started from, where it's up to, and what it printed. */
export interface SketchRun {
  key: string;
  steps: Iterator<number, void>;
  /** The pins it works through, pointed at the chip as it is now (it's rebuilt with every edit). */
  board: { io: ChipIO };
  serial: string;
  /** How far through its job it is, 0–1, if it has one. */
  progress?: number;
  /** Circuit time its TX light stays on until. */
  txUntil: number;
}

/** A compiled AVR program attached to a clocked chip. */
export interface AvrRun {
  key: string;
  serial: string;
  txUntil: number;
  progress?: number;
  step(io: ChipIO): number;
  type?(text: string): void;
}

export interface ChipModel {
  family: Family;
  vcc: number;
  gnd: number;
  /** Pins that read the circuit (bidirectional pins appear in both lists). */
  inputs: readonly number[];
  /** Pins that can drive, including tri-state and open-collector ones. */
  outputs: readonly number[];
  /** Fixed internal pulls while powered, like the 555's divider on its control pin. */
  bias?: readonly { pin: number; volts: (vcc: number) => number; g: number }[];
  /**
   * For inputs read as voltages: where (volts above the chip's ground) the pin starts doing
   * something different. Other inputs switch at the family's threshold.
   */
  thresholds?(pin: number, io: ChipIO): readonly number[];
  /**
   * Schmitt-trigger inputs: an input reads high once it climbs above `rise` and low once it falls
   * below `fall` (volts above the chip's ground), and holds its last reading in between. A floating
   * input reads high.
   */
  schmitt?: { rise: number; fall: number };
  eval(io: ChipIO, s: ChipState): void;
  /** Fresh state at power-up. */
  init?(): Partial<ChipState>;
  /** Bytes of memory that keep their contents with the power off (EEPROMs). */
  nonvolatile?: number;
  /** The same, for a microcontroller's own EEPROM: kept in the part's `eeprom`. */
  eeprom?: number;
  /** Does things by itself as time passes (a microcontroller): `state.wake` says when next. */
  clocked?: boolean;
  /** A CPU: which pins to log in the bus trace panel. */
  bus?: BusTap;
  /** Below this supply, volts, it's off (default 4). */
  minVcc?: number;
  /**
   * A logic-output optocoupler: its LED is a diode between `anode` and `cathode` (its current is
   * solved in the main ground domain), and the output pin reads it to drive `outputs[0]` in the
   * isolated domain. The simulator adds the diode and handles the transfer; `eval` is unused.
   */
  opto?: {
    anode: number;
    cathode: number;
    /** LED knee voltage and series resistance, ohms. */
    vf: number;
    ohms: number;
    /** LED current that turns the output on and off (hysteresis), amps. */
    on: number;
    off: number;
  };
}
