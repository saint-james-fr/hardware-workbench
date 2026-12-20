// EasyEDA Pro invoke recipe — open the PCB 3D preview, frame the board center, capture a PNG.
//
// WHY THIS RECIPE EXISTS (Clocker E2, 2026-12-19):
// Official CLI 3D preview works for real visual verification/screenshots even when VLab placement
// summaries disagree with the canvas:
//   dmt_EditorControl.openPcb3DPreview()
//   pcb_3DPreview.getEngineInfo() / getCamera() / setCamera(...)
//   getCurrentRenderedAreaImage(tabId) → Blob → FileReader dataURL
// A preview opened right after an outline edit may need a project reload, and the default camera
// may not frame a flipped/moved outline — this recipe computes an explicit camera distance from
// the board bounds and centers the camera on the board center.
//
// Optional inputs (via `api.args` or `globalThis.HWB_EASYEDA_ARGS`):
//   {
//     boardBounds?: { minX, minY, maxX, maxY } | { x, y, width, height },   // native mil
//     outline?: { x?, y?, width?, height?, units?: 'mm'|'mil', ySign?: 1|-1 },
//     aspect?: number, fovDeg?: number, margin?: number, waitMs?: number,
//     tabId?: string | number, includeDataUrl?: boolean
//   }
//
// Output: JSON on stdout with camera framing + engine info + rendered image dataURL.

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

