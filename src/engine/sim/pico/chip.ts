// A Raspberry Pi Pico in the circuit: its RP2040 (the rp2040-wasm package's core, its block compiler
// and boot ROM) runs a little ahead of the circuit, and every change it makes on a pin that's wired
// to something lands on the circuit at its own moment, one at a time. Where a change on one of those pins
// could come back to it (wired to another chip that drives pins, or to another of its own), the chip stops
// there until the circuit has answered, so what it reads is what the circuit did.
//
// It's powered over USB from a computer that opens its USB serial port, which is the Code panel's serial
// monitor. The flash holds a UF2 image: MicroPython, with the code from the editor saved as main.py in its
// file system the way an editor on a computer saves it; another example program; or a file of the person's.

import type { Id, PartDoc } from '../../circuit';
import { PICO_PIN_NAMES, PICO_POWER } from '../../parts';
import type { ChipIO, ChipModel } from '../types';
import type { Jit } from 'rp2040-wasm/jit';
import {
  makePico,
  picoSerialOut,
  powerPico,
  PULLS,
  takeChanges,
  watchPico,
  type PicoChanges,
  type PicoExports,
} from './core';

export { picoSerialOut, type PicoExports } from './core';

/** Header pin (1–40) of each GPIO; 0 for those only on the board: 23 (power save), 24 (VBUS sense), 25 (LED), 29 (VSYS/3). */
export const PICO_GPIO_PIN: readonly number[] = Array.from(
  { length: 30 },
  (_, g) => PICO_PIN_NAMES.indexOf(`GP${g}`) + 1,
);
const HEADER_GPIOS = PICO_GPIO_PIN.flatMap((pin, gpio) => (pin ? [gpio] : []));
const RUN = PICO_PIN_NAMES.indexOf('RUN') + 1;
export const PICO_LED_GPIO = 25;
const VBUS_SENSE = 24;
/** ADC inputs 0–2 are GP26–28; 3 is VSYS through a divider of 3. */
const ADC_GPIO = 26;

/** Serial monitor text kept. */
export const PICO_SERIAL_KEEP = 12_000;
/** The furthest it runs ahead of the circuit, µs: no further than the next thing due in the circuit. */
const AHEAD = 2000;
/** Two moments this close are the same one, µs (a cycle is 8 ns). */
const SAME = 1e-4;
/** While its program is still being fetched, it looks again this often, seconds. */
const POLL = 0.005;

/** The programs it comes with, by name, as the part's `state` picks them. MicroPython is the first. */
export const PICO_FIRMWARE = ['micropython'] as const;
export type PicoFirmware = (typeof PICO_FIRMWARE)[number];

/** Where the core, its boot ROM and the programs come from: the app fetches them, tests read them from disk. */
export interface PicoFiles {
  core(): Promise<WebAssembly.Module>;
  rom(): Promise<Uint8Array>;
  firmware(name: PicoFirmware): Promise<Uint8Array>;
}
let files: PicoFiles | null = null;
export function setPicoFiles(f: PicoFiles): void {
  files = f;
}

/** UF2 files loaded for a Pico this session: not saved with the circuit, which only says what it runs. */
const own = new Map<Id, { bytes: Uint8Array; name: string; n: number }>();
let ownCount = 0;
export function setOwnUf2(id: Id, file: { bytes: Uint8Array; name: string } | null): void {
  if (file) own.set(id, { ...file, n: ++ownCount });
  else own.delete(id);
}
/** Another circuit is opened: a part with the same id there must run its own program. */
export const forgetOwnUf2 = (): void => own.clear();
export const ownUf2 = (id: Id): { bytes: Uint8Array; name: string } | null => own.get(id) ?? null;

async function fetchPico(uf2: Uint8Array | PicoFirmware): Promise<[WebAssembly.Module, Uint8Array, Uint8Array]> {
  if (!files) throw new Error('The Pico’s core isn’t available here');
  return Promise.all([files.core(), files.rom(), typeof uf2 === 'string' ? files.firmware(uf2) : uf2]);
}

export const picoFirmware = (part: PartDoc): PicoFirmware => PICO_FIRMWARE[part.state ?? 0] ?? PICO_FIRMWARE[0];

