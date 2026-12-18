#!/usr/bin/env node
/**
 * hwb — Hardware Workbench harness CLI (v0 thin vertical).
 * Commands: project new, validate, context.
 */
import { resolve } from 'node:path';
import { fetchDatasheetUrl, importDatasheetFile } from '../src/harness/datasheet.ts';
import { buildContext, createProject, formatContextMarkdown, validateProject } from '../src/harness/project.ts';

const usage = `Usage:
  npm run hwb -- project new <dir> [--name <slug>] [--full] [--visualizer <path>]
  npm run hwb -- validate [<project-dir>] [--json]
  npm run hwb -- context [<project-dir>] [--json]
  npm run hwb -- datasheet fetch <mpn> --url <url> [--project <dir>] [--note <text>]
  npm run hwb -- datasheet fetch <mpn> --file <path> [--source <label>] [--project <dir>] [--note <text>]

Defaults: <project-dir> is the current directory.
`;

const args = process.argv.slice(2);
const command = args[0];

const flagValue = (flag: string): string | null => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] !== undefined ? args[index + 1]! : null;
};

const positional = (startIndex: number): string | null => {
  for (let i = startIndex; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith('--')) {
      if (['--name', '--visualizer', '--url', '--file', '--source', '--note', '--project'].includes(arg)) i++;
      continue;
    }
    return arg;
  }
  return null;
};

const formatFinding = (finding: ReturnType<typeof validateProject>['findings'][number]): string => {
  const parts = [
    finding.severity === 'error' ? 'ERROR' : 'WARN',
    `[${finding.code}]`,
    finding.ref + ':',
    finding.message,
  ];
  const line = parts.join(' ');
  const hints: string[] = [];
  if (finding.expected !== undefined) hints.push(`expected=${finding.expected}`);
  if (finding.actual !== undefined) hints.push(`actual=${finding.actual}`);
  if (finding.next_action !== undefined) hints.push(`next=${finding.next_action}`);
  return hints.length > 0 ? `${line}\n  (${hints.join('; ')})` : line;
};

if (command === 'project' && args[1] === 'new') {
  const target = positional(2);
  if (target === null) {
    console.error(usage);
    process.exit(2);
  }
  if (args.includes('--mode') && flagValue('--mode') !== 'full') {
    console.error('hwb project new: only --mode full is supported by this thin slice');
    process.exit(2);
  }
  try {
    const created = createProject(resolve(target), {
      ...(flagValue('--name') !== null ? { name: flagValue('--name')! } : {}),
      ...(flagValue('--visualizer') !== null ? { visualizerRepo: resolve(flagValue('--visualizer')!) } : {}),
    });
    console.log(`Created full HWB project at ${created}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'validate') {
  const dir = resolve(positional(1) ?? process.cwd());
  const { findings } = validateProject(dir);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ projectDir: dir, findings }, null, 2));
  } else {
    if (findings.length === 0) console.log('HWB conventions: OK');
    for (const finding of findings) console.log(formatFinding(finding));
    const errors = findings.filter((finding) => finding.severity === 'error').length;
    const warnings = findings.filter((finding) => finding.severity === 'warning').length;
    console.log(`\n${errors} error(s), ${warnings} warning(s)`);
  }
  process.exit(findings.some((finding) => finding.severity === 'error') ? 1 : 0);
}

if (command === 'context') {
  const dir = resolve(positional(1) ?? process.cwd());
  const context = buildContext(dir);
  console.log(args.includes('--json') ? JSON.stringify(context, null, 2) : formatContextMarkdown(context));
  process.exit(0);
}

if (command === 'datasheet' && args[1] === 'fetch') {
  const mpn = positional(2);
  const url = flagValue('--url');
  const file = flagValue('--file');
  if (mpn === null || (url === null) === (file === null)) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const note = flagValue('--note') ?? undefined;
  try {
    const sidecar =
      url !== null
        ? await fetchDatasheetUrl(projectDir, mpn, url, {
            ...(note !== undefined ? { note } : {}),
            ...(flagValue('--source') !== null ? { source: flagValue('--source')! } : {}),
          })
        : importDatasheetFile(projectDir, mpn, file!, {
            ...(note !== undefined ? { note } : {}),
            ...(flagValue('--source') !== null ? { source: flagValue('--source')! } : {}),
          });
    console.log(JSON.stringify(sidecar, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

console.error(usage);
process.exit(command === undefined || command === '--help' || command === '-h' ? 0 : 2);
