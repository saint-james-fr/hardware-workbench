// Workspace settings + project lifecycle (scaffold / delete / project roots).

import { atomicWriteFile } from '../atomic-write';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { isContainedPath } from '../datasheet';
import { createProject } from '../project';
import { projectRoots } from '../project-registry';
import {
  DEFAULT_WORKSPACE_SETTINGS,
  EDA_GIT_POLICIES,
  GATE_STRICTNESS,
  PROJECT_ADAPTERS,
  TOOL_KEYS,
  VERIFICATION_MODES,
  cloneWorkspaceSettings,
  defaultWorkspaceSettings,
  isEdaGitPolicy,
  isGateStrictness,
  isProjectAdapterId,
  isVerificationMode,
  isValidVariantName,
  normalizeProjectRoots,
  normalizeWorkspaceSettings,
  type WorkspaceSettings,
} from '../../shared/workspace-settings';
import {
  ASSEMBLY_SMD_MODES,
  BUILD_MEDIA,
  DESK_MODES,
  isAssemblySmd,
  isBuildMedium,
  isDeskMode,
  normalizeAssemblyConfig,
} from '../../shared/build-config';
import type { ProjectSummary } from '../../shared/project-types';
import type { ScaffoldRequest, ScaffoldResult } from '../../shared/workspace-types';
import { WorkspaceDataError, realpathOfExistingAncestor } from './common';
import { isNonEmptyString, isRecord } from '../../shared/guards';

export type ScaffoldOptions = {
  roots?: string[];
  repoRoot?: string | null;
  home?: string;
  /** Workspace defaults used when the request omits adapters / git policy / verification mode. */
  settings?: WorkspaceSettings;
};

export type WorkspaceSettingsOptions = {
  /** Override the settings file path (tests / custom layouts). */
  settingsPath?: string;
};

/** Local workspace settings file (gitignored): defaults for newly scaffolded projects. */
export const workspaceSettingsPath = (root: string): string => {
  const configDir = process.env.HWB_CONFIG_DIR?.trim();
  if (configDir) return path.join(path.resolve(configDir), 'workspace-settings.json');
  return path.join(path.resolve(root), '.hwb', 'workspace-settings.json');
};

const settingsFileFor = (root: string, options: WorkspaceSettingsOptions = {}): string =>
  options.settingsPath !== undefined && options.settingsPath.trim() !== ''
    ? path.resolve(options.settingsPath)
    : workspaceSettingsPath(root);

/** Read workspace defaults; missing or malformed files/fields fall back to template defaults. */
export const readWorkspaceSettings = (root: string, options: WorkspaceSettingsOptions = {}): WorkspaceSettings => {
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(readFileSync(settingsFileFor(root, options), 'utf8'));
  } catch {
    return defaultWorkspaceSettings();
  }
  return normalizeWorkspaceSettings(parsed);
};

const isProjectRootEntry = (value: unknown): value is string => {
  if (!isNonEmptyString(value)) return false;
  const trimmed = value.trim();
  return path.isAbsolute(trimmed) || trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\');
};