/** The code saved on a MicroPython Pico as main.py, or null for none. */
export function picoMain(part: PartDoc): string | null {
  if (!part.data) return null;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** What it was started from: changing any of it starts it again. */
function imageKey(part: PartDoc): string {
  const file = own.get(part.id);
  if (file) return `own:${file.n}`;
  const firmware = picoFirmware(part);
  return firmware === 'micropython' ? `${firmware}:${part.data ?? ''}` : firmware;
}

/** A MicroPython error's line in main.py, from what it printed. */
const MAIN_LINE = /File "main\.py", line (\d+)/g;

/**
 * Saving main.py: MicroPython's raw REPL (Ctrl-A) takes code ended by Ctrl-D and answers OK, its output,
 * Ctrl-D, its errors, Ctrl-D, then ">". Out of it (Ctrl-B), a soft reset (Ctrl-D) runs main.py.
 */
type Saving = { step: 'boot' | 'raw' | 'write' | 'reboot'; heard: string; since: number };

export class PicoRun {
  /** What it has printed on its USB serial port. */
  serial = '';
  /** Why it isn't running, or ''. */
  fault = '';
  /** How far through saving main.py, 0–1, while it is. */
  progress?: number;
  /** The last error MicroPython printed about main.py: its line, and what it said. */
  error: { line: number; text: string } | null = null;

  private x: PicoExports | null = null;
  private jit: Jit | null = null;
  private loading = false;
  private closed = false;
  private io!: ChipIO;
  /** Circuit time at its power-on, seconds. */
  private start = NaN;
  /** Pin changes still to land on the circuit, in time order, `head` the next of the first lot. */
  private queue: PicoChanges[] = [];
  private head = 0;
  /** How it drives its pins, as far as the circuit has been told. */
  private pins = { out: 0, oe: 0, up: 0, down: 0 };
  /** GPIOs wired to something, as a mask, and the circuit it was worked out for. */
  private wired = -1;
  private wiredIn: ChipIO | null = null;
  private inputs = -1;
  private volts = [NaN, NaN, NaN];
  private held = false;
  private saving: Saving | null = null;
  private readonly typed: number[] = [];
  private readonly text = new TextDecoder();

  constructor(
    readonly key: string,
    private readonly part: PartDoc,
  ) {}

  /** Text, or bytes, typed into its serial port. */
  type(text: string | Uint8Array): void {
    const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text;
    for (const b of bytes) this.typed.push(b);
  }

  /** Whether the board's LED (GP25) is lit. */
  get led(): boolean {
    const { x } = this;
    return !this.held && !!x && !!(x.rp_pin_out() & x.rp_pin_oe() & (1 << PICO_LED_GPIO));
  }

  /** It isn't wanted any more: a program still being fetched must not start. */
  close(): void {
    this.closed = true;
  }

  /** Brings it up to `io.now`, and returns how long until it next does something, in seconds. */
  step(io: ChipIO): number {
    this.io = io;
    const { x } = this;
    if (!x) {
      this.load();
      for (const g of HEADER_GPIOS) io.set(PICO_GPIO_PIN[g], null);
      return this.fault ? Infinity : POLL;
    }
    if (Number.isNaN(this.start)) this.start = io.now;
    // RUN held low keeps it in reset, every pin let go.
    if (!io.get(RUN)) {
      if (!this.held) {
        this.held = true;
        this.forget();
        for (const g of HEADER_GPIOS) io.set(PICO_GPIO_PIN[g], null);
        for (const g of HEADER_GPIOS) this.pull(PICO_GPIO_PIN[g], false, false);
      }
      return Infinity;
    }
    if (this.held) {
      this.held = false;
      this.power();
      this.start = io.now;
      this.wired = -1;
      if (this.saving) this.saving = { step: 'boot', heard: '', since: 0 };
    }
    this.rewire();
    const now = (io.now - this.start) * 1e6;
    if (this.land(now)) return this.next(now, true);
    // Still ahead of the circuit: wait for the next change it has, or its own time.
    if (x.rp_now_us() > now + SAME) return this.next(now, false);
    // Caught up with the circuit: on from here, with what the circuit has on its pins now.
    this.read();
    this.talk(now);
    const hz = x.rp_clk_sys() || 12e6;
    // Nothing on its pins changes before the next thing due in the circuit, unless it's the chip's own doing.
    const horizon = this.wired ? ((io.horizon?.() ?? Infinity) - this.start) * 1e6 - now : AHEAD;
    x.rp_run(Math.max(1, Math.round((Math.min(AHEAD, horizon) * hz) / 1e6)));
    this.jit!.pump();
    const changes = takeChanges(x);
    if (changes) this.queue.push(changes);
    this.listen(picoSerialOut(x));
    return this.next(now, this.land(now));
  }

  /** How long until the next change lands, or till the chip's own time, seconds; a moment at least once it's changed a pin. */
  private next(now: number, changed: boolean): number {
    const t = this.queue.length ? this.queue[0].t[this.head] : this.x!.rp_now_us();
    return Math.max(t - now, changed ? 0.008 : 0) / 1e6;
  }

  private load(): void {
    if (this.loading || this.fault) return;
    this.loading = true;
    this.open()
      .then((started) => {
        if (!started) this.fault = 'That isn’t a program for the Pico (a .uf2 for the RP2040)';
        else if (!this.closed) this.power();
      })
      .catch((err: unknown) => {
        this.fault = `The Pico couldn’t start: ${err instanceof Error ? err.message : String(err)}`;
      })
      .finally(() => (this.loading = false));
  }

  /** Fetches its program and starts a chip with it; false if there's nothing in it for one. */
  private async open(): Promise<boolean> {
    const file = own.get(this.part.id);
    const firmware = picoFirmware(this.part);
    const main = file ? null : firmware === 'micropython' ? picoMain(this.part) : null;
    const image = await fetchPico(file ? file.bytes : firmware);
    if (this.closed) return true;
    const chip = await makePico(...image);
    if (!chip) return false;
    this.x = chip.x;
    this.jit = chip.jit;
    if (main !== null) this.saving = { step: 'boot', heard: '', since: 0 };
    return true;
  }

  private power(): void {
    this.forget();
    powerPico(this.x!);
    this.volts = [NaN, NaN, NaN];
    this.inputs = -1;
    this.error = null;
  }
  private forget(): void {
    this.queue.length = this.head = 0;
    this.pins = { out: 0, oe: 0, up: 0, down: 0 };
  }

  /** Works out again which pins the circuit sees, when the circuit has been put together again. */
  private rewire(): void {
    const { io } = this;
    const x = this.x!;
    let wired = 0;
    for (const g of HEADER_GPIOS) if (io.connected?.(PICO_GPIO_PIN[g])) wired |= 1 << g;
    // The same wires in a rebuilt circuit still need its pulls and the pins it stops at set again.
    if (wired === this.wired && io === this.wiredIn) return;
    this.wired = wired;
    this.wiredIn = io;
    // It stops where a change could come back to it, so it reads the answer.
    let stop = 0;
    for (const g of HEADER_GPIOS) if ((wired >> g) & 1 && io.answers?.(PICO_GPIO_PIN[g]) !== false) stop |= 1 << g;
    watchPico(x, wired, stop);
    x.rp_pins_ext((wired | (1 << VBUS_SENSE)) >>> 0);
    this.pins = { out: x.rp_pin_out(), oe: x.rp_pin_oe(), up: x.rp_pull_up(), down: x.rp_pull_down() };
    this.inputs = -1;
    // From here only changes are noted: start the circuit from how the pins are now.
    this.drive(true);
  }

  /** Puts its pins on the circuit as it drives them, and its pulls too if they've changed. */
  private drive(pulls: boolean): void {
    const { io, pins } = this;
    for (const g of HEADER_GPIOS) {
      const on = (this.wired >> g) & 1;
      if (!on && !pulls) continue;
      const pin = PICO_GPIO_PIN[g];
      io.set(pin, on && (pins.oe >> g) & 1 ? (((pins.out >> g) & 1) as 0 | 1) : null);
      if (pulls) this.pull(pin, !!(on && (pins.up >> g) & 1), !!(on && (pins.down >> g) & 1));
    }
  }

  private pull(pin: number, up: boolean, down: boolean): void {
    this.io.pull?.(pin, up);
    this.io.pullDown?.(pin, down);
  }

  /** Gives the chip the levels on the pins wired to something, and the voltages at its ADC inputs. */
  private read(): void {
    const { io } = this;
    const x = this.x!;
    let v = 1 << VBUS_SENSE;
    for (const g of HEADER_GPIOS) if ((this.wired >> g) & 1 && io.get(PICO_GPIO_PIN[g])) v |= 1 << g;
    if (v !== this.inputs) {
      this.inputs = v;
      x.rp_set_inputs(v >>> 0);
    }
    for (let ch = 0; ch < 3; ch++) {
      const pin = PICO_GPIO_PIN[ADC_GPIO + ch];
      const at = (this.wired >> (ADC_GPIO + ch)) & 1 ? io.volts(pin) : NaN;
      const volts = Number.isFinite(at) ? Math.max(0, Math.min(3.3, at)) : 0;
      if (volts === this.volts[ch]) continue;
      this.volts[ch] = volts;
      const steady = io.steady(pin);
      const heading = Number.isFinite(steady) ? Math.max(0, Math.min(3.3, steady)) : volts;
      x.rp_adc_input(ch, volts, heading, 0);
    }
  }

  /**
   * Puts on the circuit what's due by `now` (µs): one change on the pins, each settled by the circuit before
   * the next, so whatever reads them sees every edge; true if there was anything.
   */
  private land(now: number): boolean {
    const { queue, pins } = this;
    if (!queue.length || queue[0].t[this.head] > now + SAME) return false;
    const { t, words } = queue[0];
    const r = this.head * 8;
    if (++this.head === t.length) {
      queue.shift();
      this.head = 0;
    }
    pins.out = words[r + 3];
    pins.oe = words[r + 4];
    const pulls = words[r + 5] === PULLS;
    if (pulls) {
      pins.up = words[r + 6];
      pins.down = words[r + 7];
    }
    this.drive(pulls);
    return true;
  }

  /** Sends what's been typed, and goes on saving main.py. */
  private talk(now: number): void {
    const x = this.x!;
    if (this.saving) this.save(now);
    if (!x.rp_serial_open()) return;
    while (this.typed.length && x.rp_serial_put(this.typed[0])) this.typed.shift();
  }

  private save(now: number): void {
    const s = this.saving!;
    const x = this.x!;
    if (!x.rp_serial_open()) return;
    const send = (text: string): void => this.type(text);
    if (s.step === 'boot') {
      // Its prompt, or a moment's quiet after the port opens (main.py may already be running).
      if (!s.since) s.since = now;
      if (!s.heard.includes('>>> ') && now - s.since < 300_000) return;
      s.step = 'raw';
      s.heard = '';
      send('\r\x03\x03\x01');
    } else if (s.step === 'raw') {
      if (!s.heard.includes('raw REPL; CTRL-B to exit\r\n>')) return;
      s.step = 'write';
      s.heard = '';
      const main = picoMain(this.part) ?? '';
      send(`f=open('main.py','w')\nf.write(${JSON.stringify(main)})\nf.close()\n\x04`);
      this.progress = 0.5;
    } else if (s.step === 'write') {
      // OK, nothing printed, Ctrl-D, its errors, Ctrl-D, ">".
      const end = s.heard.lastIndexOf('\x04>');
      if (end < 0) return;
      const said = s.heard.slice(0, end);
      s.step = 'reboot';
      s.heard = '';
      this.progress = undefined;
      const error = said.split('\x04')[1] ?? '';
      if (error.trim()) this.print(`Couldn’t save main.py: ${error.trim()}\n`);
      // Out of the raw REPL, then a soft reset runs main.py.
      send('\x02\x04');
    }
  }

  /** Takes what it's printed on its serial port. */
  private listen(bytes: Uint8Array): void {
    if (!bytes.length) return;
    const text = this.text.decode(bytes, { stream: true });
    // While main.py is being saved, what it says is the REPL's, not the program's, till the soft reset.
    const saving = this.saving;
    if (!saving) return this.print(text);
    saving.heard += text;
    const from = saving.step === 'reboot' ? saving.heard.indexOf('MPY: soft reboot') : -1;
    if (from < 0) return;
    this.saving = null;
    this.print(saving.heard.slice(from));
  }

  private print(text: string): void {
    const s = this.serial + text;
    this.serial = s.length > PICO_SERIAL_KEEP ? s.slice(s.length - PICO_SERIAL_KEEP) : s;
    if (text.includes('soft reboot')) this.error = null;
    if (!text.includes('main.py') && !text.includes('Error')) return;
    // The last line of a traceback about main.py says what went wrong.
    const tail = this.serial.slice(-2000);
    const lines = [...tail.matchAll(MAIN_LINE)];
    const last = lines.at(-1);
    if (!last) return;
    const after = tail.slice(last.index).split(/\r?\n/);
    const message = after.find((l, i) => i > 0 && /^\w*(Error|Exception)\b/.test(l.trim()));
    if (message) this.error = { line: Number(last[1]), text: message.trim() };
  }
}

/** How the board looks to the circuit. */
export const PICO_MODEL: ChipModel = {
  family: 'RP2040',
  vcc: PICO_POWER.vbus,
  gnd: PICO_POWER.gnd[7],
  inputs: [...HEADER_GPIOS.map((g) => PICO_GPIO_PIN[g]), RUN],
  outputs: HEADER_GPIOS.map((g) => PICO_GPIO_PIN[g]),
  // Schmitt inputs at 3.3 V.
  schmitt: { rise: 1.8, fall: 1.45 },
  // RUN has the chip's own pull-up to 3.3 V.
  bias: [{ pin: RUN, volts: () => 3.3, g: 1 / 50000 }],
  clocked: true,
  eval(io, s) {
    const key = imageKey(io.part);
    if (s.pico?.key !== key) {
      s.pico?.close();
      s.pico = new PicoRun(key, io.part);
    }
    s.wake = io.now + s.pico.step(io);
  },
};
