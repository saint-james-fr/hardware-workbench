/**
 * Fail-closed PCB fabrication gate for KiCad variants: the faults ERC/DRC/render review let through
 * (floating supply pins, pad-1 CPL coordinates, inward-facing jacks, off-axis pots, remote
 * decoupling, missing drill files, ...). Datasheet facts come from
 * `spec/fab-constraints/<variant>.yaml`; a missing or incomplete file fails the check.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

import { RIGID_TYPES, rigidDef, type PartSpec } from '../engine/compile/intent/parts-from-spec.ts';
import { assertValidBomVariant, locateBomRevision, parseCsvRows } from './bom.ts';
import { mutableManifestScopeForVariant } from './eda-config.ts';
import { checkFootprints } from './footprints.ts';
import { readDrillPoints, readGerberPoints, readZip, type ZipEntry } from './gerber.ts';
import {
  bboxOf,
  readKicadPcb,
  readKicadSch,
  transformPoint,
  type BBox,
  type KicadBoard,
  type KicadFootprint,
  type KicadPad,
  type KicadSchematic,
  type Point,
} from './kicad-pcb.ts';
import { sha256Artifact } from './tool-log.ts';
import { isRecord } from '../shared/guards.ts';

export const FAB_CHECK_CODES = [
  'FAB_CONSTRAINTS_MISSING',
  'FAB_CONSTRAINTS_INVALID',
  'FAB_SOURCE_MISSING',
  'FAB_CONSTRAINT_COVERAGE',
  'NET_PIN_UNDECLARED',
  'FAB_PAD_NET_MISMATCH',
  'FAB_SUPPLY_PIN',
  'FAB_ERC_VACUOUS',
  'FAB_DECAP_DISTANCE',
  'FAB_LAND_PATTERN',
  'FAB_EDGE_CONNECTOR',
  'FAB_PANEL_AXIS',
  'FAB_RESISTOR_POWER',
  'FAB_RAIL_BUDGET',
  'FAB_POWER_TRACK',
  'FAB_THERMAL_RELIEF',
  'FAB_VIA_IN_PAD',
  'FAB_TEST_POINT',
  'FAB_SILK_REF',
  'FAB_SILK_POLARITY',
  'FAB_FIRMWARE_PIN',
  'FAB_HARDWARE_COUNT',
  'FAB_BOM_FOOTPRINT',
  'FAB_BOM_LCSC',
  'FAB_CPL_CENTROID',
  'FAB_CPL_COVERAGE',
  'FAB_CPL_ROTATION',
  'FAB_CPL_ROTATION_UNCONFIRMED',
  'FAB_ZIP_DRILL',
  'FAB_BUNDLE_STALE',
  'FAB_CHECKSUMS',
] as const;

export type FabCheckCode = (typeof FAB_CHECK_CODES)[number];

export type FabFinding = {
  severity: 'error' | 'warning';
  code: FabCheckCode;
  ref: string;
  message: string;
  expected?: unknown;
  actual?: unknown;
  next_action?: string;
};

export type FabCheckResult = {
  status: 'pass' | 'fail';
  findings: FabFinding[];
  checks: Record<FabCheckCode, 'pass' | 'fail' | 'not-run'>;
  constraintsPath: string;
};

const id = z.union([z.string(), z.number()]).transform(String);
const point = z.tuple([z.number(), z.number()]);
const text = z.string().trim().min(1);
/** May be empty in the schema: FAB_CONSTRAINT_COVERAGE reports empty sources by ref. */
const source = z.string();
const macro = z.string().regex(/^[A-Za-z_]\w*$/);

export const fabConstraintsSchema = z.strictObject({
  version: z.literal(1),
  variant: text,
  pin_map: z.record(z.string(), z.record(z.string(), id)).default({}),
  mechanical_pads: z.record(z.string(), z.array(id)).default({}),
  supply_pins: z.record(z.string(), z.object({ source }).catchall(z.string())).default({}),
  decoupling: z
    .array(z.strictObject({ cap: text, ic: text, pin: id, max_mm: z.number().positive(), source }))
    .default([]),
  edge_connectors: z
    .record(
      z.string(),
      z.strictObject({
        edge: z.enum(['top', 'bottom', 'left', 'right']),
        opening: point,
        max_gap_mm: z.number(),
        source,
      }),
    )
    .default({}),
  /**
   * Hole and pad centres of project-made footprints, read from the drawing (footprint mm, y down,
   * rotation 0). `holes`: unplated [x, y, width, height], size = minimum.
   */
  land_patterns: z
    .record(
      z.string(),
      z.strictObject({
        pads: z.record(z.string(), point),
        holes: z.array(z.tuple([z.number(), z.number(), z.number(), z.number()])).default([]),
        tolerance_mm: z.number().positive().default(0.1),
        source,
      }),
    )
    .default({}),
  internal_connectors: z.array(z.string()).default([]),
  panel_features: z
    .record(z.string(), z.strictObject({ axis: point, hole: point, tolerance_mm: z.number().min(0), source }))
    .default({}),
  unmapped_panel_holes: z.array(z.strictObject({ at: point, reason: text })).default([]),
  resistors: z
    .record(
      z.string(),
      z.strictObject({
        /** Continuous dissipation in normal use, checked against 60 % of the rating. */
        worst_case_w: z.number().min(0),
        /** Dissipation with one external fault (shorted cable), checked against the full rating. */
        fault_w: z.number().min(0).optional(),
        source,
      }),
    )
    .default({}),
  power_nets: z
    .record(z.string(), z.strictObject({ min_width_mm: z.number().positive(), neck_mm: z.number().min(0) }))
    .default({}),
  rail_budgets: z
    .array(
      z.strictObject({
        rail: text,
        source_min_v: z.number(),
        drops_v: z.array(z.number()),
        required_min_v: z.number(),
        source,
      }),
    )
    .default([]),
  polarity_marks: z.array(z.string()).default([]),
  /** Keyed by KiCad footprint name: CPL rotation = board rotation + offset_deg, with pin-1 evidence. */
  rotation_confirmed: z.record(z.string(), z.strictObject({ offset_deg: z.number(), source })).default({}),
  firmware: z
    .strictObject({
      source: text,
      mcu: text,
      pins: z.record(macro, z.strictObject({ gpio: z.number().int().min(0), pin: id, net: text })),
      unused_ok: z.array(id).default([]),
    })
    .optional(),
  hardware: z
    .strictObject({ required: z.array(z.strictObject({ match: text, qty: z.number().int().positive() })) })
    .optional(),
  waivers: z.array(z.strictObject({ code: z.enum(FAB_CHECK_CODES), ref: text, reason: text, by: text })).default([]),
});

const EPS = 1e-6;
const RESISTOR_RATING_W: Record<string, number> = {
  '0402': 0.0625,
  '0603': 0.1,
  '0805': 0.125,
  '1206': 0.25,
  '1210': 0.5,
  '2010': 0.75,
  '2512': 1,
};
const POWER_NET = /^\+?\d+V|VBUS|VSYS|^VCC|^VDD|3V3|5V/i;
const IGNORED_PCB_REF = /^(H\d*|FID\w*|G\*+|LOGO.*|REF\*\*)$/;
const CPL_HEADER = 'Designator,Mid X,Mid Y,Layer,Rotation';
const JLC_BOM_HEADER = 'Comment,Designator,Footprint,LCSC Part #,Quantity';

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : []);
const round = (value: number): number => Math.round(value * 1000) / 1000;
const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const bboxGap = (a: BBox, b: BBox): number =>
  Math.hypot(Math.max(0, a.minX - b.maxX, b.minX - a.maxX), Math.max(0, a.minY - b.maxY, b.minY - a.maxY));
