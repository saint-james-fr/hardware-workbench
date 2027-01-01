import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { stringify } from 'yaml';

import { FAB_CHECK_CODES, runFabCheck, type FabCheckCode } from '../src/harness/fab-check';
import { readKicadPcb, transformPoint } from '../src/harness/kicad-pcb';
import { runOperation } from '../src/harness/operations/index';
import { pcbEmitReport, syncPcbExports } from '../src/harness/pcb';

type Pad = { n: string; x: number; y: number; net?: string };
type Fp = {
  holes?: number[][];
  lib: string;
  at: [number, number, number?];
  smd?: boolean;
  silk?: boolean;
  hidden?: boolean;
  pads: Pad[];
};

const pad = (n: string, x: number, y: number, net?: string): Pad => ({ n, x, y, ...(net ? { net } : {}) });

/** A tiny board that passes every check; each test case breaks exactly one thing in it. */
const model = () => ({
  footprints: {
    // Pad 1 is the footprint origin, as in the custom opto footprint that broke the CPL.
    U1: {
      lib: 'SOT-23',
      at: [10, 10],
      smd: true,
      silk: true,
      pads: [pad('1', 0, 0, '3V3'), pad('2', 2, 0, 'GND'), pad('3', 4, 0, 'SIG')],
    },
    C1: { lib: 'C_0805_2012Metric', at: [10, 13], smd: true, pads: [pad('1', 0, 0, '3V3'), pad('2', 2, 0, 'GND')] },
    R1: { lib: 'R_0805_2012Metric', at: [20, 10], smd: true, pads: [pad('1', -1, 0, 'SIG'), pad('2', 1, 0, 'OUT')] },
    // Rotated 90: the local +y mating face points to board +x (the right edge).
    J1: { lib: 'Jack_RA', at: [35, 15, 90], pads: [pad('1', 0, 0, 'OUT'), pad('2', 0, 2, 'GND')] },
    // Rotated 180: local axis [0,5] lands 5 mm above the pin row.
    RV1: {
      lib: 'Pot',
      at: [20, 25, 180],
      holes: [[4, 5, 2, 3]],
      pads: [pad('1', -2.5, 0, 'GND'), pad('2', 0, 0, 'LED'), pad('3', 2.5, 0, '3V3')],
    },
    D1: { lib: 'LED_D5.0mm', at: [30, 25], silk: true, pads: [pad('1', 0, 0, 'GND'), pad('2', 2.54, 0, 'LED')] },
    TP1: { lib: 'TestPoint_THTPad_D2.0mm_Drill1.0mm', at: [25, 5], pads: [pad('1', 0, 0, '3V3')] },
    H1: { lib: 'MountingHole_3.2mm_M3', at: [3, 3], pads: [] },
  } as Record<string, Fp>,
  segments: [
    { net: '3V3', width: 0.6, from: [10, 10], to: [10, 13] },
    { net: '3V3', width: 0.2, from: [10, 13], to: [12, 13] },
  ],
  via: { x: 25, y: 15 },
  zoneConnect: '',
  faceHoles: [
    [20, 20],
    [31.27, 25],
  ],
  circuit: {
    parts: {
      U1: { type: 'dip', pins: 3 },
      C1: { type: 'cap-ceramic' },
      R1: { type: 'resistor' },
      J1: { type: 'dip', pins: 2 },
      RV1: { type: 'potentiometer' },
      D1: { type: 'led-5mm' },
    } as Record<string, Record<string, unknown>>,
    nets: {
      '3V3': ['U1.1', 'C1.1', 'RV1.3'],
      GND: ['U1.2', 'C1.2', 'J1.2', 'RV1.1', 'D1.k'],
      SIG: ['U1.3', 'R1.1'],
      OUT: ['R1.2', 'J1.1'],
      LED: ['RV1.2', 'D1.a'],
    } as Record<string, string[]>,
    unconnected: [] as string[],
  },
  constraints: {
    version: 1,
    variant: 'v1',
    pin_map: { D1: { '1': 'k', '2': 'a' } },
    supply_pins: { U1: { '1': '3V3', '2': 'GND', source: 'ds p1' } },
    decoupling: [{ cap: 'C1', ic: 'U1', pin: '1', max_mm: 5, source: 'ds p9' }],
    land_patterns: {
      Pot: { pads: { '1': [-2.5, 0], '2': [0, 0], '3': [2.5, 0] }, holes: [[4, 5, 1.8, 2.8]], source: 'ds p2' },
    } as Record<string, any>,
    edge_connectors: { J1: { edge: 'right', opening: [0, 5], max_gap_mm: 1, source: 'ds p2' } },
    panel_features: {
      RV1: { axis: [0, 5], hole: [20, 20], tolerance_mm: 0.3, source: 'ds p2' },
      D1: { axis: [1.27, 0], hole: [31.27, 25], tolerance_mm: 0.3, source: 'ds p1' },
    } as Record<string, unknown>,
    resistors: { R1: { worst_case_w: 0.05, source: 'calc' } },
    power_nets: { '3V3': { min_width_mm: 0.5, neck_mm: 3 } } as Record<string, unknown>,
    rail_budgets: [{ rail: '3V3', source_min_v: 3.3, drops_v: [0.1], required_min_v: 3, source: 'ds' }],
    polarity_marks: ['D1', 'U1'],
    rotation_confirmed: { 'SOT-23': { offset_deg: 0, source: 'JLC library pin 1' } } as Record<string, unknown>,
    firmware: { source: 'firmware/main.c', mcu: 'U1', pins: { PIN_SIG: { gpio: 5, pin: '3', net: 'SIG' } } },
    hardware: { required: [{ match: 'm3 screw', qty: 4 }] },
    waivers: [] as unknown[],
  } as Record<string, any>,
  pinTypes: ['power_in', 'power_in', 'output'],
  noConnect: null as [number, number] | null,
  firmware: '#define PIN_SIG 5u\nstatic const int sig = PIN_SIG;\n',
  cpl: [
    ['C1', 11, -13],
    ['R1', 20, -10],
    ['U1', 12, -10],
  ] as [string, number, number][],
  cplSide: 'T',
  jlcBom: ['100n,C1,0805,C49678,1', '1k,R1,0805,C17513,1', 'BUF,U1,SOT-23,C1234,1'],
  /** Change the files of the fab zip after they were exported from the board. */
  editZip: (_files: Record<string, string>): void => {},
  unlistedFile: false,
  editedFile: false,
  staleSource: false,
  bomFootprints: {
    U1: 'SOT-23',
    C1: 'C_0805_2012Metric',
    R1: 'R_0805_2012Metric',
    J1: 'Jack_RA',
    RV1: 'Pot',
    D1: 'LED_D5.0mm',
  } as Record<string, string>,
  // The C-number is either in `lcsc` or, as in Clocker, in `mpn`.
  bomLcsc: { C1: { mpn: 'C49678' }, R1: { mpn: 'RC0805', lcsc: 'C17513' }, U1: { lcsc: 'C1234' } } as Record<
    string,
    Record<string, string>
  >,
  extraFootprint: '',
  schematicSource: 'eda/v1.kicad_sch',
});
type Model = ReturnType<typeof model>;

