// Shared helpers for workspace read models, settings/project lifecycle and UI commands.
// Kept internal to the workspace module; callers use the workspace-data.ts facade.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  type Dirent,
} from 'node:fs';
import path from 'node:path';
import { isContainedPath } from '../datasheet';
import { readCachedJsonl, readCachedText, readCachedYamlObject } from '../file-cache';
import { normalizeProjectPath } from '../../shared/project-links';
import { projectContentType } from '../project-registry';
import { apiUrls } from '../../shared/urls';
import type { DocLock, DocLocksFile } from '../../shared/workspace-types';

/** URL for workspace artifact content (covers pcb/, doc-locks.json as well as legacy doc groups). */
export const workspaceContentUrl = (projectId: string, rel: string): string => apiUrls.workspaceContent(projectId, rel);

export const WORKSPACE_READ_GROUPS = new Set([
  'spec',
  'bom',
  'locks',
  'events',
  'decisions',
  'reports',
  'datasheets',
  'orders',
  'eda',
  'circuits',
  'pcb',
  'visualization',
  'assets',
  'notes',
]);
export const WORKSPACE_READ_ROOT_FILES = new Set(['hwb.yaml', 'doc-locks.json']);

/** The one persistent project notebook (plain markdown, agent-readable). */
export const WORKSPACE_NOTES_PATH = 'notes/notes.md';
export const WORKSPACE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const WORKSPACE_IMAGE_MAX_COUNT = 12;
export const WORKSPACE_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif)$/i;

export const workspaceContentType = (rel: string): string => {
  if (/\.zip$/i.test(rel)) return 'application/zip';
  if (/\.tsv$/i.test(rel)) return 'text/tab-separated-values; charset=utf-8';
  if (/\.(jpe?g)$/i.test(rel)) return 'image/jpeg';
  if (/\.png$/i.test(rel)) return 'image/png';
  if (/\.webp$/i.test(rel)) return 'image/webp';
  if (/\.gif$/i.test(rel)) return 'image/gif';
  if (/\.svg$/i.test(rel)) return 'image/svg+xml; charset=utf-8';
  if (/\.(eprj3?|epcb2?|epro)$/i.test(rel)) return 'application/octet-stream';
  return projectContentType(rel);
};

export type WorkspaceContentMeta = {
  realPath: string;
  contentType: string;
  size: number;
  mtimeMs: number;
  etag: string;
  lastModified: string;
};

/** Validate a project-relative artifact path and return stat metadata (no file body read). */
export const statWorkspaceContent = (projectDir: string, rel: string): WorkspaceContentMeta => {
  const normalized = rel.replaceAll('\\', '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Invalid path');
  }
  if (normalized.split('/').includes('..') || normalized.startsWith('/')) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  const first = normalized.split('/')[0] ?? '';
  if (!WORKSPACE_READ_GROUPS.has(first) && !WORKSPACE_READ_ROOT_FILES.has(normalized)) {
    throw new WorkspaceDataError(403, 'PATH_NOT_READABLE', `Reading is limited to project files: ${normalized}`);
  }
  const abs = path.resolve(projectDir, normalized);
  if (!isContainedPath(projectDir, abs)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  if (!existsSync(abs)) {
    throw new WorkspaceDataError(404, 'FILE_NOT_FOUND', `Not found: ${normalized}`);
  }
  let real: string;
  try {
    real = realpathSync(abs);
    const rootReal = realpathSync(projectDir);
    if (!isContainedPath(rootReal, real)) {
      throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
    }
  } catch (error) {
    if (error instanceof WorkspaceDataError) throw error;
    throw new WorkspaceDataError(404, 'FILE_NOT_FOUND', `Not found: ${normalized}`);
  }
  const stat = statSync(real);
  if (stat.isDirectory()) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path is a directory');
  }
  let info: { size: bigint; mtimeNs: bigint; mtimeMs: bigint };
  try {
    info = statSync(real, { bigint: true });
  } catch {
    throw new WorkspaceDataError(404, 'FILE_NOT_FOUND', `Not found: ${normalized}`);
  }
  const mtimeMs = Number(info.mtimeMs);
  return {
    realPath: real,
    contentType: workspaceContentType(normalized),
    size: Number(info.size),
    mtimeMs,
    etag: `"${info.size.toString(16)}-${info.mtimeNs.toString(16)}"`,
    lastModified: new Date(mtimeMs).toUTCString(),
  };
};

