#!/usr/bin/env node
/**
 * hwb — Hardware Workbench harness CLI (v0 thin vertical).
 * Commands: project new, validate, context.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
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
  migrateLegacyBom,
} from '../src/harness/bom.ts';
import { createProjectVariant } from '../src/harness/variants.ts';
import { fetchDatasheetUrl, importDatasheetFile } from '../src/harness/datasheet.ts';
import { extractDatasheet } from '../src/harness/datasheet-extract.ts';
import { analyzeModelGaps } from '../src/harness/model-gaps.ts';
import { crossCheckBenchAgainstSimulator } from '../src/harness/bench.ts';
import { attachOrder } from '../src/harness/orders.ts';
import {
  commitAgentVersion,
  labelVersion,
  listVersions,
  restoreVersion,
  type DeskRetention,
} from '../src/harness/desk-state.ts';
import { readRepoWorkspaceSettings } from '../src/harness/workspace-tools.ts';
import { buildContext, createProject, formatContextMarkdown, validateProject } from '../src/harness/project.ts';
import { resolveProjectOutput } from '../src/harness/safe-path.ts';
import { getPcbPlan, pcbEmitReport, syncPcbExports } from '../src/harness/pcb.ts';
import { checkFootprints } from '../src/harness/footprints.ts';
import { explainSchematic, getSchematicPlan, schematicEmitReport } from '../src/harness/schematic.ts';
import { buildStatus, formatPrimeMarkdown, formatStatusMarkdown, primeProject } from '../src/harness/status.ts';
import {
  buildHeaStatus,
  formatHeaCatalogMarkdown,
  formatHeaStatusMarkdown,
  heaRootDir,
  isHeaCalculatorId,
  readHeaCatalog,
  runHeaCalculator,
} from '../src/harness/hea.ts';
import {
  appendDecisionEvent,
  appendSessionEvent,
  appendToolEvent,
  sha256Artifact,
  type EventBy,
} from '../src/harness/tool-log.ts';

const usage = `Usage:
  npm run hwb -- project new <dir> [--name <slug>] [--full] [--mode full] [--build-medium breadboard|perfboard|pcb] [--visualizer <path>] [--schematic easyeda-mcp|kicad|skidl|import-only] [--pcb easyeda-mcp|kicad|skidl|import-only] [--git-policy track|ignore|manifest_only] [--verification-mode full-bench|desk-analysis] [--variant prototype-v1] [--actor <name>]
  npm run hwb -- validate [<project-dir>] [--strict] [--json]
  npm run hwb -- context [<project-dir>] [--json]
  npm run hwb -- status [<project-dir>] [--json]
  npm run hwb -- prime [<project-dir>] [--json]
  npm run hwb -- variant new --id <variant-id> [--name <label>] [--from <variant-id>] [--copy-layout] [--project <dir>]
  npm run hwb -- bom migrate [--variant <id>] [--project <dir>]
  npm run hwb -- bom new-revision --reason <text> [--variant <id>] [--from <rev>] [--id <rev>] [--since <iso>] [--project <dir>]
  npm run hwb -- bom diff <from-rev> <to-rev> [--variant <id>] [--project <dir>]
  npm run hwb -- bom export --vendor digikey|jlcpcb [--variant <id>] [--revision <rev>] [--smt-assembly on|off] [--board <name>] [--quantity <n>] [--layers <n>] [--thickness <mm>] [--copper-oz <n>] [--color <name>] [--surface <name>] [--project <dir>]
  npm run hwb -- bom import --file <path> --reason <text> [--variant <id>] [--id <rev>] [--since <iso>] [--dry-run] [--project <dir>]
  npm run hwb -- order attach <files...> --vendor <vendor> --bom-revision <rev> [--variant <id>] [--kind parts|pcb-fab] [--order-id <id>] [--placed <iso>] [--note <text>] [--project <dir>]
  npm run hwb -- bredbord audit [--project <dir>] [--variant <id>] [--bom-revision <rev>] [--netlist <path>] [--out <reports/...>] [--dry-run] [--json] [--force]
  npm run hwb -- schematic plan [--project <dir>] [--json]
  npm run hwb -- schematic emit [--variant <id>] [--project <dir>] [--json]
  npm run hwb -- schematic explain [--net <net>] [--ref <ref>] [--block <block>] [--datasheet <mpn.pdf>] [--page <n>] [--section <text>] [--project <dir>] [--json]
  npm run hwb -- pcb plan [--project <dir>] [--json]
  npm run hwb -- pcb emit [--variant <id>] [--project <dir>] [--json]
  npm run hwb -- hea list [--json]
  npm run hwb -- hea status [--variant <id>] [--project <dir>] [--json]
  npm run hwb -- hea calc <ampacity|cpwg|thermal-tj> [calculator flags...]
  npm run hwb -- hea template <electrical-audit|dfm-report>
  npm run hwb -- pcb export-sync --revision <id> --file <abs-path>:<kind> [...] [--pcb-status <text>] [--variant <id>] [--dry-run] [--project <dir>] [--json]
  npm run hwb -- footprints check --variant <id> [--project <dir>] [--json]
  npm run hwb -- adapter list [--json]
  npm run hwb -- parts [--json]
  npm run hwb -- adapter kicad-import --file <net> [--mapping <json>] [--name <name>] [--out circuits/<yaml>] [--allow-unmapped] [--project <dir>] [--json]
  npm run hwb -- datasheet fetch <mpn> --url <url>|--file <path> [--source <label>] [--note <text>] [--project <dir>]
  npm run hwb -- datasheet extract <mpn> [--pages 1,3] [--dry-run] [--project <dir>] [--json]
  npm run hwb -- models gaps [--project <dir>] [--json]
  npm run hwb -- bench verify [--project <dir>] [--json]
  npm run hwb -- log decision --project <dir> --topic <topic> --decision <text> [--scene <1-7>] [--by human|agent|tool] [--rejected a,b] [--refs x,y] [--json]
  npm run hwb -- log session --project <dir> --kind <kind> --body <text> [--scene <1-7>] [--by human|agent|tool] [--needs-you] [--resolved] [--json]
  npm run hwb -- desk history --variant <id> [--project <dir>] [--json]
  npm run hwb -- desk commit --variant <id> --message <what you changed> [--project <dir>]
  npm run hwb -- desk restore <version-id> --variant <id> [--project <dir>]
  npm run hwb -- desk label <version-id> --label <text> --variant <id> [--project <dir>]

Defaults: <project-dir> is the current directory; log events default --by agent (tool events use by: tool).
Auto-logging: mutating project actions (bom new-revision/export/import non-dry-run, order attach, bredbord audit when writing a report, adapter kicad-import when --out writes a file, datasheet fetch, project new) append one schema-valid event to <project>/events/tool.jsonl with artifact paths + sha256, inputs, and exit status. Dry-run and read-only commands do not append; hwb log appends decisions/log.jsonl or events/session.jsonl and does not self-log a tool event.
Safety: BOM revision ids must look like YYYY-MM-DD-<suffix>; project outputs must stay in their intended dirs (reports/, circuits/, bom/variants/<variant>/exports/, datasheets/, orders/, pcb/versions/) and never overwrite hwb.yaml or locks/**. hwb pcb export-sync alone may append export rows to eda/manifest.yaml. bredbord audit refuses to overwrite an existing report unless --force is passed (use --out reports/<new-file>.json for a new report).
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
  '--build-medium',
  '--visualizer',
  '--schematic',
  '--pcb',
  '--git-policy',
  '--verification-mode',
  '--variant',
  '--actor',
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
  '--topic',
  '--decision',
  '--body',
  '--scene',
  '--by',
  '--rejected',
  '--refs',
  '--pages',
  '--variant',
  '--message',
  '--label',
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

const displayProjectPath = (projectDir: string, absPath: string): string => {
  const root = resolve(projectDir);
  const abs = resolve(absPath);
  const rel = relative(root, abs).split('\\').join('/');
  if (rel === '' || rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return abs;
  return rel;
};

const fileUriToPath = (source: string): string =>
  source.startsWith('file://') ? source.slice('file://'.length) : source;

const enumFlag = <T extends string>(flag: string, label: string, allowed: readonly T[]): T | undefined => {
  const present = args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
  if (!present) return undefined;
  const raw = flagValue(flag);
  if (raw === null) {
    console.error(`hwb project new: ${flag} requires a value (${label}: ${allowed.join('|')})`);
    process.exit(2);
  }
  if (!(allowed as readonly string[]).includes(raw)) {
    console.error(`hwb project new: invalid ${flag} value "${raw}" (${label}: expected ${allowed.join('|')})`);
    process.exit(2);
  }
  return raw as T;
};

const parseSceneFlag = (): number | undefined => {
  const raw = flagValue('--scene');
  if (raw === null) return undefined;
  const scene = Number(raw);
  if (!Number.isInteger(scene) || scene < 1 || scene > 7) {
    console.error(`Invalid --scene value: ${raw} (expected integer 1..7)`);
    process.exit(2);
  }
  return scene;
};

const parseByFlag = (): EventBy | undefined => {
  const raw = flagValue('--by');
  if (raw === null) return undefined;
  if (raw !== 'human' && raw !== 'agent' && raw !== 'tool') {
    console.error(`Invalid --by value: ${raw} (use human|agent|tool)`);
    process.exit(2);
  }
  return raw;
};

const parseListFlag = (flag: string): string[] | undefined => {
  const raw = flagValue(flag);
  if (raw === null) return undefined;
  const items = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return items.length > 0 ? items : undefined;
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
    const name = flagValue('--name');
    const visualizer = flagValue('--visualizer');
    const schematicAdapter = enumFlag('--schematic', 'schematic adapter', [
      'easyeda-mcp',
      'kicad',
      'skidl',
      'import-only',
    ] as const);
    const pcbAdapter = enumFlag('--pcb', 'pcb adapter', ['easyeda-mcp', 'kicad', 'skidl', 'import-only'] as const);
    const buildMedium = enumFlag('--build-medium', 'build medium', ['breadboard', 'perfboard', 'pcb'] as const);
    const edaGitPolicy = enumFlag('--git-policy', 'EDA git policy', ['track', 'ignore', 'manifest_only'] as const);
    const verificationMode = enumFlag('--verification-mode', 'verification mode', [
      'full-bench',
      'desk-analysis',
    ] as const);
    const variantName = flagValue('--variant');
    const author = flagValue('--actor');
    const created = createProject(resolve(target), {
      ...(name !== null ? { name } : {}),
      ...(visualizer !== null ? { visualizerRepo: resolve(visualizer) } : {}),
      ...(schematicAdapter !== undefined ? { schematicAdapter } : {}),
      ...(pcbAdapter !== undefined ? { pcbAdapter } : {}),
      ...(buildMedium !== undefined ? { buildMedium } : {}),
      ...(edaGitPolicy !== undefined ? { edaGitPolicy } : {}),
      ...(verificationMode !== undefined ? { verificationMode } : {}),
      ...(variantName !== null ? { variantName } : {}),
      ...(author !== null ? { authorName: author } : {}),
    });
    const hwbYamlSha = sha256Artifact(join(created, 'hwb.yaml'));
    appendToolEvent(created, {
      tool: 'hwb project new',
      inputs: {
        dir: created,
        ...(name !== null ? { name } : {}),
        ...(visualizer !== null ? { visualizer_repo: resolve(visualizer) } : {}),
        ...(schematicAdapter !== undefined ? { schematic_adapter: schematicAdapter } : {}),
        ...(pcbAdapter !== undefined ? { pcb_adapter: pcbAdapter } : {}),
        ...(buildMedium !== undefined ? { build_medium: buildMedium } : {}),
        ...(edaGitPolicy !== undefined ? { eda_git_policy: edaGitPolicy } : {}),
        ...(verificationMode !== undefined ? { verification_mode: verificationMode } : {}),
        ...(variantName !== null ? { variant: variantName } : {}),
        ...(author !== null ? { actor: author } : {}),
      },
      outputs: {
        artifact: 'hwb.yaml',
        sha256: hwbYamlSha,
        artifacts: [{ path: 'hwb.yaml', sha256: hwbYamlSha }],
        project_dir: created,
      },
      exit: 0,
      note: 'scaffolded from project template',
    });
    console.log(`Created full HWB project at ${created}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'parts') {
  const { buildPartsCatalog, formatPartsCatalogMarkdown } = await import('../src/harness/catalog.ts');
  const catalog = buildPartsCatalog();
  console.log(args.includes('--json') ? JSON.stringify(catalog, null, 2) : formatPartsCatalogMarkdown(catalog));
  process.exit(0);
}

if (command === 'validate') {
  const dir = resolve(positional(1) ?? process.cwd());
  const strict = args.includes('--strict') || readRepoWorkspaceSettings().gateStrictness === 'strict';
  const { findings } = validateProject(dir, { strict });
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

if (command === 'hea' && args[1] === 'list') {
  try {
    const catalog = readHeaCatalog();
    console.log(args.includes('--json') ? JSON.stringify(catalog, null, 2) : formatHeaCatalogMarkdown(catalog));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'hea' && args[1] === 'status') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const variant = flagValue('--variant');
  try {
    const status = buildHeaStatus(projectDir, variant);
    console.log(args.includes('--json') ? JSON.stringify(status, null, 2) : formatHeaStatusMarkdown(status));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'hea' && args[1] === 'calc') {
  const calculator = args[2];
  if (!isHeaCalculatorId(calculator)) {
    console.error('Usage: hwb hea calc <ampacity|cpwg|thermal-tj> [calculator flags...]');
    process.exit(2);
  }
  try {
    const result = runHeaCalculator(calculator, args.slice(3));
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    process.exit(result.ok ? 0 : (result.exitCode ?? 1));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (command === 'hea' && args[1] === 'template') {
  const alias: Record<string, string> = {
    electrical: 'electrical-audit-template.md',
    'electrical-audit': 'electrical-audit-template.md',
    dfm: 'dfm-report-template.md',
    'dfm-report': 'dfm-report-template.md',
  };
  const requested = args[2] ?? '';
  const file = alias[requested] ?? (requested.endsWith('.md') ? requested : `${requested}.md`);
  if (!/^[A-Za-z0-9._-]+\.md$/.test(file)) {
    console.error('Usage: hwb hea template <electrical-audit|dfm-report>');
    process.exit(2);
  }
  const path = join(heaRootDir(), 'templates', file);
  if (!existsSync(path)) {
    console.error(`HEA template not found: ${file}`);
    console.error('Available templates: electrical-audit, dfm-report');
    process.exit(1);
  }
  process.stdout.write(readFileSync(path, 'utf8'));
  process.exit(0);
}

if (command === 'bom' && args[1] === 'export') {
  const vendor = flagValue('--vendor');
  if (vendor === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const perVariant = flagValue('--variant')?.trim() || undefined;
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
    const board = flagValue('--board');
    const color = flagValue('--color');
    const surface = flagValue('--surface');
    const result = exportBom(projectDir, {
      vendor,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(revision !== undefined ? { revision } : {}),
      smtAssembly,
      ...(board !== null ? { board } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(layers !== undefined ? { layers } : {}),
      ...(thickness !== undefined ? { thicknessMm: thickness } : {}),
      ...(copperOz !== undefined ? { copperOz } : {}),
      ...(color !== null ? { color } : {}),
      ...(surface !== null ? { surface } : {}),
    });
    appendToolEvent(projectDir, {
      tool: 'hwb bom export',
      inputs: {
        vendor,
        variant: result.variant,
        revision: result.revision,
        smt_assembly: smtAssembly,
        ...(board !== null ? { board } : {}),
        ...(quantity !== undefined ? { quantity } : {}),
        ...(layers !== undefined ? { layers } : {}),
        ...(thickness !== undefined ? { thickness_mm: thickness } : {}),
        ...(copperOz !== undefined ? { copper_oz: copperOz } : {}),
        ...(color !== null ? { color } : {}),
        ...(surface !== null ? { surface } : {}),
      },
      outputs: {
        artifact: result.artifact,
        sha256: result.sha256,
        artifacts: [{ path: result.artifact, sha256: result.sha256 }],
        vendor: result.vendor,
        variant: result.variant,
        revision: result.revision,
        rows: result.rows,
        format: result.format,
      },
      exit: 0,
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
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const revision = optionalRevisionFlag('--id');
  try {
    const dryRun = args.includes('--dry-run');
    const result = importBom(projectDir, {
      file,
      reason,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(revision !== undefined ? { revision } : {}),
      ...(flagValue('--since') !== null ? { since: flagValue('--since')! } : {}),
      dryRun,
    });
    if (!result.dryRun && result.versionPath !== null && result.currentPath !== null) {
      const versionSha = sha256Artifact(join(projectDir, result.versionPath));
      const currentSha = sha256Artifact(join(projectDir, result.currentPath));
      appendToolEvent(projectDir, {
        tool: 'hwb bom import',
        inputs: {
          file: displayProjectPath(projectDir, fileUriToPath(result.source)),
          reason,
          ...(perVariant !== undefined ? { variant: perVariant } : {}),
          ...(revision !== undefined ? { revision } : {}),
          ...(result.revision !== null ? { imported_revision: result.revision } : {}),
          dry_run: false,
          source_sha256: result.sourceSha256,
        },
        outputs: {
          artifact: result.versionPath,
          sha256: versionSha,
          artifacts: [
            { path: result.versionPath, sha256: versionSha },
            { path: result.currentPath, sha256: currentSha },
          ],
          variant: result.variant,
          revision: result.revision,
          items: result.items.length,
          warnings: result.warnings.length,
          warning_codes: result.warnings.map((warning) => warning.code),
          source_sha256: result.sourceSha256,
        },
        exit: 0,
      });
    }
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
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const safeBomRevision = validatedRevision(bomRevision, '--bom-revision');
  try {
    const kind = flagValue('--kind');
    const orderId = flagValue('--order-id');
    const placed = flagValue('--placed');
    const note = flagValue('--note');
    const result = attachOrder(projectDir, {
      files,
      vendor,
      bomRevision: safeBomRevision,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(kind !== null ? { kind } : {}),
      ...(orderId !== null ? { orderId } : {}),
      ...(placed !== null ? { placed } : {}),
      ...(note !== null ? { note } : {}),
    });
    const indexSha = sha256Artifact(join(projectDir, result.indexPath));
    const artifacts = [
      { path: result.indexPath, sha256: indexSha },
      ...result.files.map((file) => ({
        path: file.path,
        sha256: sha256Artifact(join(projectDir, file.path)),
      })),
    ];
    appendToolEvent(projectDir, {
      tool: 'hwb order attach',
      inputs: {
        vendor,
        variant: result.variant,
        bom_revision: safeBomRevision,
        ...(kind !== null ? { kind } : {}),
        order_id: result.orderId,
        ...(placed !== null ? { placed } : {}),
        ...(note !== null ? { note } : {}),
        files: result.files.map((file) => file.path),
      },
      outputs: {
        artifact: result.indexPath,
        sha256: indexSha,
        artifacts,
        order_id: result.orderId,
        order_dir: result.orderDir,
        mapping_status: result.mappingStatus,
        lines: result.lines.length,
        lines_matched: result.lines.filter((line) => line.bom_ref !== null).length,
        warnings: result.warnings.length,
        ...(result.warnings.length > 0 ? { warning_messages: result.warnings } : {}),
      },
      exit: 0,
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
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const bomRevision = optionalRevisionFlag('--bom-revision');
  const auditNetlist = flagValue('--netlist');
  const auditOut = flagValue('--out');
  const auditForce = args.includes('--force');
  const auditWrite = !args.includes('--dry-run');
  try {
    const result = runBredbordAudit(projectDir, {
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(bomRevision !== undefined ? { bomRevision } : {}),
      ...(auditNetlist !== null ? { netlist: auditNetlist } : {}),
      ...(auditOut !== null ? { out: auditOut } : {}),
      force: auditForce,
      write: auditWrite,
    });
    if (auditWrite && result.artifact !== null) {
      const auditSha = result.sha256 ?? sha256Artifact(join(projectDir, result.artifact));
      appendToolEvent(projectDir, {
        tool: 'hwb bredbord audit',
        inputs: {
          ...(perVariant !== undefined ? { variant: perVariant } : {}),
          ...(bomRevision !== undefined ? { bom_revision: bomRevision } : {}),
          ...(auditNetlist !== null ? { netlist: auditNetlist } : {}),
          ...(auditOut !== null ? { out: auditOut } : {}),
          force: auditForce,
        },
        outputs: {
          artifact: result.artifact,
          sha256: auditSha,
          artifacts: [{ path: result.artifact, sha256: auditSha }],
          errors: result.report.summary.error,
          warnings: result.report.summary.warning,
          infos: result.report.summary.info,
          findings: result.report.findings.length,
          bom_revision: result.report.bom_revision,
          circuit: result.report.circuit,
        },
        exit: result.report.summary.error > 0 ? 1 : 0,
      });
    }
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
      console.error(
        'Create spec/schematic-plan.md before schematic emit (scene 3); see docs/conventions/eda-storage.md and docs/agents/agent-routing.md §B. `hwb project new <dir> --full` scaffolds a new project from the conventions template.',
      );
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
  const variant = flagValue('--variant');
  try {
    const report = schematicEmitReport(projectDir, variant);
    if (args.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      if (report.variant) console.log(`Variant: ${report.variant}`);
      console.log(`Adapter: ${report.adapter ?? '(unconfigured)'}`);
      console.log(`Project: ${report.projectDir ?? '(missing)'}`);
      console.log(`Index: ${report.indexPath ?? '(missing)'} (${report.indexExists ? 'present' : 'missing'})`);
      console.log(
        `Schematic: ${report.schematicPage ?? '(none)'} rev=${report.revision ?? '—'} bom=${report.bomRevision ?? '—'}`,
      );
      console.log(`Exports hashed: ${report.exports}`);
      console.log(
        `HEA: electrical=${report.hea.electricalReport ?? 'missing'} dfm=${report.hea.dfmReport ?? 'missing'}`,
      );
      for (const line of report.hea.advisory) console.log(`HEA advisory: ${line}`);
      console.log(`Status: ${report.status}`);
    }
    process.exit(report.status === 'ready' ? 0 : 1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (command === 'pcb' && args[1] === 'plan') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  try {
    const result = getPcbPlan(projectDir);
    if (args.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
      process.exit(result.exists ? 0 : 1);
    }
    if (!result.exists || result.markdown === null) {
      console.error(`PCB plan not found: ${result.path}`);
      console.error(
        'Create spec/pcb-plan.md before pcb layout (scene 6); see docs/plans/2026-12-19-pcb-agent-workflow.md',
      );
      process.exit(1);
    }
    console.log(result.markdown);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'pcb' && args[1] === 'emit') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const variant = flagValue('--variant');
  try {
    const report = pcbEmitReport(projectDir, variant);
    if (args.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      if (report.variant) console.log(`Variant: ${report.variant}`);
      console.log(`Adapter: ${report.adapter ?? '(unconfigured)'}`);
      console.log(`Schematic ready: ${report.schematicReady} (${report.schematicStatus ?? '—'})`);
      console.log(`PCB: ${report.pcbPath ?? '(missing)'} (${report.pcbExists ? 'present' : 'missing'})`);
      console.log(`Gerber in manifest: ${report.gerberPresent}`);
      console.log(`Revision: ${report.revision ?? '—'} status=${report.pcbStatus ?? '—'}`);
      console.log(`Exports hashed: ${report.exports}`);
      console.log(
        `HEA: electrical=${report.hea.electricalReport ?? 'missing'} dfm=${report.hea.dfmReport ?? 'missing'}`,
      );
      for (const line of report.hea.advisory) console.log(`HEA advisory: ${line}`);
      console.log(`Status: ${report.status}`);
      console.log(report.message);
    }
    const exitOk = report.status === 'ready' || report.status === 'draft';
    process.exit(exitOk ? 0 : 1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

if (command === 'pcb' && args[1] === 'export-sync') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const revision = flagValue('--revision');
  if (revision === null) {
    console.error('pcb export-sync requires --revision <id>');
    process.exit(1);
  }
  const files: Array<{ src: string; kind: string }> = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--file' && args[i + 1]) {
      const spec = args[i + 1]!;
      const colon = spec.lastIndexOf(':');
      if (colon <= 0) {
        console.error(`--file must be <absolute-path>:<kind> (got ${spec})`);
        process.exit(1);
      }
      files.push({ src: spec.slice(0, colon), kind: spec.slice(colon + 1) });
      i += 1;
    }
  }
  if (files.length === 0) {
    console.error('pcb export-sync requires at least one --file <abs>:<kind>');
    process.exit(1);
  }
  const dryRun = args.includes('--dry-run');
  const pcbStatus = flagValue('--pcb-status') ?? undefined;
  const variant = flagValue('--variant');
  try {
    const result = syncPcbExports(projectDir, {
      revision,
      files,
      dryRun,
      ...(variant !== null ? { variant } : {}),
      ...(pcbStatus !== undefined ? { pcbStatus } : {}),
    });
    if (!dryRun) {
      appendToolEvent(projectDir, {
        tool: 'hwb pcb export-sync',
        inputs: { revision, files: files.map((f) => f.src), kinds: files.map((f) => f.kind), dryRun: false },
        outputs: {
          artifact: result.versionDir,
          artifacts: result.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
        },
        exit: 0,
        note: `manifest ${result.manifestPath}`,
      });
    }
    if (args.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        dryRun
          ? `Dry-run: would copy ${result.files.length} file(s) into ${result.versionDir}`
          : `Synced ${result.files.length} file(s) into ${result.versionDir}; manifest updated`,
      );
      for (const row of result.files) {
        console.log(`  ${row.kind}: ${row.path} sha256=${row.sha256}`);
      }
    }
    process.exit(0);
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

if (command === 'footprints' && args[1] === 'check') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const variant = flagValue('--variant');
  try {
    const report = checkFootprints(projectDir, variant);
    if (args.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      if (report.variant) console.log(`Variant: ${report.variant} (adapter ${report.adapter ?? '—'})`);
      console.log(`${report.path}: ${report.coveredRefs}/${report.totalRefs} refs · ${report.message}`);
      console.log(
        `ready=${report.counts.ready} online=${report.counts.online} create-custom=${report.counts.createCustom}`,
      );
      for (const problem of report.problems) {
        console.log(`  ${problem.severity.toUpperCase()} [${problem.code}] ${problem.ref}: ${problem.message}`);
      }
    }
    process.exit(report.status === 'ok' ? 0 : 1);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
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
    const allowUnmapped = args.includes('--allow-unmapped');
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
    if (artifact !== null) {
      const artifactRel = displayProjectPath(projectDir, artifact);
      const artifactSha = sha256Artifact(artifact);
      const partialFailure = result.unmappedRefs.length > 0 && !allowUnmapped;
      appendToolEvent(projectDir, {
        tool: 'hwb adapter kicad-import',
        inputs: {
          file: displayProjectPath(projectDir, resolve(file)),
          ...(mappingFile !== null ? { mapping_file: displayProjectPath(projectDir, resolve(mappingFile)) } : {}),
          name,
          allow_unmapped: allowUnmapped,
        },
        outputs: {
          artifact: artifactRel,
          sha256: artifactSha,
          artifacts: [{ path: artifactRel, sha256: artifactSha }],
          parts: Object.keys(result.doc.parts).length,
          nets: Object.keys(result.doc.nets).length,
          unconnected: result.doc.unconnected.length,
          nc_pins: result.ncPinCount,
          warnings: result.warnings.length,
          warning_codes: result.warnings.map((warning) => warning.code),
          unmapped_refs: result.unmappedRefs,
        },
        exit: partialFailure ? 1 : 0,
        ...(partialFailure ? { note: 'unmapped refs present; pass --allow-unmapped to accept partial import' } : {}),
      });
    }
    if (args.includes('--json')) {
      console.log(JSON.stringify({ ...result, artifact }, null, 2));
    } else {
      console.log(
        `Imported ${Object.keys(result.doc.parts).length} parts, ${Object.keys(result.doc.nets).length} nets, ${result.doc.unconnected.length} unconnected (${result.ncPinCount} NC pins)`,
      );
      for (const warning of result.warnings)
        console.log(`  ${warning.severity.toUpperCase()} [${warning.code}] ${warning.message}`);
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

if (command === 'bom' && args[1] === 'migrate') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const perVariant = flagValue('--variant')?.trim() || undefined;
  try {
    const result = migrateLegacyBom(projectDir, perVariant ? { variant: perVariant } : {});
    if (result.migrated) {
      appendToolEvent(projectDir, {
        tool: 'hwb bom migrate',
        inputs: { ...(perVariant ? { variant: perVariant } : {}) },
        outputs: {
          variant: result.variant,
          revisions: result.revisions,
          moved_files: result.movedFiles,
        },
        exit: 0,
      });
      console.log(
        result.variant !== null
          ? `Migrated ${result.revisions.length} BOM revision(s) to variant ${result.variant}`
          : 'Cleaned legacy BOM placeholder files',
      );
      if (result.variant !== null) console.log(`  bom/variants/${result.variant}/`);
    } else {
      console.log('No legacy BOM store to migrate.');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'variant' && args[1] === 'new') {
  const id = flagValue('--id');
  if (id === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const name = flagValue('--name') ?? undefined;
  const from = flagValue('--from') ?? undefined;
  const copyLayout = args.includes('--copy-layout');
  try {
    const result = createProjectVariant(projectDir, {
      id,
      ...(name !== undefined ? { name } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(copyLayout ? { copyLayout: true } : {}),
    });
    const yamlSha = sha256Artifact(join(projectDir, result.path));
    appendToolEvent(projectDir, {
      tool: 'hwb variant new',
      inputs: {
        variant: id,
        ...(name !== undefined ? { name } : {}),
        ...(from !== undefined ? { from } : {}),
        copy_layout: copyLayout,
      },
      outputs: {
        artifact: result.path,
        sha256: yamlSha,
        artifacts: [{ path: result.path, sha256: yamlSha }],
        variant: result.id,
        bom_current: result.bomCurrentPath,
      },
      exit: 0,
    });
    console.log(`Created variant ${result.id} (${result.path})`);
    console.log(`  ${result.bomCurrentPath}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'bom' && args[1] === 'new-revision') {
  const reason = flagValue('--reason');
  if (reason === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const from = optionalRevisionFlag('--from');
  const revision = optionalRevisionFlag('--id');
  try {
    const result = createBomRevision(projectDir, {
      reason,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(revision !== undefined ? { revision } : {}),
      ...(flagValue('--since') !== null ? { since: flagValue('--since')! } : {}),
    });
    const versionSha = sha256Artifact(join(projectDir, result.versionPath));
    const currentSha = sha256Artifact(join(projectDir, result.currentPath));
    appendToolEvent(projectDir, {
      tool: 'hwb bom new-revision',
      inputs: {
        variant: result.variant,
        from: result.from,
        ...(revision !== undefined ? { revision } : {}),
        reason,
      },
      outputs: {
        artifact: result.versionPath,
        sha256: versionSha,
        artifacts: [
          { path: result.versionPath, sha256: versionSha },
          { path: result.currentPath, sha256: currentSha },
        ],
        variant: result.variant,
        revision: result.revision,
        from: result.from,
      },
      exit: 0,
    });
    console.log(
      result.from !== null
        ? `Created BOM revision ${result.revision} from ${result.from} in variant ${result.variant}`
        : `Created initial BOM revision ${result.revision} in variant ${result.variant}`,
    );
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
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const fromRev = validatedRevision(revs[0]!, 'from revision');
  const toRev = validatedRevision(revs[1]!, 'to revision');
  try {
    console.log(formatBomDiff(diffBomRevisions(projectDir, fromRev, toRev, perVariant)));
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
    const sourceLabel = flagValue('--source');
    const sidecar =
      url !== null
        ? await fetchDatasheetUrl(projectDir, mpn, url, {
            ...(note !== undefined ? { note } : {}),
            ...(sourceLabel !== null ? { source: sourceLabel } : {}),
          })
        : importDatasheetFile(projectDir, mpn, file!, {
            ...(note !== undefined ? { note } : {}),
            ...(sourceLabel !== null ? { source: sourceLabel } : {}),
          });
    const sidecarPath = `datasheets/${mpn}.sha256.json`;
    const sidecarSha = sha256Artifact(join(projectDir, sidecarPath));
    appendToolEvent(projectDir, {
      tool: 'hwb datasheet fetch',
      inputs: {
        mpn,
        ...(url !== null ? { url } : { file: displayProjectPath(projectDir, resolve(file!)) }),
        ...(sourceLabel !== null ? { source: sourceLabel } : {}),
        ...(note !== undefined ? { note } : {}),
      },
      outputs: {
        artifact: sidecar.file,
        sha256: sidecar.sha256,
        artifacts: [
          { path: sidecar.file, sha256: sidecar.sha256 },
          { path: sidecarPath, sha256: sidecarSha },
        ],
        sidecar: sidecarPath,
        mpn: sidecar.mpn,
        bytes: sidecar.bytes,
        source: sidecar.source,
      },
      exit: 0,
    });
    console.log(JSON.stringify(sidecar, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'log' && (args[1] === 'decision' || args[1] === 'session')) {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const scene = parseSceneFlag();
  const by = parseByFlag();
  const actorRaw = flagValue('--actor');
  const actor = actorRaw === null ? undefined : actorRaw.trim();
  try {
    if (args[1] === 'decision') {
      const topic = flagValue('--topic');
      const decision = flagValue('--decision');
      if (topic === null || decision === null) {
        console.error(usage);
        process.exit(2);
      }
      const rejected = parseListFlag('--rejected');
      const refs = parseListFlag('--refs');
      const event = appendDecisionEvent(projectDir, {
        topic,
        decision,
        ...(scene !== undefined ? { scene } : {}),
        ...(by !== undefined ? { by } : {}),
        ...(actor ? { actor } : {}),
        ...(rejected !== undefined ? { rejected } : {}),
        ...(refs !== undefined ? { refs } : {}),
      });
      if (args.includes('--json')) {
        console.log(JSON.stringify(event, null, 2));
      } else {
        console.log(`Logged decision ${event.topic} → decisions/log.jsonl`);
      }
    } else {
      const kind = flagValue('--kind');
      const body = flagValue('--body');
      if (kind === null || body === null) {
        console.error(usage);
        process.exit(2);
      }
      const event = appendSessionEvent(projectDir, {
        kind,
        body,
        ...(scene !== undefined ? { scene } : {}),
        ...(by !== undefined ? { by } : {}),
        ...(actor ? { actor } : {}),
        ...(args.includes('--needs-you') ? { needs_you: true } : {}),
        ...(args.includes('--resolved') ? { resolved: true } : {}),
      });
      if (args.includes('--json')) {
        console.log(JSON.stringify(event, null, 2));
      } else {
        console.log(`Logged session ${event.kind} → events/session.jsonl`);
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'datasheet' && args[1] === 'extract') {
  const mpn = positional(2);
  if (mpn === null) {
    console.error(usage);
    process.exit(2);
  }
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const pagesRaw = flagValue('--pages');
  let pages: number[] | undefined;
  if (pagesRaw !== null) {
    const parsedPages = pagesRaw.split(',').map((s) => Number(s.trim()));
    if (parsedPages.some((n) => !Number.isInteger(n) || n < 1)) {
      console.error(`Invalid --pages value: ${pagesRaw} (expected comma-separated positive integers)`);
      process.exit(2);
    }
    pages = parsedPages;
  }
  const dryRun = args.includes('--dry-run');
  try {
    const result = extractDatasheet(projectDir, mpn, {
      ...(pages !== undefined ? { pages } : {}),
      write: !dryRun,
    });
    if (!dryRun) {
      const outputAbs = join(projectDir, result.output);
      appendToolEvent(projectDir, {
        tool: 'hwb datasheet extract',
        inputs: { mpn, ...(pages !== undefined ? { pages } : {}), sidecar: result.sidecar, pdf: result.pdf },
        outputs: {
          artifact: result.output,
          sha256: sha256Artifact(outputAbs),
          rows: result.rows.length,
          pages: result.pages,
          warnings: result.warnings,
        },
        exit: 0,
      });
    }
    if (args.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(
        `Extracted ${result.rows.length} pin-row candidate(s) from ${result.pdf} (pages: ${result.pages.join(', ') || 'none'})`,
      );
      for (const row of result.rows)
        console.log(`  p.${row.page} pin ${row.pin}: ${row.name}${row.description ? ` — ${row.description}` : ''}`);
      for (const warning of result.warnings) console.log(`  WARN: ${warning}`);
      console.log(dryRun ? 'Dry run — no file written' : `Wrote ${result.output}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'models') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const netlist = flagValue('--netlist');
  try {
    const analysis = analyzeModelGaps(projectDir, {
      ...(netlist !== null ? { netlist } : {}),
    });
    if (args.includes('--json')) {
      console.log(JSON.stringify(analysis, null, 2));
    } else {
      const s = analysis.summary;
      console.log(
        `Model gaps — ${s.circuit_parts} parts, ${s.project_assets} project asset(s), ${s.gaps_3d} 3D gap(s), ${s.gaps_sim} sim gap(s), ${s.findings} manifest warning(s)`,
      );
      if (analysis.enclosure !== null) {
        console.log(
          `Enclosure: ${analysis.enclosure.model} (${analysis.enclosure.source}) asset=${analysis.enclosure.asset ?? 'missing'}`,
        );
      }
      for (const gap of analysis.gaps) {
        console.log(`  [${gap.priority}] ${gap.code} ${gap.ref}: ${gap.actual} → ${gap.next_action}`);
      }
      for (const finding of analysis.findings) {
        console.log(`  ${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.actual}`);
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'bench' && args[1] === 'verify') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  try {
    const result = crossCheckBenchAgainstSimulator(projectDir);
    if (args.includes('--json')) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log('Bench simulator cross-check — advisory only; physical human measurements remain authoritative');
      for (const check of result.checks) {
        const sim =
          check.simulated !== undefined
            ? ` (${check.simulated.value}${check.simulated.unit} via ${check.simulated.source})`
            : '';
        console.log(
          `  ${check.status.toUpperCase()} ${check.checklist} #${String(check.step)}: ${check.message}${sim}`,
        );
      }
      for (const finding of result.findings) {
        console.log(`  ${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.message}`);
      }
      if (result.checks.length === 0) console.log('  (no typed checklist steps)');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'desk') {
  const projectDir = resolve(flagValue('--project') ?? process.cwd());
  const sub = args[1];
  const variant = flagValue('--variant');
  if (variant === null || !['history', 'commit', 'restore', 'label'].includes(sub ?? '')) {
    console.error(usage);
    process.exit(2);
  }
  const yamlPath = `circuits/${variant}.yaml`;
  const retentionSettings = readRepoWorkspaceSettings().retention;
  const retention: DeskRetention = {
    maxVersions: retentionSettings.deskHistoryMaxVersions,
    maxAgeDays: retentionSettings.deskHistoryMaxAgeDays,
  };
  try {
    if (sub === 'history') {
      const versions = listVersions(projectDir, variant, yamlPath, { retention });
      if (args.includes('--json')) console.log(JSON.stringify({ versions }, null, 2));
      else
        for (const v of versions)
          console.log(
            `${v.id}  ${v.ts}  ${v.author.padEnd(8)}  ${v.label ? `[${v.label}] ` : ''}${v.message ?? v.summary}`,
          );
    } else if (sub === 'commit') {
      const message = flagValue('--message') ?? '';
      const version = commitAgentVersion(projectDir, variant, yamlPath, message, undefined, retention);
      console.log(`Version ${version.id} by agent: ${version.message ?? version.summary}`);
    } else if (sub === 'restore') {
      const id = positional(2);
      if (id === null) throw new Error('hwb desk restore <version-id> --variant <id>');
      const result = restoreVersion(projectDir, variant, yamlPath, id, undefined, retention);
      console.log(`Restored ${id} as version ${result.version.id}`);
    } else {
      const id = positional(2);
      if (id === null) throw new Error('hwb desk label <version-id> --label <text> --variant <id>');
      const version = labelVersion(projectDir, variant, yamlPath, id, flagValue('--label') ?? '');
      console.log(version.label ? `Named ${id} “${version.label}”` : `Removed the name of ${id}`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  process.exit(0);
}

console.error(usage);
process.exit(command === undefined || command === '--help' || command === '-h' ? 0 : 2);
