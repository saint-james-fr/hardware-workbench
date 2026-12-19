// Shared path-safety helpers for the harness CLI, MCP server, audit writer and dev APIs.
// Enforcement lives here (not in docs or prompts): every path check rejects raw traversal
// segments, re-checks resolved containment, and rejects symlink escapes for existing roots.

import { existsSync, realpathSync } from 'node:fs';
import { BOM_REVISION_ID } from './bom';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Repo-relative directories MCP circuit/netlist tools may read or write. */
export const REPO_PATH_PREFIXES = ['circuits', 'agent-out'] as const;

/** Project-relative directories where harness commands may write generated artifacts. */
export const PROJECT_OUTPUT_DIRS = [
  'reports',
  'circuits',
  'bom/exports',
  'datasheets',
  'orders',
  'pcb/versions',
] as const;

/** Files that must never be overwritten by generic output paths. */
const PROTECTED_PROJECT_FILES = ['hwb.yaml', 'eda/manifest.yaml'] as const;
const PROTECTED_PROJECT_PREFIXES = ['locks/'] as const;

export const BOM_REVISION_ID_PATTERN = BOM_REVISION_ID;

const isInside = (root: string, abs: string): boolean => {
  const rel = relative(root, abs);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

const checkSymlinkContainment = (root: string, abs: string, label: string): void => {
  if (!existsSync(root)) return;
  const realRoot = realpathSync(root);
  let probe = abs;
  while (!existsSync(probe)) {
    const parent = dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (!existsSync(probe)) return;
  const realProbe = realpathSync(probe);
  if (!isInside(realRoot, realProbe)) {
    throw new Error(`${label} escapes ${root} via a symlink`);
  }
};

/**
 * Validate a relative path: reject absolute paths, `~`, NUL bytes and any `..` segment.
 * Returns a normalized forward-slash relative path (empty/`.` segments collapsed).
 */
export const normalizeRelativePath = (input: string, label = 'Path'): string => {
  if (typeof input !== 'string' || input.trim().length === 0) {
    throw new Error(`${label} must be a non-empty relative path`);
  }
  if (input.includes('\0')) throw new Error(`${label} must not contain a NUL byte`);
  const normalizedSlashes = input.replaceAll('\\', '/');
  if (
    normalizedSlashes.startsWith('/') ||
    /^[A-Za-z]:\//.test(normalizedSlashes) ||
    normalizedSlashes.startsWith('~')
  ) {
    throw new Error(`${label} must be relative to its root (got ${input})`);
  }
  const segments = normalizedSlashes.split('/');
  if (segments.some((segment) => segment === '..')) {
    throw new Error(`${label} must not contain '..' segments (got ${input})`);
  }
  const clean = segments.filter((segment) => segment !== '' && segment !== '.');
  if (clean.length === 0) throw new Error(`${label} is empty (got ${input})`);
  return clean.join('/');
};

/** Resolve `relPath` inside `rootDir` and verify both lexical and symlink containment. */
export const resolveInsideRoot = (
  rootDir: string,
  relPath: string,
  options: { label?: string } = {},
): string => {
  const label = options.label ?? 'Path';
  const root = resolve(rootDir);
  const normalized = normalizeRelativePath(relPath, label);
  const abs = resolve(root, normalized);
  if (!isInside(root, abs)) {
    throw new Error(`${label} escapes ${root}: ${relPath}`);
  }
  if (abs === root) {
    throw new Error(`${label} must name a file inside ${root}: ${relPath}`);
  }
  checkSymlinkContainment(root, abs, label);
  return abs;
};

const underPrefix = (normalized: string, prefix: string): boolean => {
  const clean = prefix.replace(/\/+$/, '').replaceAll('\\', '/');
  return normalized.startsWith(`${clean}/`);
};

/** Resolve a repo-relative file restricted to an allowlist of top-level dirs (default circuits/ + agent-out/). */
export const resolveRepoFilePath = (
  repoRoot: string,
  relPath: string,
  options: { write?: boolean; allowedPrefixes?: readonly string[] } = {},
): string => {
  const label = options.write ? 'Write path' : 'Read path';
  const normalized = normalizeRelativePath(relPath, label);
  const prefixes = options.allowedPrefixes ?? REPO_PATH_PREFIXES;
  if (!prefixes.some((prefix) => underPrefix(normalized, prefix))) {
    const shown = prefixes.map((prefix) => `${prefix.replace(/\/+$/, '')}/`).join(' or ');
    throw new Error(`${label} must be under ${shown} (got ${relPath})`);
  }
  return resolveInsideRoot(repoRoot, normalized, { label });
};

/** Resolve a project-relative input file path (absolute paths and `~` allowed for read-only inputs). */
export const resolveProjectInputPath = (projectDir: string, file: string): string => {
  const expanded =
    file === '~' ? homedir() : file.startsWith('~/') ? join(homedir(), file.slice(2)) : file;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(resolve(projectDir), expanded);
};

export type ProjectOutputOptions = {
  allowedDirs: readonly string[];
  label?: string;
};

/**
 * Resolve a project-relative output file: must stay inside the project, inside one of the
 * intended directories, and never target hwb.yaml / locks/** / eda/manifest.yaml.
 */
export const resolveProjectOutput = (
  projectDir: string,
  relPath: string,
  options: ProjectOutputOptions,
): string => {
  const label = options.label ?? 'Output path';
  const normalized = normalizeRelativePath(relPath, label);
  const lower = normalized.toLowerCase();
  if (PROTECTED_PROJECT_FILES.some((file) => lower === file)) {
    throw new Error(`${label} must not overwrite protected project file ${normalized}`);
  }
  if (PROTECTED_PROJECT_PREFIXES.some((prefix) => lower === prefix.slice(0, -1) || lower.startsWith(prefix))) {
    throw new Error(`${label} must not write under protected project path locks/** (got ${relPath})`);
  }
  const allowed = options.allowedDirs.some((dir) => underPrefix(normalized, dir));
  if (!allowed) {
    const shown = options.allowedDirs.map((dir) => `${dir.replace(/\/+$/, '')}/`).join(' or ');
    throw new Error(`${label} must stay under ${shown} (got ${relPath})`);
  }
  return resolveInsideRoot(projectDir, normalized, { label });
};

/** Validate a BOM revision id before it is interpolated into any path or passed to the harness. */
export const assertSafeRevisionId = (revision: string, label = 'BOM revision'): string => {
  if (typeof revision !== 'string' || !BOM_REVISION_ID_PATTERN.test(revision)) {
    throw new Error(`${label} id must look like YYYY-MM-DD-<suffix> (got ${String(revision)})`);
  }
  return revision;
};

/** Resolve `bom/versions/<revision>.yaml` safely (validates the revision id and containment). */
export const resolveBomVersionPath = (
  projectDir: string,
  revision: string,
  label = 'BOM revision',
): string => {
  const valid = assertSafeRevisionId(revision, label);
  return resolveInsideRoot(projectDir, `bom/versions/${valid}.yaml`, { label });
};
