import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { PARTS, PICO_PIN_NAMES } from '../src/engine/parts';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';
import { compileFromYaml } from '../src/engine/compile/pipeline';
import { forgetOwnUf2, ownUf2, setOwnUf2, setPicoFiles, type PicoFiles } from '../src/engine/sim/pico/chip';
import { readProgram, uf2Blocks } from '../src/engine/sim/pico/program';
import { Bench } from './helpers/bench';

vi.setConfig({ testTimeout: 120_000 });

const FILES: PicoFiles = {
  core: () => WebAssembly.compile(readFileSync(createRequire(import.meta.url).resolve('rp2040-wasm/rp2040.wasm'))),
  rom: async () => new Uint8Array(readFileSync(createRequire(import.meta.url).resolve('rp2040-wasm/bootrom-b2.bin'))),
  firmware: async (name) => new Uint8Array(readFileSync(`public/pico/${name}.uf2`)),
};
beforeAll(() => setPicoFiles(FILES));

const at = (name: string, row?: string): string => {
  const pin = PICO_PIN_NAMES.indexOf(name) + 1;
  return pin <= 20 ? `${row ?? 'i'}${pin}` : `${row ?? 'd'}${41 - pin}`;
};
const PICO_HOLES = [
  ...Array.from({ length: 20 }, (_, i) => `h${i + 1}`),
  ...Array.from({ length: 20 }, (_, i) => `c${20 - i}`),
];
const base64 = (s: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const pico = (code: string): Bench => new Bench(false).part('pico', 'pico', PICO_HOLES, { data: base64(code) });

async function run(b: Bench, seconds: number, done: () => boolean = () => false): Promise<void> {
  b.run();
  for (let i = 0; i < 100 && !b.sim.snapshot().mcus.get('pico')?.serial; i++) {
    b.sim.advance(0.002);
    await new Promise((r) => setTimeout(r, 2));
  }
  const end = b.sim.time + seconds;
  while (b.sim.time < end && !done()) b.sim.advance(0.01);
}
const serial = (b: Bench): string => b.sim.snapshot().mcus.get('pico')?.serial ?? '';

describe('Pico option c: real RP2040 emulation', () => {
  it('is a real Pico part, not a DIP placeholder', () => {
    expect(PARTS['pico']?.kind).toBe('pico');
    expect(uf2Blocks(new Uint8Array(readFileSync('public/pico/micropython.uf2'))).length).toBeGreaterThan(100);
    const program = readProgram(new Uint8Array(readFileSync('public/pico/micropython.uf2')));
    expect(program.name).toBeTruthy();
  });

  it('saves MicroPython as main.py and blinks an LED at its own pace', async () => {
    const b = pico(
      'from machine import Pin\nimport time\nled = Pin(15, Pin.OUT)\nprint("on")\nwhile True:\n    led.toggle()\n    time.sleep_ms(10)\n',
    )
      .part('r', 'resistor', ['j20', 'j25'], { value: 330 })
      .part('led', 'led-red', ['j26', 'j27'])
      .wire('f25', 'f26')
      .wire('f27', at('GND', 'j'));
    await run(b, 2, () => serial(b).includes('on'));
    expect(serial(b)).toBe('MPY: soft reboot\r\non\r\n');
    let rises = 0;
    let was = false;
    for (let i = 0; i < 200; i++) {
      b.sim.advance(0.001);
      const lit = (b.sim.snapshot().leds.get('led')?.current ?? 0) > 1e-3;
      if (lit && !was) rises++;
      was = lit;
    }
    expect(rises).toBeGreaterThanOrEqual(9);
    expect(rises).toBeLessThanOrEqual(11);
    expect(b.sim.snapshot().leds.get('led')!.current).toBeLessThan(0.006);
  });

  it('reads a button through its pull-up', async () => {
    const b = pico(
      'from machine import Pin\nled = Pin(15, Pin.OUT)\nb = Pin(14, Pin.IN, Pin.PULL_UP)\nwhile True:\n    led.value(not b.value())\n',
    )
      .part('btn', 'button', ['i19', 'j19', 'i60', 'j60'])
      .wire('h60', at('GND', 'j'))
      .part('load', 'resistor', ['j20', 'j8'], { value: 10000 });
    await run(b, 1.5);
    const gp15 = (): number => b.v(at('GP15'));
    expect(gp15()).toBeLessThan(0.5);
    b.run(['btn']);
    b.sim.advance(0.01);
    expect(gp15()).toBeGreaterThan(3);
    b.run([]);
    b.sim.advance(0.01);
    expect(gp15()).toBeLessThan(0.5);
  });

  it('warns about 5 V on a pin, but not about 3.3 V or an open pin', async () => {
    const voltage = (b: Bench): string[] =>
      b.sim
        .snapshot()
        .problems.map((p) => p.message)
        .filter((m) => m.startsWith('Too much voltage'));
    const idle = 'import time\nwhile True:\n    time.sleep(1)\n';
    const wired = pico(idle).wire(at('VBUS', 'a'), at('GP15', 'j'));
    await run(wired, 0.2);
    expect(voltage(wired)).toEqual(['Too much voltage: 5.0 V on GP15, limit 3.3 V.']);
    const safe = pico(idle).wire(at('3V3', 'a'), at('GP14', 'j'));
    await run(safe, 0.2);
    expect(safe.v(at('GP14'))).toBeGreaterThan(3);
    expect(voltage(safe)).toEqual([]);
  });

  it('says on which line the code went wrong', async () => {
    const b = pico('x = 1\ny = 2\nz = not_defined + y\n');
    await run(b, 2, () => !!b.sim.snapshot().mcus.get('pico')?.error);
    expect(b.sim.snapshot().mcus.get('pico')?.error).toEqual({
      line: 3,
      text: "NameError: name 'not_defined' isn't defined",
    });
  });

  it('runs a supplied .uf2 program (MicroPython firmware image)', async () => {
    const firmware = new Uint8Array(readFileSync('public/pico/micropython.uf2'));
    const b = new Bench(false).part('pico', 'pico', PICO_HOLES);
    setOwnUf2('pico', { bytes: firmware, name: 'micropython.uf2' });
    await run(b, 0.5);
    expect(serial(b)).toContain('MicroPython');
    forgetOwnUf2();
    expect(ownUf2('pico')).toBeNull();
  });

  it('ships a one-click blinking demo in the circuit library', async () => {
    const read = readDoc(JSON.parse(readFileSync('public/circuits/pico-blink.breadboard.json', 'utf8')));
    if ('error' in read) throw new Error(read.error);
    const sim = new Simulator();
    sim.run(read.doc, new Connectivity(read.doc));
    for (let i = 0; i < 100 && !(sim.snapshot().mcus.get('PICO')?.serial ?? '').includes('Pico blink'); i++) {
      sim.advance(0.005);
      await new Promise((r) => setTimeout(r, 2));
    }
    let lit = 0;
    for (let i = 0; i < 80; i++) {
      sim.advance(0.005);
      if ((sim.snapshot().leds.get('D1')?.brightness ?? 0) > 0.3) lit++;
    }
    expect(lit).toBeGreaterThan(15);
    expect(lit).toBeLessThan(65);
  });

  it('powers over USB by default, or from external 5 V on VBUS when USB is off', async () => {
    // Default: USB power makes the Pico (and 3V3 output) live even with the power module off.
    const usb = pico('import time\nwhile True:\n    time.sleep(1)\n');
    usb.run();
    expect(usb.sim.snapshot().live).toBe(true);
    expect(usb.v(at('3V3'))).toBeCloseTo(3.3, 1);

    // USB off, nothing external: unpowered.
    const off = new Bench(false)
      .part('pico', 'pico', PICO_HOLES, { data: base64('import time\nwhile True:\n    time.sleep(1)\n') })
      .toRail(at('GND', 'j'), 'T-', 1);
    off.doc.parts[off.doc.parts.length - 1]!.usbPower = false;
    off.run();
    expect(off.sim.snapshot().live).toBe(false);

    // USB off, external 5 V module on VBUS: runs, and its 3V3 regulator output is live.
    const external = new Bench(true)
      .part('pico', 'pico', PICO_HOLES, { data: base64('import time\nwhile True:\n    time.sleep(1)\n') })
      .toRail(at('VBUS', 'a'), 'T+', 1)
      .toRail(at('GND', 'j'), 'T-', 1);
    external.doc.parts[external.doc.parts.length - 1]!.usbPower = false;
    external.run();
    expect(external.sim.snapshot().live).toBe(true);
    expect(external.v(at('VBUS'))).toBeCloseTo(5, 1);
    expect(external.v(at('3V3'))).toBeCloseTo(3.3, 1);
    // Every ground pin is the same copper: a supply on pin 3 alone runs it and grounds the others.
    expect(external.sim.snapshot().chips.get('pico')?.powered).toBe(true);
    expect(external.v(at('GND'))).toBe(0);
    expect(external.v('c3')).toBe(0);

    // Fed through a switch, it stays off and says why.
    const switched = new Bench(true)
      .part('pico', 'pico', PICO_HOLES)
      .part('sw', 'slide-switch', ['a60', 'a61', 'a62'])
      .toRail('b60', 'T+', 1)
      .wire('b61', at('VBUS', 'a'))
      .toRail(at('GND', 'j'), 'T-', 1);
    switched.doc.parts.find((p) => p.id === 'pico')!.usbPower = false;
    expect(switched.run().problems.find((p) => p.partId === 'pico')?.message).toContain('is not followed');
  });

  it('runs the old Clocker breadboard circuits on the new Pico and HC inverter', async () => {
    const { doc, lvs } = compileFromYaml(readFileSync('circuits/clocker/clocker-breadboard-2x830.yaml', 'utf8'));
    expect(lvs.findings).toEqual([]);
    expect(doc.parts.find((p) => p.id === 'A1')?.def).toBe('pico');
    expect(doc.parts.find((p) => p.id === 'U10')?.def).toBe('74HC04');
    const sim = new Simulator();
    sim.run(doc, new Connectivity(doc));
    sim.advance(0.01);
    const s = sim.snapshot();
    expect(s.live).toBe(true);
    expect(s.chips.get('U10')?.powered).toBe(true);
    expect(s.problems.filter((p) => p.message.includes('No power'))).toEqual([]);
    expect(s.mcus.get('A1')).toBeDefined();
  });
});
