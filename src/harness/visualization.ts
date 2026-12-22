import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import { sha256Artifact } from './tool-log.ts';
import { readCachedYamlObject } from './file-cache.ts';
import { apiUrls } from '../shared/urls';
import { isValidVariantName } from '../shared/workspace-settings.js';
import type { RenderEntry, RenderGalleryView, RenderMediaKind } from '../shared/workspace-types';

const fileHashCache = new Map<string, { stamp: string; hash: string }>();
const cachedSha256Artifact = (file: string): string => {
  let stamp = 'missing';
  try {
    const stat = statSync(file, { bigint: true });
    stamp = `${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
  } catch {
    return sha256Artifact(file);
  }
  const cached = fileHashCache.get(file);
  if (cached !== undefined && cached.stamp === stamp) return cached.hash;
  const hash = sha256Artifact(file);
  fileHashCache.set(file, { stamp, hash });
  return hash;
};

export const VISUALIZATION_ADAPTER_IDS = ['none', 'blender'] as const;
export type VisualizationAdapterId = (typeof VISUALIZATION_ADAPTER_IDS)[number];
export const VISUALIZATION_RENDERERS = ['cycles', 'eevee'] as const;
export const VISUALIZATION_DEVICES = ['cpu', 'gpu', 'auto'] as const;
export type VisualizationRenderer = (typeof VISUALIZATION_RENDERERS)[number];
export type VisualizationDevice = (typeof VISUALIZATION_DEVICES)[number];

export type VisualizationAdapterInfo = {
  id: VisualizationAdapterId;
  role: 'visualization';
  headless: boolean;
  notes: string;
};

export const VISUALIZATION_ADAPTER_INFO: readonly VisualizationAdapterInfo[] = [
  {
    id: 'none',
    role: 'visualization',
    headless: false,
    notes: 'Default: no external 3D render adapter configured; project can still use KiCad/desk previews.',
  },
  {
    id: 'blender',
    role: 'visualization',
    headless: true,
    notes:
      'Free Blender + Cycles/EEVEE product visualization path: headless Blender scripts from KiCad GLB/STEP exports; status/sync managed by the harness (hwb visualization status/sync).',
  },
];

export const VISUALIZATION_ADAPTER_SET = new Set<string>(VISUALIZATION_ADAPTER_IDS);
export const isVisualizationAdapterId = (value: unknown): value is VisualizationAdapterId =>
  typeof value === 'string' && VISUALIZATION_ADAPTER_SET.has(value);
export const isVisualizationRenderer = (value: unknown): value is VisualizationRenderer =>
  typeof value === 'string' && (VISUALIZATION_RENDERERS as readonly string[]).includes(value);
export const isVisualizationDevice = (value: unknown): value is VisualizationDevice =>
  typeof value === 'string' && (VISUALIZATION_DEVICES as readonly string[]).includes(value);

export const formatVisualizationAdaptersMarkdown = (): string => {
  const lines = [
    '## Visualization adapters',
    '',
    'Optional product-visualization path, independent from the schematic/PCB EDA adapter pair. Projects without a `visualization` block stay on `none` (never forced).',
    '',
    '| Adapter | Role | Headless | Notes |',
    '| --- | --- | --- | --- |',
  ];
  for (const info of VISUALIZATION_ADAPTER_INFO) {
    lines.push(`| \`${info.id}\` | ${info.role} | ${info.headless ? 'yes' : 'no'} | ${info.notes} |`);
  }
  lines.push('');
  return lines.join('\n');
};

export type VisualizationConfig = {
  adapter: VisualizationAdapterId;
  project_dir: string;
  output_dir: string;
  renderer: VisualizationRenderer;
  device: VisualizationDevice;
  blender_path: string | null;
};

export const DEFAULT_VISUALIZATION_CONFIG: VisualizationConfig = {
  adapter: 'none',
  project_dir: 'visualization',
  output_dir: 'visualization/renders',
  renderer: 'cycles',
  device: 'cpu',
  blender_path: null,
};

