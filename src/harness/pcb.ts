import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { readCachedYamlObject } from './file-cache.ts';

import { schematicEmitReport } from './schematic.ts';
import type { HeaAuditSummary } from './hea.ts';
import { runFabCheck } from './fab-check.ts';
import {
  adaptersCompatible,
  manifestScopeForVariant,
  mutableManifestScopeForVariant,
  resolveEffectiveEda,
} from './eda-config.ts';
import { resolveProjectOutput, ensureProjectRoot } from './safe-path.ts';
import { sha256Artifact } from './tool-log.ts';
import { isNonEmptyString, isRecord } from '../shared/guards.ts';
import { pcbDrcStatus } from '../shared/pcb-drc.ts';

const PCB_OUTPUT_DIRS = ['pcb/versions'] as const;

export type PcbPlanResult = {
  path: string;
  exists: boolean;
  markdown: string | null;
};

export type PcbEmitStatus =
  | 'ready'
  | 'unconfigured'
  | 'missing-manifest'
  | 'adapter-mismatch'
  | 'schematic-not-ready'
  | 'missing-index'
  | 'missing-pcb'
  | 'missing-exports'
  | 'draft';

export type PcbEmitReport = {
  variant: string | null;
  adapter: string | null;
  projectDir: string | null;
  indexPath: string | null;
  indexExists: boolean;
  pcbPath: string | null;
  pcbExists: boolean;
  manifestPath: string;
  manifestExists: boolean;
  manifestAdapter: string | null;
  revision: string | null;
  pcbStatus: string | null;
  schematicStatus: string | null;
  schematicReady: boolean;
  hea: HeaAuditSummary;
  exports: number;
  gerberPresent: boolean;
  /** DRC summary of the current revision; null without a recorded result. */
  drc: string | null;
  /** Fabrication gate summary; null unless a variant has an existing `.kicad_pcb`. */
  fabCheck: { status: 'pass' | 'fail'; errors: number; warnings: number } | null;
  status: PcbEmitStatus;
  message: string;
};

export type PcbExportSyncFile = {
  /** Absolute path to an export file the agent produced outside the project tree. */
  src: string;
  /** Relative name inside pcb/versions/<revision>/ (default: basename of src). */
  destName?: string;
  /** Manifest export kind (gerber, pick-place, drc-report, …). */
  kind: string;
};

export type PcbExportSyncResult = {
  revision: string;
  versionDir: string;
  files: Array<{ kind: string; path: string; sha256: string }>;
  manifestPath: string;
  dryRun: boolean;
};

const walkFindFirst = (dir: string, suffix: string): string | null => {
  if (!existsSync(dir)) return null;
  const lowerSuffix = suffix.toLowerCase();
  try {
    if (statSync(dir).isFile() && dir.toLowerCase().endsWith(lowerSuffix)) return dir;
  } catch {
    return null;
  }
  let found: string | null = null;
  const visit = (current: string): void => {
    if (found !== null) return;
    let names: string[];
    try {
      names = readdirSync(current);
    } catch {
      return;
    }
    for (const name of names) {
      if (found !== null) return;
      const abs = join(current, name);
      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.isDirectory()) visit(abs);
      else if (st.isFile() && name.toLowerCase().endsWith(lowerSuffix)) found = abs;
    }
  };
  try {
    if (statSync(dir).isDirectory()) visit(dir);
  } catch {
    return null;
  }
  return found;
};

/** Rows of an earlier revision stay in the manifest as history; they say nothing about the current board. */
export const isOtherPcbRevision = (scope: Record<string, unknown> | null, path: string): boolean => {
  const revision = isRecord(scope?.pcb) && isNonEmptyString(scope.pcb.revision) ? scope.pcb.revision.trim() : null;
  const dir = /^pcb\/versions\/([^/]+)\//.exec(path)?.[1];
  return revision !== null && dir !== undefined && dir !== revision;
};

/** Exports of the current PCB revision, from `pcb.exports` and `exports`. */
const currentPcbExports = (scope: Record<string, unknown> | null): Array<{ kind: string; path: string }> => {
  if (scope === null) return [];
  const map = isRecord(scope.pcb) && isRecord(scope.pcb.exports) ? Object.entries(scope.pcb.exports) : [];
  const rows = (Array.isArray(scope.exports) ? scope.exports : []).filter(isRecord);
  return [...map.map(([kind, path]) => ({ kind, path })), ...rows.map(({ kind, path }) => ({ kind, path }))]
    .filter((row): row is { kind: string; path: string } => isNonEmptyString(row.path))
    .map((row) => ({ kind: typeof row.kind === 'string' ? row.kind : '', path: row.path.trim() }))
    .filter((row) => !isOtherPcbRevision(scope, row.path));
};

