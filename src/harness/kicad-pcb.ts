/**
 * Minimal KiCad reader for the fabrication gate: an s-expression parser plus just enough of
 * `.kicad_pcb` / `.kicad_sch` (KiCad 7–10) to check what ERC/DRC cannot.
 *
 * Coordinates are KiCad board millimetres: x right, y down.
 */

export type SExpr = string | SExpr[];
export type Point = [number, number];
export type BBox = { minX: number; minY: number; maxX: number; maxY: number };

export type KicadPad = {
  number: string;
  /** smd | thru_hole | np_thru_hole | connect */
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bbox: BBox;
  layers: string[];
  net: string | null;
  /** Drill diameter (0 for SMD; the smaller axis for slots). */
  drill: number;
  /** Pad or footprint `zone_connect` override (2 = solid). */
  zoneConnect: number | null;
};

export type KicadFootprint = {
  ref: string;
  value: string;
  /** Footprint name without the library nickname. */
  lib: string;
  /** Library nickname (`Clocker` in `Clocker:Pot`), empty when absent. */
  library: string;
  x: number;
  y: number;
  rotation: number;
  layer: string;
  attr: string[];
  courtyard: BBox | null;
  refVisible: boolean;
  refLayer: string;
  hasSilk: boolean;
  /** File names (no folder, no extension) of the 3D models that are switched on. */
  models: string[];
  pads: KicadPad[];
};

export type KicadSegment = {
  net: string | null;
  layer: string;
  width: number;
  length: number;
  start: Point;
  end: Point;
};
export type KicadVia = { x: number; y: number; size: number; drill: number; net: string | null };
export type KicadZone = {
  net: string | null;
  layers: string[];
  connect: 'solid' | 'thru_hole_only' | 'thermal' | 'no';
  clearance: number;
  polygons: Point[][];
};
export type KicadCircle = { x: number; y: number; r: number };
export type KicadBoard = {
  /** Board thickness in millimetres, from the board setup (KiCad default 1.6). */
  thickness: number;
  footprints: KicadFootprint[];
  segments: KicadSegment[];
  vias: KicadVia[];
  zones: KicadZone[];
  edge: BBox | null;
  edgeCircles: KicadCircle[];
};

export type KicadSchPin = { number: string; type: string; x: number; y: number };
export type KicadSchSymbol = { ref: string; libId: string; pins: KicadSchPin[] };
export type KicadSchematic = { symbols: KicadSchSymbol[]; noConnects: Point[]; sheetFiles: string[] };

export const parseSExpr = (text: string): SExpr[] => {
  const root: SExpr[] = [];
  const stack: SExpr[][] = [root];
  for (const [token] of text.matchAll(/\(|\)|"(?:[^"\\]|\\.)*"|[^\s()"]+/g)) {
    if (token === '(') {
      const node: SExpr[] = [];
      stack.at(-1)!.push(node);
      stack.push(node);
    } else if (token === ')') {
      if (stack.length === 1) throw new Error('Unbalanced ")" in s-expression');
      stack.pop();
    } else {
      stack.at(-1)!.push(token.startsWith('"') ? token.slice(1, -1).replace(/\\(.)/g, '$1') : token);
    }
  }
  if (stack.length !== 1) throw new Error('Unterminated s-expression (truncated file?)');
  return root;
};

export const lists = (node: SExpr[], head?: string): SExpr[][] =>
  node.filter((item): item is SExpr[] => Array.isArray(item) && (head === undefined || item[0] === head));
export const child = (node: SExpr[], head: string): SExpr[] | undefined => lists(node, head)[0];
export const atom = (node: SExpr[] | undefined, index = 1): string => {
  const value = node?.[index];
  return typeof value === 'string' ? value : '';
};
const num = (node: SExpr[] | undefined, index = 1): number => Number(atom(node, index)) || 0;
const xy = (node: SExpr[] | undefined): Point => [num(node, 1), num(node, 2)];

export const parseDocument = (text: string, head: string): SExpr[] => {
  const doc = parseSExpr(text)[0];
  if (!Array.isArray(doc) || doc[0] !== head) throw new Error(`Not a ${head} file`);
  return doc;
};

