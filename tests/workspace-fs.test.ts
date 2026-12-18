import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DirectoryListingError, listDirectories } from '../src/harness/workspace-fs';

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('workspace folder picker listing', () => {
  it('lists immediate subdirectories (sorted, hidden skipped) and parent links', () => {
    const home = mkdtempSync(join(tmpdir(), 'hwb-fs-'));
    temps.push(home);
    mkdirSync(join(home, 'projects'));
    mkdirSync(join(home, 'code'));
    mkdirSync(join(home, '.hidden'));
    writeFileSync(join(home, 'notes.txt'), 'file', 'utf8');
    const listing = listDirectories(undefined, { home });
    expect(listing.path).toBe(home);
    expect(listing.home).toBe(home);
    expect(listing.dirs.map((d) => d.name)).toEqual(['code', 'projects']);
    expect(listing.dirs[0]!.path).toBe(join(home, 'code'));
    expect(listing.parent).toBe(join(home, '..'));
    const nested = listDirectories('~/projects', { home });
    expect(nested.path).toBe(join(home, 'projects'));
    expect(nested.dirs).toEqual([]);
    expect(nested.parent).toBe(home);
  });

  it('rejects missing paths, files and invalid paths with clear errors', () => {
    const home = mkdtempSync(join(tmpdir(), 'hwb-fs-errors-'));
    temps.push(home);
    writeFileSync(join(home, 'file.txt'), 'x', 'utf8');
    expect(() => listDirectories(join(home, 'missing'), { home })).toThrow(DirectoryListingError);
    expect(() => listDirectories(join(home, 'missing'), { home })).toThrow(/Folder not found/);
    expect(() => listDirectories(join(home, 'file.txt'), { home })).toThrow(/Not a folder/);
    expect(() => listDirectories('bad\0path', { home })).toThrow(/invalid character/);
  });
});