export type VisualizationIssue = {
  code: string;
  severity: 'error' | 'warning' | 'info';
  ref: string;
  message: string;
  actual?: string;
  next_action?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const readYamlObject = (path: string): Record<string, unknown> | null => readCachedYamlObject(path);

/** List circuit variant ids present under `circuits/` (`<id>.yaml`/`<id>.yml`), excluding `library`. */
export const listVisualizationVariants = (projectDir: string): string[] => {
  let names: string[];
  try {
    names = readdirSync(join(resolve(projectDir), 'circuits'));
  } catch {
    return [];
  }
  const ids = new Set<string>();
  for (const name of names) {
    const match = /^(.+)\.ya?ml$/i.exec(name);
    if (!match || match[1] === 'library') continue;
    ids.add(match[1]!);
  }
  return [...ids].sort((a, b) => a.localeCompare(b));
};

const normalizeRelDir = (value: string, fallback: string): string => {
  const trimmed = value.trim().replaceAll('\\', '/').replace(/\/+$/, '');
  return trimmed || fallback;
};

/**
 * Parse the variant segment of a `versions/<variant>/<revision>/<file>` path.
 * Root-scoped versions (`versions/<revision>/<file>`) return null; revision ids and
 * variant ids are distinguished by layout depth so root revisions are never misread.
 */
const versionPathVariant = (projectDirRel: string, rel: string): string | null => {
  const prefix = `${projectDirRel}/versions/`;
  if (!rel.startsWith(prefix)) return null;
  const parts = rel.slice(prefix.length).split('/');
  if (parts.length < 3) return null;
  return parts[0] || null;
};

/** Best-effort variant association for paths like `visualization/renders/<variant>/hero.png`. */
const variantFromKnownSegments = (rel: string, knownVariants: ReadonlySet<string>): string | null => {
  const dirs = rel.split('/').slice(0, -1);
  const candidates = [...knownVariants].sort((a, b) => b.length - a.length);
  for (const candidate of candidates) {
    if (dirs.includes(candidate)) return candidate;
  }
  return null;
};

const parseVisualizationFields = (
  raw: Record<string, unknown>,
  refPrefix: string,
  issues: VisualizationIssue[],
): Partial<VisualizationConfig> => {
  const out: Partial<VisualizationConfig> = {};
  if (raw.adapter !== undefined) {
    if (isVisualizationAdapterId(raw.adapter)) out.adapter = raw.adapter;
    else {
      issues.push({
        code: 'HWB_VISUALIZATION_ADAPTER_INVALID',
        severity: 'error',
        ref: `${refPrefix}.adapter`,
        message: `visualization.adapter must be one of: ${VISUALIZATION_ADAPTER_IDS.join(', ')}`,
        actual: String(raw.adapter),
        next_action: 'Set visualization.adapter to none | blender (or remove the visualization block)',
      });
    }
  }
  if (raw.project_dir !== undefined) {
    if (isNonEmptyString(raw.project_dir)) out.project_dir = raw.project_dir.trim();
    else {
      issues.push({
        code: 'HWB_VISUALIZATION_FIELD_INVALID',
        severity: 'error',
        ref: `${refPrefix}.project_dir`,
        message: 'visualization.project_dir must be a non-empty project-relative path',
        actual: JSON.stringify(raw.project_dir),
      });
    }
  }
  if (raw.output_dir !== undefined) {
    if (isNonEmptyString(raw.output_dir)) out.output_dir = raw.output_dir.trim();
    else {
      issues.push({
        code: 'HWB_VISUALIZATION_FIELD_INVALID',
        severity: 'error',
        ref: `${refPrefix}.output_dir`,
        message: 'visualization.output_dir must be a non-empty project-relative path',
        actual: JSON.stringify(raw.output_dir),
      });
    }
  }
  if (raw.renderer !== undefined) {
    if (isVisualizationRenderer(raw.renderer)) out.renderer = raw.renderer;
    else {
      issues.push({
        code: 'HWB_VISUALIZATION_RENDERER_INVALID',
        severity: 'error',
        ref: `${refPrefix}.renderer`,
        message: `visualization.renderer must be one of: ${VISUALIZATION_RENDERERS.join(', ')}`,
        actual: String(raw.renderer),
        next_action: 'Use cycles (recommended) or eevee',
      });
    }
  }
  if (raw.device !== undefined) {
    if (isVisualizationDevice(raw.device)) out.device = raw.device;
    else {
      issues.push({
        code: 'HWB_VISUALIZATION_DEVICE_INVALID',
        severity: 'error',
        ref: `${refPrefix}.device`,
        message: `visualization.device must be one of: ${VISUALIZATION_DEVICES.join(', ')}`,
        actual: String(raw.device),
        next_action: 'Use cpu (headless-safe default), gpu, or auto',
      });
    }
  }
  if (raw.blender_path !== undefined) {
    if (isNonEmptyString(raw.blender_path)) out.blender_path = raw.blender_path.trim();
    else {
      issues.push({
        code: 'HWB_VISUALIZATION_FIELD_INVALID',
        severity: 'error',
        ref: `${refPrefix}.blender_path`,
        message: 'visualization.blender_path must be a non-empty path when set',
        actual: JSON.stringify(raw.blender_path),
      });
    }
  }
  return out;
};

/** Validate the optional `hwb.yaml` `visualization` block. Returns normalized partial config + findings. */
export const validateVisualizationBlock = (
  raw: unknown,
): { config: Partial<VisualizationConfig>; issues: VisualizationIssue[] } => {
  const issues: VisualizationIssue[] = [];
  if (raw === undefined) return { config: {}, issues };
  if (!isRecord(raw)) {
    issues.push({
      code: 'HWB_VISUALIZATION_INVALID',
      severity: 'error',
      ref: 'hwb.yaml#visualization',
      message: 'visualization must be a mapping/object with adapter and optional paths/renderer/device',
      actual: JSON.stringify(raw),
      next_action: 'Set visualization: { adapter: blender, project_dir: visualization, ... } or remove it',
    });
    return { config: {}, issues };
  }
  const config = parseVisualizationFields(raw, 'hwb.yaml#visualization', issues);
  if (config.adapter === 'blender' && raw.project_dir === undefined) config.project_dir = 'visualization';
  if (config.adapter === 'blender' && raw.output_dir === undefined) config.output_dir = 'visualization/renders';
  return { config, issues };
};

export const resolveEffectiveVisualization = (
  projectDir: string,
  options: { hwb?: Record<string, unknown> | null; variant?: string | null } = {},
): VisualizationConfig => {
  const hwb = options.hwb === undefined ? readYamlObject(join(projectDir, 'hwb.yaml')) : options.hwb;
  const raw = hwb && isRecord(hwb.visualization) ? hwb.visualization : {};
  const issues: VisualizationIssue[] = [];
  const base = parseVisualizationFields(raw, 'hwb.yaml#visualization', issues);
  const variant = isNonEmptyString(options.variant) ? options.variant.trim() : null;
  let override: Partial<VisualizationConfig> = {};
  if (variant !== null) {
    const circuit = readYamlObject(join(projectDir, 'circuits', `${variant}.yaml`));
    const meta = circuit && isRecord(circuit.meta) ? circuit.meta : null;
    if (meta && isRecord(meta.visualization)) {
      override = parseVisualizationFields(meta.visualization, `circuits/${variant}.yaml#meta.visualization`, issues);
    }
  }
  const merged = { ...DEFAULT_VISUALIZATION_CONFIG, ...base, ...override };
  if (merged.adapter === 'blender') {
    if (base.project_dir === undefined && override.project_dir === undefined) merged.project_dir = 'visualization';
    if (base.output_dir === undefined && override.output_dir === undefined) merged.output_dir = 'visualization/renders';
  }
  return merged;
};

export type BlenderDetection = {
  configuredPath: string | null;
  found: boolean;
  executable: string | null;
  version: string | null;
  source: string | null;
  candidates: string[];
  headlessSmoke?: { ok: boolean; output?: string; error?: string };
};

/** Locate a free Blender executable and verify `--version` (and optionally a tiny headless import smoke). */
export const detectBlender = (options: { blenderPath?: string | null; smoke?: boolean } = {}): BlenderDetection => {
  const configuredPath = isNonEmptyString(options.blenderPath) ? options.blenderPath.trim() : null;
  const candidates = Array.from(
    new Set(
      [
        configuredPath,
        process.env.HWB_BLENDER_PATH ?? null,
        'blender',
        '/opt/homebrew/bin/blender',
        '/usr/local/bin/blender',
        '/Applications/Blender.app/Contents/MacOS/Blender',
      ].filter((item): item is string => typeof item === 'string' && item.trim().length > 0),
    ),
  );
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8', timeout: 8000 });
    if (probe.error !== undefined || probe.status !== 0) continue;
    const output = `${probe.stdout ?? ''}\n${probe.stderr ?? ''}`;
    const match = /Blender\s+(\d+\.\d+(?:\.\d+)?)/i.exec(output);
    const version = match?.[1] ?? null;
    let source: string | null = null;
    if (configuredPath !== null && candidate === configuredPath) source = 'configured';
    else if (candidate === process.env.HWB_BLENDER_PATH) source = 'env:HWB_BLENDER_PATH';
    else if (candidate === 'blender') source = 'PATH';
    else source = 'default-location';
    const result: BlenderDetection = {
      configuredPath,
      found: true,
      executable: candidate,
      version,
      source,
      candidates,
    };
    if (options.smoke === true) {
      const smokeProbe = spawnSync(
        candidate,
        ['-b', '--factory-startup', '--python-expr', "import bpy; print('HWB_BLENDER_OK')"],
        { encoding: 'utf8', timeout: 25000 },
      );
      const smokeOut = `${smokeProbe.stdout ?? ''}\n${smokeProbe.stderr ?? ''}`;
      const ok = smokeProbe.error === undefined && smokeProbe.status === 0 && smokeOut.includes('HWB_BLENDER_OK');
      result.headlessSmoke = {
        ok,
        ...(ok
          ? {}
          : { error: smokeProbe.error?.message ?? `headless probe failed (exit ${String(smokeProbe.status)})` }),
      };
    }
    return result;
  }
  return {
    configuredPath,
    found: false,
    executable: null,
    version: null,
    source: null,
    candidates,
    ...(options.smoke === true ? { headlessSmoke: { ok: false, error: 'Blender executable not found' } } : {}),
  };
};

