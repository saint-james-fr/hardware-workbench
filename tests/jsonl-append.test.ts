import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appendJsonlRecord } from '../src/harness/jsonl';

const ROOT = join(import.meta.dirname, '..');
const TSX = join(ROOT, 'node_modules/.bin/tsx');

const temps: string[] = [];
const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'hwb-jsonl-'));
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('appendJsonlRecord', () => {
  it('creates parent directories, repairs a missing trailing newline, and never rewrites prior lines', () => {
    const dir = makeTempDir();
    const file = join(dir, 'events', 'nested', 'records.jsonl');
    appendJsonlRecord(file, { n: 1 });
    appendJsonlRecord(file, { n: 2 });
    expect(readFileSync(file, 'utf8')).toBe('{"n":1}\n{"n":2}\n');

    // Existing file without a trailing newline: prior bytes stay intact and a newline is inserted.
    writeFileSync(file, '{"legacy":true}');
    appendJsonlRecord(file, { n: 3 });
    expect(readFileSync(file, 'utf8')).toBe('{"legacy":true}\n{"n":3}\n');

    // Empty file appends cleanly.
    writeFileSync(file, '');
    appendJsonlRecord(file, { n: 4 });
    expect(readFileSync(file, 'utf8')).toBe('{"n":4}\n');

    // Lock file is released after each append.
    expect(existsSync(join(dir, 'events', 'nested', '.records.jsonl.lock'))).toBe(false);
  });

  it('supports fsync mode and leaves no lock behind', () => {
    const dir = makeTempDir();
    const file = join(dir, 'events', 'durable.jsonl');
    appendJsonlRecord(file, { durable: true }, { fsync: true });
    expect(readFileSync(file, 'utf8')).toBe('{"durable":true}\n');
    expect(existsSync(join(dir, 'events', '.durable.jsonl.lock'))).toBe(false);
  });

  it('waits on a held lock and reclaims an abandoned stale lock', () => {
    const dir = makeTempDir();
    const file = join(dir, 'events', 'locked.jsonl');
    const lock = join(dir, 'events', '.locked.jsonl.lock');
    appendJsonlRecord(file, { first: true });

    // Fresh lock: timeout instead of corrupting/appending.
    writeFileSync(lock, '');
    expect(() => appendJsonlRecord(file, { blocked: true }, { lockTimeoutMs: 50, staleLockMs: 60_000 })).toThrow(
      /Timed out waiting for JSONL append lock/,
    );
    expect(readFileSync(file, 'utf8')).toBe('{"first":true}\n');
    rmSync(lock);

    // Stale lock: reclaimed and the append succeeds.
    writeFileSync(lock, '');
    const old = new Date(Date.now() - 10_000);
    utimesSync(lock, old, old);
    appendJsonlRecord(file, { afterStale: true }, { staleLockMs: 100 });
    expect(readFileSync(file, 'utf8')).toBe('{"first":true}\n{"afterStale":true}\n');
    expect(existsSync(lock)).toBe(false);

    // lock: false ignores a held lock (explicit opt-out).
    writeFileSync(lock, '');
    appendJsonlRecord(file, { unlocked: true }, { lock: false });
    expect(readFileSync(file, 'utf8')).toBe('{"first":true}\n{"afterStale":true}\n{"unlocked":true}\n');
  });

  it('serializes concurrent writers from separate processes without interleaving lines', async () => {
    const dir = makeTempDir();
    const file = join(dir, 'events', 'concurrent.jsonl');
    const script = join(dir, 'writer.ts');
    writeFileSync(
      script,
      [
        `import { appendJsonlRecord } from ${JSON.stringify(join(ROOT, 'src/harness/jsonl.ts'))};`,
        'const [file, worker, count] = process.argv.slice(2);',
        'for (let i = 0; i < Number(count); i += 1) {',
        '  appendJsonlRecord(file, { worker, i, pad: "x".repeat(2000) });',
        '}',
        '',
      ].join('\n'),
    );
    const workers = 4;
    const perWorker = 15;
    const runWorker = (worker: number): Promise<void> =>
      new Promise((resolve, reject) => {
        const child = spawn(TSX, [script, file, String(worker), String(perWorker)], { stdio: 'pipe' });
        let stderr = '';
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('exit', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`writer ${worker} exited ${String(code)}: ${stderr}`));
        });
      });
    await Promise.all(Array.from({ length: workers }, (_, worker) => runWorker(worker)));

    const lines = readFileSync(file, 'utf8').trimEnd().split('\n');
    expect(lines).toHaveLength(workers * perWorker);
    const parsed = lines.map((line) => JSON.parse(line) as { worker: string; i: number; pad: string });
    expect(parsed.every((row) => row.pad.length === 2000)).toBe(true);
    expect(new Set(parsed.map((row) => `${row.worker}:${row.i}`)).size).toBe(workers * perWorker);
    expect(existsSync(join(dir, 'events', '.concurrent.jsonl.lock'))).toBe(false);
  }, 20_000);
});