const gerberInManifest = (scope: Record<string, unknown> | null): boolean =>
  currentPcbExports(scope).some((row) => /gerber/i.test(row.kind) || /gerber|\.zip$/i.test(row.path));

const SCHEMATIC_REPORT = /schematic|(^|[-_/.])(erc|sch)([-_/.]|$)/i;

const exportPathsForDrc = (scope: Record<string, unknown> | null): string[] => [
  ...new Set(
    currentPcbExports(scope)
      .filter((row) => /drc/i.test(row.kind) || /drc/i.test(row.path))
      .filter((row) => !SCHEMATIC_REPORT.test(row.kind) && !SCHEMATIC_REPORT.test(row.path.split('/').pop()!))
      .map((row) => row.path),
  ),
];

/** One line for a DRC report (KiCad `.txt`/`.json`, EasyEDA JSON); KiCad lists open nets and parity errors apart. */
const summarizeDrcReport = (text: string, isJson: boolean): string | null => {
  const summary = (violations: number, unconnected: number, parity: number): string =>
    [
      `Found ${violations} DRC violations`,
      unconnected > 0 ? `${unconnected} unconnected` : '',
      parity > 0 ? `${parity} parity errors` : '',
    ]
      .filter(Boolean)
      .join(', ');
  if (isJson) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed)) {
        const size = (value: unknown): number => (Array.isArray(value) ? value.length : 0);
        if (Array.isArray(parsed.violations)) {
          return summary(parsed.violations.length, size(parsed.unconnected_items), size(parsed.schematic_parity));
        }
        if (Array.isArray(parsed.errors)) return `${parsed.errors.length} errors`;
        if (Array.isArray(parsed.drc)) return `Found ${parsed.drc.length} DRC violations`;
      }
    } catch {
      // Fall through to the text parser.
    }
  }
  const found = (what: string): number | null => {
    const match = new RegExp(`Found\\s+(\\d+)\\s+${what}`, 'i').exec(text);
    return match ? Number(match[1]) : null;
  };
  const violations = found('DRC violations');
  if (violations !== null) return summary(violations, found('unconnected pads') ?? 0, found('Footprint errors') ?? 0);
  const errors = /\b(\d+)\s+(?:fatalError\/)?errors?\b/i.exec(text);
  if (errors) return `${errors[1]} errors`;
  return (
    text
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find(Boolean) ?? null
  );
};

/**
 * DRC summary of the current revision: the result written in `pcb.drc` (one text, or one per board) and every
 * DRC report export. The worst one wins, so a clean report never hides a failing one.
 */
export const derivePcbDrc = (projectDir: string, scope: Record<string, unknown> | null): string | null => {
  const recorded = isRecord(scope?.pcb) ? scope.pcb.drc : null;
  const results = (isRecord(recorded) ? Object.entries(recorded) : [['', recorded] as const])
    .filter(([board]) => board !== 'erc')
    .map(([, value]) => value)
    .filter(isNonEmptyString)
    .map((value) => value.trim());
  for (const rel of exportPathsForDrc(scope)) {
    try {
      const summary = summarizeDrcReport(readFileSync(join(projectDir, rel), 'utf8'), /\.json$/i.test(rel));
      if (summary !== null) results.push(summary);
    } catch {
      // `hwb validate` reports an export that is missing on disk.
    }
  }
  return results.find((result) => pcbDrcStatus(result)?.ok === false) ?? results[0] ?? null;
};

const pcbSuffixesForAdapter = (adapter: string | null): string[] => {
  if (adapter === 'easyeda-mcp') return ['.epcb2'];
  if (adapter === 'kicad' || adapter === 'skidl') return ['.kicad_pcb'];
  return ['.epcb2', '.kicad_pcb'];
};

const findPcbSource = (
  root: string,
  projectDirRel: string | null,
  adapter: string | null,
  declaredPcb: string | null,
): { path: string | null; exists: boolean } => {
  if (declaredPcb !== null) {
    return { path: declaredPcb, exists: existsSync(join(root, declaredPcb)) };
  }
  if (projectDirRel === null) return { path: null, exists: false };
  for (const suffix of pcbSuffixesForAdapter(adapter)) {
    const found = walkFindFirst(join(root, projectDirRel), suffix);
    if (found !== null) {
      return { path: relative(root, found).split('\\').join('/'), exists: true };
    }
  }
  return { path: null, exists: false };
};

