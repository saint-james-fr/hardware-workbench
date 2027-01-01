// Shared path-safety helpers for the harness CLI, MCP server, audit writer and dev APIs.
// Enforcement lives here (not in docs or prompts): every path check rejects raw traversal
// segments, re-checks resolved containment, and rejects symlink escapes for existing roots.

import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Repo-relative directories MCP circuit/netlist tools may read or write. */
export const REPO_PATH_PREFIXES = ['circuits', 'agent-out'] as const;

/** Files that must never be overwritten by generic output paths. */
const PROTECTED_PROJECT_FILES = ['hwb.yaml', 'eda/manifest.yaml'] as const;
const PROTECTED_PROJECT_PREFIXES = ['locks/'] as const;

/** True when `abs` is strictly inside `root` (a name that merely starts with `..` is fine). */
export const isContainedPath = (root: string, abs: string): boolean => {
  const rel = relative(resolve(root), abs);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};

const isInside = (root: string, abs: string): boolean => relative(root, abs) === '' || isContainedPath(root, abs);

/** Something has this name, be it a link to nothing. */
const nameExists = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

/**
 * `abs` with its links resolved, as a path relative to the real `root`. The part that does not exist
 * yet stays as it is. Throws for a link that leaves `root`, or that points to nothing: writing
 * through the latter would create its target.
 */
const realRelativePath = (root: string, abs: string, label: string): string => {
  if (!existsSync(root)) return relative(root, abs);
  const realRoot = realpathSync(root);
  let probe = abs;
  while (!nameExists(probe) && dirname(probe) !== probe) probe = dirname(probe);
  if (!existsSync(probe)) throw new Error(`${label} goes through a symlink to a missing file`);
  const real = resolve(realpathSync(probe), relative(probe, abs));
  if (!isInside(realRoot, real)) {
    throw new Error(`${label} escapes ${root} via a symlink`);
  }
  return relative(realRoot, real).replaceAll('\\', '/');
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
export const resolveInsideRoot = (rootDir: string, relPath: string, options: { label?: string } = {}): string => {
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
  realRelativePath(root, abs, label);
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
  const expanded = file === '~' ? homedir() : file.startsWith('~/') ? join(homedir(), file.slice(2)) : file;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(resolve(projectDir), expanded);
};

export type ProjectOutputOptions = {
  allowedDirs: readonly string[];
  label?: string;
};

const assertNotProtected = (normalized: string, label: string): void => {
  const lower = normalized.toLowerCase();
  if (PROTECTED_PROJECT_FILES.some((file) => lower === file)) {
    throw new Error(`${label} must not overwrite protected project file ${normalized}`);
  }
  if (PROTECTED_PROJECT_PREFIXES.some((prefix) => lower === prefix.slice(0, -1) || lower.startsWith(prefix))) {
    throw new Error(`${label} must not write under protected project path locks/** (got ${normalized})`);
  }
};

/** A folder name from a config file that a tool may write in: inside the project, and not `locks/`. */
export const normalizeProjectFolder = (input: string, label: string): string => {
  const normalized = normalizeRelativePath(input, label);
  assertNotProtected(normalized, label);
  return normalized;
};

/**
 * Resolve a project-relative output file: must stay inside the project, inside one of the
 * intended directories, and never target hwb.yaml / locks/** / eda/manifest.yaml.
 */
export const resolveProjectOutput = (projectDir: string, relPath: string, options: ProjectOutputOptions): string => {
  const label = options.label ?? 'Output path';
  const normalized = normalizeRelativePath(relPath, label);
  assertNotProtected(normalized, label);
  const allowed = options.allowedDirs.some((dir) => underPrefix(normalized, dir));
  if (!allowed) {
    const shown = options.allowedDirs.map((dir) => `${dir.replace(/\/+$/, '')}/`).join(' or ');
    throw new Error(`${label} must stay under ${shown} (got ${relPath})`);
  }
  const abs = resolveInsideRoot(projectDir, normalized, { label });
  assertNotProtected(realRelativePath(resolve(projectDir), abs, label), label);
  return abs;
};

/** Absolute project root; throws unless the folder holds an `hwb.yaml`. */
export const ensureProjectRoot = (projectDir: string): string => {
  const root = resolve(projectDir);
  if (!existsSync(join(root, 'hwb.yaml'))) {
    throw new Error(`Not a hardware project (missing hwb.yaml): ${root}`);
  }
  return root;
};
