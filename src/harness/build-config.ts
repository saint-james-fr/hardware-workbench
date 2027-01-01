// Node-side readers for project/variant build configuration (build medium, desk mode, assembly).

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readCachedYamlObject } from './file-cache.js';
import { WorkspaceDataError } from './workspace-error.ts';
import { isRecord } from '../shared/guards.ts';
import {
  ASSEMBLY_SMD_MODES,
  BUILD_MEDIA,
  DESK_MODES,
  isAssemblySmd,
  isBuildMedium,
  isDeskMode,
  normalizeAssemblyConfig,
  resolveEffectiveBuildConfig,
  variantExplicitDesk,
  variantOverridesFromDoc,
  type AssemblyConfig,
  type BuildConfigView,
  type BuildMedium,
  type DeskMode,
  type EffectiveBuildConfig,
  type ProjectBuildDefaults,
  type VariantBuildOverrides,
} from '../shared/build-config.js';

const readYaml = (path: string): Record<string, unknown> | null => readCachedYamlObject(path);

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
  return {
    project: {
      buildMedium: defaults.buildMedium ?? null,
      deskMode: defaults.deskMode ?? null,
      assembly: normalizeAssemblyConfig(defaults.assembly),
    },
    variant: {
      id: variantId ?? '',
      buildMedium: isBuildMedium(variant.buildMedium) ? variant.buildMedium : null,
      deskMode: variantExplicitDesk(variant.layout, variant.desk),
      layout: typeof variant.layout === 'string' ? variant.layout : null,
      assembly: normalizeAssemblyConfig(variant.assembly),
    },
    effective,
  };
};

/** Build settings from a request. `undefined` leaves a value alone, `null` clears it. */
export type BuildConfigInput = {
  buildMedium?: BuildMedium | null;
  deskMode?: DeskMode | null;
  assembly?: AssemblyConfig | null;
};

/** Check `buildMedium`, `deskMode` and `assembly` of a request body; throws a 400 that names the bad one. */
export const parseBuildConfigInput = (input: Record<string, unknown>): BuildConfigInput => {
  const out: BuildConfigInput = {};
  const { buildMedium, deskMode, assembly } = input;
  const invalid = (code: string, name: string, value: unknown, allowed: readonly string[]) =>
    new WorkspaceDataError(400, code, `Invalid ${name} ${JSON.stringify(value)} (allowed: ${allowed.join(', ')})`);

  if (buildMedium === null || isBuildMedium(buildMedium)) out.buildMedium = buildMedium;
  else if (buildMedium !== undefined) throw invalid('INVALID_BUILD_MEDIUM', 'buildMedium', buildMedium, BUILD_MEDIA);

  if (deskMode === null || isDeskMode(deskMode)) out.deskMode = deskMode;
  else if (deskMode !== undefined) throw invalid('INVALID_DESK_MODE', 'deskMode', deskMode, DESK_MODES);

  if (assembly === null) out.assembly = null;
  else if (assembly !== undefined) {
    if (!isRecord(assembly)) {
      throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', '`assembly` must be an object with optional smd/breakouts');
    }
    if (assembly.smd !== undefined && !isAssemblySmd(assembly.smd)) {
      throw invalid('INVALID_ASSEMBLY', 'assembly.smd', assembly.smd, ASSEMBLY_SMD_MODES);
    }
    const { breakouts } = assembly;
    if (
      breakouts !== undefined &&
      (!Array.isArray(breakouts) || !breakouts.every((id) => typeof id === 'string' && id.trim()))
    ) {
      throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly.breakouts must be a list of module ids');
    }
    out.assembly = normalizeAssemblyConfig(assembly);
  }
  return out;
};