const footprint = (ref: string, fp: Fp): string => `
  (footprint "${fp.lib === 'Pot' ? 'Own' : 'Lib'}:${fp.lib}" (layer "F.Cu") (at ${fp.at.join(' ')})
    (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS") ${fp.hidden ? '(hide yes)' : ''})
    (attr ${fp.smd ? 'smd' : 'through_hole'})
    ${fp.silk ? '(fp_line (start -2 -2) (end 2 -2) (layer "F.SilkS"))' : ''}
    ${fp.pads
      .map(
        (p) =>
          `(pad "${p.n}" ${fp.smd ? 'smd' : 'thru_hole'} rect (at ${p.x} ${p.y} ${fp.at[2] ?? 0}) (size 1 1)
            ${fp.smd ? '(layers "F.Cu" "F.Mask")' : '(drill 0.6) (layers "*.Cu" "*.Mask")'}
            ${p.net ? `(net "${p.net}")` : ''})`,
      )
      .join('\n')}
    ${(fp.holes ?? [])
      .map(
        ([x, y, w, h]) =>
          `(pad "" np_thru_hole oval (at ${x} ${y} ${fp.at[2] ?? 0}) (size ${w} ${h}) (drill oval ${w} ${h}))`,
      )
      .join('\n')})`;

const outline = '(gr_rect (start 0 0) (end 40 30) (layer "Edge.Cuts"))';

