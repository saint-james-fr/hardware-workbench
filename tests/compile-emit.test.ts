import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { PARTS } from '../src/engine/parts.js';
import { NetlistError } from '../src/engine/compile/intent/errors.js';

const readCircuit = (name: string) => readFileSync(join(import.meta.dirname, '../circuits', name), 'utf8');

describe('emit CircuitDoc', () => {
  it('produces a valid doc from breadboard-debug', () => {
    const { doc, lvs } = compileFromYaml(readCircuit('breadboard-debug.yaml'));
    expect(lvs.findings).toEqual([]);
    expect(doc.boards.map((b) => b.id)).toEqual(['b1']);
    expect(doc.parts.some((p) => p.id === 'PICO')).toBe(true);
    const jack = doc.parts.find((p) => p.id === 'J1');
    expect(jack?.def).toBe('jack-3.5mm');
    expect(jack?.x).toBe(112);
    expect(jack?.pins).toEqual([
      { board: 'J1', hole: 'tip' },
      { board: 'J1', hole: 'sleeve' },
    ]);
    for (const part of doc.parts) {
      expect(PARTS[part.def]).toBeDefined();
    }
    expect(doc.wires.length).toBeGreaterThan(10);
    expect(doc.compileMeta?.declaredNets.some((n) => n.name === 'GND')).toBe(true);
  });

  it('exporte les valeurs des électrolytiques clocker', () => {
    const { doc } = compileFromYaml(readCircuit('clocker/clocker-perfboard-card-a.yaml'));
    expect(doc.parts.find((p) => p.id === 'C14')?.value).toBeCloseTo(10e-6);
    expect(doc.parts.find((p) => p.id === 'C1')?.value).toBeCloseTo(100e-9);
    expect(doc.parts.find((p) => p.id === 'RV1')?.value).toBe(10000);
  });

  it('rejects a YAML part whose mapped desk def is missing from PARTS', () => {
    const yaml = `name: unknown desk def probe
parts:
  U2: { type: dip, part: CD4017, pins: 16 }
nets:
  PWR: [U2.16]
unconnected: [U2.1]`;
    expect(() => compileFromYaml(yaml)).toThrow(NetlistError);
    expect(() => compileFromYaml(yaml)).toThrow(
      /U2: YAML part \(type "dip", part "CD4017"\) maps to desk def "CD4017".*parts catalog/,
    );
  });

  it('accepts known desk defs (NE555, TL072CP, SN74AHCT125N)', () => {
    const yaml = `name: known desk defs
meta: { board: bb830 }
parts:
  U1: { type: dip, part: NE555, pins: 8 }
  U2: { type: dip, part: SN74AHCT125N }
  U3: { type: dip, part: TL072CP }
nets:
  PWR: [U1.8, U1.4, U2.14, U3.8]
  GND: [U1.1, U2.7, U3.4]
unconnected:
  - U1.2
  - U1.3
  - U1.5
  - U1.6
  - U1.7
  - U2.1
  - U2.2
  - U2.3
  - U2.4
  - U2.5
  - U2.6
  - U2.8
  - U2.9
  - U2.10
  - U2.11
  - U2.12
  - U2.13
  - U3.1
  - U3.2
  - U3.3
  - U3.5
  - U3.6
  - U3.7`;
    const { doc } = compileFromYaml(yaml);
    expect(doc.parts.find((p) => p.id === 'U1')?.def).toBe('NE555');
    expect(doc.parts.find((p) => p.id === 'U2')?.def).toBe('74AHCT125');
    expect(doc.parts.find((p) => p.id === 'U3')?.def).toBe('TL072CP');
    for (const part of doc.parts) expect(PARTS[part.def]).toBeDefined();
  });
});