/** KiCad transform: y points down, positive angles are counter-clockwise on screen. */
export const transformPoint = ([x, y]: Point, degrees: number, [ox, oy]: Point = [0, 0]): Point => {
  const a = (degrees * Math.PI) / 180;
  return [ox + x * Math.cos(a) + y * Math.sin(a), oy - x * Math.sin(a) + y * Math.cos(a)];
};

export const bboxOf = (points: Point[]): BBox | null =>
  points.length === 0
    ? null
    : {
        minX: Math.min(...points.map((p) => p[0])),
        minY: Math.min(...points.map((p) => p[1])),
        maxX: Math.max(...points.map((p) => p[0])),
        maxY: Math.max(...points.map((p) => p[1])),
      };

/** Extreme points of a graphic item. ponytail: arcs use start/mid/end, not the true arc extrema. */
const shapePoints = (node: SExpr[]): Point[] => {
  const kind = atom(node, 0).replace(/^(gr|fp)_/, '');
  if (kind === 'circle') {
    const [cx, cy] = xy(child(node, 'center'));
    const [ex, ey] = xy(child(node, 'end'));
    const r = Math.hypot(ex - cx, ey - cy);
    return [
      [cx - r, cy],
      [cx + r, cy],
      [cx, cy - r],
      [cx, cy + r],
    ];
  }
  if (kind === 'poly' || kind === 'curve') return lists(child(node, 'pts') ?? [], 'xy').map(xy);
  const ends = ['start', 'mid', 'end'].flatMap((key) => (child(node, key) ? [xy(child(node, key))] : []));
  if (kind === 'rect' && ends.length === 2) {
    const [[x1, y1], [x2, y2]] = ends as [Point, Point];
    return [...ends, [x1, y2], [x2, y1]];
  }
  return ends;
};

const SHAPES = /^(gr|fp)_(line|rect|circle|arc|poly|curve)$/;
const layersOf = (node: SExpr[]): string[] =>
  (child(node, 'layers') ?? child(node, 'layer') ?? []).slice(1).filter((v): v is string => typeof v === 'string');

