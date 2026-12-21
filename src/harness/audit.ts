import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  assertValidBomRevisionId,
  bomVariantVersionRel,
  bomVersionPath,
  isValidBomRevisionId,
  listBomVariantIds,
  locateBomRevision,
  migrateLegacyBom,
  resolveBomVariant,
} from './bom';
import { isBomExtraKind } from './bom-extras';
import { analyzeModelGaps } from './model-gaps';
import { buildContext } from './project';
import { readBuildConfigView } from './build-config';
import { resolveInsideRoot, resolveProjectOutput } from './safe-path';

export type AuditFinding = {
  severity: 'error' | 'warning' | 'info';
  code: string;
  ref: string;
  expected: string;
  actual: string;
  next_action: string;
};

export type BredbordAuditReport = {
  ts: string;
  scene: 4;
  report_kind: 'cli-audit';
  seeded: false;
  bom_revision: string | null;
  variant: string | null;
  circuit: string | null;
  findings: AuditFinding[];
  summary: { error: number; warning: number; info: number };
};

export type BredbordAuditOptions = {
  bomRevision?: string;
  variant?: string;
  netlist?: string;
  out?: string;
  write?: boolean;
  /** Explicit overwrite permission for an existing report artifact (default: refuse). */
  force?: boolean;
  now?: string;
};

