// EasyEDA Pro invoke recipe — force a whole-schematic → PCB sync and verify parity.
//
// WHY THIS RECIPE EXISTS (Clocker E2, 2026-12-19):
// The VLab MCP bridge's schematic→PCB sync/compare is scoped to the active schematic page, and
// `pcb_Document.importChanges()` without `force` returns true when the confirmation flow starts,
// which the bridge can misreport as "applied". Use this official CLI recipe instead:
//
//   node scripts/easyeda-cli.mjs invoke --session <id> \
//     --code-file docs/workbench/easyeda-invoke/sync-schematic-to-pcb.mjs
//
// Optional inputs (via `api.args` or `globalThis.HWB_EASYEDA_ARGS`):
//   { schematicUuid?: string, waitMs?: number }
//
// Output: JSON on stdout with whole-schematic vs PCB component-ref and net-name parity. Treat
// this parity result, not an active-page bridge summary, as the sync truth; then inspect the
// real PCB canvas / 3D preview.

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

// Always force the import: `force=true` is what makes multipage/headless sync apply every sheet
// instead of relying on the active-page confirmation flow.
export function buildImportChangesArgs(schematicUuid) {
  if (typeof schematicUuid !== 'string' || !schematicUuid.trim()) {
    throw new Error('schematicUuid is required for forced importChanges');
  }
  return [schematicUuid.trim(), true];
}

export function normalizeRef(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase();
}

export function extractDesignators(records) {
  const list = Array.isArray(records) ? records : (records?.components ?? records?.items ?? []);
  const refs = new Set();
  for (const record of list) {
    if (typeof record === 'string') {
      const ref = normalizeRef(record);
      if (ref) refs.add(ref);
      continue;
    }
    const value =
      record?.designator ??
      record?.ref ??
      record?.refDes ??
      record?.component?.designator ??
      record?.component?.ref ??
      record?.name;
    const ref = normalizeRef(value);
    if (ref) refs.add(ref);
  }
  return [...refs].sort();
}

export function extractNetNames(records) {
  const list = Array.isArray(records) ? records : (records?.nets ?? records?.items ?? records?.netlist ?? []);
  const names = new Set();
  for (const record of list) {
    const name =
      typeof record === 'string' ? record : (record?.name ?? record?.net ?? record?.netName ?? record?.net_name);
    if (typeof name === 'string' && name.trim()) names.add(name.trim());
  }
  return [...names].sort();
}

// Merge per-sheet snapshots into one whole-schematic snapshot. The active-page bridge view is
// intentionally NOT a valid input here: pass every sheet from the schematic document.
export function mergePageSnapshots(pages) {
  const refs = new Set();
  const nets = new Set();
  for (const page of Array.isArray(pages) ? pages : [pages]) {
    if (!page) continue;
    const componentSource = page.components ?? page.refs ?? page;
    const netSource = page.nets ?? page.netlist ?? [];
    for (const ref of extractDesignators(componentSource)) refs.add(ref);
    for (const net of extractNetNames(netSource)) nets.add(net);
  }
  return { refs: [...refs].sort(), nets: [...nets].sort() };
}

export function summarizeSyncParity({ schematicRefs = [], pcbRefs = [], schematicNets = [], pcbNets = [] } = {}) {
  const schRefs = new Set(schematicRefs.map(normalizeRef).filter(Boolean));
  const pcbRefSet = new Set(pcbRefs.map(normalizeRef).filter(Boolean));
  const schNetSet = new Set(schematicNets.map((net) => String(net).trim()).filter(Boolean));
  const pcbNetSet = new Set(pcbNets.map((net) => String(net).trim()).filter(Boolean));

  const missingRefs = [...schRefs].filter((ref) => !pcbRefSet.has(ref)).sort();
  const extraRefs = [...pcbRefSet].filter((ref) => !schRefs.has(ref)).sort();
  const missingNets = [...schNetSet].filter((net) => !pcbNetSet.has(net)).sort();
  const extraNets = [...pcbNetSet].filter((net) => !schNetSet.has(net)).sort();

  const refsOk = missingRefs.length === 0 && extraRefs.length === 0;
  const netsOk = missingNets.length === 0 && extraNets.length === 0;
  return {
    ok: refsOk && netsOk && schRefs.size > 0,
    refs: {
      ok: refsOk,
      schematicCount: schRefs.size,
      pcbCount: pcbRefSet.size,
      missing: missingRefs,
      extra: extraRefs,
    },
    nets: {
      ok: netsOk,
      schematicCount: schNetSet.size,
      pcbCount: pcbNetSet.size,
      missing: missingNets,
      extra: extraNets,
    },
  };
}