const applySettingsInput = (
  base: WorkspaceSettings,
  input: {
    adapters?: unknown;
    edaGitPolicy?: unknown;
    projectRoots?: unknown;
    verificationMode?: unknown;
    buildMedium?: unknown;
    deskMode?: unknown;
    assembly?: unknown;
    defaultVariantName?: unknown;
    authorName?: unknown;
    gateStrictness?: unknown;
    tools?: unknown;
    retention?: unknown;
  },
): WorkspaceSettings => {
  const next = cloneWorkspaceSettings(base);
  if (input.adapters !== undefined) {
    if (!isRecord(input.adapters)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_ADAPTER',
        '`adapters` must be an object with schematic and/or pcb adapter ids',
      );
    }
    for (const key of ['schematic', 'pcb'] as const) {
      const value = input.adapters[key];
      if (value === undefined) continue;
      if (!isProjectAdapterId(value)) {
        throw new WorkspaceDataError(
          400,
          'INVALID_ADAPTER',
          `Invalid ${key} adapter ${JSON.stringify(value)} (allowed: ${PROJECT_ADAPTERS.join(', ')})`,
        );
      }
      next.adapters[key] = value;
    }
  }
  if (input.edaGitPolicy !== undefined) {
    if (!isEdaGitPolicy(input.edaGitPolicy)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_GIT_POLICY',
        `Invalid edaGitPolicy ${JSON.stringify(input.edaGitPolicy)} (allowed: ${EDA_GIT_POLICIES.join(', ')})`,
      );
    }
    next.edaGitPolicy = input.edaGitPolicy;
  }
  if (input.projectRoots !== undefined) {
    if (!Array.isArray(input.projectRoots) || input.projectRoots.some((entry) => !isProjectRootEntry(entry))) {
      throw new WorkspaceDataError(
        400,
        'INVALID_PROJECT_ROOTS',
        '`projectRoots` must be an array of absolute or ~/... folder paths',
      );
    }
    next.projectRoots = normalizeProjectRoots(input.projectRoots);
  }
  if (input.verificationMode !== undefined) {
    if (!isVerificationMode(input.verificationMode)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_VERIFICATION_MODE',
        `Invalid verificationMode ${JSON.stringify(input.verificationMode)} (allowed: ${VERIFICATION_MODES.join(', ')})`,
      );
    }
    next.verificationMode = input.verificationMode;
  }
  if (input.buildMedium !== undefined) {
    if (input.buildMedium === null) next.buildMedium = null;
    else if (isBuildMedium(input.buildMedium)) next.buildMedium = input.buildMedium;
    else {
      throw new WorkspaceDataError(
        400,
        'INVALID_BUILD_MEDIUM',
        `Invalid buildMedium ${JSON.stringify(input.buildMedium)} (allowed: ${BUILD_MEDIA.join(', ')})`,
      );
    }
  }
  if (input.deskMode !== undefined) {
    if (input.deskMode === null) next.deskMode = null;
    else if (isDeskMode(input.deskMode)) next.deskMode = input.deskMode;
    else {
      throw new WorkspaceDataError(
        400,
        'INVALID_DESK_MODE',
        `Invalid deskMode ${JSON.stringify(input.deskMode)} (allowed: ${DESK_MODES.join(', ')})`,
      );
    }
  }
  if (input.assembly !== undefined) {
    if (input.assembly === null) {
      next.assembly = {};
    } else if (!isRecord(input.assembly)) {
      throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', '`assembly` must be an object with optional smd/breakouts');
    } else {
      const rawAssembly = input.assembly;
      if (rawAssembly.smd !== undefined && !isAssemblySmd(rawAssembly.smd)) {
        throw new WorkspaceDataError(
          400,
          'INVALID_ASSEMBLY',
          `Invalid assembly.smd ${JSON.stringify(rawAssembly.smd)} (allowed: ${ASSEMBLY_SMD_MODES.join(', ')})`,
        );
      }
      if (
        rawAssembly.breakouts !== undefined &&
        (!Array.isArray(rawAssembly.breakouts) ||
          !rawAssembly.breakouts.every((id) => typeof id === 'string' && id.trim()))
      ) {
        throw new WorkspaceDataError(400, 'INVALID_ASSEMBLY', 'assembly.breakouts must be a list of module ids');
      }
      next.assembly = normalizeAssemblyConfig(rawAssembly);
    }
  }
  if (input.defaultVariantName !== undefined) {
    if (typeof input.defaultVariantName !== 'string' || !isValidVariantName(input.defaultVariantName.trim())) {
      throw new WorkspaceDataError(
        400,
        'INVALID_VARIANT_NAME',
        '`defaultVariantName` must be a short variant id (letters, digits, . _ -, e.g. prototype-v1)',
      );
    }
    next.defaultVariantName = input.defaultVariantName.trim();
  }
  if (input.authorName !== undefined) {
    if (
      typeof input.authorName !== 'string' ||
      input.authorName.trim().length > 80 ||
      /[\r\n\0]/.test(input.authorName)
    ) {
      throw new WorkspaceDataError(
        400,
        'INVALID_AUTHOR_NAME',
        '`authorName` must be a single-line string of at most 80 characters (empty clears it)',
      );
    }
    next.authorName = input.authorName.trim();
  }
  if (input.gateStrictness !== undefined) {
    if (!isGateStrictness(input.gateStrictness)) {
      throw new WorkspaceDataError(
        400,
        'INVALID_GATE_STRICTNESS',
        `Invalid gateStrictness ${JSON.stringify(input.gateStrictness)} (allowed: ${GATE_STRICTNESS.join(', ')})`,
      );
    }
    next.gateStrictness = input.gateStrictness;
  }
  if (input.tools !== undefined) {
    if (!isRecord(input.tools)) {
      throw new WorkspaceDataError(400, 'INVALID_TOOLS', '`tools` must be an object of tool paths');
    }
    const allowed = new Set<string>(TOOL_KEYS);
    for (const key of Object.keys(input.tools)) {
      if (!allowed.has(key)) {
        throw new WorkspaceDataError(
          400,
          'INVALID_TOOLS',
          `Unknown tool path key: ${key} (allowed: ${TOOL_KEYS.join(', ')})`,
        );
      }
    }
    for (const key of TOOL_KEYS) {
      const value = input.tools[key];
      if (value === undefined) continue;
      if (typeof value !== 'string' || value.length > 500 || /[\r\n\0]/.test(value)) {
        throw new WorkspaceDataError(
          400,
          'INVALID_TOOLS',
          `\`tools.${key}\` must be a single-line path or command (empty = auto-detect)`,
        );
      }
      next.tools[key] = value.trim();
    }
  }
  if (input.retention !== undefined) {
    if (!isRecord(input.retention)) {
      throw new WorkspaceDataError(400, 'INVALID_RETENTION', '`retention` must be an object');
    }
    const allowed = new Set(['deskHistoryMaxVersions', 'deskHistoryMaxAgeDays']);
    for (const key of Object.keys(input.retention)) {
      if (!allowed.has(key)) {
        throw new WorkspaceDataError(400, 'INVALID_RETENTION', `Unknown retention key: ${key}`);
      }
    }
    for (const key of ['deskHistoryMaxVersions', 'deskHistoryMaxAgeDays'] as const) {
      const value = input.retention[key];
      if (value === undefined) continue;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 100000) {
        throw new WorkspaceDataError(
          400,
          'INVALID_RETENTION',
          `\`retention.${key}\` must be an integer >= 0 (0 = unlimited)`,
        );
      }
      next.retention[key] = value;
    }
  }
  return next;
};

