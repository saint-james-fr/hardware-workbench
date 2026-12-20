import { describe, expect, it } from 'vitest';
import { PART_LIST } from '../src/engine/parts';
import { CATALOGUE, SAME_TILE, catalogueHasPart } from '../src/ui/catalogue';
import { partPictureBody } from '../src/shared/part-picture';
import { pictureSVG } from '../src/shared/pictures';

describe('parts panel catalogue', () => {
  it('has a tile for every part in the engine parts bin', () => {
    const missing = PART_LIST.filter((d) => !catalogueHasPart(d.id)).map((d) => d.id);
    expect(missing).toEqual([]);
  });

  it('auto-lists parts added to the bin without a hand-written tile', () => {
    for (const id of ['jack-3.5mm', 'jack-6.35mm', 'din5-midi', 'b0505s', 'LM78L05', '2N7000']) {
      expect(CATALOGUE.some((e) => e.pick.kind === 'part' && e.pick.part === id)).toBe(true);
      expect(catalogueHasPart(id)).toBe(true);
    }
    // Alias/family entries cover the variants they switch between while placing.
    for (const [from, tile] of Object.entries(SAME_TILE)) {
      expect(catalogueHasPart(tile)).toBe(true);
      expect(catalogueHasPart(from)).toBe(true);
    }
    expect(catalogueHasPart('led-green')).toBe(true);
    expect(catalogueHasPart('7seg-ca')).toBe(true);
  });

  it('draws every catalogue tile and every part picture', () => {
    for (const e of CATALOGUE) expect(pictureSVG(e.pic)).toContain('<svg');
    for (const d of PART_LIST) expect(partPictureBody(d.id)).not.toBe('');
  });
});