export function milToMm(mil, decimals = 4) {
  const value = Number(mil);
  if (!Number.isFinite(value)) throw new Error(`milToMm: invalid number ${mil}`);
  return round(value / MIL_PER_MM, decimals);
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

export function boundsFromOutline(outline = {}) {
  const units = outline.units ?? 'mm';
  const factor = units === 'mil' ? 1 : units === 'mm' ? MIL_PER_MM : null;
  if (factor == null) throw new Error(`unsupported outline units: ${units}`);
  const width = Number(outline.width);
  const height = Number(outline.height);
  if (!(width > 0) || !(height > 0)) throw new Error('outline width and height must be > 0');
  const x = Number(outline.x ?? 0) * factor;
  const y = Number(outline.y ?? 0) * factor;
  const widthMil = width * factor;
  const heightMil = height * factor;
  const ySign = outline.ySign === -1 || outline.ySign === '-1' ? -1 : 1;
  return normalizeBounds({
    minX: x,
    minY: ySign === -1 ? -(y + heightMil) : y,
    maxX: x + widthMil,
    maxY: ySign === -1 ? -y : y + heightMil,
  });
}

// Compute a top-down camera position that frames the board center. Distance is derived from the
// vertical and horizontal fields of view so the whole board fits with a margin.
export function computeCameraFraming({ bounds, aspect = 16 / 9, fovDeg = 45, margin = 1.2 } = {}) {
  const b = normalizeBounds(bounds);
  const aspectValue = Number(aspect);
  const fovValue = Number(fovDeg);
  const marginValue = Number(margin);
  if (!(aspectValue > 0) || !Number.isFinite(aspectValue)) {
    throw new Error('camera aspect must be > 0');
  }
  if (!(fovValue > 0 && fovValue < 180) || !Number.isFinite(fovValue)) {
    throw new Error('camera fovDeg must be between 0 and 180');
  }
  if (!(marginValue > 0) || !Number.isFinite(marginValue)) {
    throw new Error('camera margin must be > 0');
  }

  const width = b.maxX - b.minX;
  const height = b.maxY - b.minY;
  const center = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const tanHalfFov = Math.tan((fovValue * Math.PI) / 180 / 2);
  const fitHeight = height / 2 / tanHalfFov;
  const fitWidth = width / 2 / (tanHalfFov * aspectValue);
  const distance = Math.max(fitHeight, fitWidth) * marginValue;
  const z = round(distance, 4);

  return {
    fovDeg: fovValue,
    aspect: aspectValue,
    margin: marginValue,
    boardSizeMil: { width: round(width, 4), height: round(height, 4) },
    boardCenterMil: { x: round(center.x, 4), y: round(center.y, 4) },
    boardCenterMm: { x: milToMm(center.x), y: milToMm(center.y) },
    distance: z,
    target: { x: round(center.x, 4), y: round(center.y, 4), z: 0 },
    position: { x: round(center.x, 4), y: round(center.y, 4), z },
  };
}

export function buildCameraRequest(framing) {
  if (!framing || !framing.position || !framing.target) {
    throw new Error('framing with position and target is required');
  }
  return {
    position: { ...framing.position },
    target: { ...framing.target },
  };
}

export function isRenderedImageDataUrl(value) {
  return typeof value === 'string' && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(value);
}

export function dataUrlByteLength(dataUrl) {
  if (!isRenderedImageDataUrl(dataUrl)) return 0;
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  const base64 = dataUrl.slice(comma + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function blobToDataUrl(blob) {
  if (typeof blob === 'string') return blob;
  if (blob && typeof blob.dataUrl === 'string') return blob.dataUrl;
  if (typeof FileReader === 'undefined') throw new Error('FileReader unavailable for Blob conversion');
  return await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

export default async function run(api) {
  const eda = resolveEda(api);
  const control = eda?.dmt_EditorControl;
  const preview = eda?.pcb_3DPreview;
  const imageFn = preview?.getCurrentRenderedAreaImage ?? control?.getCurrentRenderedAreaImage ?? null;
  if (!control || typeof control.openPcb3DPreview !== 'function' || typeof imageFn !== 'function') {
    const result = {
      ok: false,
      error: 'missing_eda_api',
      required: ['dmt_EditorControl.openPcb3DPreview', 'getCurrentRenderedAreaImage'],
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const args = readRecipeArgs(api);
  let bounds;
  try {
    if (args.boardBounds) {
      bounds = normalizeBounds(args.boardBounds);
    } else if (args.outline) {
      bounds = boundsFromOutline(args.outline);
    } else if (eda.pcb_PrimitivePolyline?.getAll) {
      const polylines = (await eda.pcb_PrimitivePolyline.getAll()) ?? [];
      const outline = (Array.isArray(polylines) ? polylines : []).find(
        (item) => Number(item?.layer ?? item?.layerId) === 11,
      );
      if (outline) {
        const points = outline.points ?? outline.polygon ?? outline.polylinePoints ?? outline;
        bounds = normalizeBounds(boundsFromPoints(points));
      }
    }
    if (!bounds) bounds = boundsFromOutline({ x: 0, y: 0, width: 100, height: 60, units: 'mm' });
  } catch (error) {
    const result = {
      ok: false,
      error: 'invalid_board_bounds',
      message: error instanceof Error ? error.message : String(error),
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const framing = computeCameraFraming({
    bounds,
    aspect: args.aspect,
    fovDeg: args.fovDeg,
    margin: args.margin,
  });
  const cameraRequest = buildCameraRequest(framing);

  const opened = await control.openPcb3DPreview();
  const waitMs = Number.isFinite(Number(args.waitMs)) ? Number(args.waitMs) : 800;
  await sleep(Math.max(0, waitMs));

  let engineInfo = null;
  try {
    engineInfo = (await preview?.getEngineInfo?.()) ?? null;
  } catch {
    engineInfo = null;
  }

  let cameraSet = false;
  if (typeof preview?.setCamera === 'function') {
    await preview.setCamera(cameraRequest);
    cameraSet = true;
  }

  let camera = null;
  try {
    camera = (await preview?.getCamera?.()) ?? null;
  } catch {
    camera = null;
  }

  const tabId =
    args.tabId ??
    control.getActiveTabId?.() ??
    control.getCurrentTabId?.() ??
    preview?.getCurrentTabId?.() ??
    opened?.tabId ??
    opened?.id;
  const rendered = await imageFn.call(preview ?? control, tabId);
  const dataUrl = await blobToDataUrl(rendered);
  const imageValid = isRenderedImageDataUrl(dataUrl);
  const includeDataUrl = args.includeDataUrl !== false;

  const result = {
    ok: imageValid,
    framing,
    cameraRequest,
    cameraSet,
    camera,
    engineInfo,
    bounds,
    image: {
      valid: imageValid,
      dataUrlLength: dataUrl.length,
      byteLength: dataUrlByteLength(dataUrl),
      ...(includeDataUrl ? { dataUrl } : {}),
    },
    note: 'If the preview is stale after an outline edit, reload the project and rerun; a 0-length or non-dataURL image means capture failed.',
  };
  console.log(JSON.stringify(result));
  return result;
}
