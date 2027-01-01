// Shared append-only JSONL writer for project event streams.
//
// Every harness JSONL append goes through `appendJsonlRecord`, so trailing-newline repair,
// cross-process locking and optional fsync live in one place:
//
// - Locking (default on): a hidden sibling `.<file>.lock` is created with O_EXCL while the
//   record is appended. Concurrent writers (dev server + CLI + MCP) wait briefly instead of
//   interleaving; locks older than `staleLockMs` are reclaimed. Set HWB_JSONL_LOCK=0 or pass
//   `{ lock: false }` to disable.
// - fsync (default off): pass `{ fsync: true }` or set HWB_JSONL_FSYNC=1 to fsync the file
//   after every append (crash/power-loss durability at the cost of a sync per record).
// - Existing bytes are never rewritten. If the file does not end with a newline, one is
//   inserted before the new JSON line.

import {
  closeSync,
  fsyncSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  statSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { resolveInsideRoot } from './safe-path.ts';

export type AppendJsonlOptions = {
  /** Serialize appends across processes with a sibling hidden lock file. Default true. */
  lock?: boolean;
  /** fsync the file after appending. Default false (or HWB_JSONL_FSYNC=1). */
  fsync?: boolean;
  /** How long to wait for a held lock before throwing. Default 5000 ms. */
  lockTimeoutMs?: number;
  /** Locks older than this are treated as abandoned (crashed writer) and reclaimed. Default 5000 ms. */
  staleLockMs?: number;
};

const DEFAULT_LOCK_TIMEOUT_MS = 5_000;
const DEFAULT_STALE_LOCK_MS = 5_000;
const LOCK_RETRY_MS = 10;

const sleepSync = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

const acquireLock = (lockPath: string, timeoutMs: number, staleMs: number): (() => void) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const fd = openSync(lockPath, 'wx');
      closeSync(fd);
      return () => {
        try {
          unlinkSync(lockPath);
        } catch {
          /* already removed (e.g. reclaimed as stale) */
        }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const lockStat = statSync(lockPath);
        if (Date.now() - lockStat.mtimeMs > staleMs) {
          try {
            unlinkSync(lockPath);
          } catch {
            /* raced with another writer; retry */
          }
          continue;
        }
      } catch {
        continue; // lock disappeared; retry immediately
      }
      if (Date.now() >= deadline) {
        throw new Error(`Timed out waiting for JSONL append lock: ${lockPath}`);
      }
      sleepSync(LOCK_RETRY_MS);
    }
  }
};

const hasTrailingNewline = (file: string): boolean => {
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true;
    throw error;
  }
  try {
    const size = fstatSync(fd).size;
    if (size === 0) return true;
    const lastByte = Buffer.alloc(1);
    readSync(fd, lastByte, 0, 1, size - 1);
    return lastByte[0] === 0x0a;
  } finally {
    closeSync(fd);
  }
};

/**
 * Runs `task` while holding the lock of `file` (the same hidden sibling the appends use), so a
 * read-change-rewrite of it can't lose what another process writes meanwhile. Not reentrant.
 */
export const withFileLock = <T>(file: string, task: () => T): T => {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const release = acquireLock(join(dir, `.${basename(file)}.lock`), DEFAULT_LOCK_TIMEOUT_MS, DEFAULT_STALE_LOCK_MS);
  try {
    return task();
  } finally {
    release();
  }
};

/**
 * Append one JSON record as a single line to an append-only JSONL file.
 * Creates parent directories as needed and never rewrites existing bytes.
 */
export const appendJsonlRecord = (
  file: string,
  record: Record<string, unknown>,
  options: AppendJsonlOptions = {},
): void => {
  const line = `${JSON.stringify(record)}\n`;
  const useLock = options.lock ?? process.env.HWB_JSONL_LOCK !== '0';
  const useFsync = options.fsync ?? process.env.HWB_JSONL_FSYNC === '1';
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  let release: (() => void) | null = null;
  if (useLock) {
    release = acquireLock(
      join(dir, `.${basename(file)}.lock`),
      options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS,
      options.staleLockMs ?? DEFAULT_STALE_LOCK_MS,
    );
  }
  try {
    const prefix = hasTrailingNewline(file) ? '' : '\n';
    const fd = openSync(file, 'a');
    try {
      writeSync(fd, `${prefix}${line}`, null, 'utf8');
      if (useFsync) fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } finally {
    release?.();
  }
};

/** Append to an event stream of a project; a stream that links out of the project is refused. */
export const appendProjectJsonl = (projectDir: string, rel: string, record: Record<string, unknown>): void =>
  appendJsonlRecord(resolveInsideRoot(projectDir, rel), record);