export type BredbordAuditResult = {
  report: BredbordAuditReport;
  artifact: string | null;
  sha256: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const readYamlObject = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const readJsonObject = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

const numericCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : Array.isArray(value) ? value.length : null;

type DrcSummary = { errors: number | null; warnings: number | null; clean: boolean };

const drcSummary = (doc: Record<string, unknown> | null): DrcSummary => {
  if (doc === null) return { errors: null, warnings: null, clean: false };
  let errors: number | null = null;
  let warnings: number | null = null;
  let booleanGateFalse = false;
  const add = (current: number | null, value: unknown): number | null => {
    const count = numericCount(value);
    return count === null ? current : (current ?? 0) + count;
  };
  if (isRecord(doc.drc)) {
    const drc = doc.drc;
    errors = add(errors, drc.error_count);
    if (errors === null) errors = add(errors, drc.errors);
    warnings = add(warnings, drc.warning_count);
    if (warnings === null) warnings = add(warnings, drc.warnings);
    if (drc.boolean_gate === false) booleanGateFalse = true;
  }
  if (isRecord(doc.counts)) {
    const counts = doc.counts;
    errors =
      (errors ?? 0) +
      (numericCount(counts.fatalError) ?? 0) +
      (numericCount(counts.error) ?? 0) +
      (numericCount(counts.errors) ?? 0);
    warnings =
      (warnings ?? 0) +
      (numericCount(counts.warn) ?? 0) +
      (numericCount(counts.warnings) ?? 0) +
      (numericCount(counts.warning) ?? 0);
  }
  if (errors === null) {
    for (const key of ['error_count', 'errors', 'error', 'fatalError']) {
      errors = add(errors, doc[key]);
    }
  }
  if (warnings === null) {
    for (const key of ['warning_count', 'warnings', 'warn', 'warning']) {
      warnings = add(warnings, doc[key]);
    }
  }
  if (errors === null && warnings === null && Array.isArray(doc.findings)) {
    for (const item of doc.findings) {
      if (!isRecord(item)) continue;
      const type = String(item.type ?? item.severity ?? '').toLowerCase();
      if (type === 'error' || type === 'fatalerror') errors = (errors ?? 0) + 1;
      else if (type === 'warn' || type === 'warning') warnings = (warnings ?? 0) + 1;
    }
  }
  if (errors === null) return { errors: null, warnings, clean: false };
  const clean = !booleanGateFalse && errors === 0 && (warnings === null || warnings === 0);
  return { errors, warnings, clean };
};

const findNetlistFile = (root: string, explicit?: string, preferredVariant?: string | null): string | null => {
  if (explicit !== undefined) {
    const abs = resolveInsideRoot(root, explicit, { label: 'Netlist path' });
    if (!existsSync(abs)) throw new Error(`Netlist file not found: ${explicit}`);
    return abs;
  }
  if (typeof preferredVariant === 'string' && preferredVariant.trim()) {
    for (const ext of ['yaml', 'yml']) {
      const candidate = join(root, 'circuits', `${preferredVariant.trim()}.${ext}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  const dir = join(root, 'circuits');
  if (!existsSync(dir)) return null;
  const files: string[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, entry.name);
      if (entry.isDirectory()) walk(abs);
      else if (entry.name.endsWith('.yaml') && entry.name !== 'library.yaml') files.push(abs);
    }
  };
  walk(dir);
  files.sort();
  for (const file of files) {
    const parsed = readYamlObject(file);
    if (parsed !== null && isRecord(parsed.parts)) return file;
  }
  return null;
};

const normalizeToken = (value: string): string =>
  value
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, '');

/** Build and (by default) archive a structured bredbord audit report for a project. */
export const runBredbordAudit = (projectDir: string, options: BredbordAuditOptions = {}): BredbordAuditResult => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  try {
    migrateLegacyBom(root);
  } catch {
    /* validation reports migration conflicts */
  }
  const context = buildContext(root);
  const ts = (options.now ?? new Date().toISOString()).replace(/\.\d+Z$/, 'Z');
  const explicitBomRevision = options.bomRevision === undefined ? null : assertValidBomRevisionId(options.bomRevision);
  const bomRevision = explicitBomRevision ?? context.bom.revision;
  let variant: string | null =
    typeof options.variant === 'string' && options.variant.trim() ? options.variant.trim() : null;
  if (variant === null && bomRevision !== null && isValidBomRevisionId(bomRevision)) {
    variant = locateBomRevision(root, bomRevision, null)?.variant ?? null;
  }
  if (variant === null) variant = context.bom.variant ?? listBomVariantIds(root)[0] ?? null;
  if (variant === null && listBomVariantIds(root).length === 0 && bomRevision !== null) {
    variant = resolveBomVariant(root);
  }
  const netlistAbs = findNetlistFile(root, options.netlist, variant);
  const circuit = netlistAbs === null ? null : relative(root, netlistAbs).split('\\').join('/');
  const circuitDoc = netlistAbs === null ? null : readYamlObject(netlistAbs);
  const circuitParts = circuitDoc !== null && isRecord(circuitDoc.parts) ? circuitDoc.parts : {};
  const circuitRefs = new Set(Object.keys(circuitParts));
  const bomRevisionValid = bomRevision === null || isValidBomRevisionId(bomRevision);
  const bomDoc =
    bomRevision === null || !bomRevisionValid || variant === null
      ? null
      : readYamlObject(bomVersionPath(root, variant, bomRevision));
  const bomItems =
    bomDoc !== null && Array.isArray(bomDoc.items)
      ? bomDoc.items.filter((item): item is Record<string, unknown> => isRecord(item))
      : null;
  const findings: AuditFinding[] = [];
  const add = (finding: AuditFinding): void => {
    findings.push(finding);
  };
  const modelGapAnalysis = analyzeModelGaps(root, netlistAbs === null ? {} : { netlist: netlistAbs });
  const buildConfig = readBuildConfigView(root, variant);
  if (context.manifest !== null) {
    const buildMedium = buildConfig.effective.buildMedium;
    if (buildMedium === null) {
      add({
        severity: 'info',
        code: 'BUILD_MEDIUM_UNSET',
        ref: 'hwb.yaml',
        expected: 'Optional build_medium declared for part-package and BOM extra rules',
        actual: 'build_medium not set',
        next_action: 'Set build_medium: breadboard | perfboard | pcb in hwb.yaml (see docs/conventions/bom.md)',
      });
    } else {
      add({
        severity: 'info',
        code: 'BUILD_MEDIUM',
        ref: buildConfig.effective.buildMediumSource === 'variant' && circuit ? circuit : 'hwb.yaml',
        expected: 'Build medium declared for part-package and BOM extra rules',
        actual: `build_medium: ${buildMedium} (source: ${buildConfig.effective.buildMediumSource})`,
        next_action: 'None — keep BOM extra kinds consistent with this build medium',
      });
    }
  }

  if (circuitDoc !== null && buildConfig.effective.deskSkipped) {
    add({
      severity: 'info',
      code: 'DESK_BREDBORD_SKIPPED',
      ref: circuit ?? 'circuits/',
      expected: 'PCB/EDA lane — bredbord desk and geometry LVS not required',
      actual: `desk skipped (source: ${buildConfig.effective.deskSource})`,
      next_action: 'Rely on schematic/PCB EDA verification and manifest exports for Scene 4/6',
    });
  }
  if (buildConfig.effective.assembly.smd !== undefined || buildConfig.effective.assembly.breakouts?.length) {
    add({
      severity: 'info',
      code: 'ASSEMBLY_STRATEGY',
      ref: circuit ?? 'circuits/',
      expected: 'Declared SMD assembly strategy',
      actual: `smd=${buildConfig.effective.assembly.smd ?? 'unset'}${buildConfig.effective.assembly.breakouts?.length ? ` · breakouts=${buildConfig.effective.assembly.breakouts.join(', ')}` : ''} (source: ${buildConfig.effective.assemblySource})`,
      next_action: 'None — keep parts modules and BOM extras in sync with the declared assembly strategy',
    });
  }

  if (netlistAbs === null) {
    add({
      severity: 'error',
      code: 'NETLIST_MISSING',
      ref: 'circuits/',
      expected: 'At least one circuit netlist YAML with parts under circuits/',
      actual: 'No netlist with parts found',
      next_action: 'Add circuits/<name>.yaml or pass --netlist <project-relative path>',
    });
  }
  if (bomRevision === null) {
    add({
      severity: 'error',
      code: 'BOM_REVISION_MISSING',
      ref: 'bom/variants/',
      expected: 'Current BOM revision recorded in bom/variants/<variant>/current.yaml',
      actual: 'No current BOM revision',
      next_action: 'Create a BOM revision for a variant (`hwb bom new-revision --variant <id> --reason ...`)',
    });
  } else if (!bomRevisionValid) {
    add({
      severity: 'error',
      code: 'BOM_REVISION_MISSING',
      ref: 'bom/variants/',
      expected: 'BOM revision id shaped like YYYY-MM-DD-<suffix>',
      actual: `Invalid BOM revision id: ${bomRevision}`,
      next_action: 'Fix the variant current.yaml revision or pass a valid --bom-revision',
    });
  } else if (bomDoc === null) {
    add({
      severity: 'error',
      code: 'BOM_REVISION_MISSING',
      ref: variant !== null ? bomVariantVersionRel(variant, bomRevision!) : 'bom/variants/',
      expected:
        variant !== null
          ? bomVariantVersionRel(variant, bomRevision!)
          : 'BOM revision file under bom/variants/<variant>/versions/',
      actual: 'BOM revision file missing or unreadable',
      next_action: 'Create the BOM revision file or fix the variant current.yaml / --bom-revision',
    });
  }

  if (bomDoc !== null && String(bomDoc.status ?? '') === 'draft') {
    add({
      severity: 'warning',
      code: 'BOM_PROCUREMENT_UNVERIFIED',
      ref: variant !== null && bomRevision !== null ? bomVariantVersionRel(variant, bomRevision) : 'bom/variants/',
      expected: 'Vendor-verified orderable MPNs/SKUs with pricing when ordering physically',
      actual: `BOM ${bomRevision} is status draft (${bomItems?.length ?? 0} item(s)); MPNs may be generic/unverified`,
      next_action: 'Replace generic MPNs with vendor-verified orderable parts before any physical order',
    });
  }

  for (const finding of context.findings) {
    add({
      severity: finding.severity === 'error' ? 'error' : 'warning',
      code: finding.code,
      ref: finding.ref,
      expected: finding.expected ?? 'Convention-compliant project files',
      actual: finding.actual ?? finding.message,
      next_action: finding.next_action ?? 'Run `hwb validate` and fix the reported finding',
    });
  }

  const lockDir = join(root, 'locks');
  const lockFiles = existsSync(lockDir)
    ? readdirSync(lockDir)
        .filter((name) => name.endsWith('.yaml') && !name.startsWith('_'))
        .sort()
    : [];
  for (const file of lockFiles) {
    const lock = readYamlObject(join(lockDir, file));
    if (lock === null) continue;
    const ref = String(lock.ref ?? '');
    const mpn = String(lock.mpn ?? '');
    const status = String(lock.status ?? 'draft');
    if (status === 'locked') {
      add({
        severity: 'info',
        code: 'PINOUT_HUMAN_LOCKED',
        ref,
        expected: `Human-locked ${mpn} pinout with datasheet evidence`,
        actual: `locks/${file}: status locked, locked_by ${String(lock.locked_by ?? '?')}, locked_at ${String(lock.locked_at ?? '?')}`,
        next_action: 'None — human lock recorded',
      });
    } else {
      add({
        severity: 'warning',
        code: status === 'stale' ? 'PINOUT_STALE' : 'PINOUT_DRAFT_ONLY',
        ref,
        expected: `Human-locked ${mpn} pinout with datasheet evidence (G2)`,
        actual: `locks/${file}: status ${status}`,
        next_action: 'PO/human reviews the datasheet and locks the pinout (agents must not set locked_by: human)',
      });
    }
  }

  if (bomItems !== null) {
    const bomByRef = new Map(bomItems.map((item) => [String(item.ref ?? ''), item]));
    const bomOnlyItems = bomItems.filter((item) => {
      const ref = String(item.ref ?? '');
      return ref !== '' && circuitRefs.size > 0 && !circuitRefs.has(ref);
    });
    const unlabeledOnly = bomOnlyItems
      .filter((item) => !isBomExtraKind(item.kind))
      .map((item) => String(item.ref ?? ''))
      .filter((ref) => ref !== '');
    const labeledExtras = bomOnlyItems.filter((item) => isBomExtraKind(item.kind));
    if (unlabeledOnly.length > 0) {
      add({
        severity: 'info',
        code: 'BOM_REF_NOT_IN_NETLIST',
        ref: unlabeledOnly.join(','),
        expected: 'BOM refs correspond to circuit netlist parts',
        actual: `${unlabeledOnly.length} BOM item(s) absent from ${circuit ?? 'circuit'} (draft/optional/mechanical)`,
        next_action: 'Keep draft BOM-only items labeled until placed in an approved topology',
      });
      add({
        severity: 'info',
        code: 'BOM_ONLY_NOT_IN_PROOF_NETLIST',
        ref: unlabeledOnly.join(','),
        expected: 'BOM refs correspond to proof netlist/schematic for build',
        actual: `${unlabeledOnly.length} BOM ${bomRevision ?? ''} item(s) absent from ${circuit ?? 'circuit'} (draft/optional/mechanical)`,
        next_action: 'Decide protection/bypass/mechanical layout in PRODUCT/rev-2 or build planning',
      });
    }
    if (labeledExtras.length > 0) {
      const summary = [...labeledExtras]
        .map((item) => `${String(item.ref ?? '')}(${String(item.kind)})`)
        .sort()
        .join(', ');
      add({
        severity: 'info',
        code: 'BOM_EXTRA_LABELED',
        ref: [...labeledExtras]
          .map((item) => String(item.ref ?? ''))
          .sort()
          .join(','),
        expected: 'BOM-only extras labeled with kind/needed_qty/pack_size/used_by metadata',
        actual: `${labeledExtras.length} labeled BOM-only item(s): ${summary}`,
        next_action: 'None — keep labeled extras synced with the netlist and build_medium',
      });
    }
    const missingFromBom = [...circuitRefs].filter((ref) => !bomByRef.has(ref)).sort();
    if (missingFromBom.length > 0) {
      add({
        severity: 'warning',
        code: 'NETLIST_REF_MISSING_FROM_BOM',
        ref: missingFromBom.join(','),
        expected: 'Every circuit part appears in the current BOM revision',
        actual: `Missing from BOM ${bomRevision ?? ''}: ${missingFromBom.join(', ')}`,
        next_action: 'Add missing refs via a new BOM revision (`hwb bom new-revision`)',
      });
    }
    for (const ref of [...circuitRefs].sort()) {
      const spec = circuitParts[ref];
      if (!isRecord(spec)) continue;
      const specMpn = isNonEmptyString(spec.part) ? spec.part : isNonEmptyString(spec.mpn) ? spec.mpn : null;
      if (specMpn === null) continue;
      const bomItem = bomByRef.get(ref);
      const bomMpn = bomItem !== undefined && isNonEmptyString(bomItem.mpn) ? bomItem.mpn : null;
      if (bomMpn !== null && normalizeToken(bomMpn) !== normalizeToken(specMpn)) {
        add({
          severity: 'warning',
          code: 'MPN_MISMATCH',
          ref,
          expected: `BOM ${bomRevision ?? ''} MPN ${bomMpn}`,
          actual: `${circuit ?? 'circuit'} part ${specMpn}`,
          next_action: 'Reconcile netlist and BOM MPN (or document an accepted equivalent in a new BOM revision)',
        });
      }
    }
    const tl072Refs = modelGapAnalysis.parts
      .filter((part) => part.def === 'TL072CP')
      .map((part) => part.ref)
      .sort();
    if (
      tl072Refs.length > 0 &&
      tl072Refs.every((ref) => normalizeToken(String(bomByRef.get(ref)?.mpn ?? '')) === normalizeToken('TL072CP'))
    ) {
      add({
        severity: 'info',
        code: 'MPN_ALIGNED_TL072CP',
        ref: tl072Refs.join(','),
        expected: `Circuit netlist MPN aligned with current BOM rev ${bomRevision ?? '?'} default`,
        actual: `${circuit ?? 'circuit'} + BOM rev ${bomRevision ?? '?'} use TL072CP for ${tl072Refs.join(', ')}; optional alternatives stay documented in the BOM/spec`,
        next_action: 'None for PROOF; keep netlist/BOM aligned when topology or default op-amp changes',
      });
    }
  }

  if (context.edaManifest === null) {
    add({
      severity: 'warning',
      code: 'EDA_MANIFEST_MISSING',
      ref: 'eda/manifest.yaml',
      expected: 'Tracked EDA manifest with adapter/project/exports',
      actual: 'No eda/manifest.yaml found',
      next_action: 'Run the configured EDA adapter and record manifest/exports',
    });
  } else {
    const edaManifest = context.edaManifest;
    const exportsValue = edaManifest.exports;
    const exportsList = Array.isArray(exportsValue)
      ? exportsValue.filter((entry): entry is Record<string, unknown> => isRecord(entry))
      : [];
    const exportCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
    add({
      severity: 'info',
      code: 'EDA_MANIFEST',
      ref: 'eda/manifest.yaml',
      expected: 'EDA manifest links schematic/PCB revisions and hashed exports',
      actual: `git_policy=${String(edaManifest.git_policy ?? '?')}, ${exportCount} hashed export(s)`,
      next_action: 'None for audit; keep export hashes updated when regenerating artifacts',
    });

    const exportByKind = (kind: string): Record<string, unknown> | null =>
      exportsList.find((entry) => String(entry.kind ?? '').toLowerCase() === kind) ?? null;
    const projectDirRel = isNonEmptyString(edaManifest.project_dir)
      ? edaManifest.project_dir.trim().replace(/\/+$/, '')
      : '';
    const nestedRef = (relPath: string): string =>
      projectDirRel !== '' && !relPath.startsWith(`${projectDirRel}/`) ? `${projectDirRel}/${relPath}` : relPath;

    const schematic = isRecord(edaManifest.schematic) ? edaManifest.schematic : null;
    if (schematic !== null && isNonEmptyString(schematic.page)) {
      const page = schematic.page.trim();
      const parityEntry =
        exportByKind('schematic-netlist-parity') ??
        exportsList.find((entry) => /parity/i.test(String(entry.kind ?? ''))) ??
        null;
      const schematicDrcEntry =
        exportByKind('schematic-drc') ??
        exportsList.find(
          (entry) => /(?:schematic|sch)/i.test(String(entry.kind ?? '')) && /drc/i.test(String(entry.kind ?? '')),
        ) ??
        null;
      const parityPath = parityEntry !== null && isNonEmptyString(parityEntry.path) ? parityEntry.path.trim() : null;
      const schematicDrcPath =
        schematicDrcEntry !== null && isNonEmptyString(schematicDrcEntry.path) ? schematicDrcEntry.path.trim() : null;
      let parityOk = false;
      let parityDetail = 'netlist parity artifact missing';
      if (parityPath !== null) {
        const abs = resolve(root, parityPath);
        if (existsSync(abs)) {
          const doc = readJsonObject(abs);
          const missing = doc !== null && Array.isArray(doc.missing_nets) ? doc.missing_nets.length : 0;
          const extra = doc !== null && Array.isArray(doc.extra_nets) ? doc.extra_nets.length : 0;
          const exact = doc !== null ? doc.all_nets_exact_after_jack_terminal_alias : undefined;
          const nonEmpty = readFileSync(abs, 'utf8').trim().length > 0;
          parityOk = nonEmpty && doc !== null ? exact !== false && missing === 0 && extra === 0 : nonEmpty;
          parityDetail = `${parityPath}${doc !== null && exact === true ? ' exact' : ''}${
            missing + extra > 0 ? ` (${missing} missing / ${extra} extra)` : ''
          }`;
        } else {
          parityDetail = `${parityPath} missing on disk`;
        }
      }
      let schematicDrcOk = false;
      let schematicDrcDetail = 'schematic DRC artifact missing';
      if (schematicDrcPath !== null) {
        const abs = resolve(root, schematicDrcPath);
        if (existsSync(abs)) {
          const drcDoc = readJsonObject(abs);
          const summary = drcSummary(drcDoc);
          const nonEmpty = readFileSync(abs, 'utf8').trim().length > 0;
          schematicDrcOk = nonEmpty && (summary.errors === null ? drcDoc !== null : summary.errors === 0);
          schematicDrcDetail = `${schematicDrcPath} ${
            summary.errors === null ? 'unparsed' : `${summary.errors} error(s)`
          }${summary.warnings !== null ? ` / ${summary.warnings} warning(s)` : ''}`;
        } else {
          schematicDrcDetail = `${schematicDrcPath} missing on disk`;
        }
      }
      if (parityOk && schematicDrcOk) {
        const componentCount = typeof schematic.components === 'number' ? schematic.components : null;
        const netLabelCount = typeof schematic.net_labels === 'number' ? schematic.net_labels : null;
        const netCount = typeof schematic.nets === 'number' ? schematic.nets : null;
        const summaryParts = [
          componentCount !== null ? `${componentCount} symbols` : null,
          netLabelCount !== null ? `${netLabelCount} net labels` : null,
          netCount !== null ? `${netCount} nets` : null,
        ].filter((value): value is string => value !== null);
        add({
          severity: 'info',
          code: 'EDA_SCHEMATIC_VERIFIED_PROOF_ONLY',
          ref: nestedRef(page),
          expected: 'Schematic emitted and verified against proof netlist',
          actual: `${
            summaryParts.length > 0 ? `${page}: ${summaryParts.join(', ')}; ` : `${page}; `
          }${parityDetail}; ${schematicDrcDetail}; status ${String(schematic.status ?? '?')}; artifacts+sha256 in eda/manifest.yaml`,
          next_action: 'None for PROOF; keep schematic artifacts/hashes synced with netlist changes',
        });
      }
    }

    const pcb = isRecord(edaManifest.pcb) ? edaManifest.pcb : null;
    if (pcb !== null) {
      const pcbFile = isNonEmptyString(pcb.file) ? pcb.file.trim() : null;
      const pcbStatus = isNonEmptyString(pcb.status) ? pcb.status.trim() : '';
      const pcbDrcEntry =
        exportByKind('pcb-drc') ??
        exportsList.find((entry) => /pcb/i.test(String(entry.kind ?? '')) && /drc/i.test(String(entry.kind ?? ''))) ??
        null;
      const pcbExports = isRecord(pcb.exports) ? pcb.exports : null;
      const pcbDrcPath =
        pcbDrcEntry !== null && isNonEmptyString(pcbDrcEntry.path)
          ? pcbDrcEntry.path.trim()
          : pcbExports !== null && isNonEmptyString(pcbExports.drc_report)
            ? pcbExports.drc_report.trim()
            : isNonEmptyString(pcb.drc_report)
              ? pcb.drc_report.trim()
              : null;
      let pcbDrcClean = false;
      let pcbDrcDetail = 'PCB DRC artifact missing';
      let drcDoc: Record<string, unknown> | null = null;
      if (pcbDrcPath !== null) {
        const abs = resolve(root, pcbDrcPath);
        if (existsSync(abs)) {
          drcDoc = readJsonObject(abs);
          const summary = drcSummary(drcDoc);
          const nonEmpty = readFileSync(abs, 'utf8').trim().length > 0;
          pcbDrcClean = nonEmpty && summary.clean;
          pcbDrcDetail = `${pcbDrcPath} ${summary.errors ?? '?'} error(s) / ${
            summary.warnings ?? '?'
          } warning(s)${summary.clean ? ' (clean)' : ''}`;
        } else {
          pcbDrcDetail = `${pcbDrcPath} missing on disk`;
        }
      }
      if (pcbDrcClean) {
        const outline = drcDoc !== null && isRecord(drcDoc.board_outline) ? drcDoc.board_outline : null;
        const sizeMm =
          outline !== null && Array.isArray(outline.size_mm)
            ? outline.size_mm.filter((value): value is number => typeof value === 'number')
            : [];
        const layers = outline !== null && typeof outline.layers === 'number' ? outline.layers : null;
        const components =
          drcDoc !== null && typeof drcDoc.components === 'number'
            ? drcDoc.components
            : typeof pcb.components === 'number'
              ? pcb.components
              : null;
        const copper =
          drcDoc !== null && typeof drcDoc.copper_lines === 'number'
            ? drcDoc.copper_lines
            : typeof pcb.copper_lines === 'number'
              ? pcb.copper_lines
              : null;
        const routing = drcDoc !== null && isRecord(drcDoc.routing) ? drcDoc.routing : null;
        const routed =
          routing !== null && typeof routing.auto_routed_nets === 'number' ? routing.auto_routed_nets : null;
        const totalNets = routing !== null && typeof routing.total_nets === 'number' ? routing.total_nets : null;
        const details: string[] = [];
        if (sizeMm.length >= 2) details.push(`${layers ?? '?'}-layer ${sizeMm[0]}x${sizeMm[1]} mm`);
        if (components !== null) details.push(`${components} footprints`);
        if (copper !== null) details.push(`${copper} copper segments`);
        if (routed !== null && totalNets !== null) details.push(`${routed}/${totalNets} nets routed`);
        details.push(pcbDrcDetail);
        add({
          severity: 'info',
          code: 'EDA_PCB_ROUTED_DRC_CLEAN',
          ref: pcbFile !== null ? nestedRef(pcbFile) : 'eda/manifest.yaml#pcb',
          expected: 'Routed PCB with clean DRC and fab exports',
          actual: `${details.join('; ')}; pcb status ${pcbStatus || '?'}; artifacts+sha256 in eda/manifest.yaml`,
          next_action: 'None for PROOF; keep PCB artifacts/DRC hashes synced with layout changes',
        });
      }
    }
  }

  const seededBench = context.bench.filter((event) => event.seeded === true).length;
  if (context.bench.length === 0) {
    add({
      severity: 'info',
      code: 'BENCH_MISSING',
      ref: 'events/bench.jsonl',
      expected: 'Bench checklist/measurements logged (or PO waiver)',
      actual: 'No bench events recorded',
      next_action: 'Run a bench session or record a PO waiver',
    });
  } else if (seededBench === context.bench.length) {
    add({
      severity: 'info',
      code: 'BENCH_SEEDED_ONLY',
      ref: 'events/bench.jsonl',
      expected: 'Live bench measurements or explicit PO waiver',
      actual: `${context.bench.length} bench step(s), all seeded`,
      next_action: 'Keep seeds labeled; live physical bench only if PO exercises it',
    });
    const benchWaiver = context.decisions.find(
      (decision) =>
        typeof decision.decision === 'string' &&
        /bench/i.test(decision.decision) &&
        /waiv|seeded/i.test(decision.decision),
    );
    add({
      severity: 'info',
      code: 'BENCH_SEEDED_WAIVED',
      ref: 'events/bench.jsonl',
      expected: 'Live bench measurements or explicit PO waiver',
      actual: `${context.bench.length} bench step(s), all seeded${
        benchWaiver !== undefined
          ? `; waiver recorded in decisions/log.jsonl#${String(benchWaiver.topic ?? 'decision')}`
          : '; no live physical bench evidence'
      }`,
      next_action: 'Keep seeds labeled; replay on real hardware only if PO exercises the bench',
    });
  }

  const ordersDir = join(root, 'orders');
  if (existsSync(ordersDir)) {
    for (const entry of readdirSync(ordersDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const rel = `orders/${entry.name}/index.yaml`;
      const order = readYamlObject(join(ordersDir, entry.name, 'index.yaml'));
      if (order === null) continue;
      const mapping = isRecord(order.mapping) ? order.mapping : null;
      const status = typeof mapping?.status === 'string' ? mapping.status : null;
      if (status !== null && status !== 'ok' && status !== 'matched') {
        add({
          severity: 'warning',
          code: 'ORDER_MAPPING_NEEDS_CHECK',
          ref: rel,
          expected: 'Order line ↔ BOM rev ↔ ref mapping resolved',
          actual: `mapping.status: ${status}`,
          next_action: 'Resolve the mapping in the order index manifest',
        });
      } else if (status === 'ok' || status === 'matched') {
        add({
          severity: 'info',
          code: 'ORDER_MAPPING_MATCHED',
          ref: rel,
          expected: 'Order mapping resolved',
          actual: `mapping.status: ${status} (bom_revision ${String(order.bom_revision ?? '?')})`,
          next_action: 'None',
        });
        const mappingNote = mapping !== null && typeof mapping.note === 'string' ? mapping.note : '';
        const seededOrWaived =
          order.seeded === true ||
          (mapping !== null &&
            (mapping.seeded === true || mapping.live_physical_order === 'waived' || /seed|waiv/i.test(mappingNote)));
        if (seededOrWaived) {
          add({
            severity: 'info',
            code: 'ORDER_SEEDED_HISTORICAL_MATCHED',
            ref: rel,
            expected: 'Order line -> BOM rev -> ref mapping resolved or explicitly waived',
            actual: `Mapping status ${status} against BOM rev ${String(
              order.bom_revision ?? mapping?.bom_revision ?? '?',
            )}; seeded historical order preserved; live physical order waived`,
            next_action: 'None for PROOF; never claim seeded order live',
          });
        }
      }
    }
  }

  for (const gap of modelGapAnalysis.gaps) {
    add({
      severity: 'info',
      code: gap.code,
      ref: gap.ref,
      expected: gap.expected,
      actual: gap.actual,
      next_action: gap.next_action,
    });
  }
  for (const finding of modelGapAnalysis.findings) {
    add({
      severity: finding.severity,
      code: finding.code,
      ref: finding.ref,
      expected: finding.expected,
      actual: finding.actual,
      next_action: finding.next_action,
    });
  }

  const offboardRefs: string[] = [];
  for (const part of modelGapAnalysis.parts) {
    const rawSpec = circuitParts[part.ref];
    const spec = isRecord(rawSpec) ? rawSpec : {};
    const explicitOffboard = spec.offBoard !== undefined && spec.offBoard !== null && spec.offBoard !== false;
    if (part.kind === 'jack' || explicitOffboard || /^(?:jack|din5)/i.test(part.type)) {
      offboardRefs.push(part.ref);
    }
  }
  if (offboardRefs.length > 0) {
    const refs = [...new Set(offboardRefs)].sort();
    add({
      severity: 'info',
      code: 'OFFBOARD_OK',
      ref: refs.join(','),
      expected: 'Off-board jack/connector handling in breadboard compile',
      actual: `${refs.length} off-board/connector part(s) (${refs.join(
        ', ',
      )}) detected from circuit types/offBoard offsets; separate terminals compile without breadboard placement`,
      next_action: 'Confirm final jack footprint and enclosure drilling before production build',
    });
  }

  const proofDecision = context.decisions.find((decision) => {
    if (typeof decision.decision !== 'string') return false;
    const topic = typeof decision.topic === 'string' ? decision.topic : '';
    return (
      /proof-only/i.test(decision.decision) &&
      /(?:^|[^a-z0-9])ds-?1(?:[^a-z0-9]|$)/i.test(`${topic} ${decision.decision}`) &&
      /topolog|analog|circuit/i.test(decision.decision)
    );
  });
  if (proofDecision !== undefined && typeof proofDecision.decision === 'string') {
    add({
      severity: 'info',
      code: 'ANALOG_TOPOLOGY_PROOF_ONLY',
      ref: `decisions/log.jsonl#${typeof proofDecision.topic === 'string' ? proofDecision.topic : 'decision'}`,
      expected: 'Production analog topology reviewed before building',
      actual: proofDecision.decision.replace(/\s+/g, ' ').trim().slice(0, 400),
      next_action:
        'Do not build/ship as production hardware without PRODUCT topology review; proof-only netlist remains accepted only for v1 PROOF',
    });
  } else {
    for (const specFile of context.specFiles) {
      let text = '';
      try {
        text = readFileSync(join(root, specFile), 'utf8');
      } catch {
        continue;
      }
      if (
        /proof-only/i.test(text) &&
        /(?:^|[^a-z0-9])ds-?1(?:[^a-z0-9]|$)/i.test(text) &&
        /topolog|analog|circuit/i.test(text)
      ) {
        add({
          severity: 'info',
          code: 'ANALOG_TOPOLOGY_PROOF_ONLY',
          ref: specFile,
          expected: 'Production analog topology reviewed before building',
          actual: `spec marks proof-only DS-1 topology: ${text.replace(/\s+/g, ' ').trim().slice(0, 360)}`,
          next_action:
            'Do not build/ship as production hardware without PRODUCT topology review; proof-only netlist remains accepted only for v1 PROOF',
        });
        break;
      }
    }
  }

  let rev2Decision: Record<string, unknown> | undefined;
  for (let i = context.decisions.length - 1; i >= 0; i--) {
    const decision = context.decisions[i]!;
    if (typeof decision.topic !== 'string') continue;
    const topic = decision.topic.trim();
    if (
      /^rev2\.tap-tempo(?:\.|$)/i.test(topic) &&
      typeof decision.decision === 'string' &&
      decision.decision.trim().length > 0
    ) {
      rev2Decision = decision;
      break;
    }
  }
  if (rev2Decision !== undefined && typeof rev2Decision.decision === 'string') {
    add({
      severity: 'info',
      code: 'REV2_DECISION_CONFIRMED',
      ref: `decisions/log.jsonl#${String(rev2Decision.topic)}`,
      expected: 'Rev-2 decision confirmed by PO (DS-2c)',
      actual: `${rev2Decision.decision.replace(/\s+/g, ' ').trim()}${
        typeof rev2Decision.ts === 'string' ? ` (${rev2Decision.ts})` : ''
      }`,
      next_action: 'None for v1 PROOF',
    });
  }

  for (const event of context.openQuestions) {
    add({
      severity: 'warning',
      code: 'OPEN_QUESTION',
      ref: 'events/session.jsonl',
      expected: 'All open questions resolved or explicitly waived',
      actual: typeof event.body === 'string' ? event.body : 'Unresolved open question',
      next_action: 'Resolve the question in decisions/log.jsonl and mark it resolved in session.jsonl',
    });
  }

  const summary = {
    error: findings.filter((finding) => finding.severity === 'error').length,
    warning: findings.filter((finding) => finding.severity === 'warning').length,
    info: findings.filter((finding) => finding.severity === 'info').length,
  };
  const report: BredbordAuditReport = {
    ts,
    scene: 4,
    report_kind: 'cli-audit',
    seeded: false,
    bom_revision: bomRevision,
    variant,
    circuit,
    findings,
    summary,
  };
  if (options.write === false) return { report, artifact: null, sha256: null };
  const relOut = options.out ?? `reports/bredbord-audit-${ts.slice(0, 10)}.json`;
  const absOut = resolveProjectOutput(root, relOut, { allowedDirs: ['reports'], label: 'Audit output path' });
  const artifact = relative(root, absOut).split('\\').join('/');
  if (existsSync(absOut) && options.force !== true) {
    throw new Error(
      `Audit report already exists (immutable): ${artifact}. Pass --out reports/<new-file>.json or --force to overwrite.`,
    );
  }
  mkdirSync(dirname(absOut), { recursive: true });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  writeFileSync(absOut, text, 'utf8');
  return {
    report,
    artifact,
    sha256: createHash('sha256').update(text).digest('hex'),
  };
};
