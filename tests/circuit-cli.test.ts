import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runHwb } from './helpers/cli';

const ROOT = join(import.meta.dirname, '..');

const cleanupPaths: string[] = [];
afterEach(() => {
  for (const path of cleanupPaths.splice(0)) rmSync(path, { force: true });
});

describe('circuit CLI parity with the operation registry', () => {
  it('lists, reads, writes, LVS-checks and compiles circuits through hwb circuit', () => {
    const list = runHwb(['circuit', 'list']);
    expect(list.status, list.stderr).toBe(0);
    expect(list.stdout).toContain('breadboard-debug.yaml');

    const read = runHwb(['circuit', 'read', 'circuits/pico-blink.yaml']);
    expect(read.status, read.stderr).toBe(0);
    expect(read.stdout).toContain('name:');

    const lvs = runHwb(['circuit', 'lvs', 'circuits/pico-blink.yaml']);
    expect(lvs.status, lvs.stderr).toBe(0);
    expect(lvs.stdout.trim()).toBe('LVS: OK');

    const written = `agent-out/cli-circuit-${process.pid}-${Date.now()}.yaml`;
    cleanupPaths.push(join(ROOT, written));
    const write = runHwb(['circuit', 'write', written, '--file', 'circuits/pico-blink.yaml']);
    expect(write.status, write.stderr).toBe(0);
    expect(existsSync(join(ROOT, written))).toBe(true);

    const out = `agent-out/cli-compile-${process.pid}-${Date.now()}.json`;
    cleanupPaths.push(join(ROOT, out));
    const compile = runHwb(['circuit', 'compile', written, '--out', out]);
    expect(compile.status, compile.stderr).toBe(0);
    expect(compile.stdout).toContain('Wrote desk JSON');
    expect(readFileSync(join(ROOT, out), 'utf8')).toContain('"def"');
  }, 30_000);
});