/** Validate + persist workspace defaults; fields omitted merge from the current settings. */
export const writeWorkspaceSettings = (
  root: string,
  input: unknown,
  options: WorkspaceSettingsOptions = {},
): WorkspaceSettings => {
  if (!isRecord(input)) {
    throw new WorkspaceDataError(
      400,
      'INVALID_SETTINGS',
      'Settings body must be a JSON object with adapters and/or edaGitPolicy',
    );
  }
  const next = applySettingsInput(readWorkspaceSettings(root, options), {
    adapters: input.adapters,
    edaGitPolicy: input.edaGitPolicy,
    projectRoots: input.projectRoots,
    verificationMode: input.verificationMode,
    buildMedium: input.buildMedium,
    deskMode: input.deskMode,
    assembly: input.assembly,
    defaultVariantName: input.defaultVariantName,
    authorName: input.authorName,
    gateStrictness: input.gateStrictness,
    tools: input.tools,
    retention: input.retention,
  });
  atomicWriteFile(settingsFileFor(root, options), `${JSON.stringify(next, null, 2)}\n`);
  return next;
};

const expandHome = (dir: string, home: string): string => {
  if (dir === '~') return home;
  if (dir.startsWith('~/') || dir.startsWith(`~${path.sep}`)) {
    return path.join(home, dir.slice(2));
  }
  return dir;
};