// `importChanges()` returning true only means the confirmation/sync flow started. Never treat it
// as proof that components/nets were applied; re-read the PCB and run summarizeSyncParity().
export function interpretImportChangesResult(value) {
  return {
    returned: value,
    started: value === true,
    verifiedApplied: false,
    note: 'importChanges() returning true only means the confirmation/sync flow started; verify PCB components/nets after sync.',
  };
}

async function readWholeSchematicSnapshot(eda) {
  const schematicApi = eda.dmt_Schematic ?? eda.sch_Document;
  const pages = (await schematicApi?.getAllPages?.()) ?? (await schematicApi?.getPages?.());
  if (Array.isArray(pages) && pages.length > 0) {
    const snapshots = [];
    for (const page of pages) {
      const pageId = page?.uuid ?? page?.id ?? page;
      const components = (await eda.sch_PrimitiveComponent?.getAll?.(pageId)) ?? [];
      const nets = (await schematicApi?.getNetlist?.(pageId)) ?? (await eda.sch_Document?.getNetlist?.(pageId)) ?? [];
      snapshots.push({ components, nets });
    }
    return mergePageSnapshots(snapshots);
  }
  const components = (await eda.sch_PrimitiveComponent?.getAll?.()) ?? [];
  const nets = (await eda.sch_PrimitiveComponent?.getAllNets?.()) ?? (await schematicApi?.getNetlist?.()) ?? [];
  return { refs: extractDesignators(components), nets: extractNetNames(nets) };
}

async function readPcbSnapshot(eda) {
  const components = (await eda.pcb_PrimitiveComponent?.getAll?.()) ?? [];
  const nets =
    (await eda.pcb_Document?.getNetlist?.()) ??
    (await eda.dmt_Pcb?.getNetlist?.()) ??
    (await eda.pcb_Document?.getAllNets?.()) ??
    [];
  return { refs: extractDesignators(components), nets: extractNetNames(nets) };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default async function run(api) {
  const eda = resolveEda(api);
  const pcbDoc = eda?.pcb_Document;
  if (!pcbDoc || typeof pcbDoc.importChanges !== 'function') {
    const result = { ok: false, error: 'missing_eda_api', required: ['pcb_Document.importChanges'] };
    console.log(JSON.stringify(result));
    return result;
  }

  const args = readRecipeArgs(api);
  const schematicUuid =
    args.schematicUuid ??
    eda.dmt_Schematic?.getActiveSchematicUuid?.() ??
    eda.dmt_Schematic?.getActive?.()?.uuid ??
    eda.dmt_Schematic?.getCurrent?.()?.uuid;

  let importArgs;
  try {
    importArgs = buildImportChangesArgs(schematicUuid);
  } catch (error) {
    const result = {
      ok: false,
      error: 'schematic_uuid_required',
      message: error instanceof Error ? error.message : String(error),
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const importReturned = await pcbDoc.importChanges(...importArgs);
  const waitMs = Number.isFinite(Number(args.waitMs)) ? Number(args.waitMs) : 1500;
  await sleep(waitMs);

  const schematic = await readWholeSchematicSnapshot(eda);
  const pcb = await readPcbSnapshot(eda);
  const parity = summarizeSyncParity({
    schematicRefs: schematic.refs,
    pcbRefs: pcb.refs,
    schematicNets: schematic.nets,
    pcbNets: pcb.nets,
  });
  const result = {
    ok: parity.ok,
    importArgs,
    importChanges: interpretImportChangesResult(importReturned),
    parity,
  };
  console.log(JSON.stringify(result));
  return result;
}