type ManifestExportRow = {
  ts: string;
  kind: string;
  path: string;
  sha256: string;
  revision?: string;
};

const readExports = (scope: Record<string, unknown> | null): ManifestExportRow[] => {
  if (scope === null || !Array.isArray(scope.exports)) return [];
  const rows: ManifestExportRow[] = [];
  for (const item of scope.exports) {
    if (!isRecord(item)) continue;
    if (
      typeof item.ts === 'string' &&
      typeof item.kind === 'string' &&
      typeof item.path === 'string' &&
      typeof item.sha256 === 'string'
    ) {
      rows.push({
        ts: item.ts,
        kind: item.kind,
        path: item.path,
        sha256: item.sha256,
        ...(typeof item.revision === 'string' ? { revision: item.revision } : {}),
      });
    }
  }
  return rows;
};

export const visualizationManifestRel = (config: VisualizationConfig): string =>
  `${config.project_dir.replace(/\/+$/, '')}/manifest.yaml`;

const RENDER_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif)$/i;
const RENDER_VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v)$/i;

export const renderMediaForPath = (rel: string): RenderMediaKind => {
  if (RENDER_IMAGE_EXT_RE.test(rel)) return 'image';
  if (RENDER_VIDEO_EXT_RE.test(rel)) return 'video';
  return 'other';
};

const isRenderMediaPath = (rel: string): boolean => renderMediaForPath(rel) !== 'other';

const safeProjectRelative = (raw: string): string | null => {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('/') || trimmed.startsWith('\\') || trimmed.includes('\0')) return null;
  const normalized = trimmed.replaceAll('\\', '/').replace(/^\.\//, '');
  if (!normalized || normalized.split('/').includes('..')) return null;
  return normalized;
};

const isInsideRoot = (root: string, rel: string): boolean => {
  const abs = resolve(root, rel);
  const fromRoot = relative(root, abs);
  return fromRoot !== '' && !fromRoot.startsWith('..') && !isAbsolute(fromRoot);
};

const fileStat = (abs: string): { bytes: number; updatedAt: string } | null => {
  try {
    const stat = statSync(abs);
    if (!stat.isFile()) return null;
    return { bytes: stat.size, updatedAt: stat.mtime.toISOString() };
  } catch {
    return null;
  }
};

