// Node-side readers for project/variant build configuration (build medium, desk mode, assembly).

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  isBuildMedium,
  isDeskMode,
  normalizeAssemblyConfig,
  resolveEffectiveBuildConfig,
  type AssemblyConfig,
  type BuildConfigView,
  type BuildMedium,
  type DeskMode,
  type EffectiveBuildConfig,
  type ProjectBuildDefaults,
  type VariantBuildOverrides,
} from '../shared/build-config.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const readYaml = (path: string): Record<string, unknown> | null => {
  if (!existsSync(path)) return null;
  try {
    const parsed: unknown = parseYaml(readFileSync(path, 'utf8'));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export const projectDefaultsFromManifest = (manifest: Record<string, unknown> | null): ProjectBuildDefaults => {
  if (!manifest) return {};
  const buildMedium = isBuildMedium(manifest.build_medium) ? manifest.build_medium : null;
  const deskMode = isDeskMode(manifest.desk) ? manifest.desk : null;
  const assembly = normalizeAssemblyConfig(manifest.assembly);
  return {
    ...(buildMedium !== null ? { buildMedium } : {}),
    ...(deskMode !== null ? { deskMode } : {}),
    ...(Object.keys(assembly).length > 0 ? { assembly } : {}),
  };
};

export const readProjectManifestRaw = (projectDir: string): Record<string, unknown> | null =>
  readYaml(join(resolve(projectDir), 'hwb.yaml'));

export const readProjectBuildDefaults = (
  projectDir: string,
): {
  buildMedium: BuildMedium | null;
  deskMode: DeskMode | null;
  assembly: AssemblyConfig;
} => {
  const defaults = projectDefaultsFromManifest(readProjectManifestRaw(projectDir));
  return {
    buildMedium: defaults.buildMedium ?? null,
    deskMode: defaults.deskMode ?? null,
    assembly: normalizeAssemblyConfig(defaults.assembly),
  };
};

const variantPathFor = (projectDir: string, variantId: string): string | null => {
  for (const ext of ['yaml', 'yml']) {
    const abs = join(resolve(projectDir), 'circuits', `${variantId}.${ext}`);
    if (existsSync(abs)) return abs;
  }
  return null;
};

export const variantOverridesFromDoc = (doc: Record<string, unknown> | null): VariantBuildOverrides => {
  if (!doc) return {};
  const meta = isRecord(doc.meta) ? doc.meta : null;
  if (!meta) return {};
  return {
    buildMedium: isBuildMedium(meta.build_medium) ? meta.build_medium : null,
    assembly: normalizeAssemblyConfig(meta.assembly),
    layout: meta.layout,
    desk: meta.desk,
  };
};

export const readVariantBuildOverrides = (projectDir: string, variantId: string): VariantBuildOverrides => {
  const path = variantPathFor(projectDir, variantId);
  return variantOverridesFromDoc(path ? readYaml(path) : null);
};

export const resolveVariantBuildConfig = (
  projectDir: string,
  variantId: string | null | undefined,
  options: { manifest?: Record<string, unknown> | null } = {},
): EffectiveBuildConfig => {
  const manifest = options.manifest !== undefined ? options.manifest : readProjectManifestRaw(projectDir);
  const defaults = projectDefaultsFromManifest(manifest);
  const variant = variantId ? readVariantBuildOverrides(projectDir, variantId) : {};
  return resolveEffectiveBuildConfig(defaults, variant);
};

export const readBuildConfigView = (projectDir: string, variantId: string | null | undefined): BuildConfigView => {
  const manifest = readProjectManifestRaw(projectDir);
  const defaults = projectDefaultsFromManifest(manifest);
  const variant = variantId ? readVariantBuildOverrides(projectDir, variantId) : {};
  const effective = resolveEffectiveBuildConfig(defaults, variant);
  const metaDesk: DeskMode | null =
    variant.layout === 'netlist'
      ? 'skip'
      : variant.layout === 'desk'
        ? 'auto'
        : variant.desk === 'skip' || variant.desk === 'auto'
          ? variant.desk
          : variant.desk && isRecord(variant.desk) && typeof variant.desk.skip === 'boolean'
            ? variant.desk.skip
              ? 'skip'
              : 'auto'
            : null;
  return {
    project: {
      buildMedium: defaults.buildMedium ?? null,
      deskMode: defaults.deskMode ?? null,
      assembly: normalizeAssemblyConfig(defaults.assembly),
    },
    variant: {
      id: variantId ?? '',
      buildMedium: isBuildMedium(variant.buildMedium) ? variant.buildMedium : null,
      deskMode: metaDesk,
      layout: typeof variant.layout === 'string' ? variant.layout : null,
      assembly: normalizeAssemblyConfig(variant.assembly),
    },
    effective,
  };
};

export const listModuleIds = (projectDir: string): string[] => {
  const dir = join(resolve(projectDir), 'modules');
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name) && !entry.name.startsWith('_'))
      .map((entry) => entry.name.replace(/\.ya?ml$/i, ''))
      .sort();
  } catch {
    return [];
  }
};
