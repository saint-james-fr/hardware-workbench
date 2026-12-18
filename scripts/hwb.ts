#!/usr/bin/env node
/**
 * hwb — Hardware Workbench harness CLI (v0 thin vertical).
 * Commands: project new, validate, context.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { stringify as stringifyYaml } from 'yaml';
import {
  ADAPTER_INFO,
  formatAdaptersMarkdown,
  kicadNetlistToBredbordDoc,
  parseImportMapping,
  parseKicadNetlist,
} from '../src/harness/adapters.ts';
import { runBredbordAudit } from '../src/harness/audit.ts';
import {
  assertValidBomRevisionId,
  createBomRevision,
  diffBomRevisions,
  exportBom,
  formatBomDiff,
  importBom,
} from '../src/harness/bom.ts';
import { fetchDatasheetUrl, importDatasheetFile } from '../src/harness/datasheet.ts';
import { attachOrder } from '../src/harness/orders.ts';
import { buildContext, createProject, formatContextMarkdown, validateProject } from '../src/harness/project.ts';
import { resolveProjectOutput } from '../src/harness/safe-path.ts';
import { explainSchematic, getSchematicPlan, schematicEmitReport } from '../src/harness/schematic.ts';
import { buildStatus, formatPrimeMarkdown, formatStatusMarkdown, primeProject } from '../src/harness/status.ts';

const usage = `Usage:
  npm run hwb -- project new <dir> [--name <slug>] [--full] [--mode full] [--visualizer <path>]
  npm run hwb -- validate [<project-dir>] [--json]
  npm run hwb -- context [<project-dir>] [--json]
  npm run hwb -- status [<project-dir>] [--json]
  npm run hwb -- prime [<project-dir>] [--json]
  npm run hwb -- bom new-revision --reason <text> [--from <rev>] [--id <rev>] [--since <iso>] [--project <dir>]
  npm run hwb -- bom diff <from-rev> <to-rev> [--project <dir>]
  npm run hwb -- bom export --vendor digikey|jlcpcb [--revision <rev>] [--smt-assembly on|off] [--board <name>] [--quantity <n>] [--layers <n>] [--thickness <mm>] [--copper-oz <n>] [--color <name>] [--surface <name>] [--project <dir>]
  npm run hwb -- bom import --file <path> --reason <text> [--id <rev>] [--since <iso>] [--dry-run] [--project <dir>]
  npm run hwb -- order attach <files...> --vendor <vendor> --bom-revision <rev> [--kind parts|pcb-fab] [--order-id <id>] [--placed <iso>] [--note <text>] [--project <dir>]
  npm run hwb -- bredbord audit [--project <dir>] [--bom-revision <rev>] [--netlist <path>] [--out <reports/...>] [--dry-run] [--json] [--force]
  npm run hwb -- schematic plan [--project <dir>] [--json]
  npm run hwb -- schematic emit [--project <dir>] [--json]
  npm run hwb -- schematic explain [--net <net>] [--ref <ref>] [--block <block>] [--datasheet <mpn.pdf>] [--page <n>] [--section <text>] [--project <dir>] [--json]
  npm run hwb -- adapter list [--json]
  npm run hwb -- adapter kicad-import --file <net> [--mapping <json>] [--name <name>] [--out circuits/<yaml>] [--allow-unmapped] [--project <dir>] [--json]
  npm run hwb -- datasheet fetch <mpn> --url <url>|--file <path> [--source <label>] [--note <text>] [--project <dir>]

Defaults: <project-dir> is the current directory.
Safety: BOM revision ids must look like YYYY-MM-DD-<suffix>; project outputs must stay in their intended dirs (reports/, circuits/, bom/exports/, datasheets/, orders/) and never overwrite hwb.yaml, locks/**, or eda/manifest.yaml. bredbord audit refuses to overwrite an existing report unless --force is passed (use --out reports/<new-file>.json for a new report).
`;

const args = process.argv.slice(2);
const command = args[0];

const flagValue = (flag: string): string | null => {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === flag) {
      const next = args[i + 1];
      return next !== undefined && !next.startsWith('--') ? next : null;
    }
    if (arg.startsWith(`${flag}=`)) return arg.slice(flag.length + 1);
  }
  return null;
};

const VALUE_FLAGS = [
  '--name',
  '--mode',
  '--visualizer',
  '--url',
  '--file',
  '--source',
  '--note',
  '--project',
  '--reason',
  '--from',
  '--id',
  '--since',
  '--vendor',
  '--revision',
  '--smt-assembly',
  '--out',
  '--kind',
  '--order-id',
  '--placed',
  '--bom-revision',
  '--netlist',
  '--net',
  '--ref',
  '--block',
  '--datasheet',
  '--page',
  '--section',
  '--layers',
  '--thickness',
  '--copper-oz',
  '--color',
  '--surface',
  '--quantity',
  '--board',
  '--mapping',
];

const positionals = (startIndex: number): string[] => {
  const out: string[] = [];
  for (let i = startIndex; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith('--')) {
      if (VALUE_FLAGS.includes(arg) && !arg.includes('=')) i++;
      continue;
    }
    out.push(arg);
  }
  return out;
};

const positional = (startIndex: number): string | null => positionals(startIndex)[0] ?? null;

const validatedRevision = (value: string, label: string): string => {
  try {
    return assertValidBomRevisionId(value);
  } catch (error) {
    console.error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  }
};

const optionalRevisionFlag = (flag: string): string | undefined => {
  const raw = flagValue(flag);
  return raw === null ? undefined : validatedRevision(raw, flag);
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
  const mode = flagValue('--mode');
  if (args.some((arg) => arg === '--mode' || arg.startsWith('--mode=')) && mode === null) {
    console.error('hwb project new: --mode requires a value (only --mode full is supported)');
    process.exit(2);
  }
  if (mode !== null && mode !== 'full') {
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

if (command === 'status') {
  const dir = resolve(positional(1) ?? process.cwd());
  try {
    const status = buildStatus(dir);
    console.log(args.includes('--json') ? JSON.stringify(status, null, 2) : formatStatusMarkdown(status));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'prime') {
  const dir = resolve(positional(1) ?? process.cwd());
  try {
    const prime = primeProject(dir);
    console.log(
      args.includes('--json')
        ? JSON.stringify({ skills: prime.skills, status: prime.status }, null, 2)
        : formatPrimeMarkdown(prime),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'bom' && args[1] === 'export') {
  const vendor = flagValue('--vendor');
  if (vendor === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const revision = optionalRevisionFlag('--revision');
  const smtRaw = flagValue('--smt-assembly');
  let smtAssembly = false;
  if (smtRaw !== null) {
    const normalized = smtRaw.trim().toLowerCase();
    if (normalized === 'on' || normalized === 'true' || normalized === '1') smtAssembly = true;
    else if (normalized === 'off' || normalized === 'false' || normalized === '0') smtAssembly = false;
    else {
      console.error(`Invalid --smt-assembly value: ${smtRaw} (use on|off)`);
      process.exit(2);
    }
  }
  const parseNum = (flag: string): number | undefined => {
    const raw = flagValue(flag);
    if (raw === null) return undefined;
    const num = Number(raw);
    if (!Number.isFinite(num)) {
      console.error(`Invalid numeric value for ${flag}: ${raw}`);
      process.exit(2);
    }
    return num;
  };
  try {
    const quantity = parseNum('--quantity');
    const layers = parseNum('--layers');
    const thickness = parseNum('--thickness');
    const copperOz = parseNum('--copper-oz');
    const result = exportBom(projectDir, {
      vendor,
      ...(revision !== undefined ? { revision } : {}),
      smtAssembly,
      ...(flagValue('--board') !== null ? { board: flagValue('--board')! } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(layers !== undefined ? { layers } : {}),
      ...(thickness !== undefined ? { thicknessMm: thickness } : {}),
      ...(copperOz !== undefined ? { copperOz } : {}),
      ...(flagValue('--color') !== null ? { color: flagValue('--color')! } : {}),
      ...(flagValue('--surface') !== null ? { surface: flagValue('--surface')! } : {}),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'bom' && args[1] === 'import') {
  const file = flagValue('--file');
  const reason = flagValue('--reason');
  if (file === null || reason === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const revision = optionalRevisionFlag('--id');
  try {
    const result = importBom(projectDir, {
      file,
      reason,
      ...(revision !== undefined ? { revision } : {}),
      ...(flagValue('--since') !== null ? { since: flagValue('--since')! } : {}),
      dryRun: args.includes('--dry-run'),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'order' && args[1] === 'attach') {
  const files = positionals(2);
  const vendor = flagValue('--vendor');
  const bomRevision = flagValue('--bom-revision');
  if (files.length === 0 || vendor === null || bomRevision === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const safeBomRevision = validatedRevision(bomRevision, '--bom-revision');
  try {
    const result = attachOrder(projectDir, {
      files,
      vendor,
      bomRevision: safeBomRevision,
      ...(flagValue('--kind') !== null ? { kind: flagValue('--kind')! } : {}),
      ...(flagValue('--order-id') !== null ? { orderId: flagValue('--order-id')! } : {}),
      ...(flagValue('--placed') !== null ? { placed: flagValue('--placed')! } : {}),
      ...(flagValue('--note') !== null ? { note: flagValue('--note')! } : {}),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'bredbord' && args[1] === 'audit') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const bomRevision = optionalRevisionFlag('--bom-revision');
  try {
    const result = runBredbordAudit(projectDir, {
      ...(bomRevision !== undefined ? { bomRevision } : {}),
      ...(flagValue('--netlist') !== null ? { netlist: flagValue('--netlist')! } : {}),
      ...(flagValue('--out') !== null ? { out: flagValue('--out')! } : {}),
      force: args.includes('--force'),
      write: !args.includes('--dry-run'),
    });
    if (args.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `Audit ${result.artifact ?? '(dry-run)'} — ${result.report.summary.error} error(s), ${result.report.summary.warning} warning(s), ${result.report.summary.info} info`,
      );
      for (const finding of result.report.findings) {
        console.log(`  ${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.actual}`);
      }
    }
    process.exit(result.report.summary.error > 0 ? 1 : 0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (command === 'schematic' && args[1] === 'plan') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  try {
    const result = getSchematicPlan(projectDir);
    if (args.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exists ? 0 : 1);
    }
    if (!result.exists || result.markdown === null) {
      console.error(`Schematic plan not found: ${result.path}`);
      process.exit(1);
    }
    console.log(result.markdown);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'schematic' && args[1] === 'emit') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  try {
    const report = schematicEmitReport(projectDir);
    if (args.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`Adapter: ${report.adapter ?? '(unconfigured)'}`);
      console.log(`Project: ${report.projectDir ?? '(missing)'}`);
      console.log(`Index: ${report.indexPath ?? '(missing)'} (${report.indexExists ? 'present' : 'missing'})`);
      console.log(`Schematic: ${report.schematicPage ?? '(none)'} rev=${report.revision ?? '—'} bom=${report.bomRevision ?? '—'}`);
      console.log(`Exports hashed: ${report.exports}`);
      console.log(`Status: ${report.status}`);
    }
    process.exit(report.status === 'ready' ? 0 : 1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (command === 'schematic' && args[1] === 'explain') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  try {
    const pageRaw = flagValue('--page');
    const page = pageRaw !== null && Number.isFinite(Number(pageRaw)) ? Number(pageRaw) : undefined;
    const result = explainSchematic(projectDir, {
      ...(flagValue('--net') !== null ? { net: flagValue('--net')! } : {}),
      ...(flagValue('--ref') !== null ? { ref: flagValue('--ref')! } : {}),
      ...(flagValue('--block') !== null ? { block: flagValue('--block')! } : {}),
      ...(flagValue('--datasheet') !== null ? { datasheet: flagValue('--datasheet')! } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(flagValue('--section') !== null ? { section: flagValue('--section')! } : {}),
    });
    console.log(args.includes('--json') ? JSON.stringify(result, null, 2) : result.markdown);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'adapter' && args[1] === 'list') {
  console.log(args.includes('--json') ? JSON.stringify(ADAPTER_INFO, null, 2) : formatAdaptersMarkdown());
  process.exit(0);
}

if (command === 'adapter' && args[1] === 'kicad-import') {
  const file = flagValue('--file');
  if (file === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  try {
    const netText = readFileSync(resolve(file), 'utf8');
    const parsed = parseKicadNetlist(netText);
    let parsedMapping: ReturnType<typeof parseImportMapping> = {};
    const mappingFile = flagValue('--mapping');
    if (mappingFile !== null) {
      parsedMapping = parseImportMapping(readFileSync(resolve(mappingFile), 'utf8'));
    }
    const name = flagValue('--name') ?? file.replace(/^.*\//, '').replace(/\.net$/, '');
    const result = kicadNetlistToBredbordDoc(parsed, {
      name,
      source: resolve(file),
      ...parsedMapping,
    });
    const outRaw = flagValue('--out');
    let artifact: string | null = null;
    if (outRaw !== null) {
      const outAbs = resolveProjectOutput(projectDir, outRaw, {
        allowedDirs: ['circuits'],
        label: '--out',
      });
      mkdirSync(dirname(outAbs), { recursive: true });
      writeFileSync(outAbs, stringifyYaml(result.doc), 'utf8');
      artifact = outAbs;
    }
    if (args.includes('--json')) {
      console.log(JSON.stringify({ ...result, artifact }, null, 2));
    } else {
      console.log(
        `Imported ${Object.keys(result.doc.parts).length} parts, ${Object.keys(result.doc.nets).length} nets, ${result.doc.unconnected.length} unconnected (${result.ncPinCount} NC pins)`,
      );
      for (const warning of result.warnings) console.log(`  ${warning.severity.toUpperCase()} [${warning.code}] ${warning.message}`);
      if (result.unmappedRefs.length > 0) {
        console.log(
          `  Unmapped refs (skipped): ${result.unmappedRefs.join(', ')}${
            args.includes('--allow-unmapped') ? '' : ' (pass --allow-unmapped to accept partial import)'
          }`,
        );
      }
      if (artifact !== null) console.log(`Wrote ${artifact}`);
    }
    process.exit(result.unmappedRefs.length > 0 && !args.includes('--allow-unmapped') ? 1 : 0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (command === 'bom' && args[1] === 'new-revision') {
  const reason = flagValue('--reason');
  if (reason === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const from = optionalRevisionFlag('--from');
  const revision = optionalRevisionFlag('--id');
  try {
    const result = createBomRevision(projectDir, {
      reason,
      ...(from !== undefined ? { from } : {}),
      ...(revision !== undefined ? { revision } : {}),
      ...(flagValue('--since') !== null ? { since: flagValue('--since')! } : {}),
    });
    console.log(`Created BOM revision ${result.revision} from ${result.from}`);
    console.log(`  ${result.versionPath}`);
    console.log(`  ${result.currentPath}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'bom' && args[1] === 'diff') {
  const revs = positionals(2);
  if (revs.length < 2) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const fromRev = validatedRevision(revs[0]!, 'from revision');
  const toRev = validatedRevision(revs[1]!, 'to revision');
  try {
    console.log(formatBomDiff(diffBomRevisions(projectDir, fromRev, toRev)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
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
