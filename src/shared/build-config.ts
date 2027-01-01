// Project / variant build configuration: build medium, bredbord desk mode, SMD assembly strategy.
// Pure types + resolution shared by the harness, workspace API and browser UI.

import { isRecord } from './guards';

export const BUILD_MEDIA = ['breadboard', 'perfboard', 'pcb'] as const;
export type BuildMedium = (typeof BUILD_MEDIA)[number];

export const DESK_MODES = ['auto', 'skip'] as const;
export type DeskMode = (typeof DESK_MODES)[number];

export const ASSEMBLY_SMD_MODES = ['direct', 'breakout', 'mixed'] as const;
export type AssemblySmd = (typeof ASSEMBLY_SMD_MODES)[number];

export type AssemblyConfig = {
  smd?: AssemblySmd;
  breakouts?: string[];
};

export type BuildConfigSource = 'variant' | 'project' | 'build_medium' | 'default';

export type EffectiveBuildConfig = {
  buildMedium: BuildMedium | null;
  buildMediumSource: 'variant' | 'project' | 'unset';
  /** Effective desk mode (`skip` disables the bredbord 3D desk + geometry LVS). */
  deskMode: DeskMode;
  deskSkipped: boolean;
  deskSource: BuildConfigSource;
  assembly: AssemblyConfig;
  assemblySource: 'variant' | 'project' | 'unset';
};

export type ProjectBuildDefaults = {
  buildMedium?: BuildMedium | null;
  deskMode?: DeskMode | null;
  assembly?: AssemblyConfig | null;
};

export type VariantBuildOverrides = {
  buildMedium?: BuildMedium | null;
  deskMode?: DeskMode | null;
  assembly?: AssemblyConfig | null;
  /**
   * Explicit variant layout/desk signals from YAML:
   * `meta.layout: desk | netlist`, `meta.desk: skip | auto | { skip: boolean }`.
   */
  layout?: unknown;
  desk?: unknown;
};

export type BuildConfigView = {
  project: {
    buildMedium: BuildMedium | null;
    deskMode: DeskMode | null;
    assembly: AssemblyConfig;
  };
  variant: {
    id: string;
    buildMedium: BuildMedium | null;
    deskMode: DeskMode | null;
    layout: string | null;
    assembly: AssemblyConfig;
  };
  effective: EffectiveBuildConfig;
};

export const isBuildMedium = (value: unknown): value is BuildMedium =>
  typeof value === 'string' && (BUILD_MEDIA as readonly string[]).includes(value);

export const isDeskMode = (value: unknown): value is DeskMode =>
  typeof value === 'string' && (DESK_MODES as readonly string[]).includes(value);

export const isAssemblySmd = (value: unknown): value is AssemblySmd =>
  typeof value === 'string' && (ASSEMBLY_SMD_MODES as readonly string[]).includes(value);

/** Normalize an assembly config object from YAML/JSON; invalid entries are ignored for resolution. */
export const normalizeAssemblyConfig = (raw: unknown): AssemblyConfig => {
  if (!isRecord(raw)) return {};
  const out: AssemblyConfig = {};
  if (isAssemblySmd(raw.smd)) out.smd = raw.smd;
  if (Array.isArray(raw.breakouts)) {
    const clean = raw.breakouts
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim());
    if (clean.length > 0) out.breakouts = [...new Set(clean)];
  }
  return out;
};

const hasAssemblyConfig = (config: AssemblyConfig): boolean =>
  config.smd !== undefined || (config.breakouts !== undefined && config.breakouts.length > 0);

/** What a variant's own `meta` says about the desk, or null when it leaves that to the project. */
export const variantExplicitDesk = (layout: unknown, desk: unknown): DeskMode | null => {
  if (layout === 'netlist') return 'skip';
  if (layout === 'desk') return 'auto';
  if (desk === 'skip') return 'skip';
  if (desk === 'auto') return 'auto';
  if (isRecord(desk)) {
    if (desk.skip === true) return 'skip';
    if (desk.skip === false) return 'auto';
  }
  return null;
};

/** The build settings a variant's YAML carries under `meta`. */
export const variantOverridesFromDoc = (doc: { meta?: unknown } | null): VariantBuildOverrides => {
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

export const mergeAssemblyConfig = (
  base: AssemblyConfig | null | undefined,
  override: AssemblyConfig | null | undefined,
): AssemblyConfig => {
  const a = normalizeAssemblyConfig(base);
  const b = normalizeAssemblyConfig(override);
  if (!hasAssemblyConfig(b)) return a;
  return {
    ...a,
    ...b,
    ...(a.breakouts !== undefined || b.breakouts !== undefined ? { breakouts: b.breakouts ?? a.breakouts ?? [] } : {}),
  };
};

/** Resolve effective build medium / desk mode / assembly for a variant. */
export const resolveEffectiveBuildConfig = (
  project: ProjectBuildDefaults,
  variant: VariantBuildOverrides = {},
): EffectiveBuildConfig => {
  const projectMedium = isBuildMedium(project.buildMedium) ? project.buildMedium : null;
  const variantMedium = isBuildMedium(variant.buildMedium) ? variant.buildMedium : null;
  const buildMedium = variantMedium ?? projectMedium;
  const buildMediumSource: EffectiveBuildConfig['buildMediumSource'] =
    variantMedium !== null ? 'variant' : projectMedium !== null ? 'project' : 'unset';

  const projectDesk = isDeskMode(project.deskMode) ? project.deskMode : null;
  const variantDesk = variantExplicitDesk(variant.layout, variant.desk);
  let deskMode: DeskMode;
  let deskSource: BuildConfigSource;
  if (variantDesk !== null) {
    deskMode = variantDesk;
    deskSource = 'variant';
  } else if (projectDesk !== null) {
    deskMode = projectDesk;
    deskSource = 'project';
  } else if (buildMedium === 'pcb') {
    deskMode = 'skip';
    deskSource = 'build_medium';
  } else {
    deskMode = 'auto';
    deskSource = 'default';
  }

  const projectAssembly = normalizeAssemblyConfig(project.assembly);
  const variantAssembly = normalizeAssemblyConfig(variant.assembly);
  const assembly = mergeAssemblyConfig(projectAssembly, variantAssembly);
  const assemblySource: EffectiveBuildConfig['assemblySource'] = hasAssemblyConfig(variantAssembly)
    ? 'variant'
    : hasAssemblyConfig(projectAssembly)
      ? 'project'
      : 'unset';

  return {
    buildMedium,
    buildMediumSource,
    deskMode,
    deskSkipped: deskMode === 'skip',
    deskSource,
    assembly,
    assemblySource,
  };
};

/** Options for project/variant configuration UI. */
export const BUILD_MEDIUM_LABELS: Readonly<Record<BuildMedium, string>> = {
  breadboard: 'Breadboard',
  perfboard: 'Perfboard',
  pcb: 'PCB',
};

export const DESK_MODE_LABELS: Readonly<Record<DeskMode, string>> = {
  auto: 'Desk + LVS on',
  skip: 'PCB-only (desk skipped)',
};

export const ASSEMBLY_SMD_LABELS: Readonly<Record<AssemblySmd, string>> = {
  direct: 'SMD footprints directly on PCB',
  breakout: 'SMD parts on breakout adapters',
  mixed: 'Mixed (direct + breakout)',
};
