// EasyEDA Pro invoke recipe — scripted component placement/alignment on the PCB.
//
// WHY THIS RECIPE EXISTS (Clocker E2, 2026-12-19):
// VLab `prepare_pcb_layout` can hang and leave a stuck mutation lock. Scripted placement via the
// official CLI (`pcb_PrimitiveComponent.modify`) is reliable, but two traps remain:
//   1. Native PCB coordinates are **mil** (2.54 mm = 100 mil); VLab often reports raw values as mm.
//   2. Polygon-created board outlines and positive-Y components can sit on opposite sides of the
//      actual canvas/3D scene, and VLab placement reports can report the opposite sign — e.g.
//      "60/60 placed" while the 3D view shows parts off-board. Never trust the placement report as
//      the source of truth: re-read actual component primitives and verify they are inside the
//      board bounds, then inspect the 3D render.
//
// Optional inputs (via `api.args` or `globalThis.HWB_EASYEDA_ARGS`):
//   {
//     placements: [{ ref, x, y, rotation?: number, units?: 'mm'|'mil', ySign?: 1|-1 }],
//     boardBounds?: { minX, minY, maxX, maxY } | { x, y, width, height },
//     toleranceMil?: number,
//     capture3d?: boolean
//   }
//
// Output: JSON on stdout with applied patches, canvas containment verification, bridge-vs-canvas
// comparison, and optional 3D render evidence.

export const MIL_PER_MM = 39.37;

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

export function applyYSign(y, ySign = 1) {
  const value = Number(y);
  if (!Number.isFinite(value)) throw new Error(`applyYSign: invalid y ${y}`);
  return round(value * normalizeYSign(ySign), 4);
}

// Build the native-mil patch passed to `pcb_PrimitiveComponent.modify`.
// `ySign: -1` mirrors the target Y so placements match a flipped polygon outline.
export function buildComponentModifyArgs({ ref, x, y, rotation = 0, units = 'mm', ySign = 1 } = {}) {
  if (typeof ref !== 'string' || !ref.trim()) throw new Error('placement ref is required');
  const xValue = Number(x);
  const yValue = Number(y);
  const rotationValue = Number(rotation);
  if (!Number.isFinite(xValue) || !Number.isFinite(yValue)) {
    throw new Error(`placement for ${ref} needs finite x and y`);
  }
  if (!Number.isFinite(rotationValue)) throw new Error(`placement for ${ref} has invalid rotation`);
  const factor = units === 'mil' ? 1 : units === 'mm' ? MIL_PER_MM : null;
  if (factor == null) throw new Error(`unsupported placement units: ${units}`);
  const sign = normalizeYSign(ySign);
  const xMil = round(xValue * factor, 2);
  const yMil = round(yValue * factor * sign, 2);
  return {
    ref: ref.trim(),
    units,
    ySign: sign,
    xMil,
    yMil,
    rotation: rotationValue,
    patch: { x: xMil, y: yMil, rotation: rotationValue },
  };
}

export function normalizeBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') throw new Error('boardBounds required');
  if (['minX', 'minY', 'maxX', 'maxY'].every((key) => key in bounds)) {
    const result = {
      minX: Number(bounds.minX),
      minY: Number(bounds.minY),
      maxX: Number(bounds.maxX),
      maxY: Number(bounds.maxY),
    };
    if (!Object.values(result).every(Number.isFinite)) throw new Error('boardBounds must be finite');
    if (!(result.maxX > result.minX) || !(result.maxY > result.minY)) {
      throw new Error('boardBounds must have maxX > minX and maxY > minY');
    }
    return result;
  }
  if (['x', 'y', 'width', 'height'].every((key) => key in bounds)) {
    const x = Number(bounds.x);
    const y = Number(bounds.y);
    const width = Number(bounds.width);
    const height = Number(bounds.height);
    if (![x, y, width, height].every(Number.isFinite)) throw new Error('boardBounds must be finite');
    return normalizeBounds({ minX: x, minY: y, maxX: x + width, maxY: y + height });
  }
  if (['left', 'bottom', 'right', 'top'].every((key) => key in bounds)) {
    return normalizeBounds({
      minX: bounds.left,
      minY: bounds.bottom,
      maxX: bounds.right,
      maxY: bounds.top,
    });
  }
  throw new Error('unsupported boardBounds shape');
}

