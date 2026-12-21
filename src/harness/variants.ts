import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { isValidVariantName } from '../shared/workspace-settings.js';
import {
  isAssemblySmd,
  isBuildMedium,
  isDeskMode,
  normalizeAssemblyConfig,
  type AssemblyConfig,
  type BuildMedium,
  type DeskMode,
} from '../shared/build-config.js';
import { bomVariantCurrentRel } from './bom.js';

export type CreateVariantOptions = {
  id: string;
  name?: string;
  /** Existing variant id to copy parts/nets/unconnected from. */
  from?: string;
  /** Copy desk layout (placement/wires) and other layout fields from --from. */
  copyLayout?: boolean;
  /** Variant build medium override; `null`/undefined keeps project inheritance. */
  buildMedium?: BuildMedium | null;
  /** Variant desk mode override; `null`/undefined keeps project inheritance. */
  deskMode?: DeskMode | null;
  /** Variant SMD assembly strategy; `null` clears, undefined leaves unchanged. */
  assembly?: AssemblyConfig | null;
};

export type CreateVariantResult = {
  id: string;
  name: string;
  path: string;
  bomCurrentPath: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

const ensureProjectRoot = (projectDir: string): string => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) {
    throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  }
  return root;
};

const readProjectName = (root: string): string => {
  try {
    const parsed: unknown = parseYaml(readFileSync(join(root, 'hwb.yaml'), 'utf8'));
    if (isRecord(parsed) && isNonEmptyString(parsed.name)) return parsed.name.trim();
  } catch {
    /* fall back to dir name */
  }
  return root.split('/').filter(Boolean).at(-1) ?? 'project';
};

const findVariantYaml = (root: string, id: string): string | null => {
  for (const ext of ['yaml', 'yml']) {
    const abs = join(root, 'circuits', `${id}.${ext}`);
    if (existsSync(abs)) return abs;
  }
  return null;
};

