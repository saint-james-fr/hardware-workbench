// Read-only directory listing for the Settings project-root folder picker.
// Lists immediate subdirectories only (no file contents); symlinked directories are shown by name.

import { readdirSync, realpathSync, statSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export type DirectoryListingEntry = { name: string; path: string };

export type DirectoryListing = {
  path: string;
  name: string;
  parent: string | null;
  home: string;
  dirs: DirectoryListingEntry[];
};

export class DirectoryListingError extends Error {
  constructor(
    readonly code: 'INVALID_PATH' | 'NOT_FOUND' | 'NOT_A_DIRECTORY' | 'UNREADABLE',
    message: string,
  ) {
    super(message);
    this.name = 'DirectoryListingError';
  }
}

const expandHome = (raw: string, home: string): string => {
  if (raw === '~') return home;
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(home, raw.slice(2));
  return raw;
};

/** List immediate subfolders of `requested` (empty → home, `~/...` expanded). */
export const listDirectories = (
  requested?: string | null,
  options: { home?: string } = {},
): DirectoryListing => {
  const home = path.resolve(options.home ?? homedir());
  const raw = typeof requested === 'string' ? requested.trim() : '';
  if (raw.includes('\0')) throw new DirectoryListingError('INVALID_PATH', 'Path contains an invalid character');
  const target = raw ? path.resolve(expandHome(raw, home)) : home;
  let real: string;
  try {
    const stat = statSync(target);
    if (!stat.isDirectory()) {
      throw new DirectoryListingError('NOT_A_DIRECTORY', `Not a folder: ${raw || target}`);
    }
    real = realpathSync(target);
  } catch (error) {
    if (error instanceof DirectoryListingError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new DirectoryListingError('NOT_FOUND', `Folder not found: ${raw || target}`);
    throw new DirectoryListingError('UNREADABLE', `Could not read folder: ${raw || target}`);
  }
  let entries: Dirent[];
  try {
    entries = readdirSync(real, { withFileTypes: true });
  } catch {
    throw new DirectoryListingError('UNREADABLE', `Could not read folder: ${real}`);
  }
  const dirs: DirectoryListingEntry[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const child = path.join(real, entry.name);
    let isDir = entry.isDirectory();
    if (!isDir && entry.isSymbolicLink()) {
      try {
        isDir = statSync(child).isDirectory();
      } catch {
        isDir = false;
      }
    }
    if (isDir) dirs.push({ name: entry.name, path: path.join(target, entry.name) });
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  const parent = path.dirname(target) === target ? null : path.dirname(target);
  return {
    path: target,
    name: path.basename(target) || target,
    parent,
    home,
    dirs,
  };
};