export function boundsFromPoints(points) {
  if (!Array.isArray(points) || points.length === 0) throw new Error('points required');
  const coords = [];
  if (typeof points[0] === 'number') {
    for (let index = 0; index + 1 < points.length; index += 2) {
      coords.push({ x: Number(points[index]), y: Number(points[index + 1]) });
    }
  } else {
    for (const point of points) {
      if (Array.isArray(point)) coords.push({ x: Number(point[0]), y: Number(point[1]) });
      else if (point && typeof point === 'object') coords.push({ x: Number(point.x), y: Number(point.y) });
    }
  }
  if (coords.length === 0 || coords.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    throw new Error('invalid outline points');
  }
  return {
    minX: Math.min(...coords.map((point) => point.x)),
    minY: Math.min(...coords.map((point) => point.y)),
    maxX: Math.max(...coords.map((point) => point.x)),
    maxY: Math.max(...coords.map((point) => point.y)),
  };
}

function normalizeRef(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase();
}

export function extractComponentPositions(records) {
  const list = Array.isArray(records) ? records : (records?.components ?? records?.items ?? []);
  const positioned = [];
  const unpositioned = [];
  for (const record of list) {
    if (!record || typeof record !== 'object') continue;
    const component = record.component && typeof record.component === 'object' ? record.component : {};
    const ref = normalizeRef(record.designator ?? record.ref ?? record.name ?? component.designator ?? component.ref);
    if (!ref) continue;
    const x = record.x ?? record.posX ?? record.position?.x ?? component.x ?? component.posX ?? component.position?.x;
    const y = record.y ?? record.posY ?? record.position?.y ?? component.y ?? component.posY ?? component.position?.y;
    if (Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && x !== null && y !== null) {
      positioned.push({ ref, x: Number(x), y: Number(y) });
    } else {
      unpositioned.push(ref);
    }
  }
  positioned.sort((a, b) => a.ref.localeCompare(b.ref));
  unpositioned.sort();
  return { positioned, unpositioned, total: positioned.length + unpositioned.length };
}

// Check actual primitive coordinates against the board outline bounds — this is the canvas truth.
export function verifyBoardPlacement({ components, boardBounds, toleranceMil = 0.5 } = {}) {
  const bounds = normalizeBounds(boardBounds);
  const tolerance = Math.max(0, Number(toleranceMil) || 0);
  const { positioned, unpositioned, total } = extractComponentPositions(components);
  const outside = [];
  const inside = [];
  for (const component of positioned) {
    const isInside =
      component.x >= bounds.minX - tolerance &&
      component.x <= bounds.maxX + tolerance &&
      component.y >= bounds.minY - tolerance &&
      component.y <= bounds.maxY + tolerance;
    if (isInside) inside.push(component);
    else outside.push(component);
  }
  return {
    ok: total > 0 && outside.length === 0 && unpositioned.length === 0,
    total,
    insideCount: inside.length,
    outside,
    unpositioned,
    components: positioned,
    boardBounds: bounds,
    toleranceMil: tolerance,
  };
}

function countsFromBridgeReport(bridge) {
  if (!bridge || typeof bridge !== 'object') return null;
  const read = (...keys) => {
    for (const key of keys) {
      const value = Number(bridge[key]);
      if (bridge[key] !== undefined && bridge[key] !== null && Number.isFinite(value)) return value;
    }
    return null;
  };
  let placed = read('placed', 'placedCount', 'componentsPlaced', 'components_placed');
  let unplaced = read('unplaced', 'unplacedCount', 'componentsUnplaced', 'components_unplaced');
  const total = read('total', 'componentCount', 'component_count');
  if (placed === null && total !== null && unplaced !== null) placed = total - unplaced;
  if (unplaced === null && total !== null && placed !== null) unplaced = total - placed;
  if (placed === null && unplaced === null) return null;
  if (placed === null) placed = 0;
  if (unplaced === null) unplaced = 0;
  return { placed, unplaced };
}

