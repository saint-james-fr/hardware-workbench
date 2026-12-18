import { describe, expect, it } from 'vitest';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { Connectivity } from '../src/engine/netlist.js';
import { Simulator } from '../src/engine/sim/simulator.js';
import { PICO_GPIO_PINS, PICO_MODEL } from '../src/engine/sim/pico.js';
import { readDoc } from '../src/engine/document.js';
import { PARTS } from '../src/engine/parts.js';
import { createDoc } from '../src/engine/circuit.js';

const ledYaml = (gp2: 0 | 1): string => `
name: pico static model
parts:
  PICO: { type: pico-h }
  R1: { type: resistor, value: 1k }
  D1: { type: led-5mm, color: verte }
nets:
  GP2: [PICO.${PICO_GPIO_PINS.GP2}, R1.1]
  LED_A: [R1.2, D1.a]
  GND: [D1.k, PICO.3]
unconnected: [PICO.*]
sim:
  pins: { GP2: ${gp2} }
`;

describe('Pico static behavioural model (option a)', () => {
  const cleanLedDoc = (gp2: 0 | 1) => {
    const compiled = compileFromYaml(ledYaml(gp2)).doc;
    const pico = compiled.parts.find((p) => p.id === 'PICO')!;
    const doc = createDoc();
    doc.parts.push({ ...pico });
    doc.parts.push({
      id: 'R1',
      def: 'resistor',
      pins: [
        { board: 'b1', hole: 'a50' },
        { board: 'b1', hole: 'a54' },
      ],
      value: 1000,
    });
    doc.parts.push({
      id: 'D1',
      def: 'led-green',
      pins: [
        { board: 'b1', hole: 'a56' },
        { board: 'b1', hole: 'a59' },
      ],
    });
    doc.wires.push(
      { id: 'w1', a: pico.pins[3]!, b: { board: 'b1', hole: 'a50' }, color: 'green' },
      { id: 'w2', a: { board: 'b1', hole: 'a54' }, b: { board: 'b1', hole: 'a56' }, color: 'green' },
      { id: 'w3', a: { board: 'b1', hole: 'a59' }, b: pico.pins[2]!, color: 'black' },
    );
    return doc;
  };

  it('plumbs sim.pins through YAML compile, emit and readDoc', () => {
    const { doc } = compileFromYaml(ledYaml(1));
    expect(doc.parts.find((p) => p.id === 'PICO')?.simPins).toEqual({ GP2: 1 });
    const read = readDoc(doc);
    expect('error' in read).toBe(false);
    if ('error' in read) return;
    expect(read.doc.parts.find((p) => p.id === 'PICO')?.simPins).toEqual({ GP2: 1 });
  });

  it('drives declared GPIO levels, powers VBUS/3V3/GND and lights an LED', () => {
    expect(PICO_MODEL.family).toBe('RP2040');
    const doc = cleanLedDoc(1);
    const conn = new Connectivity(doc);
    const sim = new Simulator();
    const result = sim.run(doc, conn, new Set(), true);
    expect(result.live).toBe(true);
    const led = result.leds.get(doc.parts.find((p) => p.id === 'D1')!.id);
    expect(led?.current).toBeGreaterThan(0.0002);
    expect(result.problems.filter((p) => p.message.includes('Too much voltage'))).toEqual([]);

    // Power pins are fixed as if USB-powered (VBUS 5 V, 3V3 3.3 V, GND 0 V).
    const picoPart = doc.parts.find((p) => p.id === 'PICO')!;
    const vbus = result.volts(picoPart.pins[PICO_MODEL.vcc - 1]!) ?? NaN;
    const v3 = result.volts(picoPart.pins[36 - 1]!) ?? NaN;
    const gnd = result.volts(picoPart.pins[3 - 1]!) ?? NaN;
    expect(vbus).toBeCloseTo(5, 2);
    expect(v3).toBeCloseTo(3.3, 2);
    expect(gnd).toBeCloseTo(0, 2);
  });

  it('turns the declared GPIO off when sim.pins says 0', () => {
    const doc = cleanLedDoc(0);
    const conn = new Connectivity(doc);
    const result = new Simulator().run(doc, conn, new Set(), true);
    const led = result.leds.get(doc.parts.find((p) => p.id === 'D1')!.id);
    expect(led?.current ?? 0).toBeLessThan(1e-6);
  });

  it('flags a Pico GPIO driven above 3.3 V as overvoltage', () => {
    const { doc } = compileFromYaml(`
name: pico overvoltage
parts:
  PICO: { type: pico-h }
  R1: { type: resistor, value: 10k }
nets:
  BAD: [PICO.${PICO_GPIO_PINS.GP2}, PICO.40, R1.1]
  GND: [R1.2, PICO.3]
unconnected: [PICO.*]
sim:
  pins: { GP2: 0 }
`);
    const conn = new Connectivity(doc);
    const result = new Simulator().run(doc, conn, new Set(), true);
    expect(result.problems.some((p) => /Too much voltage on GP2/.test(p.message))).toBe(true);
  });

  it('supports per-part sim.pins as well as top-level', () => {
    const { doc } = compileFromYaml(`
name: per-part sim
parts:
  PICO:
    type: pico-h
    sim:
      pins: { GP6: 1 }
nets:
  LED: [PICO.${PICO_GPIO_PINS.GP6}]
unconnected: [PICO.*]
`);
    expect(doc.parts.find((p) => p.id === 'PICO')?.simPins).toEqual({ GP6: 1 });
    // The pico-h part still exists in the bredbord catalog.
    expect(PARTS['pico-h']?.kind).toBe('dip');
  });
});
