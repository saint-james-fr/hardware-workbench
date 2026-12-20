import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const TSX = join(ROOT, 'node_modules/.bin/tsx');
const HWB = join(ROOT, 'scripts/hwb.ts');
const run = (args: string[]) => spawnSync(TSX, [HWB, ...args], { cwd: ROOT, encoding: 'utf8' });

const cleanupPaths: string[] = [];
afterEach(() => {
  for (const path of cleanupPaths.splice(0)) rmSync(path, { force: true });
});

describe('circuit CLI parity with the operation registry', () => {
  it('lists, reads, writes, LVS-checks and compiles circuits through hwb circuit', () => {
    const list = run(['circuit', 'list']);
    expect(list.status, list.stderr).toBe(0);
    expect(list.stdout).toContain('breadboard-debug.yaml');

    const read = run(['circuit', 'read', 'circuits/pico-blink.yaml']);
    expect(read.status, read.stderr).toBe(0);
    expect(read.stdout).toContain('name:');

    const lvs = run(['circuit', 'lvs', 'circuits/pico-blink.yaml']);
    expect(lvs.status, lvs.stderr).toBe(0);
    expect(lvs.stdout.trim()).toBe('LVS: OK');

    const written = `agent-out/cli-circuit-${process.pid}-${Date.now()}.yaml`;
    cleanupPaths.push(join(ROOT, written));
    const write = run(['circuit', 'write', written, '--file', 'circuits/pico-blink.yaml']);
    expect(write.status, write.stderr).toBe(0);
    expect(existsSync(join(ROOT, written))).toBe(true);

    const out = `agent-out/cli-compile-${process.pid}-${Date.now()}.json`;
    cleanupPaths.push(join(ROOT, out));
    const compile = run(['circuit', 'compile', written, '--out', out]);
    expect(compile.status, compile.stderr).toBe(0);
    expect(compile.stdout).toContain('Wrote desk JSON');
    expect(readFileSync(join(ROOT, out), 'utf8')).toContain('"def"');
  }, 30_000);
});