/** Create a new circuit variant (`circuits/<id>.yaml`) and its variant-scoped BOM pointer. */
export const createProjectVariant = (projectDir: string, options: CreateVariantOptions): CreateVariantResult => {
  const root = ensureProjectRoot(projectDir);
  const id = typeof options.id === 'string' ? options.id.trim() : '';
  if (!isValidVariantName(id) || id === 'library') {
    throw new Error(
      `Variant id must be a simple slug (letters, digits, . _ -, max 64) and not "library": ${String(options.id)}`,
    );
  }
  const projectName = readProjectName(root);
  if (options.buildMedium != null && !isBuildMedium(options.buildMedium)) {
    throw new Error(`buildMedium must be breadboard | perfboard | pcb (got: ${String(options.buildMedium)})`);
  }
  if (options.deskMode != null && !isDeskMode(options.deskMode)) {
    throw new Error(`deskMode must be auto | skip (got: ${String(options.deskMode)})`);
  }
  if (options.assembly != null) {
    const normalizedAssembly = normalizeAssemblyConfig(options.assembly);
    if (options.assembly.smd !== undefined && !isAssemblySmd(options.assembly.smd)) {
      throw new Error(`assembly.smd must be direct | breakout | mixed (got: ${String(options.assembly.smd)})`);
    }
    if (
      options.assembly.breakouts !== undefined &&
      (!Array.isArray(options.assembly.breakouts) ||
        !options.assembly.breakouts.every((id) => typeof id === 'string' && id.trim()))
    ) {
      throw new Error('assembly.breakouts must be a list of module ids');
    }
    if (Object.keys(normalizedAssembly).length !== Object.keys(options.assembly).length) {
      throw new Error('assembly must use valid smd/breakouts values');
    }
  }
  const requestedName = typeof options.name === 'string' && options.name.trim() ? options.name.trim() : null;
  if (requestedName !== null && (requestedName.length > 120 || /[\r\n\0]/.test(requestedName))) {
    throw new Error('Variant name must be a single line of at most 120 characters');
  }
  const target = join(root, 'circuits', `${id}.yaml`);
  if (existsSync(target) || existsSync(join(root, 'circuits', `${id}.yml`))) {
    throw new Error(`Variant already exists: circuits/${id}.yaml`);
  }

  let document: Record<string, unknown>;
  const fromId = typeof options.from === 'string' && options.from.trim() ? options.from.trim() : null;
  if (fromId !== null) {
    if (fromId === id) throw new Error('New variant id must differ from its source variant');
    const sourcePath = findVariantYaml(root, fromId);
    if (sourcePath === null) throw new Error(`Variant not found: circuits/${fromId}.yaml`);
    let parsed: unknown;
    try {
      parsed = parseYaml(readFileSync(sourcePath, 'utf8'));
    } catch (error) {
      throw new Error(
        `Could not parse circuits/${fromId}.yaml: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!isRecord(parsed)) throw new Error(`circuits/${fromId}.yaml root must be an object`);
    document = { ...parsed };
    for (const key of Object.keys(document)) delete document[key];
    const source = parsed;
    document.name = requestedName ?? `${projectName} — ${id}`;
    document.parts = isRecord(source.parts) ? structuredCloneCompat(source.parts) : {};
    document.nets = isRecord(source.nets) ? structuredCloneCompat(source.nets) : {};
    document.unconnected = Array.isArray(source.unconnected) ? structuredCloneCompat(source.unconnected) : [];
    for (const [key, value] of Object.entries(source)) {
      if (key === 'name' || key === 'parts' || key === 'nets' || key === 'unconnected') continue;
      if (!options.copyLayout && (key === 'placement' || key === 'wires')) continue;
      if (!options.copyLayout && key === 'meta' && isRecord(value)) {
        const meta = { ...value };
        delete meta.layout;
        delete meta.build_medium;
        delete meta.assembly;
        if (Object.keys(meta).length > 0) document.meta = meta;
        continue;
      }
      document[key] = structuredCloneCompat(value);
    }
  } else {
    document = {
      name: requestedName ?? `${projectName} — ${id}`,
      parts: {},
      nets: {},
      unconnected: [],
    };
  }

  // Explicit variant overrides live in meta: layout/desk + build_medium + assembly.
  const ensureMeta = (): Record<string, unknown> => {
    if (!isRecord(document.meta)) document.meta = {};
    return document.meta as Record<string, unknown>;
  };
  if (options.buildMedium != null) {
    ensureMeta().build_medium = options.buildMedium;
  }
  if (options.deskMode === 'skip') {
    const meta = ensureMeta();
    meta.layout = 'netlist';
    if (typeof meta.desk === 'string') delete meta.desk;
  } else if (options.deskMode === 'auto') {
    const meta = ensureMeta();
    delete meta.layout;
    meta.desk = 'auto';
  }
  if (options.assembly === null) {
    const meta = ensureMeta();
    delete meta.assembly;
  } else if (options.assembly != null) {
    const normalized = normalizeAssemblyConfig(options.assembly);
    if (Object.keys(normalized).length > 0) ensureMeta().assembly = normalized;
    else delete ensureMeta().assembly;
  }
  if (isRecord(document.meta) && Object.keys(document.meta).length === 0) delete document.meta;

  mkdirSync(join(root, 'circuits'), { recursive: true });
  writeFileSync(
    target,
    `# Variant ${id} — edit parts/nets (agents) or wire on the desk.\n${stringifyYaml(document)}`,
    'utf8',
  );

  const bomCurrentRel = bomVariantCurrentRel(id);
  const bomCurrentAbs = join(root, bomCurrentRel);
  if (!existsSync(bomCurrentAbs)) {
    mkdirSync(join(root, 'bom/variants', id, 'versions'), { recursive: true });
    writeFileSync(
      bomCurrentAbs,
      stringifyYaml({ variant: id, revision: null, reason: 'not initialized', since: null }),
      'utf8',
    );
  }
  return {
    id,
    name: typeof document.name === 'string' ? document.name : `${projectName} — ${id}`,
    path: `circuits/${id}.yaml`,
    bomCurrentPath: bomCurrentRel,
  };
};

const structuredCloneCompat = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