const board = (m: Model): string => `(kicad_pcb (version 20260206)
  ${Object.entries(m.footprints)
    .map(([ref, fp]) => footprint(ref, fp))
    .join('')}
  ${m.extraFootprint}
  ${m.segments
    .map(
      (s) =>
        `(segment (start ${s.from.join(' ')}) (end ${s.to.join(' ')}) (width ${s.width}) (layer "F.Cu") (net "${s.net}"))`,
    )
    .join('\n')}
  (via (at ${m.via.x} ${m.via.y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net "GND"))
  (zone (net "GND") (layer "F.Cu") (connect_pads ${m.zoneConnect} (clearance 0.2))
    (polygon (pts (xy 0 0) (xy 40 0) (xy 40 30) (xy 0 30))))
  ${outline})`;

const faceplate = (m: Model): string => `(kicad_pcb
  ${m.faceHoles.map(([x, y]) => `(gr_circle (center ${x} ${y}) (end ${x! + 3} ${y}) (layer "Edge.Cuts"))`).join('\n')}
  (footprint "MountingHole_3.4mm_M3" (layer "F.Cu") (at 3 3)
    (pad "" np_thru_hole circle (at 0 0) (size 3.4 3.4) (drill 3.4) (layers "*.Cu" "*.Mask")))
  ${outline})`;

const schematic = (m: Model): string => `(kicad_sch
  (lib_symbols (symbol "L:BUF" (symbol "BUF_1_1"
    ${m.pinTypes.map((type, i) => `(pin ${type} line (at -5 ${2.54 - i * 2.54} 0) (number "${i + 1}"))`).join('\n')})))
  ${m.noConnect ? `(no_connect (at ${m.noConnect.join(' ')}))` : ''}
  (symbol (lib_id "L:BUF") (at 100 100 0) (unit 1) (property "Reference" "U1" (at 0 0 0))))`;

/** Smallest readable zip; every second entry is compressed. */
const zip = (files: Record<string, string>): Buffer => {
  const bodies: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [i, [name, text]] of Object.entries(files).entries()) {
    const data = i % 2 ? deflateRawSync(text) : Buffer.from(text);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(name.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(i % 2 ? 8 : 0, 10);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    bodies.push(local, Buffer.from(name), data);
    directory.push(header, Buffer.from(name));
    offset += local.length + name.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(Buffer.concat(directory).length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...bodies, ...directory, end]);
};

/** The fab files KiCad would export, with pads, holes and round cut-outs at their real places. */
const fabFiles = (name: string, text: string): Record<string, string> => {
  const { footprints, vias, edgeCircles } = readKicadPcb(text);
  const pads = footprints.flatMap((fp) => fp.pads);
  const gerber = (lines: string[]): string => ['%FSLAX46Y46*%', '%MOMM*%', ...lines, 'M02*'].join('\n');
  const n = (mm: number): number => Math.round(mm * 1e6);
  const d = (mm: number): string => mm.toFixed(3);
  const copper = (layer: string): string =>
    gerber(
      [
        ...pads.filter((p) => p.type !== 'np_thru_hole' && p.layers.some((l) => l === layer || l === '*.Cu')),
        ...vias,
      ].map((p) => `X${n(p.x)}Y${n(-p.y)}D03*`),
    );
  const circles = edgeCircles.flatMap(({ x, y, r }) => [
    `X${n(x + r)}Y${n(-y)}D02*`,
    `X${n(x + r)}Y${n(-y)}I${n(-r)}J0D01*`,
  ]);
  return {
    [`${name}-F_Cu.gtl`]: copper('F.Cu'),
    [`${name}-B_Cu.gbl`]: copper('B.Cu'),
    [`${name}-F_Mask.gts`]: gerber([]),
    [`${name}-B_Mask.gbs`]: gerber([]),
    [`${name}-Edge_Cuts.gm1`]: gerber(circles),
    [`${name}-PTH.drl`]: [
      'METRIC',
      ...[...pads.filter((p) => p.type === 'thru_hole'), ...vias].map((p) => `X${d(p.x)}Y${d(-p.y)}`),
    ].join('\n'),
    [`${name}-NPTH.drl`]: [
      'METRIC',
      ...pads
        .filter((p) => p.type === 'np_thru_hole')
        .map((p) => `X${d(p.x - 0.5)}Y${d(-p.y)}G85X${d(p.x + 0.5)}Y${d(-p.y)}`),
    ].join('\n'),
  };
};

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const write = (root: string, rel: string, content: string | Buffer): void => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
};