/**
 * Project roots for the workspace: `HWB_PROJECT_ROOTS` env override, else roots saved in
 * `.hwb/workspace-settings.json`, else the generic default root.
 */
export const workspaceProjectRoots = (root: string, options: WorkspaceSettingsOptions = {}): string[] => {
  const envRaw = process.env.HWB_PROJECT_ROOTS ?? process.env.HWB_PROJECTS;
  if (envRaw && envRaw.trim()) return projectRoots();
  const configured = readWorkspaceSettings(root, options).projectRoots;
  if (!configured.length) return projectRoots();
  const home = homedir();
  return configured.map((entry) => path.resolve(expandHome(entry.trim(), home)));
};

/** Scaffold a new project via createProject() under a configured project root. */
export const scaffoldWorkspaceProject = (input: ScaffoldRequest, options: ScaffoldOptions = {}): ScaffoldResult => {
  if (!isRecord(input) || !isNonEmptyString(input.dir)) {
    throw new WorkspaceDataError(400, 'INVALID_DIR', 'Scaffold `dir` is required');
  }
  const roots = (options.roots ?? projectRoots()).map((root) => path.resolve(root));
  if (roots.length === 0) {
    throw new WorkspaceDataError(400, 'NO_PROJECT_ROOTS', 'No project roots are configured (HWB_PROJECT_ROOTS)');
  }
  const home = options.home ?? homedir();
  const rawDir = expandHome(input.dir.trim(), home);
  const target = path.isAbsolute(rawDir) ? path.resolve(rawDir) : path.resolve(roots[0]!, rawDir);

  const rootReal = roots.map((root) => {
    const real = realpathOfExistingAncestor(root);
    return real;
  });
  const targetReal = realpathOfExistingAncestor(target);
  const contained = rootReal.some((root) => targetReal !== root && isContainedPath(root, targetReal));
  if (!contained) {
    throw new WorkspaceDataError(
      400,
      'OUTSIDE_ROOTS',
      `The folder must be inside one of your project roots (${roots.join(', ')})`,
    );
  }

  if (existsSync(target)) {
    let isDir = false;
    try {
      isDir = statSync(target).isDirectory();
    } catch {
      isDir = false;
    }
    if (!isDir) {
      throw new WorkspaceDataError(409, 'TARGET_NOT_EMPTY', `Target path exists and is not a directory: ${target}`);
    }
    if (readdirSync(target).length > 0) {
      throw new WorkspaceDataError(409, 'TARGET_NOT_EMPTY', `This folder is not empty: ${target}`);
    }
  }

  const name = isNonEmptyString(input.name) ? input.name.trim() : path.basename(target);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new WorkspaceDataError(
      400,
      'INVALID_NAME',
      `Project name "${name}" is not valid: use lowercase letters, digits and hyphens only`,
    );
  }
  const baseSettings = normalizeWorkspaceSettings(
    options.settings ?? (options.repoRoot ? readWorkspaceSettings(options.repoRoot) : DEFAULT_WORKSPACE_SETTINGS),
  );
  const resolved = applySettingsInput(baseSettings, {
    adapters: input.adapters,
    edaGitPolicy: input.edaGitPolicy,
    verificationMode: input.verificationMode,
    buildMedium: input.buildMedium,
    deskMode: input.deskMode,
    assembly: input.assembly,
  });
  try {
    if (existsSync(target)) rmdirSync(target);
    createProject(target, {
      name,
      ...(options.repoRoot ? { visualizerRepo: options.repoRoot } : {}),
      schematicAdapter: resolved.adapters.schematic,
      pcbAdapter: resolved.adapters.pcb,
      edaGitPolicy: resolved.edaGitPolicy,
      ...(resolved.buildMedium ? { buildMedium: resolved.buildMedium } : {}),
      ...(resolved.deskMode ? { deskMode: resolved.deskMode } : {}),
      ...(Object.keys(resolved.assembly).length > 0 ? { assembly: resolved.assembly } : {}),
      variantName: resolved.defaultVariantName,
      verificationMode: resolved.verificationMode,
      ...(resolved.authorName ? { authorName: resolved.authorName } : {}),
    });
  } catch (error) {
    if (error instanceof WorkspaceDataError) throw error;
    throw new WorkspaceDataError(400, 'SCAFFOLD_FAILED', error instanceof Error ? error.message : String(error));
  }
  return { id: name, dir: target, name };
};

