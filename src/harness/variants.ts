import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { isValidVariantName } from '../shared/workspace-settings.js';
import { bomVariantCurrentRel } from './bom.js';

export type CreateVariantOptions = {
  id: string;
  name?: string;
  /** Existing variant id to copy parts/nets/unconnected from. */
  from?: string;
  /** Copy desk layout (placement/wires) and other layout fields from --from. */
  copyLayout?: boolean;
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
export const createProjectVariant = (
  projectDir: string,
  options: CreateVariantOptions,
): CreateVariantResult => {
  const root = ensureProjectRoot(projectDir);
  const id = typeof options.id === 'string' ? options.id.trim() : '';
  if (!isValidVariantName(id) || id === 'library') {
    throw new Error(
      `Variant id must be a simple slug (letters, digits, . _ -, max 64) and not "library": ${String(options.id)}`,
    );
  }
  const projectName = readProjectName(root);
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