/** Read a contained project file for the workspace artifact viewer (public read). */
export const readWorkspaceContent = (projectDir: string, rel: string): { data: Buffer; contentType: string } => {
  const meta = statWorkspaceContent(projectDir, rel);
  return { data: readFileSync(meta.realPath), contentType: meta.contentType };
};

export class WorkspaceDataError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'WorkspaceDataError';
    this.code = code;
    this.status = status;
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const readText = (file: string): string | null => {
  return readCachedText(file);
};

export const readYamlObject = (file: string): Record<string, unknown> | null => readCachedYamlObject(file);

export const readJsonlRecords = (file: string): Record<string, unknown>[] => readCachedJsonl(file);

export const statFile = (file: string): { bytes: number; updatedAt: string | null } => {
  try {
    const stat = statSync(file);
    return { bytes: stat.size, updatedAt: stat.mtime.toISOString() };
  } catch {
    return { bytes: 0, updatedAt: null };
  }
};

export const mtimeIso = (file: string): string | null => {
  try {
    return statSync(file).mtime.toISOString();
  } catch {
    return null;
  }
};

export const maxIso = (values: Array<string | null | undefined>): string | null => {
  let best: string | null = null;
  for (const value of values) {
    if (typeof value !== 'string' || !value) continue;
    if (best === null || value > best) best = value;
  }
  return best;
};

export const atomicWriteFile = (file: string, content: string): void => {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  try {
    writeFileSync(tmp, content, 'utf8');
    renameSync(tmp, file);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* ignore cleanup failure */
    }
    throw error;
  }
};

