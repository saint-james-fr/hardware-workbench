// EasyEDA Pro invoke recipe — create a rectangular PCB board outline on layer 11.
//
// WHY THIS RECIPE EXISTS (Clocker E2, 2026-12-19):
// VLab `prepare_board_outline` fails with `Cannot read properties of undefined (reading
// 'primitiveId')` because it creates the outline with `pcb_PrimitiveLine.create`, while EasyEDA
// requires `pcb_PrimitivePolyline` on layer 11. This recipe uses the official CLI APIs:
//
//   polygon = pcb_MathPolygon.createPolygon(['R', x, y, width, height, 0, 0])
//   pcb_PrimitivePolyline.create('', 11, polygon, lineWidth, false)
//
// COORDINATES: native PCB units are **mil** (2.54 mm = 100 mil → divide mm by 0.0254, i.e.
// multiply by 39.37). VLab often labels raw values as "mm" — convert before mixing tools.
// Y-SIGN TRAP: polygon-created outlines and components created with positive Y can land on
// opposite sides of the canvas/3D scene. `ySign: -1` flips the outline around Y=0 so it matches
// positive-Y components; align components to the outline (or use the matching flipped outline),
// then verify in the 2D/3D view.
//
// Optional inputs (via `api.args` or `globalThis.HWB_EASYEDA_ARGS`):
//   { outline: { x?, y?, width?, height?, units?: 'mm'|'mil', ySign?: 1|-1, lineWidthMil? } }
//   (a flat object is also accepted)
//
// Output: JSON on stdout with the native-mil outline plan and created primitive.

export const MIL_PER_MM = 39.37;
export const BOARD_OUTLINE_LAYER = 11;
export const DEFAULT_LINE_WIDTH_MIL = 10;
export const DEFAULT_OUTLINE_MM = { x: 0, y: 0, width: 100, height: 60 };

export function resolveEda(api) {
  if (api && typeof api === 'object' && api.eda) return api.eda;
  if (api && typeof api === 'object' && Object.keys(api).length > 0) return api;
  return globalThis.eda;
}

export function readRecipeArgs(api) {
  if (api && typeof api === 'object' && api.args && typeof api.args === 'object') return api.args;
  const globalArgs = globalThis.HWB_EASYEDA_ARGS;
  return globalArgs && typeof globalArgs === 'object' ? globalArgs : {};
}

function round(value, decimals = 4) {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function mmToMil(mm, decimals = 2) {
  const value = Number(mm);
  if (!Number.isFinite(value)) throw new Error(`mmToMil: invalid number ${mm}`);
  return round(value * MIL_PER_MM, decimals);
}

export function milToMm(mil, decimals = 4) {
  const value = Number(mil);
  if (!Number.isFinite(value)) throw new Error(`milToMm: invalid number ${mil}`);
  return round(value / MIL_PER_MM, decimals);
}

export function normalizeYSign(ySign = 1) {
  if (ySign === 1 || ySign === '1' || ySign === true) return 1;
  if (ySign === -1 || ySign === '-1') return -1;
  throw new Error(`unsupported ySign ${ySign}; expected 1 or -1`);
}

export function flipY(value) {
  return -Number(value);
}

// Mirror a rectangle about Y=0: [y, y+height] becomes [-(y+height), -y], preserving width/height.
export function flipRectY(rect) {
  const y = Number(rect.y);
  const height = Number(rect.height);
  if (!Number.isFinite(y) || !Number.isFinite(height)) throw new Error('flipRectY: invalid rect');
  return { ...rect, y: -(y + height) };
}

export function convertRectToMil(rect = {}, units = 'mm') {
  const width = Number(rect.width);
  const height = Number(rect.height);
  if (!(width > 0) || !(height > 0)) throw new Error('outline width and height must be > 0');
  const factor = units === 'mil' ? 1 : units === 'mm' ? MIL_PER_MM : null;
  if (factor == null) throw new Error(`unsupported outline units: ${units}`);
  return {
    x: Number(rect.x ?? 0) * factor,
    y: Number(rect.y ?? 0) * factor,
    width: width * factor,
    height: height * factor,
  };
}

export function buildOutlinePlan(input = {}) {
  const units = input.units ?? 'mm';
  const ySign = normalizeYSign(input.ySign ?? 1);
  const layer = input.layer ?? BOARD_OUTLINE_LAYER;
  if (layer !== BOARD_OUTLINE_LAYER) {
    throw new Error(`board outline must be created on layer ${BOARD_OUTLINE_LAYER}, got ${layer}`);
  }
  const lineWidthMil = Number(input.lineWidthMil ?? input.lineWidth ?? DEFAULT_LINE_WIDTH_MIL);
  if (!(lineWidthMil > 0)) throw new Error('outline lineWidthMil must be > 0');

  const rawRect = convertRectToMil(input, units);
  const alignedRect = ySign === -1 ? flipRectY(rawRect) : rawRect;
  const rect = {
    x: round(alignedRect.x, 4),
    y: round(alignedRect.y, 4),
    width: round(alignedRect.width, 4),
    height: round(alignedRect.height, 4),
  };
  const polygonSource = ['R', rect.x, rect.y, rect.width, rect.height, 0, 0];
  const centerMil = {
    x: round(rect.x + rect.width / 2, 4),
    y: round(rect.y + rect.height / 2, 4),
  };

  return {
    units,
    ySign,
    layer,
    lineWidthMil,
    rect,
    boundsMil: {
      minX: rect.x,
      minY: rect.y,
      maxX: round(rect.x + rect.width, 4),
      maxY: round(rect.y + rect.height, 4),
    },
    centerMil,
    centerMm: { x: milToMm(centerMil.x), y: milToMm(centerMil.y) },
    polygonSource,
    createPolygonArgs: [polygonSource],
  };
}

export function buildPolylineCreateArgs(plan, polygon) {
  if (!plan || plan.layer !== BOARD_OUTLINE_LAYER) {
    throw new Error(`board outline polyline must use layer ${BOARD_OUTLINE_LAYER}`);
  }
  return ['', plan.layer, polygon, plan.lineWidthMil, false];
}

export default async function run(api) {
  const eda = resolveEda(api);
  const mathPolygon = eda?.pcb_MathPolygon;
  const polyline = eda?.pcb_PrimitivePolyline;
  if (
    !mathPolygon ||
    typeof mathPolygon.createPolygon !== 'function' ||
    !polyline ||
    typeof polyline.create !== 'function'
  ) {
    const result = {
      ok: false,
      error: 'missing_eda_api',
      required: ['pcb_MathPolygon.createPolygon', 'pcb_PrimitivePolyline.create'],
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const args = readRecipeArgs(api);
  const input = { ...DEFAULT_OUTLINE_MM, ...(args.outline ?? args) };

  let plan;
  try {
    plan = buildOutlinePlan(input);
  } catch (error) {
    const result = {
      ok: false,
      error: 'invalid_outline_input',
      message: error instanceof Error ? error.message : String(error),
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const polygon = await mathPolygon.createPolygon(...plan.createPolygonArgs);
  if (!polygon) {
    const result = { ok: false, error: 'createPolygon_returned_empty', plan };
    console.log(JSON.stringify(result));
    return result;
  }
  const created = await polyline.create(...buildPolylineCreateArgs(plan, polygon));
  const result = {
    ok: true,
    plan,
    created,
    warning:
      'Outline is in native mil on layer 11. Verify the 2D/3D canvas shows components inside it; pass ySign:-1 to flip the outline if components use positive Y.',
  };
  console.log(JSON.stringify(result));
  return result;
}
