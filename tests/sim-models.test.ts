import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { Connectivity } from '../src/engine/netlist.js';
import { flowStripSegments } from '../src/engine/sim/current-flow.js';
import { Simulator } from '../src/engine/sim/simulator.js';
import { Bench, h, pinHole, railNear, sameStrip } from './helpers/bench.js';

/** B0505S (SIP-4: -VIN, +VIN, -VOUT, +VOUT) fed from the power rails, loaded by R29. */
const b0505sBench = (): Bench => {
  const b = new Bench();
  b.part('u9', 'b0505s', ['b10', 'b11', 'b12', 'b13']);
  b.toRail('a10', 'T-', 10); // -VIN -> GND
  b.toRail('a11', 'T+', 11); // +VIN -> +5 V
  b.part('r29', 'resistor', ['a12', 'a13'], { value: 220 }); // across -VOUT/+VOUT (~24 mA)
  return b;
};

describe('inert/unmodelled part diagnostics', () => {
  it('reports an unmodelled part with ref, type and readings-may-float message', () => {
    const b = new Bench().part('u5', 'LM78L05', ['c30', 'c31', 'c32']);
    const r = b.run();
    const warning = r.problems.find((p) => p.partId === 'u5' && p.code === 'unmodelled_part');
    expect(warning).toBeDefined();
    expect(warning!.message).toContain('LM78L05');
    expect(warning!.message).toMatch(/readings may float\/inert/);
  });

  it('does not call a connector or a modelled part unmodelled', () => {
    const b = new Bench().part('j1', 'jack-3.5mm', ['b40', 'b41']);
    const r = b.run();
    expect(r.problems.some((p) => p.code === 'unmodelled_part')).toBe(false);
  });
});

describe('B0505S isolated 5 V supply', () => {
  it('energizes the isolated output and leaves the domains galvanically isolated', () => {
    const b = b0505sBench();
    // A 1 kΩ bridge from GND_ISO to GND: no current should flow between the two grounds.
    b.part('rbridge', 'resistor', ['c12', railNear('T-', 20)], { value: 1000 });
    const r = b.run();
    expect(r.live).toBe(true);
    const plus = r.volts(h('a13'))!;
    const minus = r.volts(h('a12'))!;
    // Voc 5.4 V behind 2 Ω into 220 Ω -> 5.4 * 220 / 222.
    expect(plus - minus).toBeCloseTo(5.4 * (220 / 222), 2);
    expect(Math.abs(plus - minus - 5.4)).toBeLessThan(0.2);
    // GND_ISO and GND sit at the same potential, so the bridge carries no current.
    expect(Math.abs(minus - r.volts(h(railNear('T-', 20)))!)).toBeLessThan(1e-4);
    expect(r.problems.some((p) => p.partId === 'u9' && p.code === 'floating_ground_domain')).toBe(true);
    expect(r.problems.some((p) => p.partId === 'u9' && p.code === 'unmodelled_part')).toBe(false);
  });

  it('says why it gives nothing when a part sits between it and the supply', () => {
    const b = new Bench();
    b.part('u9', 'b0505s', ['b10', 'b11', 'b12', 'b13']).toRail('a10', 'T-', 10);
    b.part('fuse', 'resistor', ['a11', railNear('T+', 11)], { value: 0.1 });
    expect(b.run().problems.find((p) => p.code === 'b0505s_no_input')?.message).toContain('is not followed');
  });

  it('counts what the converter puts out in the current of its supply', () => {
    const b = new Bench(false);
    (b.doc.supplies ??= []).push({ id: 's1', x: 0, z: 0, volts: 5, limit: 1 });
    const lead = (id: string, hole: string, to: string): void =>
      void b.doc.wires.push({ id, a: { board: 's1', hole }, b: h(to), color: 'red' });
    lead('l1', '-', 'a10');
    lead('l2', '+', 'a11');
    b.part('u9', 'b0505s', ['b10', 'b11', 'b12', 'b13']).part('load', 'resistor', ['a12', 'a13'], { value: 50 });
    // 5.4 V behind 2 Ω into 50 Ω is 104 mA at 5.19 V: 0.54 W, 135 mA at 5 V and 80 %, and 6 mA of its own.
    expect(b.run().supplies.get('s1')!.amps).toBeCloseTo(0.141, 2);
  });

  it('warns below the 20 mA minimum load', () => {
    const b = new Bench();
    b.part('u9', 'b0505s', ['b10', 'b11', 'b12', 'b13']);
    b.toRail('a10', 'T-', 10);
    b.toRail('a11', 'T+', 11);
    b.part('r29', 'resistor', ['a12', 'a13'], { value: 1000 });
    const r = b.run();
    expect(r.problems.some((p) => p.partId === 'u9' && p.code === 'b0505s_min_load')).toBe(true);
  });

  it('shows no isolated output when the input side is unpowered', () => {
    const b = b0505sBench();
    b.doc.parts.find((p) => p.def === 'power')!.state = 0;
    const r = b.run();
    expect(r.live).toBe(false);
  });
});