const build = (mutate: (m: Model) => void = () => {}): { project: string; bundle: string } => {
  const m = model();
  mutate(m);
  const root = mkdtempSync(join(tmpdir(), 'hwb-fab-'));
  temps.push(root);
  const project = join(root, 'project');
  const bundle = join(root, 'bundle');
  write(project, 'hwb.yaml', 'name: fab\nmode: full\nadapters:\n  schematic: kicad\n  pcb: kicad\n');
  write(
    project,
    'eda/manifest.yaml',
    stringify({
      adapter: 'kicad',
      variants: {
        v1: {
          adapter: 'kicad',
          schematic: { source: m.schematicSource },
          pcb: {
            source: 'eda/v1.kicad_pcb',
            faceplate_source: 'eda/face.kicad_pcb',
            bom_revision: '2026-01-01-a',
          },
          exports: [],
        },
      },
    }),
  );
  write(project, 'eda/v1.kicad_pcb', board(m));
  write(project, 'eda/fp-lib-table', '(fp_lib_table (lib (name "Own")(type "KiCad")(uri "${KIPRJMOD}/Own.pretty")))');
  write(project, 'eda/face.kicad_pcb', faceplate(m));
  write(project, 'eda/v1.kicad_sch', schematic(m));
  write(project, 'circuits/v1.yaml', stringify(m.circuit));
  write(project, 'spec/fab-constraints/v1.yaml', stringify(m.constraints));
  write(project, 'firmware/main.c', m.firmware);
  write(
    project,
    'bom/variants/v1/versions/2026-01-01-a.yaml',
    stringify({
      revision: '2026-01-01-a',
      items: [
        { ref: 'SC1', qty: 4, description: 'M3 screw 6 mm', mpn: 'SCREW' },
        ...Object.keys(m.circuit.parts).map((ref) => ({
          ref,
          qty: 1,
          footprint: `Lib:${m.bomFootprints[ref]}`,
          ...m.bomLcsc[ref],
        })),
      ],
    }),
  );

  const exported = { ...fabFiles('v1', board(m)), ...fabFiles('face', faceplate(m)) };
  m.editZip(exported);
  const files: Record<string, string | Buffer> = {
    'cpl.csv': [
      'Designator,Mid X,Mid Y,Layer,Rotation',
      ...m.cpl.map(([r, x, y]) => `${r},${x},${y},${m.cplSide},0`),
    ].join('\n'),
    'bom.csv': ['Comment,Designator,Footprint,LCSC Part #,Quantity', ...m.jlcBom].join('\n'),
    'gerbers.zip': zip(exported),
    'source/v1.kicad_pcb': board(m) + (m.staleSource ? '\n' : ''),
    'source/face.kicad_pcb': faceplate(m),
    'source/v1.kicad_sch': schematic(m),
  };
  for (const [rel, content] of Object.entries(files)) write(bundle, rel, content);
  write(
    bundle,
    'CHECKSUMS.sha256',
    Object.entries(files)
      .map(([rel, content]) => `${createHash('sha256').update(content).digest('hex')}  ./${rel}`)
      .join('\n'),
  );
  if (m.unlistedFile) write(bundle, 'stray.txt', 'x');
  if (m.editedFile) write(bundle, Object.keys(files)[0]!, 'edited after the checksums');
  return { project, bundle };
};

const check = (mutate?: (m: Model) => void) => {
  const { project, bundle } = build(mutate);
  return runFabCheck(project, { variant: 'v1', bundle });
};

