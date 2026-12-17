import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';

describe('multi-board compile', () => {
  it('keeps two perf grids electrically separate in one pass', () => {
    const text = readFileSync('circuits/compile-multi-board-mini.yaml', 'utf8');
    const { doc, lvs } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    expect(doc.boards.map((b) => b.id)).toEqual(['card-a', 'card-b']);
    const r1 = doc.parts.find((p) => p.id === 'R1');
    const r2 = doc.parts.find((p) => p.id === 'R2');
    expect(r1?.pins?.every((pin) => typeof pin === 'object' && pin.board === 'card-a')).toBe(true);
    expect(r2?.pins?.every((pin) => typeof pin === 'object' && pin.board === 'card-b')).toBe(true);
  });

});