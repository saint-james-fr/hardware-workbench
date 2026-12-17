import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { PARTS } from '../src/engine/parts.js';

const readCircuit = (name: string) =>
  readFileSync(join(import.meta.dirname, '../circuits', name), 'utf8');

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
    const { doc } = compileFromYaml(
      readCircuit('clocker/clocker-perfboard-card-a.yaml'),
    );
    expect(doc.parts.find((p) => p.id === 'C14')?.value).toBeCloseTo(10e-6);
    expect(doc.parts.find((p) => p.id === 'C1')?.value).toBeCloseTo(100e-9);
  });
});