export const atomicWriteBytes = (file: string, data: Buffer): void => {
  const dir = path.dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = path.join(
    dir,
    `.${path.basename(file)}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  );
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, file);
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {
      /* ignore cleanup failure */
    }
    throw error;
  }
};

export const walkFiles = (dir: string, relPrefix: string): string[] => {
  if (!existsSync(dir)) return [];
  const prefix = relPrefix ? `${relPrefix.replace(/\/$/, '')}/` : '';
  const out: string[] = [];
  const walk = (cur: string, rel: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.')) continue;
      const abs = path.join(cur, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(abs, childRel);
      else if (entry.isFile()) out.push(`${prefix}${childRel}`);
    }
  };
  walk(dir, '');
  return out.sort();
};

export const normalizeRelPath = (raw: unknown): string => {
  if (typeof raw !== 'string') {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'path must be a string');
  }
  const normalized = normalizeProjectPath(raw);
  if (normalized === null || normalized.length === 0 || normalized.includes('\0')) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Invalid project path');
  }
  return normalized;
};

export const normalizeSpecPath = (raw: unknown): string => {
  const rel = normalizeRelPath(raw);
  if (!/^spec\/[\w./-]+\.md$/i.test(rel)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Editable spec paths must be under spec/ and end with .md');
  }
  return rel;
};

export const realpathOfExistingAncestor = (abs: string): string => {
  const tail: string[] = [];
  let cur = path.resolve(abs);
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    tail.unshift(path.basename(cur));
    cur = parent;
  }
  let real: string;
  try {
    real = realpathSync(cur);
  } catch {
    real = cur;
  }
  return tail.length > 0 ? path.join(real, ...tail) : real;
};

/** Resolve a project-relative path and verify it (including symlinks) stays inside the project. */
export const safeProjectPath = (projectDir: string, rel: string): string => {
  if (rel.includes('\0')) throw new WorkspaceDataError(400, 'INVALID_PATH', 'Invalid project path');
  const abs = path.resolve(projectDir, rel);
  if (!isContainedPath(projectDir, abs)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  const rootReal = realpathSync(projectDir);
  const targetReal = realpathOfExistingAncestor(abs);
  if (targetReal !== rootReal && !isContainedPath(rootReal, targetReal)) {
    throw new WorkspaceDataError(400, 'INVALID_PATH', 'Path escapes project root');
  }
  return abs;
};

/** Sniff an uploaded raster image from its magic bytes; SVG/HTML/scripts are never accepted. */
export const sniffImageType = (buffer: Buffer): { ext: 'png' | 'jpg' | 'webp' | 'gif'; contentType: string } | null => {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: 'png', contentType: 'image/png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', contentType: 'image/jpeg' };
  }
  if (buffer.length >= 6) {
    const head = buffer.subarray(0, 6).toString('ascii');
    if (head === 'GIF87a' || head === 'GIF89a') {
      return { ext: 'gif', contentType: 'image/gif' };
    }
  }
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', contentType: 'image/webp' };
  }
  return null;
};

/** Validate project-relative image attachments referenced by comments/bench events. */
export const normalizeImagePaths = (projectDir: string, raw: unknown): string[] | undefined => {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', '`images` must be an array of project-relative image paths');
  }
  if (raw.length > WORKSPACE_IMAGE_MAX_COUNT) {
    throw new WorkspaceDataError(400, 'INVALID_BODY', `Too many images (max ${WORKSPACE_IMAGE_MAX_COUNT})`);
  }
  const out: string[] = [];
  for (const item of raw) {
    const normalized = normalizeRelPath(item);
    if (!normalized.startsWith('assets/') || !WORKSPACE_IMAGE_EXT_RE.test(normalized)) {
      throw new WorkspaceDataError(400, 'INVALID_IMAGE_PATH', `Not a project image asset: ${normalized}`);
    }
    const abs = safeProjectPath(projectDir, normalized);
    if (!existsSync(abs)) {
      throw new WorkspaceDataError(400, 'INVALID_IMAGE_PATH', `Image not found: ${normalized}`);
    }
    let isFile = false;
    try {
      isFile = statSync(abs).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) {
      throw new WorkspaceDataError(400, 'INVALID_IMAGE_PATH', `Image not found: ${normalized}`);
    }
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out;
};

// --- doc-locks.json -------------------------------------------------------

export const docLocksFile = (projectDir: string): string => path.join(projectDir, 'doc-locks.json');

/** Read `doc-locks.json` (best-effort); malformed files read as `{}` for display. */
export const readDocLocks = (projectDir: string): Record<string, DocLock> => {
  const text = readText(docLocksFile(projectDir));
  if (text === null) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (!isRecord(parsed) || !isRecord(parsed.locks)) return {};
    const locks: Record<string, DocLock> = {};
    for (const [rel, raw] of Object.entries(parsed.locks)) {
      if (!isRecord(raw) || typeof raw.locked !== 'boolean') continue;
      const lock: DocLock = {
        locked: raw.locked,
        by: typeof raw.by === 'string' && raw.by.trim() ? raw.by : 'human',
        at: typeof raw.at === 'string' ? raw.at : '',
      };
      if (typeof raw.note === 'string' && raw.note.trim()) lock.note = raw.note;
      locks[rel] = lock;
    }
    return locks;
  } catch {
    return {};
  }
};

export const readDocLocksStrict = (projectDir: string): Record<string, DocLock> => {
  const file = docLocksFile(projectDir);
  const text = readText(file);
  if (text === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new WorkspaceDataError(
      409,
      'DOC_LOCKS_INVALID',
      `doc-locks.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(parsed) || !isRecord(parsed.locks)) {
    throw new WorkspaceDataError(409, 'DOC_LOCKS_INVALID', 'doc-locks.json must be { version: 1, locks: {...} }');
  }
  return readDocLocks(projectDir);
};

export const writeDocLocks = (projectDir: string, locks: Record<string, DocLock>): void => {
  const sorted: Record<string, DocLock> = {};
  for (const key of Object.keys(locks).sort()) sorted[key] = locks[key]!;
  const file: DocLocksFile = { version: 1, locks: sorted };
  atomicWriteFile(docLocksFile(projectDir), `${JSON.stringify(file, null, 2)}\n`);
};
