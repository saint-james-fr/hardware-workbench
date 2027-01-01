import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatAdaptersMarkdown,
  kicadNetlistToBredbordDoc,
  parseImportMapping,
  parseKicadNetlist,
} from '../src/harness/adapters';
import { runOperation } from '../src/harness/operations/index';
import { makeTempProject } from '../src/harness/project';
import { explainSchematic, schematicEmitReport } from '../src/harness/schematic';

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

const PASSIVE_EDGE_NET = `(export (version "E")
  (design (source "/tmp/edge.kicad_sch") (tool "SKiDL"))
  (components
    (comp (ref "R1") (value "4k7"))
    (comp (ref "C1") (value "100n"))
    (comp (ref "LED1") (value "red"))
    (comp (ref "D1") (value "1N4148"))
    (comp (ref "RV1") (value "10k"))
    (comp (ref "CN1") (value "Conn_01x02"))
    (comp (ref "DC1") (value "Barrel_Jack"))
    (comp (ref "RN1") (value "10k network")))
  (nets
    (net (code 1) (name "SIG") (node (ref "CN1") (pin "1")) (node (ref "R1") (pin "1"))))
)`;

const FIXTURES = join(import.meta.dirname, 'fixtures');

describe('P2.5 adapter depth (KiCad/SKiDL import-only)', () => {
  it('advertises editable/product and import-only adapters without forcing one EDA', () => {
    const line = formatAdaptersMarkdown();
    expect(line).toContain('`easyeda-mcp`');
    expect(line).toContain('`kicad`');
    expect(line).toContain('`skidl`');
    expect(line).toContain('`import-only`');
    expect(line).toContain('| `import-only` | import-only | no |');
    expect(line).toContain('| `kicad` | product | yes |');
  });

  it('keeps a net that SKiDL did not name, reads escaped quotes, and refuses a file without parts', () => {
    const net = `(export (components (comp (ref "R1") (value "10k \\"1%\\"")) (comp (ref "R2") (value "1k")))
      (nets (net (code 1) (name "N$1") (node (ref "R1") (pin "1")) (node (ref "R2") (pin "1")))
        (net (code 2) (name "unconnected-(R1-Pad2)") (node (ref "R1") (pin "2")))
        (net (code 3) (name "N$2") (node (ref "R2") (pin "2")) (node (ref "R2") (pin "3")))))`;
    const parsed = parseKicadNetlist(net);
    expect(parsed.components[0]!.value).toBe('10k "1%"');
    const { doc, warnings } = kicadNetlistToBredbordDoc(parsed, { name: 'x' });
    expect(doc.nets).toEqual({ N$1: ['R1.1', 'R2.1'] });
    expect(doc.unconnected).toEqual(['R1.2', 'R2.2', 'R2.3']);
    expect(warnings).toMatchObject([{ code: 'KICAD_NET_UNNAMED' }]);
    expect(() => parseKicadNetlist('hello')).toThrow(/Not a export|export/);
    expect(() => parseKicadNetlist('(export (components) (nets))')).toThrow(/no components/);
    expect(() => parseKicadNetlist(net.slice(0, 60))).toThrow(/truncated/);
  });

  it('does not replace a layout a human arranged on the desk', async () => {
    const project = track(makeTempProject({ name: 'kicad-desk' }));
    const circuit = join(project, 'circuits/main.yaml');
    const before = 'name: Main\nmeta: { layout: desk }\nparts: {}\nnets: {}\nplacement: { R1: [10a, 14a] }\n';
    writeFileSync(circuit, before);
    writeFileSync(join(project, 'board.net'), KICAD_NET);
    const input = { projectDir: project, file: 'board.net', out: 'circuits/main.yaml', allowUnmapped: true };
    const run = (extra = {}) =>
      runOperation('hwb_adapter_kicad_import', { ...input, ...extra }, { repoRoot: project, caller: 'cli' });
    expect(await run()).toMatchObject({ ok: false, data: { code: 'DESK_LAYOUT_KEPT' } });
    expect(readFileSync(circuit, 'utf8')).toBe(before);
    expect((await run({ layoutReset: true })).ok).toBe(true);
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
    expect(result.doc.meta).toEqual({ adapter: 'kicad-import', warnings: 0, unmapped_refs: [] });
  });

  it('anchors passive auto-mapping so RV/CN/DC/RN stay unmapped with a warning unless mapped explicitly', () => {
    const parsed = parseKicadNetlist(PASSIVE_EDGE_NET);
    const result = kicadNetlistToBredbordDoc(parsed, { name: 'edge' });
    expect(result.doc.parts.R1).toEqual({ type: 'resistor', value: '4k7' });
    expect(result.doc.parts.C1).toEqual({ type: 'cap-ceramic', value: '100n' });
    expect(result.doc.parts.LED1).toEqual({ type: 'led-5mm', color: 'rouge' });
    expect(result.doc.parts.D1).toEqual({ type: 'diode' });
    expect(result.doc.parts.RV1).toBeUndefined();
    expect(result.doc.parts.CN1).toBeUndefined();
    expect(result.doc.parts.DC1).toBeUndefined();
    expect(result.doc.parts.RN1).toBeUndefined();
    expect(result.unmappedRefs).toEqual(['CN1', 'DC1', 'RN1', 'RV1']);
    expect(result.warnings.map((warning) => warning.ref).sort()).toEqual(['CN1', 'DC1', 'RN1', 'RV1']);
    expect(result.warnings.every((warning) => warning.code === 'KICAD_PART_UNMAPPED')).toBe(true);
    expect(result.doc.meta).toEqual({
      adapter: 'kicad-import',
      warnings: 4,
      unmapped_refs: ['CN1', 'DC1', 'RN1', 'RV1'],
    });

    const explicitlyMapped = kicadNetlistToBredbordDoc(parsed, {
      name: 'edge-mapped',
      mapping: {
        RV1: { type: 'potentiometer', value: '10k' },
        CN1: { type: 'connector', terminals: ['1', '2'] },
        DC1: { type: 'jack-dc' },
        RN1: { type: 'resistor-network' },
      },
    });
    expect(explicitlyMapped.unmappedRefs).toEqual([]);
    expect(explicitlyMapped.warnings).toEqual([]);
    expect(explicitlyMapped.doc.parts.RV1).toEqual({ type: 'potentiometer', value: '10k' });
    expect(explicitlyMapped.doc.nets.SIG).toEqual(['CN1.1', 'R1.1']);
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

  it('keeps explicit unconnected package pads unremapped while remapping NC nets through pins', () => {
    // Explicit `unconnected` entries are package/DIP pads (never passed through `pins`), whereas
    // `N$N` NC nets are netlist chip/SOIC pins and ARE passed through `pins` before becoming
    // unconnected package pads.
    const netText = `(export (version "E")
      (design (source "/tmp/u3.net") (tool "SKiDL"))
      (components
        (comp (ref "U3") (value "TLP2355") (libsource (lib "clocker") (part "TLP2355")))
        (comp (ref "R1") (value "4k7")))
      (nets
        (net (code 1) (name "GND_ISO") (node (ref "U3") (pin "4")))
        (net (code 2) (name "N$1") (node (ref "U3") (pin "6"))))
    )`;
    const result = kicadNetlistToBredbordDoc(parseKicadNetlist(netText), {
      name: 'unconnected-semantics',
      mapping: {
        U3: {
          type: 'tlp-optocoupler',
          part: 'TLP2355',
          pins: { '1': '1', '3': '3', '4': '6', '5': '7', '6': '8' },
          unconnected: ['2', '4', '5'],
        },
      },
    });
    // Chip pin 4 is connected via pin map -> DIP pad 6.
    expect(result.doc.nets.GND_ISO).toEqual(['U3.6']);
    // Explicit unconnected list stays in package/DIP numbering (pads 2/4/5), NOT remapped.
    // NC net chip pin 6 is remapped through `pins` -> DIP pad 8.
    expect(result.doc.unconnected).toEqual(['U3.2', 'U3.4', 'U3.5', 'U3.8']);
    expect(result.ncPinCount).toBe(1);
  });

  it('parses fixture mapping JSON through parseImportMapping with TLP2355 package-pad semantics', () => {
    const raw = JSON.parse(readFileSync(join(FIXTURES, 'tlp2355-bob-13655.mapping.json'), 'utf8')) as unknown;
    const parsedMapping = parseImportMapping(raw);
    expect(Object.keys(parsedMapping.mapping ?? {})).toEqual(['U3']);
    expect(parsedMapping.mappingByPart).toBeUndefined();
    const mapping = parsedMapping.mapping!;
    // The numeric overlap is deliberate: `pins` keys 4/5 are chip SO-6 pin numbers mapped to
    // DIP pads 6/7, while `unconnected` 2/4/5 are DIP package pads (TLP2355 BOB-13655).
    expect(mapping.U3?.pins).toEqual({ '1': '1', '3': '3', '4': '6', '5': '7', '6': '8' });
    expect(mapping.U3?.unconnected).toEqual(['2', '4', '5']);
  });
});

describe('parseImportMapping helper (ref vs part keyed mappings)', () => {
  const u3 = { type: 'tlp-optocoupler', part: 'TLP2355' };
  const p2399 = { type: 'dip', part: 'PT2399' };

  it('accepts the explicit { byRef, byPart } wrapper shape', () => {
    expect(
      parseImportMapping({
        byRef: { U3: u3, RV1: { type: 'potentiometer' } },
        byPart: { PT2399: p2399, 'demo:PT2399': p2399 },
      }),
    ).toEqual({
      mapping: { U3: u3, RV1: { type: 'potentiometer' } },
      mappingByPart: { PT2399: p2399, 'demo:PT2399': p2399 },
    });
    expect(parseImportMapping({ byRef: { U3: u3 } })).toEqual({ mapping: { U3: u3 } });
    expect(parseImportMapping({ byPart: { PT2399: p2399 } })).toEqual({ mappingByPart: { PT2399: p2399 } });
    expect(parseImportMapping({ byRef: {} })).toEqual({});
  });

  it('classifies flat keys into ref-like designators vs part/lib:part keys', () => {
    const parsed = parseImportMapping({
      U3: u3,
      R1: { type: 'resistor' },
      RV1: { type: 'potentiometer' },
      CN1: { type: 'connector' },
      DC1: { type: 'jack-dc' },
      RN1: { type: 'resistor-network' },
      LED1: { type: 'led-5mm' },
      PT2399: p2399,
      TL072: { type: 'tl072' },
      'demo:PT2399': p2399,
    });
    expect(Object.keys(parsed.mapping ?? {})).toEqual(['U3', 'R1', 'RV1', 'CN1', 'DC1', 'RN1', 'LED1']);
    expect(Object.keys(parsed.mappingByPart ?? {})).toEqual(['PT2399', 'TL072', 'demo:PT2399']);
  });

  it('accepts a JSON string and rejects invalid shapes/entries with clear errors', () => {
    expect(parseImportMapping(JSON.stringify({ U3: u3 }))).toEqual({ mapping: { U3: u3 } });
    expect(() => parseImportMapping(null)).toThrow(/JSON object/);
    expect(() => parseImportMapping([])).toThrow(/JSON object/);
    expect(() => parseImportMapping('{bad json')).toThrow(/not valid JSON/);
    expect(() => parseImportMapping({ byRef: { U3: u3 }, extra: {} })).toThrow(/only accepts byRef\/byPart/);
    expect(() => parseImportMapping({ byRef: [] })).toThrow(/byRef must be an object/);
    expect(() => parseImportMapping({ U3: {} })).toThrow(/U3\.type/);
    expect(() => parseImportMapping({ U3: { type: 'dip', pins: { '1': 2 } } })).toThrow(/pins\.1/);
    expect(() => parseImportMapping({ U3: { type: 'dip', unconnected: [2] } })).toThrow(/unconnected/);
    expect(() => parseImportMapping({ 'demo:': u3 })).toThrow(/lib:part/);
    expect(() => parseImportMapping({ '': u3 })).toThrow(/empty key/);
  });
});

describe('schematic explain --block and schematic emit readiness', () => {
  it('filters circuits by meta.block/block/name/part block and rejects unknown blocks', () => {
    const project = track(makeTempProject({ name: 'explain-block' }));
    writeFileSync(
      join(project, 'circuits/audio.yaml'),
      [
        'name: audio path',
        'meta:',
        '  block: audio',
        'parts:',
        '  U1: { type: dip, part: TL072CP }',
        '  R1: { type: resistor, value: 1M }',
        'nets:',
        '  IN: [U1.1, R1.1]',
        '  OUT: [U1.2]',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'circuits/power.yaml'),
      [
        'name: power rail',
        'parts:',
        '  R2: { type: resistor, value: 10k, block: power }',
        '  C9: { type: cap-ceramic, value: 100n }',
        'nets:',
        '  VCC: [R2.1, C9.1]',
        '  GND: [C9.2]',
        '',
      ].join('\n'),
    );

    const audio = explainSchematic(project, { block: 'audio' });
    expect(audio.circuits).toEqual(['circuits/audio.yaml']);
    expect(audio.netPins.map((pin) => pin.pin)).toEqual(['U1.1', 'R1.1', 'U1.2']);
    expect(audio.block).toBe('audio');

    const power = explainSchematic(project, { block: 'Power' });
    expect(power.circuits).toEqual(['circuits/power.yaml']);
    expect(power.netPins.map((pin) => pin.pin)).toEqual(['R2.1']);
    expect(power.refs).toEqual(['R2']);

    const byName = explainSchematic(project, { block: 'audio path' });
    expect(byName.circuits).toEqual(['circuits/audio.yaml']);

    expect(() => explainSchematic(project, { block: 'nonexistent' })).toThrow(
      /Block not found in circuits: nonexistent \(known blocks: audio, audio path, power, power rail\)/,
    );
  });

  it('requires eda/manifest.yaml + matching adapter for non-EasyEDA adapters and checks declared source', () => {
    const writeHwb = (project: string, schematic: string): void => {
      writeFileSync(
        join(project, 'hwb.yaml'),
        [
          'name: kicad-project',
          'mode: full',
          'adapters:',
          `  schematic: ${schematic}`,
          '  pcb: import-only',
          'visualizer:',
          '  repo: /x',
          '  circuits_dir: circuits',
          '',
        ].join('\n'),
      );
    };
    const writeManifest = (project: string, adapter: string, extra: string[] = []): void => {
      writeFileSync(
        join(project, 'eda/manifest.yaml'),
        [
          'project_dir: eda/kicad-project',
          'git_policy: ignore',
          `adapter: ${adapter}`,
          'exports: []',
          ...extra,
          '',
        ].join('\n'),
      );
    };

    const project = track(makeTempProject({ name: 'kicad-project' }));
    writeHwb(project, 'kicad');
    // Template manifest declares easyeda-mcp -> mismatch, not vacuous readiness.
    expect(schematicEmitReport(project)).toMatchObject({
      adapter: 'kicad',
      status: 'adapter-mismatch',
      manifestExists: true,
      manifestAdapter: 'easyeda-mcp',
      indexPath: null,
      indexExists: false,
    });

    rmSync(join(project, 'eda/manifest.yaml'));
    expect(schematicEmitReport(project)).toMatchObject({
      status: 'missing-manifest',
      manifestExists: false,
      indexPath: null,
      indexExists: false,
    });

    // Missing project_dir is no longer treated as an existing index; manifest+adapter is required.
    writeManifest(project, 'kicad', ['schematic:', '  page: hardware/perfboard/perfboard.kicad_sch']);
    expect(schematicEmitReport(project)).toMatchObject({
      adapter: 'kicad',
      status: 'missing-source',
      schematicPage: 'hardware/perfboard/perfboard.kicad_sch',
      indexPath: null,
      indexExists: false,
    });

    mkdirSync(join(project, 'hardware/perfboard'), { recursive: true });
    writeFileSync(join(project, 'hardware/perfboard/perfboard.kicad_sch'), '(kicad_sch)\n');
    expect(schematicEmitReport(project)).toMatchObject({
      adapter: 'kicad',
      status: 'ready',
      manifestExists: true,
      manifestAdapter: 'kicad',
      indexPath: null,
      indexExists: false,
    });

    // import-only is ready with manifest+adapter even without a declared page (minimum requirement).
    writeHwb(project, 'import-only');
    writeManifest(project, 'import-only');
    expect(schematicEmitReport(project)).toMatchObject({
      adapter: 'import-only',
      status: 'ready',
      indexPath: null,
      indexExists: false,
    });

    // EasyEDA keeps its existing proof flow: manifest + .eprj3 index required.
    const easy = track(makeTempProject({ name: 'easy-project' }));
    expect(schematicEmitReport(easy)).toMatchObject({
      adapter: 'easyeda-mcp',
      status: 'missing-index',
      indexPath: 'eda/easy-project/easy-project.eprj3',
      indexExists: false,
    });
    mkdirSync(join(easy, 'eda/easy-project'), { recursive: true });
    writeFileSync(join(easy, 'eda/easy-project/easy-project.eprj3'), '{}\n');
    expect(schematicEmitReport(easy)).toMatchObject({
      adapter: 'easyeda-mcp',
      status: 'ready',
      indexPath: 'eda/easy-project/easy-project.eprj3',
      indexExists: true,
    });
  });
});
