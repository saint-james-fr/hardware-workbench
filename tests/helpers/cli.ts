import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ROOT = join(import.meta.dirname, '../..');

// Loading tsx into one Node process: the `tsx` bin starts a second process for every call.
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

/** Runs a repo TypeScript script in a real child process, as a user would. */
export const runScript = (script: string, args: string[], cwd = ROOT) =>
  spawnSync(process.execPath, ['--import', TSX, join(ROOT, script), ...args], { cwd, encoding: 'utf8' });

/** Runs the `hwb` CLI. */
export const runHwb = (args: string[], cwd = ROOT) => runScript('scripts/hwb.ts', args, cwd);
