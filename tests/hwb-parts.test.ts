import { describe, expect, it } from 'vitest';
import { buildPartsCatalog, formatPartsCatalogMarkdown } from '../src/harness/catalog';

describe('hwb parts catalog', () => {
  it('lists supported YAML part types, desk DIP ids and simulator availability', () => {
    const catalog = buildPartsCatalog();
    expect(catalog.yaml.rigid).toEqual(
      expect.arrayContaining(['dip', 'lcd-1602', '7seg-cc', '7seg-ca', 'button', 'nano', 'power']),
    );
    expect(catalog.yaml.flexible).toEqual(expect.arrayContaining(['resistor', 'led-5mm', 'diode']));
    expect(catalog.yaml.deskDips).toEqual(expect.arrayContaining(['NE555', '74LS161', '74LS47']));
    const lcd = catalog.desk.find((p) => p.id === 'lcd-1602');
    expect(lcd?.simModel).toBe(true);
    const ne555 = catalog.desk.find((p) => p.id === 'NE555');
    expect(ne555?.simModel).toBe(true);
    const markdown = formatPartsCatalogMarkdown(catalog);
    expect(markdown).toContain('# HWB parts catalog');
    expect(markdown).toContain('`lcd-1602`');
  });
});
