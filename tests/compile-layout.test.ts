import { describe, expect, it } from 'vitest';
import {
  compileHoleToBredbordName,
  formatHole,
  holeExists,
  holePosition,
  nodeId,
  railNear,
  type Hole,
} from '../src/engine/compile/board/layout.js';
import { ROWS } from '../src/engine/compile/board/spec.js';
import { parseHole } from '../src/engine/compile/intent/hole-ref.js';
import { BB400_PROFILE } from '../src/engine/compile/board/profile.js';

const mm = (value: number) => Math.round(value * 1000) / 1000;
const z = (text: string) => holePosition(parseHole(text)).z;

describe('géométrie des rangées', () => {
  it('place e et f à l entraxe d un DIP', () => {
    expect(mm(z('1f') - z('1e'))).toBe(7.62);
  });

  it('ordonne les rangées de a à j sans inversion', () => {
    const zs = ROWS.map((row) => z(`1${row}`));
    expect(zs).toEqual([...zs].sort((a, b) => a - b));
  });

  it('puts the rails where the desk has them: three pitches from the nearest row', () => {
    expect(mm(z('1a') - z('top-1'))).toBe(7.62);
    expect(mm(z('bottom+1') - z('1j'))).toBe(7.62);
  });
});

describe('nœuds électriques', () => {
  it('identifie les demi-colonnes', () => {
    expect(nodeId({ kind: 'main', col: 30, row: 'e' })).toBe('30u');
    expect(nodeId({ kind: 'main', col: 30, row: 'f' })).toBe('30l');
    expect(formatHole({ kind: 'main', col: 30, row: 'e' })).toBe('30e');
  });
});

describe('holes that exist', () => {
  const main = (col: number): Hole => ({ kind: 'main', col, row: 'f' });
  it('stops at the last column of each board, and knows no undeclared board', () => {
    expect(holeExists('b1', main(63), {})).toBe(true);
    expect(holeExists('b1', main(64), {})).toBe(false);
    const options = { boards: new Map([['card-a', 'bb400' as const]]) };
    expect(holeExists('card-a', main(30), options)).toBe(true);
    expect(holeExists('card-a', main(31), options)).toBe(false);
    expect(holeExists('card-a', parseHole('J5'), options)).toBe(false);
    expect(holeExists('card-z', main(1), options)).toBe(false);
  });

  it('takes the nearest free rail hole', () => {
    const first = railNear('top', '+', 10, { profile: BB400_PROFILE });
    const second = railNear('top', '+', 10, { profile: BB400_PROFILE }, (h) => h.index === first.index);
    expect(Math.abs(second.index - first.index)).toBe(1);
    expect(compileHoleToBredbordName(first)).toBe(`T+${first.index}`);
  });
});
