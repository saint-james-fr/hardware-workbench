import { describe, expect, it } from 'vitest';
import {
  BOARD_GEOMETRY,
  formatHole,
  nodeId,
  rowZ,
  railHoleX,
} from '../src/engine/compile/board/layout.js';
import { BOARD_LENGTH, RAVINE_SPAN, ROWS } from '../src/engine/compile/board/spec.js';

const mm = (value: number) => Math.round(value * 1000) / 1000;

describe('géométrie des rangées', () => {
  it('place e et f à l entraxe d un DIP', () => {
    expect(mm(rowZ('e') - rowZ('f'))).toBe(RAVINE_SPAN);
    expect(RAVINE_SPAN).toBe(7.62);
  });

  it('ordonne les rangées de a à j sans inversion', () => {
    const zs = ROWS.map(rowZ);
    const sorted = [...zs].sort((a, b) => b - a);
    expect(zs).toEqual(sorted);
  });
});

describe('nœuds électriques', () => {
  it('identifie les demi-colonnes', () => {
    expect(nodeId({ kind: 'main', col: 30, row: 'e' })).toBe('30u');
    expect(nodeId({ kind: 'main', col: 30, row: 'f' })).toBe('30l');
    expect(formatHole({ kind: 'main', col: 30, row: 'e' })).toBe('30e');
  });
});

describe('cotes catalogue', () => {
  it('expose la profondeur utile', () => {
    expect(BOARD_GEOMETRY.MAIN_HALF_SPAN).toBeGreaterThan(0);
    expect(railHoleX(1)).toBeLessThan(0);
    expect(BOARD_LENGTH).toBeGreaterThan(160);
  });
});