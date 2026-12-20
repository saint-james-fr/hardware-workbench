// EasyEDA Pro invoke recipe — run auto-routing as a job and classify the real result.
//
// WHY THIS RECIPE EXISTS (Clocker E2, 2026-12-19):
// VLab `prepare_pcb_routing` can be blocked by a stuck mutation lock. The official CLI job model
// (`pcb_Document.startAutoRouting` → `getAutoJobStatus` → `getAutoJobLog`) is non-blocking and
// returns progress. A job can report 100% completion with **0 traces** and warnings like
// "pin is outside the board outline" when outline units/orientation are mismatched. Once the
// outline and components are Y-aligned, the same job model routes cleanly (Clocker E2 v2:
// `startAutoRouting({ optimization: 1, cornerStyle: 0, existingPrimitiveMode: 'remove' })`
// → routability 1.0, 221 traces / 37 vias, native DRC 0/0, 0 airwires).
//
// This recipe polls the job, reads `log.result.traces`, runs strict DRC afterwards, and warns on
// 0 traces / pin-outside-outline / unclean DRC / timeouts. Always inspect the PCB canvas after.
//
// Optional inputs (via `api.args` or `globalThis.HWB_EASYEDA_ARGS`):
//   { routingOptions?: object, timeoutMs?: number, pollIntervalMs?: number }
//
// Output: JSON on stdout with classified routing result + warnings.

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

export function buildAutoRoutingOptions(overrides = {}) {
  return {
    optimization: 1,
    cornerStyle: 0,
    existingPrimitiveMode: 'remove',
    ...(overrides && typeof overrides === 'object' ? overrides : {}),
  };
}

export function classifyRouteJobStatus(status) {
  let raw = status;
  let objectDone = false;
  let objectSuccess = null;
  if (status && typeof status === 'object') {
    raw = status.status ?? status.state ?? status.jobStatus ?? status.stage ?? status.result;
    if (status.success === true || status.done === true || status.completed === true || status.finished === true) {
      objectDone = true;
    }
    if (typeof status.success === 'boolean') objectSuccess = status.success;
  }
  const normalized = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  const doneValues = new Set(['success', 'succeeded', 'completed', 'complete', 'done', 'finished', 'ok']);
  const failedValues = new Set(['failed', 'failure', 'error', 'cancelled', 'canceled', 'timeout', 'aborted']);
  const failed =
    failedValues.has(normalized) || (objectSuccess === false && (normalized === '' || doneValues.has(normalized)));
  const done = !failed && (doneValues.has(normalized) || objectDone);
  return {
    raw: raw ?? null,
    normalized,
    done,
    failed,
    running: !done && !failed,
  };
}

