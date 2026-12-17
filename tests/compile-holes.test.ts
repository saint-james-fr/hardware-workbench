import { describe, expect, it } from 'vitest';
import { parseHole } from '../src/engine/compile/intent/hole-ref.js';
import {
  bredbordNameToCompileHole,
  compileHoleToBredbordName,
} from '../src/engine/compile/emit/holes.js';

describe('hole translation', () => {
  it('round-trips main holes', () => {
    const hole = parseHole('30f');
    expect(compileHoleToBredbordName(hole)).toBe('f30');
    expect(bredbordNameToCompileHole('f30')).toEqual(hole);
  });

  it('round-trips rails', () => {
    const hole = parseHole('top+12');
    expect(compileHoleToBredbordName(hole)).toBe('T+12');
    expect(bredbordNameToCompileHole('T+12')).toEqual(hole);
  });
});