const draftFilesIn = (root: string, dirRel: string, depth = 0): string[] => {
  if (depth > 6) return [];
  const absDir = resolve(root, dirRel);
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue;
    const rel = `${dirRel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...draftFilesIn(root, rel, depth + 1));
    else if (entry.isFile() && isRenderMediaPath(rel)) out.push(rel);
  }
  return out;
};

/**
 * Read model for the workspace render gallery: hashed manifest exports (variant-keyed or root),
 * legacy `renders` map entries, missing/mismatched files, and unsynced working drafts under
 * `visualization.output_dir`. Variant association comes from the manifest scope, then from the
 * `versions/<variant>/<revision>/` path layout, then from variant-scoped working directories.
 * Pure read; never mutates the manifest or files.
 */
export const readRenderGallery = (
  projectDir: string,
  options: { variant?: string | null; projectId?: string | null } = {},
): RenderGalleryView => {
  const root = resolve(projectDir);
  const activeVariant = isNonEmptyString(options.variant) ? options.variant.trim() : null;
  const config = resolveEffectiveVisualization(root, { variant: activeVariant });
  const baseConfig = resolveEffectiveVisualization(root, {});
  const projectDirRel = normalizeRelDir(config.project_dir, 'visualization');
  const baseProjectDirRel = normalizeRelDir(baseConfig.project_dir, 'visualization');
  const outputDirRel = normalizeRelDir(config.output_dir, `${projectDirRel}/renders`);
  const baseOutputDirRel = normalizeRelDir(baseConfig.output_dir, `${baseProjectDirRel}/renders`);
  const manifestRel = visualizationManifestRel(config);
  const manifestAbs = join(root, manifestRel);
  const manifestExistsOnDisk = existsSync(manifestAbs);
  const manifest = readYamlObject(manifestAbs);
  const manifestExists = manifest !== null;
  const projectId = isNonEmptyString(options.projectId) ? options.projectId.trim() : null;
  const contentUrl = (rel: string): string | null => (projectId ? apiUrls.workspaceContent(projectId, rel) : null);
  const warnings: string[] = [];
  const entries: RenderEntry[] = [];
  const byPath = new Map<string, RenderEntry>();
  const circuitVariants = listVisualizationVariants(root);
  const manifestVariantIds = manifest && isRecord(manifest.variants) ? Object.keys(manifest.variants) : [];
  const knownVariants = new Set([...circuitVariants, ...manifestVariantIds]);
  for (const variantId of manifestVariantIds) {
    if (!circuitVariants.includes(variantId)) {
      warnings.push(`Manifest scope variants.${variantId} has no matching circuit variant circuits/${variantId}.yaml`);
    }
  }
  const manifestPathScopes = new Map<string, string>();

  if (manifestExistsOnDisk && manifest === null) {
    warnings.push(`${manifestRel} is unreadable YAML and was ignored.`);
  }

  const addEntry = (entry: RenderEntry): void => {
    if (byPath.has(entry.path)) return;
    byPath.set(entry.path, entry);
    entries.push(entry);
  };

  const addManifestScope = (scope: Record<string, unknown>, variantId: string | null): void => {
    const revision = isNonEmptyString(scope.revision) ? scope.revision.trim() : null;
    const scopePaths = new Set<string>();
    const scopeLabel = variantId === null ? 'root' : `variants.${variantId}`;
    const recordManifestPath = (rel: string): void => {
      const existing = manifestPathScopes.get(rel);
      if (existing !== undefined && existing !== scopeLabel) {
        warnings.push(`Render listed in multiple manifest scopes (${existing}, ${scopeLabel}): ${rel}`);
      }
      if (existing === undefined) manifestPathScopes.set(rel, scopeLabel);
    };
    const associatedVariant = (rel: string): string | null => {
      const pathVariant = versionPathVariant(projectDirRel, rel) ?? versionPathVariant(baseProjectDirRel, rel);
      if (variantId !== null) {
        if (pathVariant !== null && pathVariant !== variantId) {
          warnings.push(`Render listed under variants.${variantId} lives under versions/${pathVariant}: ${rel}`);
        }
        return variantId;
      }
      if (pathVariant !== null && knownVariants.has(pathVariant)) {
        warnings.push(
          `Render in root scope lives under versions/${pathVariant}; associate it with variants.${pathVariant}: ${rel}`,
        );
        return pathVariant;
      }
      return null;
    };
    for (const row of readExports(scope)) {
      const rel = safeProjectRelative(row.path);
      if (rel === null || !isInsideRoot(root, rel)) {
        warnings.push(`Ignored manifest render outside the project: ${row.path}`);
        continue;
      }
      scopePaths.add(rel);
      recordManifestPath(rel);
      const associated = associatedVariant(rel);
      const stat = fileStat(join(root, rel));
      if (stat === null) {
        warnings.push(`Render listed in ${manifestRel} is missing on disk: ${rel}`);
        addEntry({
          path: rel,
          url: null,
          kind: row.kind,
          label: row.kind,
          media: renderMediaForPath(rel),
          variant: associated,
          revision: row.revision ?? revision,
          ts: row.ts,
          sha256: row.sha256,
          bytes: null,
          updatedAt: null,
          status: 'missing',
          unsynced: false,
        });
        continue;
      }
      let hashOk = false;
      try {
        hashOk = cachedSha256Artifact(join(root, rel)) === row.sha256;
      } catch {
        hashOk = false;
      }
      if (!hashOk) warnings.push(`Render hash mismatch: ${rel}`);
      addEntry({
        path: rel,
        url: contentUrl(rel),
        kind: row.kind,
        label: row.kind,
        media: renderMediaForPath(rel),
        variant: associated,
        revision: row.revision ?? revision,
        ts: row.ts,
        sha256: row.sha256,
        bytes: stat.bytes,
        updatedAt: stat.updatedAt,
        status: hashOk ? 'synced' : 'hash-mismatch',
        unsynced: false,
      });
    }
    if (isRecord(scope.renders)) {
      for (const [kind, rawPath] of Object.entries(scope.renders)) {
        if (typeof rawPath !== 'string') continue;
        const rel = safeProjectRelative(rawPath);
        if (rel === null || !isInsideRoot(root, rel)) {
          warnings.push(`Ignored manifest render outside the project: ${rawPath}`);
          continue;
        }
        if (scopePaths.has(rel) || byPath.has(rel)) continue;
        recordManifestPath(rel);
        const associated = associatedVariant(rel);
        const stat = fileStat(join(root, rel));
        if (stat === null) {
          warnings.push(`Render listed in ${manifestRel} is missing on disk: ${rel}`);
          addEntry({
            path: rel,
            url: null,
            kind: kind.trim() || rel.split('/').pop() || 'render',
            label: kind,
            media: renderMediaForPath(rel),
            variant: associated,
            revision,
            ts: null,
            sha256: null,
            bytes: null,
            updatedAt: null,
            status: 'missing',
            unsynced: false,
          });
          continue;
        }
        addEntry({
          path: rel,
          url: contentUrl(rel),
          kind: kind.trim() || rel.split('/').pop() || 'render',
          label: kind,
          media: renderMediaForPath(rel),
          variant: associated,
          revision,
          ts: null,
          sha256: null,
          bytes: stat.bytes,
          updatedAt: stat.updatedAt,
          status: 'unverified',
          unsynced: false,
        });
      }
    }
  };

  if (manifest !== null) {
    addManifestScope(manifest, null);
    if (isRecord(manifest.variants)) {
      for (const [variantId, scope] of Object.entries(manifest.variants)) {
        if (isRecord(scope)) addManifestScope(scope, variantId);
      }
    }
  }

  // Working previews are linked to a variant when they live under a variant-specific output_dir
  // override or a `<output_dir>/<variant>/...` folder; shared working previews stay project-wide.
  const variantOutputOwners = new Map<string, string | null>();
  const draftDirs = new Set<string>([baseOutputDirRel, outputDirRel]);
  for (const variantId of circuitVariants) {
    const variantConfig = resolveEffectiveVisualization(root, { variant: variantId });
    const variantOutputDir = normalizeRelDir(
      variantConfig.output_dir,
      `${normalizeRelDir(variantConfig.project_dir, 'visualization')}/renders`,
    );
    draftDirs.add(variantOutputDir);
    if (variantOutputDir !== baseOutputDirRel) {
      const owner = variantOutputOwners.get(variantOutputDir);
      if (owner === undefined) variantOutputOwners.set(variantOutputDir, variantId);
      else if (owner !== variantId) variantOutputOwners.set(variantOutputDir, null);
    }
  }
  const draftVariantFor = (rel: string): string | null => {
    const fromSegments = variantFromKnownSegments(rel, knownVariants);
    if (fromSegments !== null) return fromSegments;
    let bestDir: string | null = null;
    let bestOwner: string | null = null;
    for (const [dir, owner] of variantOutputOwners) {
      if (rel.startsWith(`${dir}/`) && (bestDir === null || dir.length > bestDir.length)) {
        bestDir = dir;
        bestOwner = owner;
      }
    }
    return bestOwner;
  };
  const seenDrafts = new Set<string>();
  for (const dir of [...draftDirs].sort((a, b) => a.localeCompare(b))) {
    for (const rel of draftFilesIn(root, dir)) {
      if (seenDrafts.has(rel) || byPath.has(rel)) continue;
      seenDrafts.add(rel);
      const stat = fileStat(join(root, rel));
      if (stat === null) continue;
      const file = rel.split('/').pop() ?? rel;
      const kind = file.replace(/\.[^.]+$/, '') || 'render';
      addEntry({
        path: rel,
        url: contentUrl(rel),
        kind,
        label: kind,
        media: renderMediaForPath(rel),
        variant: draftVariantFor(rel),
        revision: null,
        ts: null,
        sha256: null,
        bytes: stat.bytes,
        updatedAt: stat.updatedAt,
        status: 'draft',
        unsynced: true,
      });
    }
  }

  const entryTime = (entry: RenderEntry): number => {
    const raw = entry.ts ?? entry.updatedAt;
    const parsed = raw ? Date.parse(raw) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  };
  entries.sort((a, b) => entryTime(b) - entryTime(a) || a.kind.localeCompare(b.kind) || a.path.localeCompare(b.path));

  const scope =
    activeVariant !== null && manifest && isRecord(manifest.variants)
      ? isRecord(manifest.variants[activeVariant])
        ? manifest.variants[activeVariant]
        : null
      : manifest;
  const revision = scope && isNonEmptyString(scope.revision) ? scope.revision.trim() : null;

  return {
    configured: config.adapter !== 'none',
    adapter: config.adapter,
    projectDir: projectDirRel,
    outputDir: outputDirRel,
    manifestPath: manifestRel,
    manifestExists,
    revision,
    activeVariant,
    entries,
    warnings: [...new Set(warnings)],
  };
};

export type VisualizationStatus = {
  adapter: VisualizationAdapterId;
  configured: boolean;
  status:
    | 'unconfigured'
    | 'missing-blender'
    | 'missing-project'
    | 'missing-manifest'
    | 'missing-variant'
    | 'draft'
    | 'ready'
    | 'invalid';
  message: string;
  config: VisualizationConfig;
  blender: BlenderDetection;
  projectDir: string | null;
  manifestPath: string;
  manifestExists: boolean;
  variant: string | null;
  revision: string | null;
  renders: number;
  renderKinds: string[];
  missingFiles: string[];
  hashMismatches: string[];
  findings: VisualizationIssue[];
};

export const visualizationStatus = (
  projectDir: string,
  options: { variant?: string | null; smoke?: boolean } = {},
): VisualizationStatus => {
  const root = resolve(projectDir);
  const variant = isNonEmptyString(options.variant) ? options.variant.trim() : null;
  const config = resolveEffectiveVisualization(root, { variant });
  const manifestRel = visualizationManifestRel(config);
  const manifestAbs = join(root, manifestRel);
  const projectDirRel = normalizeRelDir(config.project_dir, 'visualization');
  const projectDirAbs = join(root, projectDirRel);
  const circuitVariants = listVisualizationVariants(root);
  const blender = detectBlender({
    blenderPath: config.blender_path,
    ...(options.smoke === true ? { smoke: true } : {}),
  });
  const findings: VisualizationIssue[] = [];
  if (variant !== null && !circuitVariants.includes(variant)) {
    findings.push({
      code: 'VISUALIZATION_VARIANT_UNKNOWN',
      severity: 'warning',
      ref: `circuits/${variant}.yaml`,
      message: `Variant ${variant} has no matching circuits/${variant}.yaml`,
      next_action: 'Create the variant or pass an existing variant id',
    });
  }
  const manifest = readYamlObject(manifestAbs);
  const manifestExists = manifest !== null;
  const scope =
    variant !== null && manifest && isRecord(manifest.variants)
      ? isRecord(manifest.variants[variant])
        ? manifest.variants[variant]
        : null
      : manifest;
  const rows = readExports(scope);
  const missingFiles: string[] = [];
  const hashMismatches: string[] = [];
  for (const row of rows) {
    const pathVariant = versionPathVariant(projectDirRel, row.path);
    if (variant !== null && pathVariant !== null && pathVariant !== variant) {
      findings.push({
        code: 'VISUALIZATION_RENDER_VARIANT_MISMATCH',
        severity: 'warning',
        ref: `${manifestRel}#variants.${variant}/${row.path}`,
        message: `Render listed under variants.${variant} lives under versions/${pathVariant}: ${row.path}`,
        next_action: `Move the export under variants.${pathVariant} or re-sync it with --variant ${variant}`,
      });
    } else if (variant === null && pathVariant !== null && circuitVariants.includes(pathVariant)) {
      findings.push({
        code: 'VISUALIZATION_RENDER_VARIANT_MISMATCH',
        severity: 'warning',
        ref: `${manifestRel}#${row.path}`,
        message: `Root-scope render lives under versions/${pathVariant}: ${row.path}`,
        next_action: `Associate it with variants.${pathVariant}`,
      });
    }
    const abs = join(root, row.path);
    if (!existsSync(abs)) {
      missingFiles.push(row.path);
      findings.push({
        code: 'VISUALIZATION_EXPORT_MISSING',
        severity: 'warning',
        ref: `visualization/manifest.yaml#${row.path}`,
        message: `Render export listed in ${manifestRel} is missing on disk: ${row.path}`,
      });
      continue;
    }
    if (cachedSha256Artifact(abs) !== row.sha256) {
      hashMismatches.push(row.path);
      findings.push({
        code: 'VISUALIZATION_EXPORT_HASH_MISMATCH',
        severity: 'error',
        ref: `visualization/manifest.yaml#${row.path}`,
        message: `Render export hash mismatch: ${row.path}`,
      });
    }
  }

  const base: Omit<VisualizationStatus, 'status' | 'message'> = {
    adapter: config.adapter,
    configured: config.adapter !== 'none',
    config,
    blender,
    projectDir: existsSync(projectDirAbs) ? projectDirRel : null,
    manifestPath: manifestRel,
    manifestExists,
    variant,
    revision: scope && isNonEmptyString(scope.revision) ? scope.revision : null,
    renders: rows.length,
    renderKinds: [...new Set(rows.map((row) => row.kind))],
    missingFiles,
    hashMismatches,
    findings,
  };
  if (config.adapter === 'none') {
    return {
      ...base,
      status: 'unconfigured',
      message: 'No visualization adapter configured (hwb.yaml visualization.adapter: blender).',
    };
  }
  if (!blender.found) {
    return {
      ...base,
      status: 'missing-blender',
      message:
        'Blender executable not found. Install free Blender (brew install --cask blender or blender.org) or set visualization.blender_path.',
    };
  }
  if (!existsSync(projectDirAbs)) {
    return { ...base, status: 'missing-project', message: `Visualization directory missing: ${projectDirRel}` };
  }
  if (!manifestExists) {
    return { ...base, status: 'missing-manifest', message: `Visualization manifest missing: ${manifestRel}` };
  }
  if (scope === null) {
    return {
      ...base,
      status: 'missing-variant',
      message: `Manifest ${manifestRel} has no variants.${variant ?? ''} entry`,
    };
  }
  if (hashMismatches.length > 0) {
    return {
      ...base,
      status: 'invalid',
      message: `${hashMismatches.length} render export hash mismatch(es) in ${manifestRel}`,
    };
  }
  if (rows.length === 0) {
    return {
      ...base,
      status: 'draft',
      message: `Visualization adapter ready; no hashed renders synced yet (${manifestRel}).`,
    };
  }
  return {
    ...base,
    status: 'ready',
    message: `${rows.length} hashed render export(s) in ${manifestRel}; Blender ${blender.version ?? '(version unknown)'} at ${blender.executable}.`,
  };
};