// The canvas check wins; bridge placement summaries are informational and can report the
// opposite sign/units. Flag when they contradict the actual canvas containment result.
export function comparePlacementSources({ canvas, bridge } = {}) {
  const canvasOk = canvas?.ok === true;
  const counts = countsFromBridgeReport(bridge);
  const bridgeClaimsAllPlaced = Boolean(counts && counts.unplaced === 0 && counts.placed > 0);
  const bridgeClaimsNonePlaced = Boolean(counts && counts.placed === 0);
  const bridgeDisagrees = (canvasOk && bridgeClaimsNonePlaced) || (!canvasOk && bridgeClaimsAllPlaced);
  return {
    ok: canvasOk,
    canvasOk,
    verifiedBy: 'canvas',
    bridgeCounts: counts,
    bridgeClaimsAllPlaced,
    bridgeClaimsNonePlaced,
    bridgeDisagrees,
  };
}

export default async function run(api) {
  const eda = resolveEda(api);
  const componentApi = eda?.pcb_PrimitiveComponent;
  if (!componentApi || typeof componentApi.getAll !== 'function' || typeof componentApi.modify !== 'function') {
    const result = {
      ok: false,
      error: 'missing_eda_api',
      required: ['pcb_PrimitiveComponent.getAll', 'pcb_PrimitiveComponent.modify'],
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const args = readRecipeArgs(api);
  const placements = Array.isArray(args.placements) ? args.placements : [];
  const plans = [];
  try {
    for (const placement of placements) plans.push(buildComponentModifyArgs(placement));
  } catch (error) {
    const result = {
      ok: false,
      error: 'invalid_placement_input',
      message: error instanceof Error ? error.message : String(error),
    };
    console.log(JSON.stringify(result));
    return result;
  }

  let boardBounds;
  try {
    let boundsSource = args.boardBounds ?? args.boardOutline;
    if (!boundsSource && eda.pcb_PrimitivePolyline?.getAll) {
      const polylines = (await eda.pcb_PrimitivePolyline.getAll()) ?? [];
      const outline = (Array.isArray(polylines) ? polylines : []).find(
        (item) => Number(item?.layer ?? item?.layerId) === 11,
      );
      if (outline) {
        const points = outline.points ?? outline.polygon ?? outline.polylinePoints ?? outline;
        boundsSource = boundsFromPoints(points);
      }
    }
    boardBounds = normalizeBounds(boundsSource);
  } catch (error) {
    const result = {
      ok: false,
      error: 'missing_or_invalid_board_bounds',
      message: error instanceof Error ? error.message : String(error),
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const applied = [];
  for (const plan of plans) {
    await componentApi.modify(plan.ref, plan.patch);
    applied.push({ ref: plan.ref, patch: plan.patch, ySign: plan.ySign });
  }

  const componentsAfter = (await componentApi.getAll()) ?? [];
  const canvas = verifyBoardPlacement({
    components: componentsAfter,
    boardBounds,
    toleranceMil: args.toleranceMil,
  });

  let bridgeReport = args.bridgeReport ?? null;
  if (!bridgeReport) {
    bridgeReport =
      (await eda.pcb_Document?.getPlacementSummary?.()) ?? (await eda.dmt_Pcb?.getPlacementSummary?.()) ?? null;
  }
  const bridgeComparison = comparePlacementSources({ canvas, bridge: bridgeReport });

  let rendered3d = { rendered: false, reason: '3d_capture_unavailable' };
  if (
    args.capture3d !== false &&
    eda.dmt_EditorControl?.openPcb3DPreview &&
    eda.pcb_3DPreview?.getCurrentRenderedAreaImage
  ) {
    try {
      await eda.dmt_EditorControl.openPcb3DPreview();
      const tabId =
        args.tabId ??
        eda.dmt_EditorControl.getActiveTabId?.() ??
        eda.dmt_EditorControl.getCurrentTabId?.() ??
        eda.pcb_3DPreview.getCurrentTabId?.();
      const blob = await eda.pcb_3DPreview.getCurrentRenderedAreaImage(tabId);
      rendered3d = { rendered: Boolean(blob), size: blob?.size ?? null };
    } catch (error) {
      rendered3d = {
        rendered: false,
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  const result = {
    ok: canvas.ok,
    applied,
    canvas,
    bridgeComparison,
    visual3d: rendered3d,
    note: 'Canvas primitive containment (not the bridge placement summary) decides ok; inspect the 3D render for true visual confirmation.',
  };
  console.log(JSON.stringify(result));
  return result;
}
