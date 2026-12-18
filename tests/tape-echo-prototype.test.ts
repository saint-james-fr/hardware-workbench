import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { PARTS } from '../src/engine/parts.js';
import { readDoc } from '../src/engine/document.js';

const prototypeYaml = readFileSync(join(import.meta.dirname, '../circuits/tape-echo/prototype-v1.yaml'), 'utf8');

describe('tape-echo PROOF prototype circuit', () => {
  it('compiles cleanly with the PT2399, op-amps, regulator and 1/4 in jacks', () => {
    const { doc, lvs } = compileFromYaml(prototypeYaml);
    expect(lvs.findings).toEqual([]);
    expect(doc.boards.map((b) => b.type)).toEqual(['bb830']);
    expect(doc.parts.find((p) => p.id === 'U2')?.def).toBe('PT2399');
    expect(doc.parts.find((p) => p.id === 'U1')?.def).toBe('TL072CP');
    expect(doc.parts.find((p) => p.id === 'U5')?.def).toBe('LM78L05');
    const jack = doc.parts.find((p) => p.id === 'J1');
    expect(jack?.def).toBe('jack-6.35mm');
    expect(jack?.pins.map((pin) => pin.hole)).toEqual(['tip', 'ring', 'sleeve']);
    for (const part of doc.parts) expect(PARTS[part.def]).toBeDefined();
  });

  it('keeps mono 1/4 in jacks on the full TRS desk part with the ring left unwired', () => {
    const { doc } = compileFromYaml(prototypeYaml);
    for (const id of ['J2', 'J3']) {
      const jack = doc.parts.find((p) => p.id === id);
      expect(jack?.def).toBe('jack-6.35mm');
      expect(jack?.pins).toEqual([
        { board: id, hole: 'tip' },
        { board: id, hole: 'ring' },
        { board: id, hole: 'sleeve' },
      ]);
    }
  });

  it('round-trips through the desk document reader', () => {
    const { doc } = compileFromYaml(prototypeYaml);
    const read = readDoc(JSON.parse(JSON.stringify(doc)));
    expect('error' in read).toBe(false);
    if (!('error' in read)) {
      expect(read.notes).toEqual([]);
      expect(read.doc.parts).toHaveLength(doc.parts.length);
      expect(read.doc.parts.find((p) => p.id === 'U2')?.def).toBe('PT2399');
      expect(read.doc.parts.find((p) => p.id === 'J1')?.def).toBe('jack-6.35mm');
      expect(read.doc.parts.find((p) => p.id === 'J2')?.def).toBe('jack-6.35mm');
      expect(read.doc.parts.find((p) => p.id === 'J3')?.def).toBe('jack-6.35mm');
    }
  });
});