const netReader = (doc: SExpr[]): ((node: SExpr[]) => string | null) => {
  // KiCad ≤9 declares `(net 1 "GND")` and references by number; KiCad 10 writes the name.
  const table = new Map(lists(doc, 'net').map((net) => [atom(net, 1), atom(net, 2)]));
  return (node) => {
    const net = child(node, 'net');
    const raw = net && net.length > 2 ? atom(net, 2) : (table.get(atom(net)) ?? atom(net));
    // KiCad names open pads `unconnected-(REF-Pin)`: that is "no net".
    const name = (raw || atom(child(node, 'net_name'))).replace(/^\//, '');
    return name === '' || name.startsWith('unconnected-') ? null : name;
  };
};

const readPad = (
  pad: SExpr[],
  origin: Point,
  rotation: number,
  netOf: (node: SExpr[]) => string | null,
  inheritedZoneConnect: number | null,
): KicadPad => {
  const at = child(pad, 'at');
  // The pad angle stored in a board file is absolute (footprint rotation included).
  const angle = num(at, 3);
  const drillNode = child(pad, 'drill');
  const offset = drillNode ? child(drillNode, 'offset') : undefined;
  let [x, y] = transformPoint(xy(at), rotation, origin);
  if (offset) [x, y] = transformPoint(xy(offset), angle, [x, y]);
  const size = child(pad, 'size');
  const width = num(size, 1);
  const height = num(size, 2);
  const a = (angle * Math.PI) / 180;
  const round = atom(pad, 3) === 'circle';
  const w = round ? width : Math.abs(width * Math.cos(a)) + Math.abs(height * Math.sin(a));
  const h = round ? width : Math.abs(width * Math.sin(a)) + Math.abs(height * Math.cos(a));
  const drills = (drillNode ?? []).filter((v) => typeof v === 'string' && Number(v) > 0).map(Number);
  const zoneConnect = child(pad, 'zone_connect');
  return {
    number: atom(pad, 1),
    type: atom(pad, 2),
    x,
    y,
    width,
    height,
    // ponytail: custom pad primitives are ignored; the anchor size stands in for the copper.
    bbox: { minX: x - w / 2, minY: y - h / 2, maxX: x + w / 2, maxY: y + h / 2 },
    layers: layersOf(pad),
    net: netOf(pad),
    drill: drills.length > 0 ? Math.min(...drills) : 0,
    zoneConnect: zoneConnect ? num(zoneConnect) : inheritedZoneConnect,
  };
};

const isHidden = (node: SExpr[]): boolean => {
  const effects = child(node, 'effects') ?? [];
  return [node, effects].some((n) => n.includes('hide') || atom(child(n, 'hide')) === 'yes');
};

const readFootprint = (
  fp: SExpr[],
  netOf: (node: SExpr[]) => string | null,
): { footprint: KicadFootprint; edgePoints: Point[]; edgeCircles: KicadCircle[] } => {
  const at = child(fp, 'at');
  const origin = xy(at);
  const rotation = num(at, 3);
  const property = (name: string): SExpr[] | undefined =>
    lists(fp, 'property').find((p) => atom(p) === name) ??
    lists(fp, 'fp_text').find((p) => atom(p) === name.toLowerCase());
  const reference = property('Reference');
  const zoneConnect = child(fp, 'zone_connect');
  const courtyard: Point[] = [];
  const edgePoints: Point[] = [];
  const edgeCircles: KicadCircle[] = [];
  let hasSilk = false;
  for (const shape of lists(fp).filter((n) => SHAPES.test(atom(n, 0)))) {
    const layer = layersOf(shape)[0] ?? '';
    if (/\.SilkS$/.test(layer)) hasSilk = true;
    if (!/\.CrtYd$/.test(layer) && layer !== 'Edge.Cuts') continue;
    const points = shapePoints(shape).map((p) => transformPoint(p, rotation, origin));
    if (layer !== 'Edge.Cuts') courtyard.push(...points);
    else {
      edgePoints.push(...points);
      if (atom(shape, 0) === 'fp_circle') {
        const [x, y] = transformPoint(xy(child(shape, 'center')), rotation, origin);
        const [ex, ey] = transformPoint(xy(child(shape, 'end')), rotation, origin);
        edgeCircles.push({ x, y, r: Math.hypot(ex - x, ey - y) });
      }
    }
  }
  return {
    footprint: {
      ref: atom(reference, 2),
      value: atom(property('Value'), 2),
      lib: atom(fp).replace(/^[^:]*:/, ''),
      library: atom(fp).includes(':') ? atom(fp).split(':')[0]! : '',
      x: origin[0],
      y: origin[1],
      rotation,
      layer: atom(child(fp, 'layer')),
      attr: (child(fp, 'attr') ?? []).slice(1).filter((v): v is string => typeof v === 'string'),
      courtyard: bboxOf(courtyard),
      refVisible: reference !== undefined && !isHidden(reference),
      refLayer: reference ? (layersOf(reference)[0] ?? '') : '',
      hasSilk,
      models: lists(fp, 'model')
        .filter((model) => !isHidden(model))
        .map((model) =>
          atom(model)
            .replace(/^.*[\\/]/, '')
            .replace(/\.[^.]+$/, ''),
        ),
      pads: lists(fp, 'pad').map((pad) => readPad(pad, origin, rotation, netOf, zoneConnect ? num(zoneConnect) : null)),
    },
    edgePoints,
    edgeCircles,
  };
};

const arcLength = (start: Point, mid: Point, end: Point): number => {
  const [ax, ay] = start;
  const [bx, by] = mid;
  const [cx, cy] = end;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return Math.hypot(cx - ax, cy - ay);
  const sq = (x: number, y: number) => x * x + y * y;
  const ux = (sq(ax, ay) * (by - cy) + sq(bx, by) * (cy - ay) + sq(cx, cy) * (ay - by)) / d;
  const uy = (sq(ax, ay) * (cx - bx) + sq(bx, by) * (ax - cx) + sq(cx, cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  const angle = (p: Point) => Math.atan2(p[1] - uy, p[0] - ux);
  const turn = (to: Point) => (angle(to) - angle(start) + 4 * Math.PI) % (2 * Math.PI);
  return r * (turn(mid) <= turn(end) ? turn(end) : 2 * Math.PI - turn(end));
};

export const readKicadPcb = (text: string): KicadBoard => {
  const doc = parseDocument(text, 'kicad_pcb');
  const netOf = netReader(doc);
  const board: KicadBoard = {
    thickness: num(child(child(doc, 'general') ?? [], 'thickness')) || 1.6,
    footprints: [],
    segments: [],
    vias: [],
    zones: [],
    edge: null,
    edgeCircles: [],
  };
  const edgePoints: Point[] = [];
  for (const node of lists(doc)) {
    const head = atom(node, 0);
    if (head === 'footprint') {
      const read = readFootprint(node, netOf);
      board.footprints.push(read.footprint);
      edgePoints.push(...read.edgePoints);
      board.edgeCircles.push(...read.edgeCircles);
    } else if (head === 'segment' || head === 'arc') {
      const start = xy(child(node, 'start'));
      const end = xy(child(node, 'end'));
      board.segments.push({
        net: netOf(node),
        layer: atom(child(node, 'layer')),
        width: num(child(node, 'width')),
        length:
          head === 'arc'
            ? arcLength(start, xy(child(node, 'mid')), end)
            : Math.hypot(end[0] - start[0], end[1] - start[1]),
        start,
        end,
      });
    } else if (head === 'via') {
      const [x, y] = xy(child(node, 'at'));
      board.vias.push({ x, y, size: num(child(node, 'size')), drill: num(child(node, 'drill')), net: netOf(node) });
    } else if (head === 'zone') {
      const connect = child(node, 'connect_pads');
      const mode = atom(connect);
      board.zones.push({
        net: netOf(node),
        layers: layersOf(node),
        connect: mode === 'yes' ? 'solid' : mode === 'thru_hole_only' || mode === 'no' ? mode : 'thermal',
        clearance: num(connect ? child(connect, 'clearance') : undefined),
        polygons: lists(node, 'polygon').map((p) => lists(child(p, 'pts') ?? [], 'xy').map(xy)),
      });
    } else if (SHAPES.test(head) && layersOf(node)[0] === 'Edge.Cuts') {
      edgePoints.push(...shapePoints(node));
      if (head === 'gr_circle') {
        const [x, y] = xy(child(node, 'center'));
        const [ex, ey] = xy(child(node, 'end'));
        board.edgeCircles.push({ x, y, r: Math.hypot(ex - x, ey - y) });
      }
    }
  }
  board.edge = bboxOf(edgePoints);
  return board;
};

/** Placed symbols with their library pin types and absolute connection points. */
export const readKicadSch = (text: string): KicadSchematic => {
  const doc = parseDocument(text, 'kicad_sch');
  const library = new Map(
    lists(child(doc, 'lib_symbols') ?? [], 'symbol').map((symbol) => [
      atom(symbol),
      // Pins live in the `Name_<unit>_<style>` sub-symbols; unit 0 is shared by all units.
      lists(symbol, 'symbol').flatMap((sub) => {
        const unit = Number(/_(\d+)_\d+$/.exec(atom(sub))?.[1] ?? 0);
        return lists(sub, 'pin').map((pin) => ({ unit, pin }));
      }),
    ]),
  );
  const symbols = lists(doc, 'symbol').map((symbol): KicadSchSymbol => {
    const at = child(symbol, 'at');
    const [ox, oy] = xy(at);
    const mirror = atom(child(symbol, 'mirror'));
    const unit = num(child(symbol, 'unit')) || 1;
    const libId = atom(child(symbol, 'lib_name')) || atom(child(symbol, 'lib_id'));
    return {
      ref: atom(
        lists(symbol, 'property').find((p) => atom(p) === 'Reference'),
        2,
      ),
      libId,
      pins: (library.get(libId) ?? [])
        .filter((entry) => entry.unit === 0 || entry.unit === unit)
        .map(({ pin }) => {
          // Library y points up, sheet y points down: rotate and mirror in library space, then flip.
          let [x, y] = transformPoint(xy(child(pin, 'at')), -num(at, 3));
          if (mirror === 'x') y = -y;
          if (mirror === 'y') x = -x;
          return { number: atom(child(pin, 'number')), type: atom(pin), x: ox + x, y: oy - y };
        }),
    };
  });
  return {
    symbols,
    noConnects: lists(doc, 'no_connect').map((node) => xy(child(node, 'at'))),
    sheetFiles: lists(doc, 'sheet').flatMap((sheet) =>
      lists(sheet, 'property')
        .filter((p) => /^Sheet ?file$/i.test(atom(p)))
        .map((p) => atom(p, 2)),
    ),
  };
};