const without =
  (...names: string[]) =>
  (files: Record<string, string>): void => {
    for (const name of names) delete files[name];
  };

const mutations: [FabCheckCode, string, (m: Model) => void][] = [
  ['FAB_CONSTRAINTS_INVALID', 'unknown key', (m) => (m.constraints.typo = true)],
  [
    'FAB_CONSTRAINTS_INVALID',
    'waiver without reason',
    (m) => (m.constraints.waivers = [{ code: 'FAB_SILK_REF', ref: 'U1', by: 'x' }]),
  ],
  ['FAB_SOURCE_MISSING', 'declared schematic absent', (m) => (m.schematicSource = 'eda/gone.kicad_sch')],
  ['FAB_CONSTRAINT_COVERAGE', 'IC without decoupling', (m) => (m.constraints.decoupling = [])],
  ['FAB_CONSTRAINT_COVERAGE', 'resistor without dissipation', (m) => (m.constraints.resistors = {})],
  ['FAB_CONSTRAINT_COVERAGE', 'no rail budget', (m) => (m.constraints.rail_budgets = [])],
  ['FAB_CONSTRAINT_COVERAGE', 'diode without polarity mark', (m) => (m.constraints.polarity_marks = [])],
  ['FAB_CONSTRAINT_COVERAGE', 'no hardware list', (m) => delete m.constraints.hardware],
  ['FAB_CONSTRAINT_COVERAGE', 'transistor without pinout', (m) => (m.circuit.parts.Q1 = { type: 'dip', pins: 3 })],
  [
    'FAB_CONSTRAINT_COVERAGE',
    'MCU without firmware',
    (m) => {
      m.circuit.parts.A1 = { type: 'pico-h' };
      delete m.constraints.firmware;
    },
  ],
  ['FAB_BOM_FOOTPRINT', 'DIP part on an SMD footprint', (m) => (m.bomFootprints.U1 = 'DIP-14_W7.62mm')],
  ['FAB_BUNDLE_STALE', 'board changed after export', (m) => (m.staleSource = true)],
  ['FAB_CONSTRAINT_COVERAGE', 'unclaimed faceplate hole', (m) => m.faceHoles.push([5, 20])],
  ['FAB_CONSTRAINT_COVERAGE', 'power net not listed', (m) => (m.constraints.power_nets = {})],
  [
    'FAB_CONSTRAINT_COVERAGE',
    'supply net with an unusual name',
    (m) => {
      m.circuit.nets.VBAT = ['U1.3'];
      m.constraints.supply_pins.U1['3'] = 'VBAT';
      m.circuit.nets.SIG = ['R1.1'];
      m.footprints.U1!.pads[2]!.net = 'VBAT';
    },
  ],
  ['FAB_CONSTRAINT_COVERAGE', 'empty source', (m) => (m.constraints.resistors.R1.source = '')],
  [
    'NET_PIN_UNDECLARED',
    'floating IC ground',
    (m) => (m.circuit.nets.GND = m.circuit.nets.GND!.filter((p) => p !== 'U1.2')),
  ],
  ['NET_PIN_UNDECLARED', 'net and unconnected', (m) => m.circuit.unconnected.push('U1.3')],
  ['FAB_PAD_NET_MISMATCH', 'pad without net', (m) => delete m.footprints.U1!.pads[1]!.net],
  ['FAB_PAD_NET_MISMATCH', 'extra PCB part', (m) => (m.footprints.R9 = m.footprints.R1!)],
  ['FAB_PAD_NET_MISMATCH', 'test point on an unknown net', (m) => (m.footprints.TP1!.pads[0]!.net = 'SGI')],
  ['FAB_PAD_NET_MISMATCH', 'duplicate reference', (m) => (m.extraFootprint = footprint('R1', m.footprints.R1!))],
  ['FAB_SUPPLY_PIN', 'supply on another net', (m) => (m.constraints.supply_pins.U1['2'] = 'SIG')],
  ['FAB_ERC_VACUOUS', 'all passive', (m) => (m.pinTypes = ['passive', 'passive', 'passive'])],
  ['FAB_ERC_VACUOUS', 'no-connect on ground', (m) => (m.noConnect = [95, 100])],
  ['FAB_DECAP_DISTANCE', 'remote capacitor', (m) => (m.footprints.C1!.at = [10, 25])],
  ['FAB_EDGE_CONNECTOR', 'jack rotated 180', (m) => (m.footprints.J1!.at = [35, 15, 270])],
  ['FAB_EDGE_CONNECTOR', 'jack set back', (m) => (m.footprints.J1!.at = [30, 15, 90])],
  ['FAB_PANEL_AXIS', 'pot 1.5 mm low', (m) => (m.footprints.RV1!.at = [20, 26.5, 180])],
  ['FAB_RESISTOR_POWER', 'over 60 percent', (m) => (m.constraints.resistors.R1.worst_case_w = 0.114)],
  ['FAB_RAIL_BUDGET', 'rail under minimum', (m) => (m.constraints.rail_budgets[0].drops_v = [0.4])],
  ['FAB_POWER_TRACK', 'long thin run', (m) => (m.segments[0]!.width = 0.2)],
  ['FAB_THERMAL_RELIEF', 'solid zone', (m) => (m.zoneConnect = 'yes')],
  ['FAB_VIA_IN_PAD', 'via on a pad', (m) => (m.via = { x: 10.5, y: 10 })],
  ['FAB_SILK_REF', 'hidden refdes', (m) => (m.footprints.U1!.hidden = true)],
  ['FAB_LAND_PATTERN', 'snap-in slot at the wrong spacing', (m) => (m.footprints.RV1!.holes = [[5, 5, 2, 3]])],
  ['FAB_LAND_PATTERN', 'slot too short for the leg', (m) => (m.footprints.RV1!.holes = [[4, 5, 2, 2.2]])],
  ['FAB_LAND_PATTERN', 'slot missing', (m) => (m.footprints.RV1!.holes = [])],
  ['FAB_LAND_PATTERN', 'pads mirrored in the drawing', (m) => (m.constraints.land_patterns.Pot.pads['1'] = [2.5, 0])],
  ['FAB_CONSTRAINT_COVERAGE', 'project footprint without land pattern', (m) => (m.constraints.land_patterns = {})],
  ['FAB_SILK_POLARITY', 'no polarity mark', (m) => (m.footprints.D1!.silk = false)],
  ['FAB_SILK_POLARITY', 'no pin-1 mark on an IC', (m) => (m.footprints.U1!.silk = false)],
  ['FAB_CONSTRAINT_COVERAGE', 'IC without polarity mark', (m) => (m.constraints.polarity_marks = ['D1'])],
  ['FAB_FIRMWARE_PIN', 'other gpio', (m) => (m.firmware = m.firmware.replace('5u', '6u'))],
  ['FAB_FIRMWARE_PIN', 'macro unused', (m) => (m.firmware = '#define PIN_SIG 5u\n// PIN_SIG\n')],
  ['FAB_FIRMWARE_PIN', 'MCU pin not listed', (m) => (m.constraints.firmware.pins = {})],
  ['FAB_HARDWARE_COUNT', 'missing screws', (m) => (m.constraints.hardware.required[0].qty = 8)],
  ['FAB_CPL_CENTROID', 'pad-1 coordinates', (m) => (m.cpl[2] = ['U1', 10, -10])],
  ['FAB_CPL_ROTATION', 'offset not applied', (m) => (m.constraints.rotation_confirmed['SOT-23'].offset_deg = 90)],
  ['FAB_RESISTOR_POWER', 'burns on a shorted cable', (m) => (m.constraints.resistors.R1.fault_w = 0.2)],
  ['FAB_CPL_COVERAGE', 'part missing from CPL', (m) => m.cpl.pop()],
  ['FAB_CPL_COVERAGE', 'no LCSC', (m) => (m.jlcBom[0] = '100n,C1,0805,,1')],
  ['FAB_CPL_COVERAGE', 'top part placed on the bottom', (m) => (m.cplSide = 'B')],
  ['FAB_BOM_LCSC', 'another part ordered', (m) => (m.jlcBom[0] = '100n,C1,0805,C17513,1')],
  ['FAB_BOM_LCSC', 'nothing to compare with', (m) => (m.bomLcsc.C1 = { mpn: 'CC0805' })],
  ['FAB_ZIP_DRILL', 'no drill', (m) => (m.editZip = without('v1-PTH.drl', 'v1-NPTH.drl'))],
  ['FAB_ZIP_DRILL', 'plated holes missing', (m) => (m.editZip = without('v1-PTH.drl'))],
  ['FAB_ZIP_DRILL', 'no copper', (m) => (m.editZip = without('v1-F_Cu.gtl'))],
  ['FAB_ZIP_DRILL', 'no solder mask', (m) => (m.editZip = without('face-B_Mask.gbs'))],
  [
    'FAB_ZIP_DRILL',
    'faceplate not exported',
    (m) => (m.editZip = without(...Object.keys(fabFiles('face', faceplate(m))))),
  ],
  [
    'FAB_ZIP_DRILL',
    'part moved after the export',
    (m) => {
      const before = fabFiles('v1', board(m));
      m.editZip = (files) => Object.assign(files, before);
      m.footprints.J1!.at = [35, 15.2, 90];
    },
  ],
  [
    'FAB_ZIP_DRILL',
    'faceplate hole moved after the export',
    (m) =>
      (m.editZip = (files) =>
        (files['face-Edge_Cuts.gm1'] = files['face-Edge_Cuts.gm1']!.replaceAll('Y-20000000', 'Y-20100000'))),
  ],
  ['FAB_CHECKSUMS', 'unlisted file', (m) => (m.unlistedFile = true)],
  ['FAB_CHECKSUMS', 'file edited after the export', (m) => (m.editedFile = true)],
];

