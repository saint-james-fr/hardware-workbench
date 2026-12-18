import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { entryBySlug, loadLibraryFromDisk } from '../src/engine/compile/intent/library-fs.js';
import { extractNets } from '../src/engine/compile/lvs/extract.js';
import { nameExtractedNets, runLvs } from '../src/engine/compile/lvs/lvs.js';
import { lvsFromYaml } from '../src/engine/compile/pipeline.js';

const LIBRARY = loadLibraryFromDisk();

const circuitOf = (slug: string) => {
  const entry = entryBySlug(slug, LIBRARY);
  expect(entry.error).toBeNull();
  return entry.circuit!;
};

describe('bibliothèque compile', () => {
  it('charge tous les montages du dépôt', () => {
    expect(LIBRARY.map((e) => e.slug)).toContain('breadboard-debug');
    expect(LIBRARY.filter((e) => e.circuit === null)).toEqual([]);
  });
});

describe('extraction', () => {
  const circuit = circuitOf('breadboard-debug');
  const extraction = extractNets(circuit);

  it('fusionne les trous d une même demi-colonne', () => {
    expect(extraction.netOfPin.get('Rpd.1')).toBe(extraction.netOfPin.get('U1.2'));
  });

  it('ne fusionne pas à travers un composant', () => {
    expect(extraction.netOfPin.get('Rled.1')).not.toBe(extraction.netOfPin.get('Rled.2'));
  });

  it('ramène les deux paires de rails à une seule masse', () => {
    const gnd = extraction.netOfPin.get('PICO.3')!;
    expect(extraction.netOfPin.get('J1.sleeve')).toBe(gnd);
    expect(extraction.netOfPin.get('U1.7')).toBe(gnd);
  });

  it('nomme les nœuds extraits d après les nets déclarés', () => {
    const names = nameExtractedNets(circuit, extraction);
    expect(names.get(extraction.netOfPin.get('PICO.40')!)).toBe('VBUS');
    expect(names.get(extraction.netOfPin.get('J1.sleeve')!)).toBe('GND');
  });
});

describe('LVS', () => {
  it('déclare le montage de référence conforme', () => {
    expect(runLvs(circuitOf('breadboard-debug')).findings).toEqual([]);
  });

  it('retrouve les trois fautes volontaires', () => {
    const { findings } = runLvs(circuitOf('breadboard-debug-fautes'));
    const summary = findings.map((f) => `${f.code} ${f.ref}`);

    expect(summary).toContain('net-coupé GND');
    expect(summary).toContain('court-circuit GND ↔ VBUS');
    expect(summary).toContain('net-coupé CLK1_MCU');
    expect(summary).toContain('court-circuit CLK1_BUF ↔ CLK1_MCU');
    expect(findings.find((f) => f.ref === 'GND')!.message).toContain('U1.9');
  });
});

describe('pipeline LVS (netlist seule)', () => {
  it('auto-place et extrait le montage au lieu de seulement linter les nets', () => {
    const yaml = readFileSync(
      join(import.meta.dirname, '../circuits/breadboard-debug.netlist.yaml'),
      'utf8',
    );
    const result = lvsFromYaml(yaml);
    expect(result.findings).toEqual([]);
    expect(result.extraction.nets.length).toBeGreaterThan(0);
    expect(result.extraction.netOfPin.get('PICO.40')).toBeDefined();
    expect(result.extraction.netOfPin.get('J1.sleeve')).toBe(
      result.extraction.netOfPin.get('PICO.3'),
    );
  });

  it('signale une vraie faute de routage / géométrie sur un YAML netlist seule', () => {
    const yaml = `name: lvs real check
parts:
  R1: { type: resistor, value: 1k }
  D1: { type: led-5mm, color: verte }
nets:
  A: [R1.1, D1.a]
  B: [R1.2, D1.k]
unconnected: [R1.1]`;
    const { findings, extraction } = lvsFromYaml(yaml);
    expect(extraction.nets.length).toBeGreaterThan(0);
    const findingsText = findings.map((f) => `${f.code} ${f.ref}`);
    expect(findingsText).toContain('nc-relié R1.1');
  });
});