describe('TLP optocoupler model', () => {
  const opto = (drive: 'on' | 'off', powered = true): Bench => {
    const b = new Bench().chip('u', 'tlp-optocoupler', 20, powered);
    const pin = (n: number): string => sameStrip(pinHole('tlp-optocoupler', 20, n));
    // LED: pin 1 anode, pin 3 cathode (to GND).
    b.toRail(pin(3), 'B-', 23);
    if (drive === 'on') b.part('rled', 'resistor', [pin(1), railNear('T+', 20)], { value: 680 });
    else b.part('rled', 'resistor', [pin(1), railNear('T-', 20)], { value: 1000 });
    return b;
  };

  it('drives VO high when LED current flows and low when it is off', () => {
    const on = opto('on');
    const rOn = on.run();
    const vo = (b: Bench): number => b.v(sameStrip(pinHole('tlp-optocoupler', 20, 7)));
    expect(rOn.chips.get('u')!.powered).toBe(true);
    expect(vo(on)).toBeGreaterThan(4);
    expect(rOn.problems.some((p) => p.code === 'unmodelled_part')).toBe(false);
    expect(rOn.problems.some((p) => p.partId === 'u' && p.code === 'unmodelled_part')).toBe(false);

    const off = opto('off');
    off.run();
    expect(vo(off)).toBeLessThan(0.5);
  });

  it('puts VO in high impedance when the output side is unpowered', () => {
    const b = opto('on', false);
    const pin7 = sameStrip(pinHole('tlp-optocoupler', 20, 7));
    b.part('rpu', 'resistor', [pin7, railNear('T+', 30)], { value: 10000 });
    const r = b.run();
    expect(r.chips.get('u')!.powered).toBe(false);
    // High impedance: the pull-up lifts VO to the rail instead of being driven low.
    expect(b.v(pin7)).toBeGreaterThan(4);
    expect(r.problems.some((p) => p.partId === 'u' && /No power/.test(p.message))).toBe(true);
  });

  it('transfers from the main domain to the isolated domain through a B0505S', () => {
    const b = b0505sBench();
    // Optocoupler on columns 40–43 (DIP-8): pins 1 A, 3 K, 6 GND_ISO, 7 VO, 8 VCC_ISO.
    const op = (n: number): string => pinHole('tlp-optocoupler', 40, n);
    b.part(
      'u1',
      'tlp-optocoupler',
      Array.from({ length: 8 }, (_, i) => op(i + 1)),
    );
    // Output side powered from +5V_ISO (a13 strip) and GND_ISO (a12 strip):
    b.wire(sameStrip(op(8)), 'c13');
    b.wire(sameStrip(op(6)), 'c12');
    // VO loaded with 1 kΩ to GND_ISO.
    b.part('rload', 'resistor', [sameStrip(op(7)), sameStrip(op(6))], { value: 1000 });
    // LED input on the main 5 V domain: +5 V -> 680 Ω -> pin 1; pin 3 -> GND.
    b.part('rled', 'resistor', [sameStrip(op(1)), railNear('T+', 30)], { value: 680 });
    b.toRail(sameStrip(op(3)), 'T-', 35);

    const r = b.run();
    expect(r.live).toBe(true);
    expect(r.chips.get('u1')!.powered).toBe(true);
    const vPlus = r.volts(h('a13'))!;
    const vMinus = r.volts(h('a12'))!;
    expect(vPlus - vMinus).toBeGreaterThan(4.5);
    expect(vPlus - vMinus).toBeLessThan(5.5);
    const vo = b.v(sameStrip(op(7))) - b.v(sameStrip(op(6)));
    expect(vo).toBeGreaterThan(2.5);
    expect(r.problems.some((p) => p.code === 'unmodelled_part')).toBe(false);
  });
});

describe('Clocker smoke simulation', () => {
  it('powers the isolated rail and optos with no unmodelled parts or non-finite flow', () => {
    const yaml = readFileSync(join(import.meta.dirname, '../circuits/clocker/clocker-breadboard-2x830.yaml'), 'utf8');
    const { doc } = compileFromYaml(yaml);
    const conn = new Connectivity(doc);
    const sim = new Simulator();
    sim.run(doc, conn, new Set(), true);
    sim.advance(0.05);
    const r = sim.snapshot();
    expect(r.problems.some((p) => p.code === 'unmodelled_part')).toBe(false);
    expect(r.problems.some((p) => p.code === 'floating_ground_domain' && p.partId === 'U9')).toBe(true);
    expect(r.problems.some((p) => p.code === 'b0505s_overload')).toBe(false);
    const u9 = doc.parts.find((p) => p.id === 'U9')!;
    const isoPlus = r.volts(u9.pins[3]!)!;
    const isoMinus = r.volts(u9.pins[2]!)!;
    expect(isoPlus - isoMinus).toBeGreaterThan(4.5);
    expect(isoPlus - isoMinus).toBeLessThan(5.5);
    for (const id of ['U1', 'U2', 'U3', 'U4', 'U5', 'U6', 'U7', 'U8']) {
      expect(r.chips.get(id)?.powered, id).toBe(true);
    }
    const flow = sim.currentFlow(doc);
    expect(flowStripSegments(flow).length).toBeGreaterThan(0);
    expect([...flow.edges.values()].every(Number.isFinite)).toBe(true);
  });
});
