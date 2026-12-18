import { describe, expect, it } from 'vitest';
import { groupBomItems, sumQty } from '../src/workspace/bom-group';
import type { BomItem } from '../src/shared/workspace-types';

const item = (overrides: Partial<BomItem>): BomItem => ({
  ref: 'R1',
  mpn: 'RC0603FR-0710KL',
  description: '10k resistor',
  qty: 1,
  footprint: '0603',
  ...overrides,
});

describe('compact BOM grouping', () => {
  it('merges lines of the same component regardless of ref and sums quantity', () => {
    const groups = groupBomItems([
      item({ ref: 'R1', qty: 1 }),
      item({ ref: 'R2', qty: '2' }),
      item({ ref: 'C1', mpn: 'CC0603KRX7R9BB104', description: '100nF capacitor', qty: 3 }),
      item({ ref: 'R3', qty: 4 }),
    ]);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toMatchObject({
      refs: ['R1', 'R2', 'R3'],
      lineCount: 3,
      qty: 7,
    });
    expect(groups[0]!.item.ref).toBe('R1');
    expect(groups[1]).toMatchObject({ refs: ['C1'], lineCount: 1, qty: 3 });
  });

  it('does not merge different footprints or notes', () => {
    const groups = groupBomItems([
      item({ ref: 'R1', footprint: '0603' }),
      item({ ref: 'R2', footprint: '0805' }),
      item({ ref: 'R3', note: 'DNP' }),
    ]);
    expect(groups).toHaveLength(3);
  });

  it('matches component fields case-insensitively', () => {
    const groups = groupBomItems([item({ ref: 'R1', mpn: 'tl072cp' }), item({ ref: 'U1', mpn: 'TL072CP' })]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.refs).toEqual(['R1', 'U1']);
  });

  it('keeps non-numeric quantities readable', () => {
    expect(sumQty([item({ qty: 'TBD' }), item({ qty: 'TBD' })])).toBe('TBD');
    expect(sumQty([item({ qty: 2 }), item({ qty: 'TBD' })])).toBe('2 + TBD');
    expect(sumQty([item({ qty: '' }), item({ qty: '' })])).toBe('');
  });
});