const summarizeFabCheck = (root: string, variant: string): PcbEmitReport['fabCheck'] => {
  try {
    const { status, findings } = runFabCheck(root, { variant });
    const errors = findings.filter((finding) => finding.severity === 'error').length;
    return { status, errors, warnings: findings.length - errors };
  } catch {
    // A gate that cannot run has not passed.
    return { status: 'fail', errors: 1, warnings: 0 };
  }
};

export const getPcbPlan = (projectDir: string): PcbPlanResult => {
  const root = ensureProjectRoot(projectDir);
  const rel = 'spec/pcb-plan.md';
  const abs = join(root, rel);
  if (!existsSync(abs)) return { path: rel, exists: false, markdown: null };
  return { path: rel, exists: true, markdown: readFileSync(abs, 'utf8') };
};

export const pcbEmitReport = (projectDir: string, variant?: string | null): PcbEmitReport => {
  const root = ensureProjectRoot(projectDir);
  const hwb = readCachedYamlObject(join(root, 'hwb.yaml'));
  const variantId = isNonEmptyString(variant) ? variant.trim() : null;
  const effective = resolveEffectiveEda(root, { hwb, variant: variantId });
  const adapter = effective.adapters.pcb;
  const projectDirRel = effective.project_dir;
  const manifestRel = 'eda/manifest.yaml';
  const manifestAbs = join(root, manifestRel);
  const manifestExists = existsSync(manifestAbs);
  const manifest = readCachedYamlObject(manifestAbs);
  const scope = manifestScopeForVariant(manifest, variantId);
  const manifestAdapter = scope && isNonEmptyString(scope.adapter) ? scope.adapter : null;
  const pcbRaw = scope && isRecord(scope.pcb) ? scope.pcb : null;
  const revision = pcbRaw && isNonEmptyString(pcbRaw.revision) ? pcbRaw.revision.trim() : null;
  const pcbStatus = pcbRaw && isNonEmptyString(pcbRaw.status) ? pcbRaw.status.trim() : null;
  const declaredPcb = pcbRaw && isNonEmptyString(pcbRaw.source) ? pcbRaw.source.trim() : null;
  const bomRevision = pcbRaw && isNonEmptyString(pcbRaw.bom_revision) ? pcbRaw.bom_revision.trim() : null;
  const drc = derivePcbDrc(root, scope);
  const exportsValue = scope?.exports;
  const exportsCount = Array.isArray(exportsValue) ? exportsValue.length : 0;
  const manifestProjectName = scope && isNonEmptyString(scope.project_name) ? scope.project_name.trim() : null;
  const projectName =
    effective.project_name ?? manifestProjectName ?? root.split('/').filter(Boolean).at(-1) ?? 'project';
  const indexPath =
    adapter === 'easyeda-mcp' && projectDirRel !== null ? `${projectDirRel}/${projectName}.eprj3` : null;
  const indexExists = indexPath !== null && existsSync(join(root, indexPath));
  const schematicReport = schematicEmitReport(root, variantId);
  const schematicReady = schematicReport.status === 'ready';

  const discovered = findPcbSource(root, projectDirRel, adapter, declaredPcb);
  const pcbRel = discovered.path;
  const pcbExists = discovered.exists;
  const gerberPresent = gerberInManifest(scope);

  const base = {
    variant: variantId,
    adapter,
    projectDir: projectDirRel,
    indexPath,
    indexExists,
    pcbPath: pcbRel,
    pcbExists,
    manifestPath: manifestRel,
    manifestExists,
    manifestAdapter,
    revision,
    pcbStatus,
    schematicStatus: schematicReport.status,
    schematicReady,
    hea: schematicReport.hea,
    exports: exportsCount,
    gerberPresent,
    pcbSource: declaredPcb,
    bomRevision,
    drc,
    fabCheck:
      variantId !== null && pcbExists && pcbRel?.endsWith('.kicad_pcb') ? summarizeFabCheck(root, variantId) : null,
  };

  if (adapter === null) {
    return {
      ...base,
      status: 'unconfigured',
      message: variantId
        ? `hwb.yaml / ${variantId} meta.eda adapters.pcb is not configured`
        : 'hwb.yaml adapters.pcb is not configured',
    };
  }
  if (manifest === null) {
    return {
      ...base,
      status: 'missing-manifest',
      message: manifestExists ? `${manifestRel} is unreadable` : `${manifestRel} is missing`,
    };
  }
  if (manifestAdapter !== null && !adaptersCompatible(manifestAdapter, adapter)) {
    return {
      ...base,
      status: 'adapter-mismatch',
      message: `${manifestRel} declares adapter ${manifestAdapter} but ${variantId ? `variant ${variantId}` : 'hwb.yaml'} selects ${adapter}`,
    };
  }
  if (adapter === 'easyeda-mcp') {
    if (!schematicReady) {
      return {
        ...base,
        status: 'schematic-not-ready',
        message: `Schematic gate not ready (${schematicReport.status}): ${schematicReport.message}`,
      };
    }
    if (projectDirRel === null || indexPath === null || !indexExists) {
      return {
        ...base,
        status: 'missing-index',
        message: indexPath
          ? `EasyEDA project index not found: ${indexPath}`
          : variantId
            ? `hwb.yaml / ${variantId} meta.eda project_dir is required for easyeda-mcp`
            : 'hwb.yaml eda.project_dir is required for easyeda-mcp',
      };
    }
    if (!pcbExists) {
      return {
        ...base,
        status: 'missing-pcb',
        message: `No PCB document (.epcb2) under ${projectDirRel}; run Convert to PCB / create board via EasyEDA MCP`,
      };
    }
    if (!gerberPresent) {
      return {
        ...base,
        status: 'missing-exports',
        message: 'PCB exists but no Gerber/fab export is recorded in eda/manifest.yaml yet',
      };
    }
    if (pcbStatus !== null && /draft|wip|pending/i.test(pcbStatus)) {
      return {
        ...base,
        status: 'draft',
        message: `PCB exports present; pcb.status=${pcbStatus} (human review before fab order)`,
      };
    }
    return {
      ...base,
      status: 'ready',
      message: `${pcbRel} is present with hashed fab exports in ${manifestRel}`,
    };
  }

  // KiCad / SKiDL / import-only: honesty = manifest + optional pcb source file
  if (declaredPcb !== null && !pcbExists) {
    return {
      ...base,
      status: 'missing-pcb',
      message: `Declared PCB source not found: ${declaredPcb}`,
    };
  }
  if (!gerberPresent && pcbExists) {
    return {
      ...base,
      status: 'missing-exports',
      message: 'The board is ready. No Gerber files are recorded yet.',
    };
  }
  if (!pcbExists && declaredPcb === null) {
    return {
      ...base,
      status: 'missing-pcb',
      message: `${manifestRel} matches ${adapter} but no PCB source is declared under pcb.source`,
    };
  }
  if (!gerberPresent) {
    return { ...base, status: 'draft', message: `${manifestRel} matches ${adapter}; add exports before fab order` };
  }
  if (base.fabCheck?.status === 'fail') {
    return {
      ...base,
      status: 'draft',
      message: `Gerber files are recorded, but pcb fab-check reports ${base.fabCheck.errors} error(s)`,
    };
  }
  if (pcbDrcStatus(drc)?.ok === false) {
    return { ...base, status: 'draft', message: `Gerber files are recorded, but the DRC result is: ${drc}` };
  }
  return { ...base, status: 'ready', message: `${manifestRel} matches ${adapter} with fab exports` };
};

