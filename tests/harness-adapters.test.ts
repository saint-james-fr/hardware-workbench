import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatAdaptersMarkdown,
  getAdapterInfo,
  kicadNetlistToBredbordDoc,
  parseKicadNetlist,
} from '../src/harness/adapters';
import { makeTempProject } from '../src/harness/project';
import { schematicEmitReport } from '../src/harness/schematic';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const KICAD_NET = `(export (version "E")
  (design
    (source "/tmp/demo.kicad_sch")
    (tool "SKiDL"))
  (components
    (comp (ref "U1")
      (value "PT2399")
      (footprint "Package_DIP:DIP-16_W7.62mm")
      (libsource (lib "demo") (part "PT2399")))
    (comp (ref "R1")
      (value "4k7")
      (footprint "Resistor_THT:R_Axial"))
    (comp (ref "C1")
      (value "100n")
      (footprint "Capacitor_THT:C_Disc"))
    (comp (ref "C2")
      (value "10u")
      (footprint "Capacitor_THT:CP_Radial")))
  (nets
    (net (code 1) (name "PWR_5V")
      (node (ref "U1") (pin "1") (pinfunction "VCC") (pintype "power_in"))
      (node (ref "C1") (pin "1")))
    (net (code 2) (name "GND")
      (node (ref "U1") (pin "3") (pinfunction "AGND") (pintype "power_in"))
      (node (ref "U1") (pin "4") (pinfunction "DGND") (pintype "power_in"))
      (node (ref "C1") (pin "2"))
      (node (ref "C2") (pin "2")))
    (net (code 3) (name "N$1")
      (node (ref "U1") (pin "2") (pinfunction "REF") (pintype "passive")))
    (net (code 4) (name "LPF1_OUT")
      (node (ref "R1") (pin "2"))
      (node (ref "U1") (pin "16") (pinfunction "LPF1-IN"))))
)`;

describe('P2.5 adapter depth (KiCad/SKiDL import-only)', () => {
  it('advertises editable/product and import-only adapters without forcing one EDA', () => {
    const line = formatAdaptersMarkdown();
    expect(line).toContain('`easyeda-mcp`');
    expect(line).toContain('`kicad`');
    expect(line).toContain('`skidl`');
    expect(line).toContain('`import-only`');
    expect(getAdapterInfo('import-only')?.editable).toBe(false);
    expect(getAdapterInfo('kicad')?.role).toBe('product');
  });

  it('parses a KiCad/SKiDL netlist and converts mapped/passive parts with NC handling', () => {
    const parsed = parseKicadNetlist(KICAD_NET);
    expect(parsed.components.map((component) => component.ref)).toEqual(['U1', 'R1', 'C1', 'C2']);
    expect(parsed.components[0]).toMatchObject({ ref: 'U1', value: 'PT2399', lib: 'demo', part: 'PT2399' });
    expect(parsed.nets.map((net) => net.name)).toEqual(['PWR_5V', 'GND', 'LPF1_OUT']);
    expect(parsed.ncNets.map((net) => net.name)).toEqual(['N$1']);

    const result = kicadNetlistToBredbordDoc(parsed, {
      name: 'demo-kicad-import',
      source: 'demo.net',
      mapping: { U1: { type: 'dip', part: 'PT2399' } },
    });
    expect(result.unmappedRefs).toEqual([]);
    expect(result.doc.parts).toMatchObject({
      U1: { type: 'dip', part: 'PT2399' },
      R1: { type: 'resistor', value: '4k7' },
      C1: { type: 'cap-ceramic', value: '100n' },
      C2: { type: 'cap-electrolytic', value: '10u' },
    });
    expect(result.doc.nets.PWR_5V).toEqual(['C1.1', 'U1.1']);
    expect(result.doc.nets.GND).toEqual(['C1.2', 'C2.2', 'U1.3', 'U1.4']);
    expect(result.doc.nets.LPF1_OUT).toEqual(['R1.2', 'U1.16']);
    expect(result.doc.unconnected).toEqual(['U1.2']);
    expect(result.ncPinCount).toBe(1);
    expect(result.doc.meta.adapter).toBe('kicad-import');
  });

  it('warns on unmapped parts, supports pin maps, and keeps SKiDL NC nets out of nets', () => {
    const parsed = parseKicadNetlist(
      KICAD_NET.replace(
        '      (footprint "Capacitor_THT:CP_Radial")))\n  (nets',
        '      (footprint "Capacitor_THT:CP_Radial"))\n    (comp (ref "X1")\n      (value "MYSTERY")))\n  (nets',
      ),
    );
    const withUnmapped = kicadNetlistToBredbordDoc(parsed, {
      name: 'demo',
      mappingByPart: { PT2399: { type: 'dip', part: 'PT2399' } },
    });
    expect(withUnmapped.unmappedRefs).toEqual(['X1']);
    expect(withUnmapped.warnings.some((warning) => warning.code === 'KICAD_PART_UNMAPPED')).toBe(true);
    expect(withUnmapped.doc.parts.X1).toBeUndefined();

    const withPins = kicadNetlistToBredbordDoc(parsed, {
      name: 'demo',
      mappingByPart: { PT2399: { type: 'dip', part: 'PT2399', pins: { '16': '15' } } },
    });
    expect(withPins.doc.nets.LPF1_OUT).toContain('U1.15');
  });

  it('treats KiCad/SKiDL/import-only adapters as ready readers without an EasyEDA index', () => {
    const project = track(makeTempProject({ name: 'kicad-project' }));
    writeFileSync(
      join(project, 'hwb.yaml'),
      [
        'name: kicad-project',
        'mode: full',
        'adapters:',
        '  schematic: kicad',
        '  pcb: import-only',
        'visualizer:',
        '  repo: /x',
        '  circuits_dir: circuits',
        '',
      ].join('\n'),
    );
    const report = schematicEmitReport(project);
    expect(report.adapter).toBe('kicad');
    expect(report.status).toBe('ready');
    expect(report.indexExists).toBe(true);
  });
});
