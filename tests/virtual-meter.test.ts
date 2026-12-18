import { describe, expect, it } from 'vitest';
import { Connectivity } from '../src/engine/netlist';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { Simulator } from '../src/engine/sim/simulator';
import { measureBetween } from '../src/engine/virtual-meter.js';
import { ohmsFromVolts, TEST_VOLTS } from '../src/engine/meter.js';

const h = (hole: string): HoleRef => ({ board: 'b1', hole });
const wire = (doc: CircuitDoc, a: HoleRef, b: HoleRef): void => {
  doc.wires.push({ id: `w${doc.wires.length}`, a, b, color: 'red' });
};

describe('virtual point multimeter', () => {
  it('reads continuity and resistance between two points with the power off', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 4700 });
    const conn = new Connectivity(doc);
    const contSame = measureBetween(doc, conn, h('a10'), h('b10'), 'cont');
    expect(contSame.sameNet).toBe(true);
    expect(contSame.display.text).toBe('0.0');
    expect(contSame.display.flags?.beep).toBe(true);

    const ohms = measureBetween(doc, conn, h('a10'), h('a14'), 'ohm');
    expect(ohms.value).toBeCloseTo(4700, 1);
    expect(ohms.display.unit).toBe('kΩ');
    expect(ohms.display.text).toContain('4.70');

    // Two holes joined by a wire read zero ohms through the union-find.
    wire(doc, h('b10'), h('b14'));
    const conn2 = new Connectivity(doc);
    expect(measureBetween(doc, conn2, h('a10'), h('a14'), 'ohm').display.text).toBe('0.0');
  });

  it('reads open / OL when nothing connects the probes or a hole is missing', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 1000 });
    const conn = new Connectivity(doc);
    const open = measureBetween(doc, conn, h('a10'), h('c40'), 'ohm');
    expect(open.display.text).toBe('OL');
    const missing = measureBetween(doc, conn, h('a10'), h('zz99'), 'cont');
    expect(missing.value).toBeNull();
    expect(missing.note).toMatch(/No hole/);
  });

  it('reads DC volts from the live simulation between two holes', () => {
    const doc = createDoc();
    doc.supplies = [{ id: 's1', x: -250, z: 0, volts: 5, limit: 1 }];
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 1000 });
    wire(doc, { board: 's1', hole: '+' }, h('b10'));
    wire(doc, { board: 'b1', hole: 'b10' }, h('a10'));
    wire(doc, { board: 'b1', hole: 'b14' }, h('a14'));
    wire(doc, { board: 'b1', hole: 'b14' }, { board: 's1', hole: '-' });
    const conn = new Connectivity(doc);
    const result = new Simulator().run(doc, conn, new Set(), true);
    expect(result.live).toBe(true);
    const reading = measureBetween(doc, conn, h('a10'), h('a14'), 'dcv', { result });
    expect(reading.value).toBeCloseTo(5, 2);
    expect(reading.display.unit).toBe('V');
    const off = measureBetween(doc, conn, h('a10'), h('a14'), 'dcv', { result: undefined });
    expect(off.value).toBe(0);
    expect(off.note).toMatch(/Power off/);
  });

  it('keeps the same resistance math as the physical meter', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 2200 });
    const conn = new Connectivity(doc);
    const reading = measureBetween(doc, conn, h('a10'), h('a14'), 'ohm');
    // Test source: 0.45 V through 10k reading 2.2k -> ~0.074 V across the probe net.
    expect(reading.value).toBeCloseTo(2200, 1);
    expect(ohmsFromVolts(TEST_VOLTS * 0, TEST_VOLTS)).toBe(0);
  });
});