function countOf(value) {
  if (Array.isArray(value)) return value.length;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function warningText(item) {
  if (typeof item === 'string') return item;
  if (item && typeof item === 'object') {
    if (typeof item.message === 'string') return item.message;
    if (typeof item.msg === 'string') return item.msg;
    try {
      return JSON.stringify(item);
    } catch {
      return String(item);
    }
  }
  return item == null ? '' : String(item);
}

export function collectRouteWarnings({ log, status } = {}) {
  const sources = [];
  const push = (value) => {
    if (typeof value === 'string') sources.push(value);
    else if (Array.isArray(value)) sources.push(...value);
    else if (value && typeof value === 'object') sources.push(value);
  };
  if (status && typeof status === 'object') {
    push(status.warnings);
    push(status.message);
    push(status.error);
  }
  if (log && typeof log === 'object') {
    const result = log.result && typeof log.result === 'object' ? log.result : {};
    push(log.warnings);
    push(log.message);
    push(log.error);
    push(result.warnings);
    push(result.messages);
    push(result.errors);
    push(result.message);
    push(result.error);
  }
  const seen = new Set();
  const warnings = [];
  for (const item of sources) {
    const text = warningText(item).trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    warnings.push(text);
  }
  return warnings;
}

export function summarizeDrcResult(drc) {
  if (drc === undefined || drc === null) {
    return { provided: false, errors: null, warnings: null, clean: null };
  }
  if (typeof drc !== 'object') {
    return { provided: true, errors: null, warnings: null, clean: null };
  }
  const readCount = (...keys) => {
    for (const key of keys) {
      if (!(key in drc)) continue;
      const value = drc[key];
      if (Array.isArray(value)) return value.length;
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return null;
  };
  const errors = readCount('errors', 'errorCount', 'error_count', 'error');
  const warnings = readCount('warnings', 'warningCount', 'warning_count', 'warning');
  let clean = null;
  if (errors !== null && warnings !== null) clean = errors === 0 && warnings === 0;
  else if (drc.ok === true || drc.passed === true) clean = true;
  return { provided: true, errors, warnings, clean };
}

export function classifyAutoRouteResult({ log, status, drc, timedOut = false } = {}) {
  const job = classifyRouteJobStatus(status);
  const result = log?.result && typeof log.result === 'object' ? log.result : (log ?? {});
  const traces = countOf(result.traces ?? result.traceCount ?? result.tracks ?? result.trackCount);
  const vias = countOf(result.vias ?? result.viaCount);
  const routabilityValue = result.routability ?? result.routeRate ?? null;
  const routability =
    typeof routabilityValue === 'number' && Number.isFinite(routabilityValue) ? routabilityValue : null;

  const logWarnings = collectRouteWarnings({ log, status });
  const warningTextJoined = logWarnings.join(' | ');
  const zeroTraces = traces === 0;
  const pinOutsideBoardOutline =
    /pin\s+is\s+outside\s+the\s+board\s+outline|outside\s+the\s+board\s+outline|outside\s+board\s+outline/i.test(
      warningTextJoined,
    );
  const drcSummary = summarizeDrcResult(drc);

  const warningCodes = [];
  if (timedOut) warningCodes.push('JOB_TIMEOUT');
  if (job.failed) warningCodes.push('JOB_FAILED');
  else if (!job.done) warningCodes.push('JOB_NOT_DONE');
  if (traces === null) warningCodes.push('TRACE_COUNT_UNKNOWN');
  if (zeroTraces) warningCodes.push('ZERO_TRACES');
  if (pinOutsideBoardOutline) warningCodes.push('PIN_OUTSIDE_BOARD_OUTLINE');
  if (!drcSummary.provided) warningCodes.push('DRC_NOT_RUN');
  else if (drcSummary.clean !== true) warningCodes.push('DRC_NOT_CLEAN');

  const ok =
    !timedOut &&
    job.done &&
    !job.failed &&
    traces !== null &&
    traces > 0 &&
    !pinOutsideBoardOutline &&
    drcSummary.clean === true;

  return {
    ok,
    job,
    traces,
    vias,
    routability,
    zeroTraces,
    pinOutsideBoardOutline,
    drc: drcSummary,
    warningCodes,
    logWarnings,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export default async function run(api) {
  const eda = resolveEda(api);
  const pcbDoc = eda?.pcb_Document;
  if (
    !pcbDoc ||
    typeof pcbDoc.startAutoRouting !== 'function' ||
    typeof pcbDoc.getAutoJobStatus !== 'function' ||
    typeof pcbDoc.getAutoJobLog !== 'function'
  ) {
    const result = {
      ok: false,
      error: 'missing_eda_api',
      required: ['pcb_Document.startAutoRouting', 'pcb_Document.getAutoJobStatus', 'pcb_Document.getAutoJobLog'],
    };
    console.log(JSON.stringify(result));
    return result;
  }

  const args = readRecipeArgs(api);
  const options = buildAutoRoutingOptions(args.routingOptions ?? args.options ?? {});
  const started = await pcbDoc.startAutoRouting(options);
  const jobId =
    started?.jobId ??
    started?.id ??
    started?.job_id ??
    (typeof started === 'string' || typeof started === 'number' ? started : null);

  const timeoutMs = Number.isFinite(Number(args.timeoutMs)) ? Number(args.timeoutMs) : 180000;
  const pollIntervalMs = Number.isFinite(Number(args.pollIntervalMs)) ? Number(args.pollIntervalMs) : 1500;
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let status = started?.status ? started : null;
  let timedOut = false;
  while (Date.now() < deadline) {
    status = await pcbDoc.getAutoJobStatus(jobId);
    const classified = classifyRouteJobStatus(status);
    if (classified.done || classified.failed) break;
    await sleep(pollIntervalMs);
  }
  const finalStatus = classifyRouteJobStatus(status);
  if (!finalStatus.done && !finalStatus.failed) timedOut = true;

  const log = await pcbDoc.getAutoJobLog(jobId);

  const pcb = eda.dmt_Pcb?.getActive?.() ?? eda.dmt_Pcb?.getCurrent?.();
  let drc = null;
  if (typeof eda.dmt_Pcb?.runDrc === 'function') {
    drc = await eda.dmt_Pcb.runDrc(pcb);
  }

  let readback = null;
  try {
    const tracks = (await eda.pcb_PrimitiveTrack?.getAll?.()) ?? null;
    const vias = (await eda.pcb_PrimitiveVia?.getAll?.()) ?? null;
    readback = {
      tracks: Array.isArray(tracks) ? tracks.length : null,
      vias: Array.isArray(vias) ? vias.length : null,
    };
  } catch {
    readback = null;
  }

  const classified = classifyAutoRouteResult({ log, status, drc, timedOut });
  const result = {
    ...classified,
    jobId,
    options,
    timedOut,
    readback,
    note: 'ok requires completed job, traces > 0, no pin-outside-outline warning, and strict DRC clean; inspect the PCB canvas after completion.',
  };
  console.log(JSON.stringify(result));
  return result;
}