export type VisualizationSyncFile = {
  src: string;
  kind: string;
  destName?: string;
};

export type VisualizationSyncResult = {
  revision: string;
  variant: string | null;
  versionDir: string;
  files: Array<{ kind: string; path: string; sha256: string }>;
  manifestPath: string;
  dryRun: boolean;
  unchanged: boolean;
};

const assertSafeRevision = (revision: string): string => {
  const clean = revision.trim();
  if (!/^[\w][\w.-]{0,63}$/.test(clean))
    throw new Error(`Visualization revision id must be alphanumeric (got ${revision})`);
  return clean;
};

/** Copy rendered images/videos into visualization/versions/... and append hashed rows to visualization/manifest.yaml. */
export const syncVisualizationExports = (
  projectDir: string,
  options: {
    revision: string;
    files: VisualizationSyncFile[];
    variant?: string | null;
    dryRun?: boolean;
  },
): VisualizationSyncResult => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  const variant = isNonEmptyString(options.variant) ? options.variant.trim() : null;
  if (variant !== null) {
    if (!isValidVariantName(variant) || variant === 'library') {
      throw new Error(
        `Visualization variant id must be a simple slug (letters, digits, . _ -, max 64; got: ${String(options.variant)})`,
      );
    }
    const available = listVisualizationVariants(root);
    if (!available.includes(variant)) {
      throw new Error(
        `Unknown visualization variant "${variant}" (missing circuits/${variant}.yaml). Project variants: ${available.length > 0 ? available.join(', ') : '(none)'}`,
      );
    }
  }
  const config = resolveEffectiveVisualization(root, { variant });
  if (config.adapter === 'none') {
    throw new Error('hwb.yaml visualization.adapter is not configured (set visualization.adapter: blender)');
  }
  const revision = assertSafeRevision(options.revision);
  if (options.files.length === 0) throw new Error('visualization sync requires at least one --file');
  const baseDir = normalizeRelDir(config.project_dir, 'visualization');
  const versionRel =
    variant !== null ? `${baseDir}/versions/${variant}/${revision}` : `${baseDir}/versions/${revision}`;
  const dryRun = options.dryRun === true;
  const versionsRoot = resolve(root, baseDir, 'versions');
  const planned: Array<{ src: string; kind: string; path: string; absDest: string; sha256: string }> = [];
  const seenDestNames = new Set<string>();
  const seenKinds = new Set<string>();
  for (const file of options.files) {
    const src = resolve(file.src);
    if (!existsSync(src) || !statSync(src).isFile()) throw new Error(`Source file not found: ${file.src}`);
    const destName = file.destName?.trim() || src.split('/').pop() || 'render.png';
    if (/[\\/]/.test(destName) || destName === '.' || destName === '..')
      throw new Error(`Visualization destName must be a filename: ${destName}`);
    if (seenDestNames.has(destName)) throw new Error(`Duplicate visualization destName: ${destName}`);
    const kind = file.kind.trim() || 'render';
    if (seenKinds.has(kind)) throw new Error(`Duplicate visualization kind: ${kind}`);
    seenDestNames.add(destName);
    seenKinds.add(kind);
    const relDest = `${versionRel}/${destName}`;
    const absDest = resolve(root, relDest);
    const relCheck = relative(versionsRoot, absDest);
    if (relCheck.startsWith('..') || relCheck === '' || resolve(absDest) === versionsRoot) {
      throw new Error(`Visualization output must stay under ${baseDir}/versions/ (got ${relDest})`);
    }
    planned.push({ src, kind, path: relDest, absDest, sha256: cachedSha256Artifact(src) });
  }
  const manifestRel = visualizationManifestRel(config);
  const manifestAbs = join(root, manifestRel);
  const manifestOnDiskExists = existsSync(manifestAbs);
  const existingManifest = manifestOnDiskExists ? readYamlObject(manifestAbs) : null;
  if (manifestOnDiskExists && existingManifest === null) {
    throw new Error(`${manifestRel} is unreadable YAML; fix it before syncing renders`);
  }
  const manifest: Record<string, unknown> = existingManifest ?? { adapter: 'blender', renders: [], variants: {} };
  const existingScope =
    variant !== null
      ? isRecord(manifest.variants) && isRecord(manifest.variants[variant])
        ? manifest.variants[variant]
        : null
      : manifest;
  const existingScopeRevision =
    existingScope && isNonEmptyString(existingScope.revision) ? existingScope.revision.trim() : null;
  const existingForRevision = readExports(existingScope).filter(
    (row) => (row.revision ?? existingScopeRevision) === revision,
  );
  const versionDirExists = existsSync(join(root, versionRel));
  let unchanged = false;
  if (existingForRevision.length > 0 || versionDirExists) {
    const existingByKind = new Map(existingForRevision.map((row) => [row.kind, row]));
    const matches =
      existingForRevision.length === planned.length &&
      planned.every((file) => {
        const row = existingByKind.get(file.kind);
        return row !== undefined && row.path === file.path && row.sha256 === file.sha256;
      });
    if (!matches) {
      throw new Error(
        `Visualization revision "${revision}" already exists for ${variant !== null ? `variant ${variant}` : 'the project scope'} (${versionRel}); revisions are immutable — use a new --revision id`,
      );
    }
    unchanged = true;
  }
  const copied = planned.map((file) => ({ kind: file.kind, path: file.path, sha256: file.sha256 }));
  const ts = new Date().toISOString();
  if (!dryRun) {
    for (const file of planned) {
      mkdirSync(join(file.absDest, '..'), { recursive: true });
      let needsCopy = true;
      try {
        if (existsSync(file.absDest) && cachedSha256Artifact(file.absDest) === file.sha256) needsCopy = false;
      } catch {
        needsCopy = true;
      }
      if (needsCopy) copyFileSync(file.src, file.absDest);
    }
    if (!unchanged) {
      manifest.adapter = 'blender';
      let scope: Record<string, unknown>;
      if (variant !== null) {
        const variants = isRecord(manifest.variants) ? { ...manifest.variants } : {};
        scope = isRecord(variants[variant]) ? { ...variants[variant] } : {};
        variants[variant] = scope;
        manifest.variants = variants;
      } else {
        scope = manifest;
      }
      const existing = Array.isArray(scope.exports) ? [...scope.exports] : [];
      scope.exports = [
        ...existing,
        ...copied.map((row) => ({ ts, kind: row.kind, path: row.path, sha256: row.sha256, revision })),
      ];
      const renders: Record<string, string> = {};
      if (isRecord(scope.renders)) {
        for (const [key, value] of Object.entries(scope.renders)) if (typeof value === 'string') renders[key] = value;
      }
      for (const row of copied) renders[row.kind] = row.path;
      scope.renders = renders;
      scope.revision = revision;
      scope.adapter = 'blender';
      scope.project_dir = baseDir;
      mkdirSync(join(manifestAbs, '..'), { recursive: true });
      writeFileSync(manifestAbs, stringifyYaml(manifest));
    }
  }
  return {
    revision,
    variant,
    versionDir: versionRel,
    files: copied,
    manifestPath: manifestRel,
    dryRun,
    unchanged,
  };
};