const padsBBox = (pads: KicadPad[]): BBox | null =>
  bboxOf(
    pads.flatMap((p): Point[] => [
      [p.bbox.minX, p.bbox.minY],
      [p.bbox.maxX, p.bbox.maxY],
    ]),
  );
const isCopper = (pad: KicadPad): boolean =>
  pad.type !== 'np_thru_hole' && pad.layers.some((layer) => layer.endsWith('.Cu'));
const layersIntersect = (pad: string[], zone: string[]): boolean =>
  zone.some((z) => pad.some((p) => p === z || p === '*.Cu' || z === '*.Cu' || (p === 'F&B.Cu' && /^[FB]\./.test(z))));
const insidePolygon = ([x, y]: Point, polygon: Point[]): boolean => {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i]!;
    const [xj, yj] = polygon[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

const BOARD_LAYERS = ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask', 'Edge.Cuts'] as const;
/** KiCad names every export `<board>-<layer>.<ext>`. */
const layerFile = (entries: ZipEntry[], name: string, layer: string): ZipEntry | undefined =>
  entries.find((entry) => basename(entry.name).startsWith(`${name}-${layer.replace('.', '_')}.`));
/** Points of `a` without a point of `b` nearby. */
const pointsMissing = (a: Point[], b: Point[]): Point[] => a.filter((p) => !b.some((q) => dist(p, q) < 0.02));

/** What is wrong with the KiCad exports of one board in a fab zip: a missing layer, or holes and pads that moved. */
const checkBoardZip = (name: string, board: KicadBoard, entries: ZipEntry[]): string[] => {
  const fileOf = (layer: string): ZipEntry | undefined => layerFile(entries, name, layer);
  const drillFiles = entries.filter((entry) =>
    [name, `${name}-PTH`, `${name}-NPTH`].includes(basename(entry.name).replace(/\.(drl|xln)$/i, '')),
  );
  const pads = board.footprints.flatMap((fp) => fp.pads);
  const up = (items: Array<{ x: number; y: number }>): Point[] => items.map(({ x, y }) => [x, -y]);
  const holes = up([...pads.filter((pad) => pad.drill > 0), ...board.vias]);
  const inner = [...board.segments.map((s) => s.layer), ...board.zones.flatMap((z) => z.layers)].filter((layer) =>
    /^In\d+\.Cu$/.test(layer),
  );

  const problems = [...BOARD_LAYERS, ...new Set(inner)]
    .filter((layer) => !fileOf(layer))
    .map((layer) => `no ${layer} file`);
  if (holes.length > 0 && drillFiles.length === 0) problems.push('no drill file (.drl/.xln)');
  if (problems.length > 0) return problems;

  const compare = (what: string, expected: Point[], actual: Point[]): void => {
    const count = pointsMissing(expected, actual).length + pointsMissing(actual, expected).length;
    if (count > 0) problems.push(`${what}: ${count} position(s) differ from the board`);
  };
  for (const layer of ['F.Cu', 'B.Cu']) {
    const onLayer = pads.filter((pad) => isCopper(pad) && layersIntersect(pad.layers, [layer]));
    compare(layer, up([...onLayer, ...board.vias]), readGerberPoints(fileOf(layer)!.text()).flashes);
  }
  compare(
    'drill files',
    holes,
    drillFiles.flatMap((entry) => readDrillPoints(entry.text())),
  );
  const cutouts = pointsMissing(up(board.edgeCircles), readGerberPoints(fileOf('Edge.Cuts')!.text()).centres);
  if (cutouts.length > 0) problems.push(`Edge.Cuts: ${cutouts.length} round cut-out(s) differ from the board`);
  return problems;
};

const partPins = (ref: string, spec: PartSpec): string[] | null => {
  if (typeof spec.pins === 'number') return Array.from({ length: spec.pins }, (_, i) => String(i + 1));
  try {
    return rigidDef(ref, spec).pins.map((pin) => pin.id);
  } catch {
    return null;
  }
};

export const runFabCheck = (
  projectDir: string,
  options: { variant: string; bundle?: string | null },
): FabCheckResult => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  const variant = assertValidBomVariant(options.variant);
  const constraintsPath = `spec/fab-constraints/${variant}.yaml`;
  const findings: FabFinding[] = [];
  const ran = new Set<FabCheckCode>();

  const report = (
    code: FabCheckCode,
    ref: string,
    message: string,
    extra: Partial<Pick<FabFinding, 'severity' | 'expected' | 'actual' | 'next_action'>> = {},
  ): void => {
    ran.add(code);
    findings.push({ severity: 'error', code, ref, message, ...extra });
  };
  /** Run one check; a crash is a failure, never a silent pass. */
  const check = (code: FabCheckCode, fn: () => void): void => {
    ran.add(code);
    try {
      fn();
    } catch (error) {
      report(code, variant, `check crashed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  // ---- constraints ----
  let constraints = fabConstraintsSchema.parse({ version: 1, variant });
  let constraintsOk = false;
  const constraintsAbs = join(root, constraintsPath);
  if (!existsSync(constraintsAbs)) {
    report('FAB_CONSTRAINTS_MISSING', variant, `${constraintsPath} is missing`, {
      next_action: 'Write the constraints file from the datasheets; the gate cannot pass without it',
    });
  } else {
    ran.add('FAB_CONSTRAINTS_MISSING');
    check('FAB_CONSTRAINTS_INVALID', () => {
      const parsed = fabConstraintsSchema.safeParse(parseYaml(readFileSync(constraintsAbs, 'utf8')));
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          report('FAB_CONSTRAINTS_INVALID', issue.path.join('.') || variant, issue.message);
        }
      } else if (parsed.data.variant !== variant) {
        report('FAB_CONSTRAINTS_INVALID', 'variant', 'constraints file is for another variant', {
          expected: variant,
          actual: parsed.data.variant,
        });
      } else {
        constraints = parsed.data;
        constraintsOk = true;
      }
    });
  }
  const c = constraints;

  // ---- sources ----
  ran.add('FAB_SOURCE_MISSING');
  const load = <T>(label: string, rel: unknown, read: (abs: string) => T): T | null => {
    if (typeof rel !== 'string' || !rel.trim()) {
      report('FAB_SOURCE_MISSING', label, `${label} is not declared`);
      return null;
    }
    const abs = join(root, rel.trim());
    try {
      return read(abs);
    } catch (error) {
      report('FAB_SOURCE_MISSING', label, `${rel}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  };
  const readYaml = (abs: string): Record<string, unknown> => {
    const doc: unknown = parseYaml(readFileSync(abs, 'utf8'));
    if (!isRecord(doc)) throw new Error('YAML root must be an object');
    return doc;
  };

  const manifest = load('eda/manifest.yaml', 'eda/manifest.yaml', readYaml);
  let scope: Record<string, unknown> = {};
  if (manifest !== null) {
    try {
      scope = mutableManifestScopeForVariant(manifest, variant);
    } catch {
      report('FAB_SOURCE_MISSING', variant, `eda/manifest.yaml has no variants.${variant} entry`);
    }
  }
  const pcbScope = isRecord(scope.pcb) ? scope.pcb : {};
  const schScope = isRecord(scope.schematic) ? scope.schematic : {};
  const readBoard = (abs: string): KicadBoard => readKicadPcb(readFileSync(abs, 'utf8'));
  const board = load('pcb.source', pcbScope.source, readBoard);
  const face =
    pcbScope.faceplate_source === undefined ? null : load('pcb.faceplate_source', pcbScope.faceplate_source, readBoard);
  const schematic = load('schematic.source', schScope.source, (abs) => {
    const seen = new Set<string>();
    const readSheet = (path: string): KicadSchematic => {
      if (seen.has(path)) return { symbols: [], noConnects: [], sheetFiles: [] };
      seen.add(path);
      return readKicadSch(readFileSync(path, 'utf8'));
    };
    const top = readSheet(abs);
    // Positions are per sheet, so no-connect markers are matched sheet by sheet.
    const sheets = [{ path: abs, sheet: top }];
    for (let i = 0; i < sheets.length; i++) {
      for (const file of sheets[i]!.sheet.sheetFiles) {
        const path = join(dirname(sheets[i]!.path), file);
        sheets.push({ path, sheet: readSheet(path) });
      }
    }
    return sheets.map((entry) => entry.sheet);
  });
  const netlist = load(`circuits/${variant}.yaml`, `circuits/${variant}.yaml`, readYaml);

  const revision = String(pcbScope.bom_revision ?? '');
  const bomItems = (): Record<string, unknown>[] => {
    const location = revision ? locateBomRevision(root, revision, variant) : null;
    if (!location) throw new Error(`pcb.bom_revision ${revision || '(not declared)'} has no BOM file`);
    const items = readYaml(location.abs).items;
    return (Array.isArray(items) ? items : []).filter(isRecord);
  };

  // ---- netlist model ----
  const parts = new Map<string, PartSpec>(
    Object.entries(netlist && isRecord(netlist.parts) ? netlist.parts : {}).map(([ref, spec]) => [
      ref,
      (isRecord(spec) ? spec : {}) as PartSpec,
    ]),
  );
  const netPins = new Map<string, string[]>(
    Object.entries(netlist && isRecord(netlist.nets) ? netlist.nets : {}).map(([net, pins]) => [net, stringList(pins)]),
  );
  const netsOfPin = new Map<string, string[]>();
  for (const [net, pins] of netPins) {
    for (const pin of new Set(pins)) netsOfPin.set(pin, [...(netsOfPin.get(pin) ?? []), net]);
  }
  const unconnected = new Set(stringList(netlist?.unconnected));
  const netOf = (ref: string, pin: string): string | null => netsOfPin.get(`${ref}.${pin}`)?.[0] ?? null;
  const declaredOpen = (ref: string, pin: string): boolean =>
    unconnected.has(`${ref}.${pin}`) || unconnected.has(`${ref}.*`);

  // ---- board model ----
  const footprints = new Map((board?.footprints ?? []).map((fp) => [fp.ref, fp]));
  const pinOf = (ref: string, pad: string): string => c.pin_map[ref]?.[pad] ?? pad;
  const padsOfPin = (ref: string, pin: string): KicadPad[] =>
    (footprints.get(ref)?.pads ?? []).filter((pad) => isCopper(pad) && pinOf(ref, pad.number) === pin);
  const footprintFor = (code: FabCheckCode, ref: string): KicadFootprint | null => {
    const fp = footprints.get(ref);
    if (!fp) report(code, ref, `${ref} has no footprint on the PCB`);
    return fp ?? null;
  };
  const faceHoles = [
    ...(face?.edgeCircles ?? []),
    ...(face?.footprints ?? [])
      .filter((fp) => !/MountingHole/i.test(fp.lib) && !/^H\d/.test(fp.ref))
      .flatMap((fp) => fp.pads.filter((p) => p.type === 'np_thru_hole').map((p) => ({ x: p.x, y: p.y }))),
  ];

  if (netlist) {
    check('NET_PIN_UNDECLARED', () => {
      for (const [pin, nets] of netsOfPin) {
        if (nets.length > 1) report('NET_PIN_UNDECLARED', pin, `pin is on several nets: ${nets.join(', ')}`);
        if (unconnected.has(pin)) report('NET_PIN_UNDECLARED', pin, `pin is on ${nets[0]} and listed in unconnected`);
      }
      for (const [ref, spec] of parts) {
        if (!RIGID_TYPES.has(spec.type)) continue;
        const pins = partPins(ref, spec);
        if (pins === null) {
          report('NET_PIN_UNDECLARED', ref, 'pin count unknown; declare `pins:` on the part');
          continue;
        }
        for (const pin of pins) {
          if (netOf(ref, pin) === null && !declaredOpen(ref, pin)) {
            report('NET_PIN_UNDECLARED', `${ref}.${pin}`, 'pin is in no net and not declared in unconnected', {
              next_action: 'Net it, or list it in unconnected if the datasheet allows it',
            });
          }
        }
      }
    });
  }

  if (netlist && board && constraintsOk) {
    check('FAB_PAD_NET_MISMATCH', () => {
      const refs = board.footprints.map((fp) => fp.ref).filter((ref) => !IGNORED_PCB_REF.test(ref));
      for (const ref of new Set(refs.filter((ref, i) => refs.indexOf(ref) !== i))) {
        report('FAB_PAD_NET_MISMATCH', ref, 'reference is used by several footprints');
      }
      for (const ref of parts.keys()) {
        if (!footprints.has(ref)) report('FAB_PAD_NET_MISMATCH', ref, 'YAML part is missing on the PCB');
      }
      for (const [ref, fp] of footprints) {
        if (!parts.has(ref)) {
          if (/^TP\d+$/.test(ref)) {
            // Test points are bare pads: not a part, but each must sit on a net of the circuit.
            for (const pad of fp.pads.filter(isCopper)) {
              if (pad.net !== null && netPins.has(pad.net)) continue;
              report(
                'FAB_PAD_NET_MISMATCH',
                `${ref}.${pad.number}`,
                `test point is on ${pad.net ?? 'no net'}, not on a YAML net`,
              );
            }
          } else if (!IGNORED_PCB_REF.test(ref)) {
            report('FAB_PAD_NET_MISMATCH', ref, 'PCB footprint is not in the YAML parts');
          }
          continue;
        }
        for (const pad of fp.pads.filter(isCopper)) {
          const pin = pinOf(ref, pad.number);
          const expected = netOf(ref, pin);
          const mechanical = c.mechanical_pads[ref]?.includes(pad.number) === true;
          if (expected === pad.net && (expected !== null || mechanical || declaredOpen(ref, pin))) continue;
          report(
            'FAB_PAD_NET_MISMATCH',
            `${ref}.${pad.number}`,
            expected === null && pad.net === null
              ? `pad has no net and pin ${pin} is not in unconnected or mechanical_pads`
              : `pad net differs from the YAML (netlist pin ${pin})`,
            { expected: expected ?? '(no net)', actual: pad.net ?? '(no net)' },
          );
        }
      }
      for (const [pin, nets] of netsOfPin) {
        const [ref = '', ...rest] = pin.split('.');
        if (footprints.has(ref) && padsOfPin(ref, rest.join('.')).length === 0) {
          report('FAB_PAD_NET_MISMATCH', pin, `net ${nets[0]} pin has no pad on the PCB (check pin_map)`);
        }
      }
    });
  }

  if (netlist && board && Object.keys(c.supply_pins).length > 0) {
    check('FAB_SUPPLY_PIN', () => {
      for (const [ref, { source: _source, ...pins }] of Object.entries(c.supply_pins)) {
        if (!parts.has(ref)) report('FAB_SUPPLY_PIN', ref, 'supply_pins part is not in the YAML');
        for (const [pin, net] of Object.entries(pins)) {
          const yamlNet = netOf(ref, pin);
          if (yamlNet !== net) {
            report('FAB_SUPPLY_PIN', `${ref}.${pin}`, 'supply pin is on the wrong net in the YAML', {
              expected: net,
              actual: yamlNet ?? '(no net)',
            });
          }
          const pads = padsOfPin(ref, pin);
          if (pads.length === 0 || pads.some((pad) => pad.net !== net)) {
            report('FAB_SUPPLY_PIN', `${ref}.${pin}`, 'supply pin is on the wrong net on the PCB', {
              expected: net,
              actual: pads.length === 0 ? '(no pad)' : (pads.find((pad) => pad.net !== net)?.net ?? '(no net)'),
            });
          }
        }
      }
    });
  }

  if (netlist && schematic) {
    check('FAB_ERC_VACUOUS', () => {
      const placed = schematic.flatMap((sheet) => sheet.symbols);
      for (const ref of parts.keys()) {
        if (!/^U\d/.test(ref)) continue;
        const pins = placed.filter((symbol) => symbol.ref === ref).flatMap((symbol) => symbol.pins);
        if (pins.length === 0) report('FAB_ERC_VACUOUS', ref, 'IC has no symbol pins in the schematic');
        else if (pins.every((pin) => pin.type === 'passive' || pin.type === 'unspecified')) {
          report(
            'FAB_ERC_VACUOUS',
            ref,
            'every symbol pin is passive/unspecified, so ERC cannot see a missing supply',
            {
              next_action: 'Give the symbol real electrical types (power_in, input, output, ...)',
            },
          );
        }
      }
      for (const sheet of schematic) {
        for (const symbol of sheet.symbols) {
          for (const pin of symbol.pins) {
            const netPin = pinOf(symbol.ref, pin.number);
            const supply = netPin === 'source' ? undefined : c.supply_pins[symbol.ref]?.[netPin];
            if (supply && sheet.noConnects.some((nc) => dist(nc, [pin.x, pin.y]) < 0.01)) {
              report('FAB_ERC_VACUOUS', `${symbol.ref}.${netPin}`, `supply pin (${supply}) carries a no-connect flag`);
            }
          }
        }
      }
    });
  }

  if (netlist && constraintsOk) {
    check('FAB_CONSTRAINT_COVERAGE', () => {
      const gap = (ref: string, message: string) => report('FAB_CONSTRAINT_COVERAGE', ref, message);
      for (const [ref, spec] of parts) {
        const type = String(spec.type);
        if (/^U\d/.test(ref)) {
          const supply = c.supply_pins[ref];
          if (!supply || Object.keys(supply).length < 3) gap(ref, 'IC needs a supply_pins entry with >= 2 pins');
          if (!c.decoupling.some((entry) => entry.ic === ref)) gap(ref, 'IC has no decoupling entry');
        }
        // Parity checks cannot see a TO-92 pin order on a SOT-23: the datasheet pinout has to be restated.
        if (/^Q\d/.test(ref) && Object.keys(c.supply_pins[ref] ?? {}).length < 4) {
          gap(ref, 'transistor needs a supply_pins entry with every pin of the ordered package');
        }
        if (/^R\d/.test(ref) && !c.resistors[ref]) gap(ref, 'resistor has no worst-case dissipation in resistors');
        if (/^[DU]\d/.test(ref) && !c.polarity_marks.includes(ref))
          gap(ref, 'diode, LED or IC is missing from polarity_marks');
        if ((type === 'pico-h' || type === 'nano') && !c.firmware) gap(ref, 'MCU board needs a firmware section');
        if (/^J\d/.test(ref) && !c.edge_connectors[ref] && !c.internal_connectors.includes(ref)) {
          gap(ref, 'connector must be in edge_connectors or internal_connectors');
        }
        const panel = /^RV\d/.test(ref) || type === 'potentiometer' || (/^D\d/.test(ref) && type.startsWith('led'));
        if (face && panel && !c.panel_features[ref]) gap(ref, 'panel part must be in panel_features');
      }
      // Stock KiCad footprints are widely used; one made for this project has been checked by nobody else.
      const libTable = join(root, dirname(String(pcbScope.source ?? '')), 'fp-lib-table');
      const own = existsSync(libTable)
        ? [...readFileSync(libTable, 'utf8').matchAll(/\(name\s+"?([^")\s]+)"?\)/g)].map((match) => match[1])
        : [];
      for (const lib of new Set(
        (board?.footprints ?? []).filter((fp) => own.includes(fp.library)).map((fp) => fp.lib),
      )) {
        if (!c.land_patterns[lib]) gap(lib, 'project footprint has no land_patterns entry from the drawing');
      }
      if ([...parts.keys()].some((ref) => /^U\d/.test(ref)) && c.rail_budgets.length === 0) {
        gap('rail_budgets', 'no worst-case supply budget is declared');
      }
      if (!c.hardware?.required.length) gap('hardware', 'no assembly hardware (screws, standoffs) is declared');
      const claimed = [
        ...Object.values(c.panel_features).map((f) => f.hole),
        ...c.unmapped_panel_holes.map((h) => h.at),
      ];
      for (const hole of faceHoles) {
        if (!claimed.some((at) => dist(at, [hole.x, hole.y]) <= 0.1)) {
          gap(`faceplate(${round(hole.x)},${round(hole.y)})`, 'faceplate hole is claimed by no panel_features entry');
        }
      }
      for (const net of Object.keys(c.power_nets)) {
        if (!netPins.has(net)) gap(net, 'power_nets entry names a net that does not exist');
      }
      // The name alone misses VBAT or -12V; the supply pins of the ICs and modules name them.
      const supplied = Object.entries(c.supply_pins).flatMap(([ref, { source: _source, ...pins }]) =>
        /^[UA]\d/.test(ref) ? Object.values(pins).filter((net) => !/GND/i.test(net)) : [],
      );
      for (const net of netPins.keys()) {
        if ((POWER_NET.test(net) || supplied.includes(net)) && !c.power_nets[net])
          gap(net, 'power net is missing from power_nets');
      }
      const sourced: Array<[string, { source: string }]> = [
        ...Object.entries(c.supply_pins),
        ...c.decoupling.map((e): [string, { source: string }] => [e.cap, e]),
        ...Object.entries(c.land_patterns),
        ...Object.entries(c.edge_connectors),
        ...Object.entries(c.panel_features),
        ...Object.entries(c.resistors),
        ...Object.entries(c.rotation_confirmed),
        ...c.rail_budgets.map((e): [string, { source: string }] => [e.rail, e]),
      ];
      for (const [ref, entry] of sourced) if (!entry.source.trim()) gap(ref, 'constraint entry has an empty source');
    });
  }

  if (board && c.decoupling.length > 0) {
    check('FAB_DECAP_DISTANCE', () => {
      for (const { cap, ic, pin, max_mm } of c.decoupling) {
        if (!footprintFor('FAB_DECAP_DISTANCE', cap) || !footprintFor('FAB_DECAP_DISTANCE', ic)) continue;
        const icPads = padsOfPin(ic, pin);
        const net = icPads[0]?.net ?? null;
        const capPads = footprints.get(cap)!.pads.filter((pad) => isCopper(pad) && net !== null && pad.net === net);
        if (capPads.length === 0) {
          report('FAB_DECAP_DISTANCE', cap, `capacitor is not on the net of ${ic}.${pin}`, {
            expected: net ?? '(a net on the IC pin)',
          });
          continue;
        }
        const distance = Math.min(...icPads.flatMap((a) => capPads.map((b) => bboxGap(a.bbox, b.bbox))));
        if (distance > max_mm + EPS) {
          report('FAB_DECAP_DISTANCE', cap, `too far from ${ic}.${pin}`, {
            expected: `<= ${max_mm} mm`,
            actual: `${round(distance)} mm`,
          });
        }
      }
    });
  }

  if (board && Object.keys(c.land_patterns).length > 0) {
    check('FAB_LAND_PATTERN', () => {
      for (const [lib, { pads, holes, tolerance_mm }] of Object.entries(c.land_patterns)) {
        const used = board.footprints.filter((fp) => fp.lib === lib);
        if (used.length === 0) report('FAB_LAND_PATTERN', lib, 'land_patterns footprint is not on the PCB');
        for (const fp of used) {
          const local = (pad: KicadPad): Point => transformPoint([pad.x - fp.x, pad.y - fp.y], -fp.rotation);
          const copper = fp.pads.filter(isCopper);
          const open = fp.pads.filter((pad) => pad.type === 'np_thru_hole');
          for (const pad of copper) {
            const want = pads[pad.number];
            const off = want ? dist(local(pad), want) : null;
            if (off !== null && off <= tolerance_mm + EPS) continue;
            report(
              'FAB_LAND_PATTERN',
              `${fp.ref}.${pad.number}`,
              want ? 'pad is off the drawing' : 'pad is not in the drawing',
              {
                expected: want,
                actual: local(pad).map(round),
              },
            );
          }
          for (const number of Object.keys(pads)) {
            if (!copper.some((pad) => pad.number === number)) {
              report('FAB_LAND_PATTERN', `${fp.ref}.${number}`, 'pad of the drawing is missing');
            }
          }
          if (open.length !== holes.length) {
            report('FAB_LAND_PATTERN', fp.ref, 'number of unplated holes differs from the drawing', {
              expected: holes.length,
              actual: open.length,
            });
          }
          for (const [x, y, width, height] of holes) {
            const fits = (pad: KicadPad): boolean =>
              dist(local(pad), [x, y]) <= tolerance_mm + EPS && pad.width >= width - EPS && pad.height >= height - EPS;
            if (!open.some(fits)) {
              report('FAB_LAND_PATTERN', fp.ref, 'mounting hole is off the drawing or too small', {
                expected: [x, y, width, height],
                actual: open.map((pad) => [...local(pad).map(round), pad.width, pad.height]),
              });
            }
          }
        }
      }
    });
  }

  if (board && Object.keys(c.edge_connectors).length > 0) {
    check('FAB_EDGE_CONNECTOR', () => {
      const edge = board.edge;
      if (!edge) throw new Error('PCB has no Edge.Cuts outline');
      for (const [ref, { edge: side, opening, max_gap_mm }] of Object.entries(c.edge_connectors)) {
        const fp = footprintFor('FAB_EDGE_CONNECTOR', ref);
        if (!fp) continue;
        const [x, y] = transformPoint(opening, fp.rotation, [fp.x, fp.y]);
        const gap = { top: y - edge.minY, bottom: edge.maxY - y, left: x - edge.minX, right: edge.maxX - x }[side];
        if (gap > max_gap_mm + EPS) {
          report('FAB_EDGE_CONNECTOR', ref, `mating face is inside the ${side} board edge`, {
            expected: `<= ${max_gap_mm} mm`,
            actual: `${round(gap)} mm`,
          });
        }
        if (fp.pads.length === 0) throw new Error(`${ref} has no pads`);
        const cx = fp.pads.reduce((sum, pad) => sum + pad.x, 0) / fp.pads.length;
        const cy = fp.pads.reduce((sum, pad) => sum + pad.y, 0) / fp.pads.length;
        const outward = { top: cy - y, bottom: y - cy, left: cx - x, right: x - cx }[side];
        if (outward <= EPS) {
          report('FAB_EDGE_CONNECTOR', ref, `opening does not face out of the ${side} edge (rotated connector?)`);
        }
      }
    });
  }

  if (board && Object.keys(c.panel_features).length > 0) {
    check('FAB_PANEL_AXIS', () => {
      if (!face) throw new Error('panel_features needs pcb.faceplate_source');
      for (const [ref, { axis, hole, tolerance_mm }] of Object.entries(c.panel_features)) {
        const fp = footprintFor('FAB_PANEL_AXIS', ref);
        if (!fp) continue;
        if (!faceHoles.some((h) => dist(hole, [h.x, h.y]) <= 0.1)) {
          report('FAB_PANEL_AXIS', ref, `the faceplate has no hole at (${hole.join(', ')})`);
        }
        const at = transformPoint(axis, fp.rotation, [fp.x, fp.y]);
        const off = dist(at, hole);
        if (off > tolerance_mm + EPS) {
          report('FAB_PANEL_AXIS', ref, `axis at (${at.map(round).join(', ')}) misses the faceplate hole`, {
            expected: `<= ${tolerance_mm} mm`,
            actual: `${round(off)} mm`,
          });
        }
      }
    });
  }

  if (board && Object.keys(c.resistors).length > 0) {
    check('FAB_RESISTOR_POWER', () => {
      for (const [ref, { worst_case_w, fault_w = 0 }] of Object.entries(c.resistors)) {
        const fp = footprintFor('FAB_RESISTOR_POWER', ref);
        if (!fp) continue;
        const size = /(?:^|_)(0402|0603|0805|1206|1210|2010|2512)(?:_|$)/.exec(fp.lib)?.[1];
        const rating = size === undefined ? undefined : RESISTOR_RATING_W[size];
        if (rating === undefined) {
          report('FAB_RESISTOR_POWER', ref, `cannot tell the power rating of footprint ${fp.lib}`);
        } else if (worst_case_w > rating * 0.6 + EPS) {
          report('FAB_RESISTOR_POWER', ref, `${size} resistor exceeds 60% of its ${rating} W rating`, {
            expected: `<= ${round(rating * 0.6)} W`,
            actual: `${worst_case_w} W`,
          });
        } else if (fault_w > rating + EPS) {
          report('FAB_RESISTOR_POWER', ref, `${size} resistor exceeds its rating with a shorted cable`, {
            expected: `<= ${rating} W`,
            actual: `${fault_w} W`,
          });
        }
      }
    });
  }

  if (c.rail_budgets.length > 0) {
    check('FAB_RAIL_BUDGET', () => {
      for (const { rail, source_min_v, drops_v, required_min_v } of c.rail_budgets) {
        const left = drops_v.reduce((v, drop) => v - drop, source_min_v);
        if (left < required_min_v - EPS) {
          report('FAB_RAIL_BUDGET', rail, 'worst-case rail voltage is below what the loads need', {
            expected: `>= ${required_min_v} V`,
            actual: `${round(left)} V`,
          });
        }
      }
    });
  }

  if (board && Object.keys(c.power_nets).length > 0) {
    check('FAB_POWER_TRACK', () => {
      for (const [net, { min_width_mm, neck_mm }] of Object.entries(c.power_nets)) {
        const narrow = board.segments.filter((s) => s.net === net && s.width < min_width_mm - EPS);
        // Union-find over shared endpoints: each component is one connected narrow run.
        const parent = new Map<string, string>();
        const find = (key: string): string => {
          let at = key;
          while ((parent.get(at) ?? at) !== at) at = parent.get(at)!;
          parent.set(key, at);
          return at;
        };
        const key = (p: Point) => `${round(p[0])},${round(p[1])}`;
        for (const s of narrow) parent.set(find(key(s.start)), find(key(s.end)));
        const runs = new Map<string, number>();
        for (const s of narrow) runs.set(find(key(s.start)), (runs.get(find(key(s.start))) ?? 0) + s.length);
        const long = [...runs.values()].filter((length) => length > neck_mm + EPS);
        if (long.length > 0) {
          report('FAB_POWER_TRACK', net, `${long.length} narrow run(s) longer than the ${neck_mm} mm neck allowance`, {
            expected: `>= ${min_width_mm} mm wide`,
            actual: `${Math.min(...narrow.map((s) => s.width))} mm wide, longest run ${round(Math.max(...long))} mm`,
          });
        }
      }
    });
  }

  if (board) {
    const pads = board.footprints.flatMap((fp) => fp.pads.filter(isCopper).map((pad) => ({ fp, pad })));
    check('FAB_THERMAL_RELIEF', () => {
      for (const zone of board.zones) {
        if (zone.net === null) continue;
        const solid = pads.filter(
          ({ pad }) =>
            pad.type === 'thru_hole' &&
            pad.net === zone.net &&
            (pad.zoneConnect === null ? zone.connect === 'solid' : pad.zoneConnect === 2) &&
            layersIntersect(pad.layers, zone.layers) &&
            zone.polygons.some((polygon) => insidePolygon([pad.x, pad.y], polygon)),
        );
        if (solid.length === 0) continue;
        const sample = solid.slice(0, 5).map(({ fp, pad }) => `${fp.ref}.${pad.number}`);
        report(
          'FAB_THERMAL_RELIEF',
          zone.net,
          `${zone.layers.join('/')} zone connects ${solid.length} through-hole pad(s) solidly (${sample.join(', ')}${solid.length > 5 ? ', …' : ''})`,
          { next_action: 'Set the zone to thermal reliefs (or "thermals for THT only")' },
        );
      }
    });
    check('FAB_VIA_IN_PAD', () => {
      for (const via of board.vias) {
        const at: BBox = { minX: via.x, minY: via.y, maxX: via.x, maxY: via.y };
        for (const { fp, pad } of pads) {
          if (pad.type === 'smd' && bboxGap(at, pad.bbox) < via.drill / 2 - EPS) {
            report(
              'FAB_VIA_IN_PAD',
              `${fp.ref}.${pad.number}`,
              `via drill at (${via.x}, ${via.y}) overlaps the SMD pad`,
            );
          }
        }
      }
    });
    check('FAB_TEST_POINT', () => {
      // Budget labels may add a condition: "5V_SYS from USB".
      for (const rail of new Set(c.rail_budgets.map((entry) => entry.rail.split(' ')[0]!))) {
        if (board.footprints.some((fp) => /^TP\d+$/.test(fp.ref) && fp.pads.some((pad) => pad.net === rail))) continue;
        report('FAB_TEST_POINT', rail, 'supply rail has no test point (TP*)', { severity: 'warning' });
      }
    });
    check('FAB_SILK_REF', () => {
      for (const fp of board.footprints) {
        if (!/^(RV|[RCDUQJFA])\d/.test(fp.ref) || (fp.refVisible && /\.SilkS$/.test(fp.refLayer))) continue;
        report('FAB_SILK_REF', fp.ref, 'reference designator is not visible on silkscreen', {
          severity: /^[RCF]\d/.test(fp.ref) ? 'warning' : 'error',
        });
      }
    });
  }

  if (board && c.polarity_marks.length > 0) {
    check('FAB_SILK_POLARITY', () => {
      for (const ref of c.polarity_marks) {
        const fp = footprintFor('FAB_SILK_POLARITY', ref);
        if (fp && !fp.hasSilk) report('FAB_SILK_POLARITY', ref, 'footprint has no silkscreen polarity/pin-1 graphics');
      }
    });
  }

  const firmware = c.firmware;
  if (firmware && netlist) {
    check('FAB_FIRMWARE_PIN', () => {
      const { mcu, pins, unused_ok } = firmware;
      const code = readFileSync(join(root, firmware.source), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
      const spec = parts.get(mcu);
      if (!spec) throw new Error(`firmware.mcu ${mcu} is not a YAML part`);
      const names = new Map<string, string>(
        spec.type === 'pico-h' || spec.type === 'nano'
          ? rigidDef(mcu, spec).pins.map((p): [string, string] => [p.id, p.name ?? ''])
          : [],
      );
      for (const [name, { gpio, pin, net }] of Object.entries(pins)) {
        const defined = new RegExp(`^[ \\t]*#[ \\t]*define[ \\t]+${name}[ \\t]+(\\d+)[uU]?[ \\t\\r]*$`, 'm').exec(code);
        if (!defined) report('FAB_FIRMWARE_PIN', name, `no "#define ${name} <n>u" in ${firmware.source}`);
        else if (Number(defined[1]) !== gpio) {
          report('FAB_FIRMWARE_PIN', name, 'firmware uses another GPIO', {
            expected: gpio,
            actual: Number(defined[1]),
          });
        }
        if (defined && (code.match(new RegExp(`\\b${name}\\b`, 'g'))?.length ?? 0) < 2) {
          report('FAB_FIRMWARE_PIN', name, 'macro is defined but never used');
        }
        const pinName = names.get(pin);
        if (pinName && /^GP\d+$/.test(pinName) && pinName !== `GP${gpio}`) {
          report('FAB_FIRMWARE_PIN', name, `pin ${pin} is ${pinName}, not GP${gpio}`);
        }
        if (!netPins.get(net)?.includes(`${mcu}.${pin}`)) {
          report('FAB_FIRMWARE_PIN', name, `net ${net} does not contain ${mcu}.${pin}`);
        }
      }
      const listed = new Set([...Object.values(pins).map((p) => p.pin), ...unused_ok]);
      for (const [netPin, [net = '']] of netsOfPin) {
        const [ref, pin = ''] = netPin.split('.');
        const power = /GND/i.test(net) || POWER_NET.test(net) || c.power_nets[net] || c.supply_pins[mcu]?.[pin];
        if (ref === mcu && !power && !listed.has(pin)) {
          report('FAB_FIRMWARE_PIN', netPin, `MCU pin on net ${net} is in neither firmware.pins nor unused_ok`);
        }
      }
    });
  }

  const hardware = c.hardware;
  if (hardware) {
    check('FAB_HARDWARE_COUNT', () => {
      for (const { match, qty } of hardware.required) {
        const total = bomItems()
          .filter((item) =>
            [item.description, item.mpn, item.notes].join(' ').toLowerCase().includes(match.toLowerCase()),
          )
          .reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
        if (total < qty) {
          report('FAB_HARDWARE_COUNT', match, `BOM ${revision} is short of hardware`, { expected: qty, actual: total });
        }
      }
    });
  }

  if (netlist && board) {
    check('FAB_BOM_FOOTPRINT', () => {
      const items = new Map(bomItems().map((item) => [String(item.ref), item]));
      for (const ref of parts.keys()) {
        const fp = footprints.get(ref);
        const item = items.get(ref);
        if (!item) report('FAB_BOM_FOOTPRINT', ref, `part is missing from BOM ${revision}`);
        // Library nickname ignored: `Package_SO:SOIC-14` and `SOIC-14` are the same land pattern.
        const ordered = String(item?.footprint ?? '').replace(/^[^:]*:/, '');
        if (item && fp && ordered !== fp.lib) {
          report('FAB_BOM_FOOTPRINT', ref, `BOM ${revision} orders another package than the PCB footprint`, {
            expected: fp.lib,
            actual: ordered || '(none)',
          });
        }
      }
    });
  }

  if (options.bundle) checkBundle(resolve(options.bundle));

  function checkBundle(bundle: string): void {
    let files: string[];
    try {
      files = readdirSync(bundle, { recursive: true, encoding: 'utf8' })
        .filter((rel) => statSync(join(bundle, rel)).isFile())
        .map((rel) => rel.split(sep).join('/'))
        .sort();
    } catch (error) {
      report('FAB_SOURCE_MISSING', 'bundle', error instanceof Error ? error.message : String(error));
      return;
    }

    const tables = (header: string) =>
      files
        .filter((rel) => rel.toLowerCase().endsWith('.csv'))
        .flatMap((rel) => {
          const [head = [], ...rows] = parseCsvRows(readFileSync(join(bundle, rel), 'utf8').replace(/^\uFEFF/, ''));
          return head.map((cell) => cell.trim()).join(',') === header ? [{ rel, rows }] : [];
        });
    const cpls = tables(CPL_HEADER);
    const boms = tables(JLC_BOM_HEADER);

    if (board) {
      check('FAB_CPL_CENTROID', () => {
        if (cpls.length === 0) report('FAB_CPL_CENTROID', 'bundle', `no CPL CSV (header ${CPL_HEADER})`);
        for (const { rel, rows } of cpls) {
          for (const [ref = '', x = '', y = ''] of rows) {
            const fp = footprints.get(ref.trim());
            const box = fp ? padsBBox(fp.pads) : null;
            if (!box) continue; // unknown refs are FAB_CPL_COVERAGE findings
            const center: Point = [(box.minX + box.maxX) / 2, -(box.minY + box.maxY) / 2];
            const off = dist(center, [parseFloat(x), parseFloat(y)]);
            if (!(off <= 0.15 + EPS)) {
              report('FAB_CPL_CENTROID', ref.trim(), `${rel}: CPL position is not the part centre`, {
                expected: center.map(round).join(', '),
                actual: `${x}, ${y} (${round(off)} mm off)`,
              });
            }
          }
        }
      });
      check('FAB_CPL_COVERAGE', () => {
        const gap = (ref: string, message: string, extra = {}) => report('FAB_CPL_COVERAGE', ref, message, extra);
        // A footprint without an attribute is judged by its pads: nobody would notice it is missing otherwise.
        const isSmd = (fp: KicadFootprint): boolean =>
          fp.attr.includes('smd') ||
          (!fp.attr.includes('through_hole') && parts.has(fp.ref) && fp.pads.some((pad) => pad.type === 'smd'));
        const expected = new Set(
          board.footprints
            .filter((fp) => isSmd(fp) && !/^(H\d|FID)/.test(fp.ref))
            .filter((fp) => !fp.attr.includes('exclude_from_pos_files') && !fp.attr.includes('dnp'))
            .map((fp) => fp.ref),
        );
        const compare = (label: string, refs: string[]) => {
          const seen = new Set<string>();
          for (const ref of refs) {
            if (seen.has(ref)) gap(ref, `listed twice in ${label}`);
            seen.add(ref);
            if (!expected.has(ref)) gap(ref, `in ${label} but not an SMD footprint on the PCB`);
          }
          for (const ref of expected) if (!seen.has(ref)) gap(ref, `SMD footprint missing from ${label}`);
        };
        if (cpls.length === 0) gap('bundle', `no CPL CSV (header ${CPL_HEADER})`);
        if (boms.length === 0) gap('bundle', `no JLC BOM CSV (header ${JLC_BOM_HEADER})`);
        for (const { rel, rows } of cpls) {
          compare(
            rel,
            rows.map((row) => (row[0] ?? '').trim()),
          );
          for (const [ref = '', , , side = ''] of rows) {
            const fp = footprints.get(ref.trim());
            const expectedSide = fp?.layer.startsWith('B') ? 'B' : 'T';
            if (fp && !side.trim().toUpperCase().startsWith(expectedSide)) {
              gap(fp.ref, `${rel}: placed on the wrong side`, { expected: expectedSide, actual: side });
            }
          }
        }
        for (const { rel, rows } of boms) {
          const all: string[] = [];
          for (const [comment = '', designators = '', , lcsc = '', quantity = ''] of rows) {
            const refs = designators
              .split(',')
              .map((r) => r.trim())
              .filter(Boolean);
            all.push(...refs);
            if (!lcsc.trim()) gap(refs.join(',') || comment, `${rel}: no LCSC part number`);
            if (Number(quantity) !== refs.length) {
              gap(refs.join(',') || comment, `${rel}: quantity does not match the designators`, {
                expected: refs.length,
                actual: quantity,
              });
            }
          }
          compare(rel, all);
        }
      });
      check('FAB_BOM_LCSC', () => {
        const items = new Map(bomItems().map((item) => [String(item.ref), item]));
        const assigned = new Map(checkFootprints(root, variant).entries.map((entry) => [entry.ref, entry.lcsc]));
        for (const { rel, rows } of boms) {
          for (const [, designators = '', , lcsc = ''] of rows) {
            for (const ref of designators.split(',').map((r) => r.trim())) {
              const item = items.get(ref);
              if (!item) continue; // reported as FAB_BOM_FOOTPRINT or FAB_CPL_COVERAGE
              const mpn = String(item.mpn ?? '').trim();
              const ordered = String(item.lcsc ?? '').trim() || (/^C\d+$/.test(mpn) ? mpn : assigned.get(ref));
              if (!ordered) {
                report('FAB_BOM_LCSC', ref, `BOM ${revision} has no LCSC number to compare ${rel} with`, {
                  actual: lcsc,
                  next_action: 'Add lcsc: Cxxxxx to the BOM item, or to the part in spec/footprint-assignments.yaml',
                });
              } else if (ordered !== lcsc.trim()) {
                report('FAB_BOM_LCSC', ref, `${rel} orders another part than BOM ${revision}`, {
                  expected: ordered,
                  actual: lcsc,
                });
              }
            }
          }
        }
      });
      check('FAB_CPL_ROTATION', () => {
        for (const { rel, rows } of cpls) {
          for (const [raw = '', , , , angle = ''] of rows) {
            const fp = footprints.get(raw.trim());
            if (!fp) continue;
            const passive = /^(R|C|L|FB)\d/.test(fp.ref); // no polarity: 180 degrees apart is the same part
            const evidence = c.rotation_confirmed[fp.lib] ?? (passive ? { offset_deg: 0 } : null);
            if (!evidence) continue; // reported as FAB_CPL_ROTATION_UNCONFIRMED
            const turn = passive ? 180 : 360;
            const delta = (((parseFloat(angle) - fp.rotation - evidence.offset_deg) % turn) + turn) % turn;
            if (!(Math.min(delta, turn - delta) <= 0.5)) {
              report('FAB_CPL_ROTATION', fp.ref, `${rel}: rotation does not match the confirmed library offset`, {
                expected: (((fp.rotation + evidence.offset_deg) % 360) + 360) % 360,
                actual: angle,
              });
            }
          }
        }
      });
      check('FAB_CPL_ROTATION_UNCONFIRMED', () => {
        const families = new Map<string, string[]>();
        for (const { rows } of cpls) {
          for (const [raw = ''] of rows) {
            const ref = raw.trim();
            const lib = footprints.get(ref)?.lib ?? '';
            if (/^(R|C|L|FB)\d/.test(ref) || c.rotation_confirmed[lib]) continue;
            const family = lib || ref;
            families.set(family, [...(families.get(family) ?? []), ref]);
          }
        }
        for (const [family, refs] of families) {
          report(
            'FAB_CPL_ROTATION_UNCONFIRMED',
            family,
            `CPL rotation offset has no pin-1 evidence (${refs.join(', ')})`,
            {
              severity: 'warning',
              next_action:
                'Compare pin 1 with the assembler library footprint or preview, then record offset_deg and source',
            },
          );
        }
      });
    }

    check('FAB_BUNDLE_STALE', () => {
      for (const source of [pcbScope.source, pcbScope.faceplate_source, schScope.source]) {
        if (typeof source !== 'string') continue;
        const name = basename(source);
        const copies = files.filter((file) => basename(file) === name);
        if (copies.length === 0) report('FAB_BUNDLE_STALE', name, 'bundle has no copy of the source it was made from');
        for (const rel of copies) {
          if (sha256Artifact(join(bundle, rel)) !== sha256Artifact(join(root, source))) {
            report('FAB_BUNDLE_STALE', rel, 'bundle copy differs from the project source; export the bundle again');
          }
        }
      }
    });

    check('FAB_ZIP_DRILL', () => {
      const zips = files
        .filter((file) => file.toLowerCase().endsWith('.zip'))
        .flatMap((rel) => {
          try {
            return [{ rel, entries: readZip(join(bundle, rel)) }];
          } catch (error) {
            report('FAB_ZIP_DRILL', rel, error instanceof Error ? error.message : String(error));
            return [];
          }
        });
      for (const { source, model } of [
        { source: pcbScope.source, model: board },
        { source: pcbScope.faceplate_source, model: face },
      ]) {
        if (typeof source !== 'string' || !model) continue; // reported as FAB_SOURCE_MISSING
        const name = basename(source).replace(/\.kicad_pcb$/i, '');
        const own = zips.filter(({ entries }) => BOARD_LAYERS.some((layer) => layerFile(entries, name, layer)));
        if (own.length === 0) {
          report('FAB_ZIP_DRILL', name, `no Gerber zip with the exports of this board (${name}-F_Cu.gtl, …)`);
        }
        for (const { rel, entries } of own) {
          for (const problem of checkBoardZip(name, model, entries)) {
            report('FAB_ZIP_DRILL', rel, problem, { next_action: 'Export the Gerber and drill files again' });
          }
        }
      }
    });

    if (files.includes('CHECKSUMS.sha256')) {
      check('FAB_CHECKSUMS', () => {
        const listed = new Set<string>();
        for (const line of readFileSync(join(bundle, 'CHECKSUMS.sha256'), 'utf8').split(/\r?\n/)) {
          if (!line.trim()) continue;
          const match = /^([0-9a-f]{64})\s+\*?(?:\.\/)?(.+)$/i.exec(line);
          const rel = match?.[2] ?? line;
          if (!match) report('FAB_CHECKSUMS', rel, 'unreadable checksum line');
          else if (!files.includes(rel)) report('FAB_CHECKSUMS', rel, 'listed file is missing');
          else if (sha256Artifact(join(bundle, rel)) !== match[1]!.toLowerCase()) {
            report('FAB_CHECKSUMS', rel, 'checksum mismatch');
          }
          listed.add(rel);
        }
        for (const rel of files) {
          if (rel === 'CHECKSUMS.sha256' || /(^|\/)\.DS_Store$/.test(rel) || listed.has(rel)) continue;
          report('FAB_CHECKSUMS', rel, 'file is not listed in CHECKSUMS.sha256');
        }
      });
    }
  }

  for (const finding of findings) {
    const waiver = c.waivers.find((w) => w.code === finding.code && w.ref === finding.ref);
    if (!waiver || finding.severity !== 'error') continue;
    finding.severity = 'warning';
    finding.message += ` [waived by ${waiver.by}: ${waiver.reason}]`;
  }

  const checks = Object.fromEntries(
    FAB_CHECK_CODES.map((code) => [
      code,
      !ran.has(code) ? 'not-run' : findings.some((f) => f.code === code && f.severity === 'error') ? 'fail' : 'pass',
    ]),
  ) as FabCheckResult['checks'];

  return {
    status: findings.some((f) => f.severity === 'error') ? 'fail' : 'pass',
    findings,
    checks,
    constraintsPath,
  };
};

export const formatFabCheck = (result: FabCheckResult): string => {
  const byState = (state: string) => FAB_CHECK_CODES.filter((code) => result.checks[code] === state);
  const errors = result.findings.filter((f) => f.severity === 'error').length;
  return [
    `Fab check: ${result.status.toUpperCase()} (${errors} errors, ${result.findings.length - errors} warnings)`,
    `Constraints: ${result.constraintsPath}`,
    ...result.findings.map(formatValidateFindingLine),
    ...(['fail', 'pass', 'not-run'] as const).map((state) => `Checks ${state}: ${byState(state).join(', ') || '-'}`),
  ].join('\n');
};

const formatValidateFindingLine = (f: FabFinding): string => {
  const hints = [
    f.expected !== undefined ? `expected=${String(f.expected)}` : '',
    f.actual !== undefined ? `actual=${String(f.actual)}` : '',
    f.next_action !== undefined ? `next=${f.next_action}` : '',
  ].filter(Boolean);
  return `${f.severity === 'error' ? 'ERROR' : 'WARN'} [${f.code}] ${f.ref}: ${f.message}${hints.length > 0 ? ` (${hints.join('; ')})` : ''}`;
};