const assertSafePcbRevision = (revision: string): string => {
  const clean = revision.trim();
  if (!/^[\w][\w.-]{0,63}$/.test(clean)) {
    throw new Error(`PCB revision id must be alphanumeric (got ${revision})`);
  }
  return clean;
};

const appendManifestExports = (
  manifest: Record<string, unknown>,
  entries: Array<{ ts: string; kind: string; path: string; sha256: string }>,
  revision: string,
  pcbExports: Record<string, string>,
): void => {
  // A re-synced path replaces its old row: the previous hash no longer matches the file on disk.
  const synced = new Set(entries.map((entry) => entry.path));
  const existing = (Array.isArray(manifest.exports) ? manifest.exports : []).filter(
    (row) => !(isRecord(row) && synced.has(String(row.path))),
  );
  manifest.exports = [...existing, ...entries];
  const pcb = isRecord(manifest.pcb) ? { ...manifest.pcb } : {};
  if (isNonEmptyString(pcb.revision) && pcb.revision.trim() !== revision) {
    // The DRC result and the files belong to the board that was current until now.
    delete pcb.drc;
    delete pcb.exports;
  }
  pcb.revision = revision;
  pcb.exports = { ...(isRecord(pcb.exports) ? pcb.exports : {}), ...pcbExports };
  if (!isNonEmptyString(pcb.status)) pcb.status = 'draft';
  manifest.pcb = pcb;
};