/** Result of moving a project folder to the recoverable `.hwb-trash/` folder under its root. */
export type DeleteWorkspaceProjectResult = {
  ok: true;
  id: string;
  dir: string;
  trashedTo: string;
};

/**
 * Delete a project from the workspace by moving its folder to `<root>/.hwb-trash/<id>-<timestamp>`.
 * The folder is hidden from discovery (dot-prefixed) and stays recoverable on disk.
 * Refuses project roots themselves and paths outside configured roots.
 */
export const deleteWorkspaceProject = (
  project: Pick<ProjectSummary, 'id' | 'name' | 'dir'>,
  options: { roots?: string[]; home?: string; now?: Date } = {},
): DeleteWorkspaceProjectResult => {
  const roots = (options.roots ?? projectRoots()).map((root) => path.resolve(root));
  if (roots.length === 0) {
    throw new WorkspaceDataError(400, 'NO_PROJECT_ROOTS', 'No project roots are configured (HWB_PROJECT_ROOTS)');
  }
  const projectDir = path.resolve(project.dir);
  if (!existsSync(path.join(projectDir, 'hwb.yaml'))) {
    throw new WorkspaceDataError(404, 'PROJECT_NOT_FOUND', `Project folder has no hwb.yaml: ${projectDir}`);
  }
  const projectReal = realpathSync(projectDir);
  let parentRoot: string | null = null;
  for (const root of roots) {
    let rootReal: string;
    try {
      rootReal = realpathSync(root);
    } catch {
      continue;
    }
    if (projectReal === rootReal) {
      throw new WorkspaceDataError(
        400,
        'PROJECT_IS_ROOT',
        `Project "${project.id}" is itself a configured project root (${root}); delete it manually.`,
      );
    }
    if (isContainedPath(rootReal, projectReal)) {
      // Keep the configured root spelling in the returned path (symlinks like /var -> /private/var).
      parentRoot = root;
      break;
    }
  }
  if (parentRoot === null) {
    throw new WorkspaceDataError(
      400,
      'OUTSIDE_ROOTS',
      `Project "${project.id}" is outside configured project roots (${roots.join(', ')})`,
    );
  }
  const trashRoot = path.join(parentRoot, '.hwb-trash');
  mkdirSync(trashRoot, { recursive: true });
  const stamp = (options.now ?? new Date()).toISOString().replace(/[:.]/g, '-');
  let trashedTo = path.join(trashRoot, `${project.id}-${stamp}`);
  let suffix = 1;
  while (existsSync(trashedTo)) trashedTo = path.join(trashRoot, `${project.id}-${stamp}-${suffix++}`);
  try {
    renameSync(projectReal, trashedTo);
  } catch (error) {
    throw new WorkspaceDataError(
      500,
      'DELETE_FAILED',
      `Could not move project folder to trash: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return { ok: true, id: project.id, dir: projectDir, trashedTo };
};