/** Validate a project's optional visualization manifest/hashes (used by `validateProject`). */
export const validateVisualizationProject = (
  projectDir: string,
  rawManifest: Record<string, unknown> | null,
  findings: VisualizationIssue[],
): void => {
  const hwbVis = rawManifest && isRecord(rawManifest.visualization) ? rawManifest.visualization : null;
  if (hwbVis === null) return;
  const checked = validateVisualizationBlock(hwbVis);
  findings.push(...checked.issues);
  if (checked.config.adapter !== 'blender') return;
  const config: VisualizationConfig = {
    ...DEFAULT_VISUALIZATION_CONFIG,
    ...checked.config,
    adapter: 'blender',
    project_dir: checked.config.project_dir ?? 'visualization',
    output_dir: checked.config.output_dir ?? 'visualization/renders',
  };
  const manifestRel = visualizationManifestRel(config);
  const manifestAbs = join(projectDir, manifestRel);
  if (!existsSync(manifestAbs)) return;
  const manifest = readYamlObject(manifestAbs);
  if (manifest === null) {
    findings.push({
      code: 'VISUALIZATION_MANIFEST_INVALID',
      severity: 'warning',
      ref: manifestRel,
      message: `${manifestRel} is unreadable YAML`,
    });
    return;
  }
  if (isNonEmptyString(manifest.adapter) && manifest.adapter !== 'blender') {
    findings.push({
      code: 'VISUALIZATION_ADAPTER_MISMATCH',
      severity: 'warning',
      ref: manifestRel,
      message: `${manifestRel} declares adapter ${String(manifest.adapter)} but hwb.yaml visualizes with blender`,
    });
  }
  const circuitVariants = listVisualizationVariants(projectDir);
  const circuitVariantSet = new Set(circuitVariants);
  const manifestVariantIds = isRecord(manifest.variants) ? Object.keys(manifest.variants) : [];
  const knownVariants = new Set([...circuitVariants, ...manifestVariantIds]);
  const projectDirRel = normalizeRelDir(config.project_dir, 'visualization');
  const scopes: Array<{ ref: string; scope: Record<string, unknown>; variantId: string | null }> = [];
  if (isRecord(manifest.variants)) {
    for (const [id, scope] of Object.entries(manifest.variants)) {
      if (!isRecord(scope)) continue;
      if (!circuitVariantSet.has(id)) {
        findings.push({
          code: 'VISUALIZATION_MANIFEST_UNKNOWN_VARIANT',
          severity: 'warning',
          ref: `${manifestRel}#variants.${id}`,
          message: `Manifest scope variants.${id} has no matching circuits/${id}.yaml variant`,
          next_action: `Create circuits/${id}.yaml or re-sync/remove the renders under variants.${id}`,
        });
      }
      scopes.push({ ref: `${manifestRel}#variants.${id}`, scope, variantId: id });
    }
  }
  scopes.push({ ref: manifestRel, scope: manifest, variantId: null });
  for (const { ref, scope, variantId } of scopes) {
    const exportsRaw = scope.exports;
    if (exportsRaw === undefined) continue;
    if (!Array.isArray(exportsRaw)) {
      findings.push({
        code: 'VISUALIZATION_MANIFEST_INVALID',
        severity: 'warning',
        ref,
        message: `${ref} exports must be a list`,
      });
      continue;
    }
    for (const row of exportsRaw) {
      if (
        !isRecord(row) ||
        !isNonEmptyString(row.ts) ||
        !isNonEmptyString(row.kind) ||
        !isNonEmptyString(row.path) ||
        !/^[0-9a-f]{64}$/i.test(typeof row.sha256 === 'string' ? row.sha256 : '')
      ) {
        findings.push({
          code: 'VISUALIZATION_MANIFEST_ENTRY_INVALID',
          severity: 'warning',
          ref,
          message: `${ref} export entry needs ts, kind, path, and 64-hex sha256`,
        });
        continue;
      }
      const pathVariant = versionPathVariant(projectDirRel, row.path);
      if (variantId !== null && pathVariant !== null && pathVariant !== variantId) {
        findings.push({
          code: 'VISUALIZATION_RENDER_VARIANT_MISMATCH',
          severity: 'warning',
          ref: `${ref}#${row.path}`,
          message: `Render listed under variants.${variantId} lives under versions/${pathVariant}: ${row.path}`,
          next_action: `Move the export under variants.${pathVariant} or re-sync it with --variant ${variantId}`,
        });
      } else if (variantId === null && pathVariant !== null && knownVariants.has(pathVariant)) {
        findings.push({
          code: 'VISUALIZATION_RENDER_VARIANT_MISMATCH',
          severity: 'warning',
          ref: `${ref}#${row.path}`,
          message: `Root-scope render lives under versions/${pathVariant}: ${row.path}`,
          next_action: `Associate it with variants.${pathVariant}`,
        });
      }
      const abs = join(projectDir, row.path);
      if (!existsSync(abs)) {
        findings.push({
          code: 'VISUALIZATION_EXPORT_MISSING',
          severity: 'warning',
          ref: `${ref}#${row.path}`,
          message: `Render export listed in ${ref} is missing: ${row.path}`,
          next_action: 'Re-sync the rendered files with hwb visualization sync',
        });
      } else if (cachedSha256Artifact(abs) !== row.sha256) {
        findings.push({
          code: 'VISUALIZATION_EXPORT_HASH_MISMATCH',
          severity: 'error',
          ref: `${ref}#${row.path}`,
          message: `Render export hash does not match ${row.path}`,
          next_action: 'Re-sync the rendered files with hwb visualization sync',
        });
      }
    }
  }
};