/** Copy agent-produced fab files into pcb/versions/<revision>/ and append hashed rows to eda/manifest.yaml. */
export const syncPcbExports = (
  projectDir: string,
  options: {
    revision: string;
    files: PcbExportSyncFile[];
    dryRun?: boolean;
    pcbStatus?: string;
    variant?: string | null;
    /** Reason for syncing fab files although `pcb fab-check` reports errors. */
    fabCheckWaiver?: string;
  },
): PcbExportSyncResult => {
  const root = ensureProjectRoot(projectDir);
  const revision = assertSafePcbRevision(options.revision);
  if (options.files.length === 0) throw new Error('pcb export-sync requires at least one --file');
  const versionRel = `pcb/versions/${revision}`;
  const copied: Array<{ kind: string; path: string; sha256: string }> = [];
  const pcbExportMap: Record<string, string> = {};
  const ts = new Date().toISOString();
  const dryRun = options.dryRun === true;

  const manifestRel = 'eda/manifest.yaml';
  const manifestAbs = join(root, manifestRel);
  const manifest = structuredClone(readCachedYamlObject(manifestAbs));
  if (manifest === null) throw new Error(`${manifestRel} is missing or unreadable`);
  const variantId = isNonEmptyString(options.variant) ? options.variant.trim() : null;
  const isFabFile = (file: PcbExportSyncFile): boolean =>
    /gerber|gbr|drill|drl|excellon|pick|place|cpl|pos|bom|fab|zip/i.test(file.kind) ||
    (!/report|drc|erc/i.test(file.kind) && /\.(zip|gbr|drl|xln|g[tbm][a-z0-9])$/i.test(file.destName ?? file.src));

  if (!options.fabCheckWaiver?.trim() && options.files.some(isFabFile)) {
    if (variantId === null && isRecord(manifest.variants) && Object.keys(manifest.variants).length > 0) {
      throw new Error('Fab files of a project with variants need --variant <id>, so that pcb fab-check can run.');
    }
    const { fabCheck, adapter } = pcbEmitReport(root, variantId);
    if (fabCheck?.status === 'fail') {
      throw new Error(
        `Refusing to sync fab files: pcb fab-check reports ${fabCheck.errors} error(s). Run \`hwb pcb fab-check --variant ${variantId}\` and fix them, or pass --waive-fab-check <reason>.`,
      );
    }
    if (fabCheck === null && (adapter === 'kicad' || adapter === 'skidl')) {
      throw new Error(
        'Refusing to sync fab files: pcb fab-check could not run. Pass --variant <id> and declare its board in pcb.source, or pass --waive-fab-check <reason>.',
      );
    }
  }

  // Check every file before the first copy, so a refused call leaves nothing behind.
  const scope = mutableManifestScopeForVariant(manifest, variantId);
  const otherScopes = [manifest, ...(isRecord(manifest.variants) ? Object.values(manifest.variants) : [])].filter(
    (other): other is Record<string, unknown> => isRecord(other) && other !== scope,
  );
  const plan = options.files.map((file) => {
    const src = resolve(file.src);
    if (!existsSync(src) || !statSync(src).isFile()) throw new Error(`Source file not found: ${file.src}`);
    const path = `${versionRel}/${file.destName?.trim() || basename(src)}`;
    return {
      src,
      path,
      kind: file.kind.trim() || 'pcb-export',
      dest: resolveProjectOutput(root, path, { allowedDirs: PCB_OUTPUT_DIRS }),
    };
  });
  for (const [index, { path }] of plan.entries()) {
    if (plan.findIndex((other) => other.path === path) !== index) {
      throw new Error(`Two files would be stored as ${path}; give one another name with destName.`);
    }
    if (
      otherScopes.some(
        (other) => Array.isArray(other.exports) && other.exports.some((r) => isRecord(r) && r.path === path),
      )
    ) {
      throw new Error(`${path} already belongs to another variant; use another revision id.`);
    }
  }
  for (const { src, path, kind, dest } of plan) {
    if (!dryRun) {
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(src, dest);
    }
    copied.push({ kind, path, sha256: sha256Artifact(src) });
    pcbExportMap[kind] = path;
  }

  const exportRows = copied.map((row) => ({ ts, kind: row.kind, path: row.path, sha256: row.sha256 }));
  if (!dryRun) {
    appendManifestExports(scope, exportRows, revision, pcbExportMap);
    if (options.pcbStatus?.trim()) {
      const pcb = isRecord(scope.pcb) ? scope.pcb : {};
      pcb.status = options.pcbStatus.trim();
      scope.pcb = pcb;
    }
    writeFileSync(manifestAbs, stringifyYaml(manifest));
  }

  return {
    revision,
    versionDir: versionRel,
    files: copied,
    manifestPath: manifestRel,
    dryRun,
  };
};
