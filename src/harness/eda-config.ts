import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

export const EDA_ADAPTER_IDS = ['easyeda-mcp', 'kicad', 'skidl', 'import-only'] as const;
export const EDA_GIT_POLICIES = ['track', 'ignore', 'manifest_only'] as const;

export type EdaAdapterId = (typeof EDA_ADAPTER_IDS)[number];
export type EdaGitPolicy = (typeof EDA_GIT_POLICIES)[number];

export const isEdaAdapterId = (value: unknown): value is EdaAdapterId =>
  typeof value === 'string' && (EDA_ADAPTER_IDS as readonly string[]).includes(value);

export const isEdaGitPolicy = (value: unknown): value is EdaGitPolicy =>
  typeof value === 'string' && (EDA_GIT_POLICIES as readonly string[]).includes(value);

const adapterFamily = (id: string): string => {
  if (id === 'kicad' || id === 'skidl') return 'kicad';
  return id;
};

/** True when a manifest adapter is compatible with the configured schematic/PCB adapter (KiCad family shares kicad/skidl). */
export const adaptersCompatible = (manifestAdapter: string, effectiveAdapter: string): boolean =>
  manifestAdapter === effectiveAdapter || adapterFamily(manifestAdapter) === adapterFamily(effectiveAdapter);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const readYamlObject = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const VARIANT_ID_PATTERN = /^[A-Za-z0-9][\w.-]*$/;

/** Per-variant EDA overrides read from `circuits/<variant>.yaml` → `meta.eda`. */
export type EdaVariantOverrides = {
  adapters?: {
    schematic?: string;
    pcb?: string;
  };
  project_dir?: string;
  project_name?: string;
  git_policy?: string;
};

export type EffectiveEdaConfig = {
  variant: string | null;
  adapters: { schematic: string | null; pcb: string | null };
  project_dir: string | null;
  project_name: string | null;
  git_policy: string | null;
};

/**
 * Read the optional `meta.eda` block of a variant circuit YAML.
 * Shape:
 *   meta:
 *     eda:
 *       adapters: { schematic: skidl, pcb: kicad }
 *       project_dir: eda/clocker-kicad
 *       project_name: clocker-kicad
 *       git_policy: track
 */
export const readVariantEdaOverrides = (projectDir: string, variant: string): EdaVariantOverrides => {
  const clean = variant.trim();
  if (!VARIANT_ID_PATTERN.test(clean)) return {};
  const doc = readYamlObject(join(projectDir, 'circuits', `${clean}.yaml`));
  const meta = doc && isRecord(doc.meta) ? doc.meta : null;
  const eda = meta && isRecord(meta.eda) ? meta.eda : null;
  if (eda === null) return {};
  const overrides: EdaVariantOverrides = {};
  const adaptersRaw = isRecord(eda.adapters) ? eda.adapters : null;
  if (adaptersRaw !== null) {
    const adapters: { schematic?: string; pcb?: string } = {};
    if (isNonEmptyString(adaptersRaw.schematic)) adapters.schematic = adaptersRaw.schematic.trim();
    if (isNonEmptyString(adaptersRaw.pcb)) adapters.pcb = adaptersRaw.pcb.trim();
    if (adapters.schematic !== undefined || adapters.pcb !== undefined) overrides.adapters = adapters;
  }
  if (isNonEmptyString(eda.project_dir)) overrides.project_dir = eda.project_dir.trim();
  if (isNonEmptyString(eda.project_name)) overrides.project_name = eda.project_name.trim();
  if (isNonEmptyString(eda.git_policy)) overrides.git_policy = eda.git_policy.trim();
  return overrides;
};

/**
 * Resolve the effective EDA configuration for a project (and optional variant).
 * Project-level `hwb.yaml` `adapters` / `eda` remain defaults; `meta.eda` on the
 * selected variant overrides individual fields.
 */
export const resolveEffectiveEda = (
  projectDir: string,
  options: { hwb?: Record<string, unknown> | null; variant?: string | null } = {},
): EffectiveEdaConfig => {
  const hwb = options.hwb === undefined ? readYamlObject(join(projectDir, 'hwb.yaml')) : options.hwb;
  const hwbAdapters = hwb && isRecord(hwb.adapters) ? hwb.adapters : null;
  const hwbEda = hwb && isRecord(hwb.eda) ? hwb.eda : null;
  const variant = isNonEmptyString(options.variant) ? options.variant.trim() : null;
  const overrides = variant !== null ? readVariantEdaOverrides(projectDir, variant) : {};
  const oAdapters = overrides.adapters ?? {};

  const pickAdapter = (key: 'schematic' | 'pcb'): string | null => {
    const overridden = oAdapters[key];
    if (overridden !== undefined) return overridden;
    const base = hwbAdapters?.[key];
    return isNonEmptyString(base) ? base.trim() : null;
  };

  return {
    variant,
    adapters: { schematic: pickAdapter('schematic'), pcb: pickAdapter('pcb') },
    project_dir:
      overrides.project_dir ?? (isNonEmptyString(hwbEda?.project_dir) ? hwbEda.project_dir.trim() : null),
    project_name:
      overrides.project_name ?? (isNonEmptyString(hwb?.name) ? hwb.name.trim() : null),
    git_policy:
      overrides.git_policy ?? (isNonEmptyString(hwbEda?.git_policy) ? hwbEda.git_policy.trim() : null),
  };
};

/**
 * Pick the manifest scope for a variant. When `eda/manifest.yaml` declares a
 * `variants:` map and the selected variant has an entry there, that entry is the
 * variant's manifest; otherwise the legacy top-level manifest is used.
 */
export const manifestScopeForVariant = (
  manifest: Record<string, unknown> | null,
  variant: string | null | undefined,
): Record<string, unknown> | null => {
  if (manifest === null) return null;
  const cleanVariant = isNonEmptyString(variant) ? variant.trim() : null;
  if (cleanVariant !== null && isRecord(manifest.variants)) {
    const entry = manifest.variants[cleanVariant];
    if (isRecord(entry)) return entry;
  }
  return manifest;
};

/** Mutable manifest scope for writes (export-sync); throws when a variant entry is missing in a variant-keyed manifest. */
export const mutableManifestScopeForVariant = (
  manifest: Record<string, unknown>,
  variant: string | null | undefined,
): Record<string, unknown> => {
  const cleanVariant = isNonEmptyString(variant) ? variant.trim() : null;
  if (cleanVariant !== null && isRecord(manifest.variants)) {
    const entry = manifest.variants[cleanVariant];
    if (isRecord(entry)) return entry;
    throw new Error(
      `eda/manifest.yaml declares variants but has no variants.${cleanVariant} entry; add one before syncing exports`,
    );
  }
  return manifest;
};
