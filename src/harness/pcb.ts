import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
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
import { resolveProjectOutput } from './safe-path.ts';
import { sha256Artifact } from './tool-log.ts';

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const readYamlObject = (path: string): Record<string, unknown> | null => readCachedYamlObject(path);

const ensureProjectRoot = (projectDir: string): string => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) {
    throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  }
  return root;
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

const gerberInManifest = (manifest: Record<string, unknown> | null): boolean => {
  if (manifest === null) return false;
  const pcbRaw = isRecord(manifest.pcb) ? manifest.pcb : null;
  const pcbExports = pcbRaw && isRecord(pcbRaw.exports) ? pcbRaw.exports : null;
  if (pcbExports) {
    for (const value of Object.values(pcbExports)) {
      if (typeof value === 'string' && /gerber|zip/i.test(value)) return true;
    }
  }
  if (!Array.isArray(manifest.exports)) return false;
  for (const raw of manifest.exports) {
    if (!isRecord(raw)) continue;
    const kind = typeof raw.kind === 'string' ? raw.kind : '';
    const pathValue = typeof raw.path === 'string' ? raw.path : '';
    if (/gerber/i.test(kind) || /gerber/i.test(pathValue)) return true;
  }
  return false;
};

const exportPathsForDrc = (scope: Record<string, unknown> | null): string[] => {
  if (scope === null) return [];
  const paths: string[] = [];
  const push = (value: unknown): void => {
    if (isNonEmptyString(value) && !paths.includes(value.trim())) paths.push(value.trim());
  };
  const pcbRaw = isRecord(scope.pcb) ? scope.pcb : null;
  const pcbExports = pcbRaw && isRecord(pcbRaw.exports) ? pcbRaw.exports : null;
  if (pcbExports) {
    for (const [kind, value] of Object.entries(pcbExports)) {
      if (/drc/i.test(kind) || (typeof value === 'string' && /drc/i.test(value))) push(value);
    }
  }
  if (Array.isArray(scope.exports)) {
    for (const raw of scope.exports) {
      if (!isRecord(raw)) continue;
      const kind = typeof raw.kind === 'string' ? raw.kind : '';
      const pathValue = typeof raw.path === 'string' ? raw.path : '';
      if (/drc/i.test(kind) || /drc/i.test(pathValue)) push(pathValue);
    }
  }
  return paths;
};

/**
 * Best-effort DRC summary for a manifest scope: prefers `pcb.drc`, then parses the
 * versioned DRC report export (KiCad `drc-report.txt`/`.json`, EasyEDA JSON).
 */
export const derivePcbDrc = (projectDir: string, scope: Record<string, unknown> | null): string | null => {
  if (scope === null) return null;
  const pcbRaw = isRecord(scope.pcb) ? scope.pcb : null;
  if (pcbRaw && isNonEmptyString(pcbRaw.drc)) return pcbRaw.drc.trim();
  for (const rel of exportPathsForDrc(scope)) {
    const abs = join(projectDir, rel);
    if (!existsSync(abs)) continue;
    let text: string;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (/\.json$/i.test(rel)) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed)) {
          if (Array.isArray(parsed.violations)) return `Found ${parsed.violations.length} DRC violations`;
          if (Array.isArray(parsed.errors)) return `${parsed.errors.length} errors`;
          if (Array.isArray(parsed.drc)) return `Found ${parsed.drc.length} DRC violations`;
        }
      } catch {
        // Fall through to the text parser.
      }
    }
    const violations = /Found\s+(\d+)\s+DRC violations/i.exec(text);
    if (violations) return `Found ${violations[1]} DRC violations`;
    const errors = /\b(\d+)\s+(?:fatalError\/)?errors?\b/i.exec(text);
    if (errors) return `${errors[1]} errors`;
    const line = text
      .split(/\r?\n/)
      .map((item) => item.trim())
      .find(Boolean);
    if (line) return line;
  }
  return null;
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
  const hwb = readYamlObject(join(root, 'hwb.yaml'));
  const variantId = isNonEmptyString(variant) ? variant.trim() : null;
  const effective = resolveEffectiveEda(root, { hwb, variant: variantId });
  const adapter = effective.adapters.pcb;
  const projectDirRel = effective.project_dir;
  const manifestRel = 'eda/manifest.yaml';
  const manifestAbs = join(root, manifestRel);
  const manifestExists = existsSync(manifestAbs);
  const manifest = readYamlObject(manifestAbs);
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
      message: 'PCB source present but no Gerber export recorded in manifest',
    };
  }
  if (!pcbExists && declaredPcb === null) {
    return {
      ...base,
      status: 'missing-pcb',
      message: `${manifestRel} matches ${adapter} but no PCB source is declared under pcb.source`,
    };
  }
  return {
    ...base,
    status: gerberPresent ? 'ready' : 'draft',
    message: gerberPresent
      ? `${manifestRel} matches ${adapter} with fab exports`
      : `${manifestRel} matches ${adapter}; add exports before fab order`,
  };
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

  const gated = options.variant?.trim();
  if (!options.fabCheckWaiver?.trim() && options.files.some((file) => /gerber|drill|pick|cpl|pos/i.test(file.kind))) {
    const manifestPath = join(root, 'eda/manifest.yaml');
    const variants = existsSync(manifestPath) ? readCachedYamlObject(manifestPath)?.variants : null;
    if (!gated && isRecord(variants) && Object.keys(variants).length > 0) {
      throw new Error('Fab files of a project with variants need --variant <id>, so that pcb fab-check can run.');
    }
    const { fabCheck } = pcbEmitReport(root, gated ?? null);
    if (fabCheck?.status === 'fail') {
      throw new Error(
        `Refusing to sync fab files: pcb fab-check reports ${fabCheck.errors} error(s). Run \`hwb pcb fab-check --variant ${gated}\` and fix them, or pass --waive-fab-check <reason>.`,
      );
    }
  }

  for (const file of options.files) {
    const src = resolve(file.src);
    if (!existsSync(src) || !statSync(src).isFile()) {
      throw new Error(`Source file not found: ${file.src}`);
    }
    const destName = file.destName?.trim() || src.split('/').pop() || 'export.bin';
    const relDest = `${versionRel}/${destName}`;
    const absDest = dryRun
      ? resolveProjectOutput(root, relDest, { allowedDirs: PCB_OUTPUT_DIRS })
      : resolveProjectOutput(root, relDest, { allowedDirs: PCB_OUTPUT_DIRS });
    if (!dryRun) {
      mkdirSync(join(absDest, '..'), { recursive: true });
      copyFileSync(src, absDest);
    }
    const sha256 = sha256Artifact(dryRun ? src : absDest);
    const kind = file.kind.trim() || 'pcb-export';
    copied.push({ kind, path: relDest, sha256 });
    pcbExportMap[kind] = relDest;
  }

  const manifestRel = 'eda/manifest.yaml';
  const manifestAbs = join(root, manifestRel);
  const manifest = readYamlObject(manifestAbs);
  if (manifest === null) throw new Error(`${manifestRel} is missing or unreadable`);
  const variantId = isNonEmptyString(options.variant) ? options.variant.trim() : null;

  const exportRows = copied.map((row) => ({ ts, kind: row.kind, path: row.path, sha256: row.sha256 }));
  if (!dryRun) {
    const scope = mutableManifestScopeForVariant(manifest, variantId);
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
