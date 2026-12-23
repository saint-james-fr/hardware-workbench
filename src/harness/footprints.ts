import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';

import { resolveEffectiveEda } from './eda-config.ts';

export type FootprintStatus = 'ready' | 'online' | 'create-custom';

export type FootprintCheckProblem = {
  ref: string;
  severity: 'error' | 'warning';
  code: string;
  message: string;
  next_action?: string;
};

export type FootprintCheckEntry = {
  ref: string;
  mpn: string | null;
  status: string | null;
  footprint: string | null;
  source: string | null;
  lcsc: string | null;
  url: string | null;
  note: string | null;
  eda: 'kicad' | 'easyeda';
};

export type FootprintCheckReport = {
  path: string;
  exists: boolean;
  variant: string | null;
  adapter: string | null;
  eda: 'kicad' | 'easyeda' | null;
  totalRefs: number;
  coveredRefs: number;
  counts: { ready: number; online: number; createCustom: number };
  problems: FootprintCheckProblem[];
  entries: FootprintCheckEntry[];
  status: 'ok' | 'needs-review' | 'missing' | 'invalid';
  message: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const trimmed = (value: unknown): string | null => (isNonEmptyString(value) ? value.trim() : null);

const FOOTPRINT_FILE = 'spec/footprint-assignments.yaml';
const STATUSES = new Set<FootprintStatus>(['ready', 'online', 'create-custom']);

export const footprintEdaKind = (adapter: string | null): 'kicad' | 'easyeda' | null => {
  if (adapter === null) return null;
  if (adapter === 'easyeda-mcp') return 'easyeda';
  if (adapter === 'kicad' || adapter === 'skidl') return 'kicad';
  return null;
};

/**
 * Validate `spec/footprint-assignments.yaml` against a variant's circuit refs and effective EDA
 * adapter. The manifest is a structured per-EDA footprint readiness table:
 *   variants.<id>.adapter / project_lib / project_dir
 *   groups: [{ refs: [...], mpn, kicad: {...}, easyeda: {...} }]
 *   or refs: { <ref>: { mpn, kicad: {...}, easyeda: {...} } }
 * Each EDA entry carries `status: ready | online | create-custom` plus `footprint`/`source`/`lcsc`/`url`/`note`.
 */
export const checkFootprints = (projectDir: string, variant?: string | null): FootprintCheckReport => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  const variantId = isNonEmptyString(variant) ? variant.trim() : null;
  const effective = resolveEffectiveEda(root, { variant: variantId });
  const eda = footprintEdaKind(effective.adapters.pcb ?? effective.adapters.schematic);
  const filePath = join(root, FOOTPRINT_FILE);
  const problems: FootprintCheckProblem[] = [];
  const base = {
    path: FOOTPRINT_FILE,
    variant: variantId,
    adapter: effective.adapters.pcb ?? effective.adapters.schematic ?? null,
    eda,
  };
  if (!existsSync(filePath)) {
    return {
      ...base,
      exists: false,
      totalRefs: 0,
      coveredRefs: 0,
      counts: { ready: 0, online: 0, createCustom: 0 },
      problems: [
        {
          ref: FOOTPRINT_FILE,
          severity: 'error',
          code: 'FOOTPRINT_FILE_MISSING',
          message: `${FOOTPRINT_FILE} is missing`,
          next_action: 'Create the footprint assignment manifest for the variant',
        },
      ],
      entries: [],
      status: 'missing',
      message: `${FOOTPRINT_FILE} is missing`,
    };
  }
  let doc: Record<string, unknown>;
  try {
    const parsed: unknown = parseYaml(readFileSync(filePath, 'utf8'));
    if (!isRecord(parsed)) throw new Error('root must be an object');
    doc = parsed;
  } catch (error) {
    return {
      ...base,
      exists: true,
      totalRefs: 0,
      coveredRefs: 0,
      counts: { ready: 0, online: 0, createCustom: 0 },
      problems: [
        {
          ref: FOOTPRINT_FILE,
          severity: 'error',
          code: 'FOOTPRINT_FILE_INVALID',
          message: `Cannot parse ${FOOTPRINT_FILE}: ${error instanceof Error ? error.message : String(error)}`,
        },
      ],
      entries: [],
      status: 'invalid',
      message: `${FOOTPRINT_FILE} is invalid`,
    };
  }

  const variants = isRecord(doc.variants) ? doc.variants : null;
  const variantEntry = variantId && variants && isRecord(variants[variantId]) ? variants[variantId] : null;
  if (variantId && variants && variantEntry === null) {
    problems.push({
      ref: `${FOOTPRINT_FILE}#variants.${variantId}`,
      severity: 'error',
      code: 'FOOTPRINT_VARIANT_MISSING',
      message: `No variants.${variantId} entry in ${FOOTPRINT_FILE}`,
      next_action: `Add a variants.${variantId} block with adapter and footprint source`,
    });
  }
  const declaredAdapter = variantEntry ? trimmed(variantEntry.adapter) : null;
  if (declaredAdapter !== null && eda !== null && footprintEdaKind(declaredAdapter) !== eda) {
    problems.push({
      ref: `${FOOTPRINT_FILE}#variants.${variantId ?? '?'}`,
      severity: 'error',
      code: 'FOOTPRINT_ADAPTER_MISMATCH',
      message: `Footprint manifest adapter ${declaredAdapter} does not match effective variant adapter ${base.adapter}`,
      next_action: 'Align adapters or add the matching EDA footprint entries',
    });
  }

  // Build ref -> raw group/entry map.
  const assignmentByRef = new Map<string, { entry: Record<string, unknown>; groupRefs: string[] }>();
  // A variant with its own packages (SMD vs THT) replaces the shared groups instead of inheriting them.
  const groups = variantEntry && Array.isArray(variantEntry.groups) ? variantEntry.groups : doc.groups;
  if (Array.isArray(groups)) {
    for (const group of groups) {
      if (!isRecord(group)) continue;
      const groupRefs = Array.isArray(group.refs)
        ? group.refs.filter((ref): ref is string => isNonEmptyString(ref)).map((ref) => ref.trim())
        : [];
      for (const ref of groupRefs) assignmentByRef.set(ref, { entry: group, groupRefs });
    }
  }
  if (groups === doc.groups && isRecord(doc.refs)) {
    for (const [ref, entry] of Object.entries(doc.refs)) {
      if (isRecord(entry)) assignmentByRef.set(ref.trim(), { entry, groupRefs: [ref.trim()] });
    }
  }

  // Circuit refs for the variant.
  const circuitRel = variantId ? `circuits/${variantId}.yaml` : null;
  let circuitRefs: string[] = [];
  if (circuitRel !== null && existsSync(join(root, circuitRel))) {
    try {
      const parsed: unknown = parseYaml(readFileSync(join(root, circuitRel), 'utf8'));
      if (isRecord(parsed) && isRecord(parsed.parts)) circuitRefs = Object.keys(parsed.parts).sort();
    } catch {
      circuitRefs = [];
    }
  } else if (variantId !== null) {
    problems.push({
      ref: circuitRel!,
      severity: 'error',
      code: 'FOOTPRINT_CIRCUIT_MISSING',
      message: `Circuit file not found for variant ${variantId}`,
    });
  }

  const entries: FootprintCheckEntry[] = [];
  const counts = { ready: 0, online: 0, createCustom: 0 };
  const edaKind = eda ?? 'kicad';
  for (const ref of circuitRefs) {
    const assignment = assignmentByRef.get(ref);
    if (assignment === undefined) {
      problems.push({
        ref,
        severity: 'error',
        code: 'FOOTPRINT_REF_UNMAPPED',
        message: `No footprint assignment for ${ref} (${edaKind})`,
        next_action: `Add ${ref} to a group in ${FOOTPRINT_FILE}`,
      });
      continue;
    }
    const group = assignment.entry;
    const edaRaw = group[edaKind];
    const edaEntry = isRecord(edaRaw) ? edaRaw : null;
    const mpn = trimmed(group.mpn);
    if (edaEntry === null) {
      problems.push({
        ref,
        severity: 'error',
        code: 'FOOTPRINT_EDA_ENTRY_MISSING',
        message: `Missing ${edaKind} footprint entry for ${ref}`,
        next_action: `Add ${edaKind}: { status, footprint/source/note } for ${ref}`,
      });
      entries.push({
        ref,
        mpn,
        status: null,
        footprint: null,
        source: null,
        lcsc: null,
        url: null,
        note: null,
        eda: edaKind,
      });
      continue;
    }
    const status = trimmed(edaEntry.status);
    const footprint = trimmed(edaEntry.footprint);
    const source = trimmed(edaEntry.source);
    const lcsc = trimmed(edaEntry.lcsc);
    const url = trimmed(edaEntry.url);
    const note = trimmed(edaEntry.note);
    entries.push({ ref, mpn, status, footprint, source, lcsc, url, note, eda: edaKind });
    if (status === null || !STATUSES.has(status as FootprintStatus)) {
      problems.push({
        ref,
        severity: 'error',
        code: 'FOOTPRINT_STATUS',
        message: `Invalid/missing footprint status for ${ref} (${edaKind}): ${String(edaEntry.status)}`,
        next_action: 'Set status to ready | online | create-custom',
      });
      continue;
    }
    if (status === 'ready') {
      counts.ready += 1;
      if (footprint === null && note === null) {
        problems.push({
          ref,
          severity: 'error',
          code: 'FOOTPRINT_READY_DETAIL',
          message: `Ready footprint for ${ref} (${edaKind}) needs a footprint name or note`,
        });
      }
    } else if (status === 'online') {
      counts.online += 1;
      if (lcsc === null && url === null && note === null) {
        problems.push({
          ref,
          severity: 'warning',
          code: 'FOOTPRINT_ONLINE_SOURCE',
          message: `Online footprint for ${ref} (${edaKind}) has no lcsc/url reference`,
          next_action: 'Add lcsc: Cxxxxx, url, or note with the search source',
        });
      }
    } else {
      counts.createCustom += 1;
      if (note === null) {
        problems.push({
          ref,
          severity: 'error',
          code: 'FOOTPRINT_CUSTOM_GUIDANCE',
          message: `Custom footprint for ${ref} (${edaKind}) needs a note/drawing instruction`,
          next_action: 'Explain what to create and from which drawing/datasheet',
        });
      }
    }
  }
  for (const ref of assignmentByRef.keys()) {
    if (circuitRefs.length > 0 && !circuitRefs.includes(ref)) {
      problems.push({
        ref,
        severity: 'warning',
        code: 'FOOTPRINT_UNKNOWN_REF',
        message: `${ref} is in ${FOOTPRINT_FILE} but not in ${circuitRel ?? 'the circuit'}`,
        next_action: 'Remove stale footprint rows or fix the ref',
      });
    }
  }

  const errorCount = problems.filter((problem) => problem.severity === 'error').length;
  const warningCount = problems.filter((problem) => problem.severity === 'warning').length;
  const status: FootprintCheckReport['status'] = errorCount > 0 ? 'needs-review' : 'ok';
  const adapterLabel = base.adapter ?? edaKind;
  const message =
    errorCount > 0
      ? `${errorCount} error(s), ${warningCount} warning(s) in ${FOOTPRINT_FILE} for ${adapterLabel}`
      : warningCount > 0
        ? `Footprints covered (${counts.ready} ready / ${counts.online} online / ${counts.createCustom} create-custom); ${warningCount} warning(s)`
        : `Footprints covered (${counts.ready} ready / ${counts.online} online / ${counts.createCustom} create-custom)`;
  return {
    ...base,
    exists: true,
    totalRefs: circuitRefs.length,
    coveredRefs: entries.length,
    counts,
    problems,
    entries,
    status,
    message,
  };
};
