#!/usr/bin/env node
// Safe wrapper around the EasyEDA Pro desktop CLI.
//
// WHY THIS EXISTS
// The CLI attaches to / spawns the EasyEDA Pro Electron app, which MUST be able to write its own
// user data:
//   ~/Documents/EasyEDA-Pro/   (logs, database, libraries, projects, images, ...)
//   ~/.config/EasyEDA-Pro/     (cache.<arch>.3, updater, ...)
// Launching it from a restricted (workspace-write / file-sandboxed) shell makes Electron pop the
// "File Permission Denied / File Access Denied" dialog inside EasyEDA. Never let that happen:
// we probe writability FIRST and refuse before starting any EasyEDA process.
//
// Also strips ELECTRON_RUN_AS_NODE / LCEDA_RUN_AS_NODE from the child environment. Harness shells
// often export ELECTRON_RUN_AS_NODE=1, which makes the Electron binary run as plain `node` (and
// treat CLI commands like `doctor` as a JS filename).
//
// Usage:  node scripts/easyeda-cli.mjs <easyeda-pro args...>
//         HWB_EASYEDA_CLI=/path/to/EasyEDA-Pro node scripts/easyeda-cli.mjs doctor
//
// Run this with full filesystem access (outside the workspace sandbox). If the probe fails, the
// script exits 1 with instructions instead of launching EasyEDA.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CLI = '/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro';

// Workspace settings (gitignored) can hold the local EasyEDA Pro executable path:
// $HWB_CONFIG_DIR or .hwb, workspace-settings.json → tools.easyedaCli (Settings → Local toolchain).
function workspaceEasyedaCli() {
  try {
    const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
    const configDir = process.env.HWB_CONFIG_DIR?.trim() || join(repoRoot, '.hwb');
    const parsed = JSON.parse(readFileSync(join(configDir, 'workspace-settings.json'), 'utf8'));
    const value = parsed && typeof parsed === 'object' && parsed.tools ? parsed.tools.easyedaCli : '';
    return typeof value === 'string' ? value.trim() : '';
  } catch {
    return '';
  }
}

const cli = process.env.HWB_EASYEDA_CLI || process.env.EASYEDA_PRO_CLI || workspaceEasyedaCli() || DEFAULT_CLI;
const home = process.env.HOME || homedir();

const userDataDirs = [
  join(home, 'Documents', 'EasyEDA-Pro'),
  join(home, 'Documents', 'EasyEDA-Pro', 'logs'),
  join(home, 'Documents', 'EasyEDA-Pro', 'database'),
  join(home, '.config', 'EasyEDA-Pro'),
];

function die(message) {
  process.stderr.write(`easyeda-cli: ${message}\n`);
  process.exit(1);
}

if (!existsSync(cli)) {
  die(
    `EasyEDA Pro CLI not found at ${cli}\n` +
      `Install the EasyEDA Pro desktop client, or point HWB_EASYEDA_CLI at its executable.`,
  );
}

for (const dir of userDataDirs) {
  const probe = join(dir, `.hwb-write-probe-${process.pid}`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(probe, '');
    rmSync(probe, { force: true });
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : String(error);
    die(
      `refusing to launch EasyEDA Pro: cannot write to ${dir} (${code}).\n` +
        `EasyEDA needs its normal user data under ~/Documents/EasyEDA-Pro and ~/.config/EasyEDA-Pro.\n` +
        `This is what causes the "File Permission Denied" popup in EasyEDA.\n` +
        `Re-run with full filesystem access (e.g. danger-full-access / outside the workspace sandbox), ` +
        `or use the already-running GUI bridge. Never run EasyEDA Pro from a workspace-write sandbox.`,
    );
  }
}

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.LCEDA_RUN_AS_NODE;

// `invoke` runs its source as an async function body, where `export` is a SyntaxError. The recipes in
// docs/workbench/easyeda-invoke/ are ES modules (so that tests can import them): unwrap them here.
const args = process.argv.slice(2);
const codeFile = args.indexOf('--code-file') + 1;
let input;
if (args[0] === 'invoke' && codeFile > 0 && existsSync(args[codeFile] ?? '')) {
  const source = readFileSync(args[codeFile], 'utf8');
  if (/^export default async function run\b/m.test(source)) {
    input = `${source.replace(/^export (default )?/gm, '')}\nreturn run({ eda, args: __CLI__.args });\n`;
    args[codeFile] = '-';
  }
}

const result = spawnSync(cli, args, { stdio: [input ? 'pipe' : 'inherit', 'inherit', 'inherit'], input, env });
if (result.error) die(result.error.message);
if (result.signal) process.kill(process.pid, result.signal);
process.exit(result.status ?? 1);
