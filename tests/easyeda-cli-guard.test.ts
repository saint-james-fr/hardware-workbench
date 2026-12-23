import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const WRAPPER = join(import.meta.dirname, '../scripts/easyeda-cli.mjs');

// The wrapper must never launch EasyEDA Pro from a restricted shell (it pops the
// "File Permission Denied" dialog). These tests use a fake CLI binary + temporary HOME so no
// real EasyEDA process is ever started.
const created: string[] = [];

function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hwb-easyeda-guard-'));
  created.push(dir);
  return dir;
}

function fakeCli(root: string): string {
  const file = join(root, 'fake-easyeda.sh');
  writeFileSync(
    file,
    '#!/bin/sh\nprintf "NODE=%s RCEDA=%s ARGS=%s\\n" "${ELECTRON_RUN_AS_NODE-unset}" "${LCEDA_RUN_AS_NODE-unset}" "$*"\n',
    'utf8',
  );
  chmodSync(file, 0o755);
  return file;
}

function run(home: string, cli: string, args: string[] = ['doctor']) {
  return spawnSync(process.execPath, [WRAPPER, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      HWB_EASYEDA_CLI: cli,
      ELECTRON_RUN_AS_NODE: '1',
      LCEDA_RUN_AS_NODE: '1',
    },
  });
}

afterEach(() => {
  for (const dir of created.splice(0)) {
    try {
      chmodSync(dir, 0o755);
    } catch {
      // already writable / removed
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('easyeda-cli wrapper guard', () => {
  it('refuses before launch when EasyEDA user-data dirs are not writable', () => {
    const root = tempRoot();
    const cli = fakeCli(root);
    const home = join(root, 'home');
    // A read-only HOME mimics a workspace-write sandbox: the app cannot create/write its
    // Documents/EasyEDA-Pro user data.
    mkdirSync(home, { recursive: true });
    chmodSync(home, 0o555);

    const result = run(home, cli);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('refusing to launch EasyEDA Pro');
    expect(result.stderr).toContain('danger-full-access');
    // The fake CLI never ran (no stdout from the fake script).
    expect(result.stdout).toBe('');
  });

  it('strips ELECTRON_RUN_AS_NODE flags and forwards args when user data is writable', () => {
    const root = tempRoot();
    const cli = fakeCli(root);
    const home = join(root, 'home');
    mkdirSync(home, { recursive: true });

    const result = run(home, cli, ['doctor', '--json']);
    expect(result.status).toBe(0);
    expect(result.stdout.trim()).toBe('NODE=unset RCEDA=unset ARGS=doctor --json');
  });

  it('unwraps an ES module recipe, because invoke rejects `export`', () => {
    const root = tempRoot();
    const cli = join(root, 'cat-easyeda.sh');
    writeFileSync(cli, '#!/bin/sh\nprintf "ARGS=%s\\n" "$*"\ncat\n', 'utf8');
    chmodSync(cli, 0o755);
    const recipe = join(root, 'recipe.mjs');
    writeFileSync(recipe, 'export const A = 1;\nexport default async function run(api) {\n  return A;\n}\n', 'utf8');

    const { stdout } = run(join(root, 'home'), cli, ['invoke', '--session', 'x', '--code-file', recipe]);
    expect(stdout).toContain('ARGS=invoke --session x --code-file -\nconst A = 1;\nasync function run(api) {');
    expect(stdout).toContain('return run({ eda, args: __CLI__.args });');
    expect(stdout).not.toContain('export');
  });
});