describe('pcb fab-check', () => {
  it('passes the clean synthetic project', () => {
    const result = check();
    expect(result.findings).toEqual([]);
    expect(result.status).toBe('pass');
    expect(Object.entries(result.checks).filter(([, state]) => state !== 'pass')).toEqual([]);
  });

  it('reports bundle checks as not-run without a bundle', () => {
    const { project } = build();
    const result = runFabCheck(project, { variant: 'v1' });
    expect(result.status).toBe('pass');
    expect(result.checks.FAB_CPL_CENTROID).toBe('not-run');
    expect(result.checks.FAB_ZIP_DRILL).toBe('not-run');
  });

  it.each(mutations)('%s: %s', (code, _label, mutate) => {
    const result = check(mutate);
    expect(result.findings.filter((f) => f.severity === 'error').map((f) => f.code)).toContain(code);
    expect(result.status).toBe('fail');
    expect(result.checks[code]).toBe('fail');
  });

  it('warns when a supply rail has no test point', () => {
    const result = check((m) => delete m.footprints.TP1);
    expect(result.findings).toMatchObject([{ code: 'FAB_TEST_POINT', ref: '3V3', severity: 'warning' }]);
    expect(result.status).toBe('pass');
  });

  it('fails without a constraints file', () => {
    const { project } = build();
    rmSync(join(project, 'spec/fab-constraints/v1.yaml'));
    const result = runFabCheck(project, { variant: 'v1' });
    expect(result.status).toBe('fail');
    expect(result.checks.FAB_CONSTRAINTS_MISSING).toBe('fail');
  });

  it('warns about unconfirmed rotations without failing', () => {
    const result = check((m) => (m.constraints.rotation_confirmed = {}));
    expect(result.status).toBe('pass');
    expect(result.findings).toMatchObject([
      { severity: 'warning', code: 'FAB_CPL_ROTATION_UNCONFIRMED', ref: 'SOT-23' },
    ]);
  });

  it('covers every check code', () => {
    const covered = new Set<string>(mutations.map(([code]) => code));
    const elsewhere = ['FAB_CONSTRAINTS_MISSING', 'FAB_CPL_ROTATION_UNCONFIRMED', 'FAB_TEST_POINT'];
    expect(FAB_CHECK_CODES.filter((code) => !covered.has(code) && !elsewhere.includes(code))).toEqual([]);
  });

  it('downgrades waived findings to warnings', () => {
    const result = check((m) => {
      m.footprints.U1!.hidden = true;
      m.constraints.waivers = [{ code: 'FAB_SILK_REF', ref: 'U1', reason: 'assembled by JLC', by: 'PO' }];
    });
    expect(result.status).toBe('pass');
    expect(result.findings).toMatchObject([{ severity: 'warning', code: 'FAB_SILK_REF' }]);
    expect(result.findings[0]!.message).toContain('waived by PO');
  });

  it('rotates footprint geometry the KiCad way (y down, counter-clockwise on screen)', () => {
    const rounded = (angle: number) => transformPoint([1, 2], angle).map((v) => Math.round(v * 1000) / 1000);
    expect(rounded(90)).toEqual([2, -1]);
    expect(rounded(180)).toEqual([-1, -2]);
    expect(rounded(-90)).toEqual([-2, 1]);
    const [turned] = readKicadPcb(
      `(kicad_pcb (net 1 "/A") (footprint "X" (at 10 20 90) (pad "1" smd rect (at 3 0 90) (size 4 1)
        (layers "F.Cu") (net 1 "/A"))))`,
    ).footprints;
    const [p] = turned!.pads;
    expect(p!.net).toBe('A');
    expect([p!.x, p!.y]).toEqual([10, 17]);
    expect(p!.bbox.maxX - p!.bbox.minX).toBeCloseTo(1);
    expect(p!.bbox.maxY - p!.bbox.minY).toBeCloseTo(4);
  });

  it('reads KiCad open-pad net names as no net', () => {
    const open = check((m) => {
      m.footprints.U1!.pads[2]!.net = 'unconnected-(U1-Pad3)';
    });
    expect(open.findings).toMatchObject([{ code: 'FAB_PAD_NET_MISMATCH', ref: 'U1.3', actual: '(no net)' }]);
  });

  it('refuses fab files without --variant when the project has variants', () => {
    const { project } = build();
    const src = join(project, 'fab.zip');
    writeFileSync(src, 'x');
    expect(() => syncPcbExports(project, { revision: 'r1', files: [{ src, kind: 'gerber' }] })).toThrow(/--variant/);
  });

  it('accepts CRLF firmware sources', () => {
    expect(check((m) => (m.firmware = m.firmware.replaceAll('\n', '\r\n'))).status).toBe('pass');
  });

  it('gates pcb emit and fab export-sync', async () => {
    const { project } = build((m) => (m.zoneConnect = 'yes'));
    expect(pcbEmitReport(project, 'v1').fabCheck).toMatchObject({ status: 'fail', errors: 1 });
    const src = join(project, 'fab.zip');
    writeFileSync(src, 'x');
    const options = { revision: 'r1', variant: 'v1', files: [{ src, kind: 'gerber' }] };
    expect(() => syncPcbExports(project, options)).toThrow(/fab-check reports 1 error/);
    expect(() => syncPcbExports(project, { ...options, fabCheckWaiver: '  ' })).toThrow(/fab-check/);
    // Non-fab kinds (reports) are never blocked.
    syncPcbExports(project, { ...options, files: [{ src, kind: 'drc-report' }], dryRun: true });
    expect(() => syncPcbExports(project, { ...options, files: [{ src, kind: 'jlc-upload' }] })).toThrow(/fab-check/);

    const ctx = { repoRoot: project, caller: 'cli' as const };
    const fab = await runOperation('hwb_pcb_fab_check', { projectDir: project, variant: 'v1' }, ctx);
    expect(fab).toMatchObject({ ok: false, exitCode: 1 });
    expect(fab.text).toContain('FAB_THERMAL_RELIEF');
    expect(fab.text).toContain('Checks not-run:');

    const logged = (): boolean => existsSync(join(project, 'events/tool.jsonl'));
    const before = logged();
    await runOperation(
      'hwb_pcb_export_sync',
      { projectDir: project, ...options, fabCheckWaiver: 'x', dryRun: true },
      ctx,
    );
    expect([before, logged()]).toEqual([false, false]);

    const synced = await runOperation(
      'hwb_pcb_export_sync',
      { projectDir: project, ...options, fabCheckWaiver: 'prototype, hand soldered' },
      ctx,
    );
    expect(synced.ok).toBe(true);
    expect(readFileSync(join(project, 'events/tool.jsonl'), 'utf8')).toContain('prototype, hand soldered');
  });
});
