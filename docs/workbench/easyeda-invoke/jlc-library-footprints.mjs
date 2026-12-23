// EasyEDA Pro invoke recipe — evidence for pin names and CPL rotation offsets of the ordered parts.
//
// WHY THIS RECIPE EXISTS (Clocker v2.4A review, 2026-12-23):
// JLCPCB places a part with the 0° orientation and origin of its own EasyEDA/LCSC library
// footprint. Offsets copied from community tables were wrong by 90° for a gull-wing SMD-6
// optocoupler, and pad-1 origins shifted every one of them. This recipe reads the library
// footprint (pad centres) and symbol (pin names) of the exact LCSC part, so the offset is
// calculated instead of guessed.
//
// Inputs (`api.args` or `globalThis.HWB_EASYEDA_ARGS`):
//   { lcsc: ['C78589', ...],
//     board?: { C78589: { '1': [x, y], ... } } }   // KiCad footprint-relative pad centres, mm, Y UP
// Output per part: { lcsc, name, pads (mm, Y up), pins ({number: name}), rotation? }.
// `rotation.offset_deg` goes to `rotation_confirmed` in spec/fab-constraints/<variant>.yaml.

const MM_PER_MIL = 0.0254;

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

function records(source) {
  return String(source)
    .split('\n')
    .map((line) => line.split('||'))
    .filter((parts) => parts.length > 1)
    .flatMap(([head, body]) => {
      try {
        return [[JSON.parse(head), JSON.parse(body.replace(/[|\r]+$/, ''))]];
      } catch {
        return [];
      }
    });
}

/** Pad centres of an EasyEDA Pro footprint document, in mm with Y up. */
export function parsePads(source) {
  const pads = {};
  for (const [head, body] of records(source)) {
    if (head.type === 'PAD') pads[String(body.num)] = [body.centerX * MM_PER_MIL, body.centerY * MM_PER_MIL];
  }
  return pads;
}

/** Pin number → pin name of an EasyEDA Pro symbol document. */
export function parsePins(source) {
  const attrs = new Map();
  for (const [head, body] of records(source)) {
    if (head.type !== 'ATTR' || !body.parentId) continue;
    attrs.set(body.parentId, { ...attrs.get(body.parentId), [body.key]: body.value });
  }
  const pins = {};
  for (const attr of attrs.values()) {
    if (attr['Pin Number'] !== undefined) pins[String(attr['Pin Number'])] = String(attr['Pin Name'] ?? '');
  }
  return pins;
}

function centred(pads) {
  const xs = Object.values(pads).map((pad) => pad[0]);
  const ys = Object.values(pads).map((pad) => pad[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const moved = Object.fromEntries(Object.entries(pads).map(([num, [x, y]]) => [num, [x - cx, y - cy]]));
  return { pads: moved, centre: [cx, cy] };
}

/**
 * Rotation that lays the library pads on the board pads, number by number.
 * CPL rotation = KiCad rotation + offset_deg. `ambiguous` means that the pads do not decide it.
 */
export function rotationOffset(libraryPads, boardPads) {
  const missing = Object.keys(boardPads).filter((num) => !(num in libraryPads));
  if (missing.length > 0 || Object.keys(boardPads).length < 2) {
    return { ok: false, error: 'pad_numbers_differ', missing };
  }
  const library = centred(libraryPads).pads;
  const { pads: board, centre } = centred(boardPads);
  const fits = [0, 90, 180, 270]
    .map((deg) => {
      const [cos, sin] = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] }[deg];
      const errors = Object.entries(board).map(([num, [x, y]]) => {
        const [lx, ly] = library[num];
        return Math.hypot(x - (cos * lx - sin * ly), y - (sin * lx + cos * ly));
      });
      return { deg, error: Math.max(...errors) };
    })
    .sort((a, b) => a.error - b.error);
  return {
    ok: fits[0].error < 0.5 && Math.hypot(...centre) < 0.05,
    offset_deg: fits[0].deg,
    error_mm: Number(fits[0].error.toFixed(3)),
    ambiguous: fits[1].error - fits[0].error < 0.5,
    board_origin_mm: centre.map((value) => Number(value.toFixed(3))), // not [0, 0] = origin is not the centroid
  };
}

export default async function run(api) {
  const eda = resolveEda(api);
  const { lcsc = [], board = {} } = readRecipeArgs(api);
  if (!eda?.lib_Device?.getByLcscIds || !eda.lib_Footprint?.getDocumentSource) {
    const result = { ok: false, error: 'missing_eda_api' };
    console.log(JSON.stringify(result));
    return result;
  }
  const parts = [];
  for (const device of await eda.lib_Device.getByLcscIds(lcsc)) {
    const id = device.otherProperty?.['Supplier Part'];
    const { footprint, symbol } = device;
    const pads = parsePads(await eda.lib_Footprint.getDocumentSource(footprint.uuid, footprint.libraryUuid));
    const pins = parsePins(await eda.lib_Symbol.getDocumentSource(symbol.uuid, symbol.libraryUuid));
    parts.push({ lcsc: id, name: device.name, pads, pins, ...(board[id] ? { rotation: rotationOffset(pads, board[id]) } : {}) });
  }
  const missing = lcsc.filter((id) => !parts.some((part) => part.lcsc === id));
  const result = { ok: missing.length === 0 && parts.every((part) => part.rotation?.ok !== false), parts, missing };
  console.log(JSON.stringify(result));
  return result;
}
