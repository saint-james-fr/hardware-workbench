#!/usr/bin/env node
/**
 * hwb — Hardware Workbench harness CLI.
 *
 * Business rules, schemas, safe-path checks, auto-logging and structured outcomes live once in
 * `src/harness/operations/`; this file parses CLI flags and formats output.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  formatOperationMarkdown,
  operationInventory,
  runOperation,
  type OperationOutcome,
} from '../src/harness/operations/index.ts';
import { EDA_GIT_POLICIES, PROJECT_ADAPTERS } from '../src/shared/workspace-settings.ts';

const usage = `Usage:
  npm run hwb -- project new <dir> [--name <slug>] [--full] [--mode full] [--build-medium breadboard|perfboard|pcb] [--desk auto|skip] [--assembly-smd direct|breakout|mixed] [--visualizer <path>] [--visualization none|blender] [--enclosure none|build123d] [--schematic easyeda-mcp|kicad|skidl|import-only] [--pcb easyeda-mcp|kicad|skidl|import-only] [--git-policy track|ignore|manifest_only] [--verification-mode full-bench|desk-analysis] [--variant prototype-v1] [--actor <name>]
  npm run hwb -- validate [<project-dir>|--project <dir>] [--strict] [--json]
  npm run hwb -- context [<project-dir>|--project <dir>] [--json]
  npm run hwb -- status [<project-dir>|--project <dir>] [--json]
  npm run hwb -- prime [<project-dir>|--project <dir>] [--json]
  npm run hwb -- circuit list [--json]
  npm run hwb -- circuit read <path> [--json]
  npm run hwb -- circuit write <path> (--file <yaml>|--yaml <text>) [--layout-reset] [--json]
  npm run hwb -- circuit lvs [<path>|--path <rel>|--file <yaml>|--yaml <text>] [--json]
  npm run hwb -- circuit compile [<path>|--path <rel>|--file <yaml>|--yaml <text>] [--out <desk-json-path>] [--json]
  npm run hwb -- file read <path> --project <dir> [--json]
  npm run hwb -- file write <path> --project <dir> (--file <source>|--content <text>) [--layout-reset] [--frozen-approval <words of the user>] [--json]
  npm run hwb -- variant new --id <variant-id> [--name <label>] [--from <variant-id>] [--copy-layout] [--project <dir>]
  npm run hwb -- bom new-revision --reason <text> [--variant <id>] [--from <rev>] [--id <rev>] [--since <iso>] [--project <dir>]
  npm run hwb -- bom diff <from-rev> <to-rev> [--variant <id>] [--project <dir>] [--json]
  npm run hwb -- bom export --vendor digikey|jlcpcb [--variant <id>] [--revision <rev>] [--smt-assembly on|off] [--board <name>] [--quantity <n>] [--layers <n>] [--thickness <mm>] [--copper-oz <n>] [--color <name>] [--surface <name>] [--project <dir>]
  npm run hwb -- bom import --file <path> --reason <text> [--variant <id>] [--id <rev>] [--since <iso>] [--dry-run] [--project <dir>]
  npm run hwb -- order attach <files...> --vendor <vendor> --bom-revision <rev> [--variant <id>] [--kind parts|pcb-fab] [--order-id <id>] [--placed <iso>] [--note <text>] [--project <dir>]
  npm run hwb -- bredbord audit [--project <dir>] [--variant <id>] [--bom-revision <rev>] [--netlist <path>] [--out <reports/...>] [--dry-run] [--json] [--force]
  npm run hwb -- schematic plan [--project <dir>] [--json]
  npm run hwb -- schematic emit [--variant <id>] [--project <dir>] [--json]
  npm run hwb -- schematic explain [--net <net>] [--ref <ref>] [--block <block>] [--datasheet <mpn.pdf>] [--page <n>] [--section <text>] [--project <dir>] [--json]
  npm run hwb -- pcb plan [--project <dir>] [--json]
  npm run hwb -- pcb emit [--variant <id>] [--project <dir>] [--json]
  npm run hwb -- pcb fab-check --variant <id> [--bundle <dir>] [--project <dir>] [--json]
  npm run hwb -- hea list [--json]
  npm run hwb -- hea status [--variant <id>] [--project <dir>] [--json]
  npm run hwb -- hea calc <ampacity|cpwg|thermal-tj> [calculator flags...]
  npm run hwb -- hea template <electrical-audit|dfm-report>
  npm run hwb -- pcb export-sync --revision <id> --file <abs-path>:<kind> [...] [--pcb-status <text>] [--variant <id>] [--waive-fab-check <reason>] [--dry-run] [--project <dir>] [--json]
  npm run hwb -- footprints check --variant <id> [--project <dir>] [--json]
  npm run hwb -- adapter list [--json]
  npm run hwb -- visualization status [--variant <id>] [--smoke] [--project <dir>] [--json]
  npm run hwb -- enclosure status --variant <id> [--project <dir>] [--json]
  npm run hwb -- enclosure build --variant <id> --revision <id> [--dry-run] [--project <dir>] [--json]
  npm run hwb -- enclosure check --variant <id> [--revision <id>] [--project <dir>] [--json]
  npm run hwb -- visualization sync --revision <id> --file <abs-path>:<kind> [...] [--variant <id>] [--dry-run] [--project <dir>] [--json]
  npm run hwb -- parts [--json]
  npm run hwb -- adapter kicad-import --file <net> [--mapping <json>] [--name <name>] [--out circuits/<yaml>] [--allow-unmapped] [--layout-reset] [--project <dir>] [--json]
  npm run hwb -- datasheet fetch <mpn> --url <url>|--file <path> [--source <label>] [--note <text>] [--project <dir>]
  npm run hwb -- datasheet extract <mpn> [--pages 1,3] [--dry-run] [--project <dir>] [--json]
  npm run hwb -- datasheet normalize <mpn> --file <draft.json> [--dry-run] [--project <dir>] [--json]
  npm run hwb -- datasheet check [<mpn>] [--project <dir>] [--json]
  npm run hwb -- datasheet template [<category>] [--json]
  npm run hwb -- models gaps [--netlist <path>] [--project <dir>] [--json]
  npm run hwb -- bench verify [--project <dir>] [--json]
  npm run hwb -- sim probe --kind dcv|acv|freq|cont|ohm --red <net|REF.pin> [--black <net|REF.pin>] [--project <dir>] [--json]
  npm run hwb -- log decision --project <dir> --topic <topic> --decision <text> [--scene <1-7>] [--by human|agent|tool] [--actor <name>] [--rejected a,b] [--refs x,y] [--json]
  npm run hwb -- log session --project <dir> --kind <kind> --body <text> [--scene <1-7>] [--by human|agent|tool] [--actor <name>] [--needs-you] [--resolved] [--ref <ts of the question>] [--json]
  npm run hwb -- desk history --variant <id> [--project <dir>] [--json]
  npm run hwb -- desk commit --variant <id> --message <what you changed> [--project <dir>]
  npm run hwb -- desk restore <version-id> --variant <id> [--project <dir>]
  npm run hwb -- desk label <version-id> --label <text> --variant <id> [--project <dir>]

Defaults: <project-dir> is the current directory; log events default --by agent (tool events use by: tool).
Operations inventory: npm run hwb -- ops [--json] (generated from src/harness/operations/).
Auto-logging: mutating project actions (bom new-revision/export/import non-dry-run, order attach, bredbord audit when writing a report, adapter kicad-import when --out writes a file, datasheet fetch/extract/normalize, project new, file write) append one schema-valid event to <project>/events/tool.jsonl with artifact paths + sha256, inputs, and exit status. Dry-run and read-only commands do not append; hwb log appends decisions/log.jsonl or events/session.jsonl and does not self-log a tool event.
Safety: BOM revision ids must look like YYYY-MM-DD-<suffix>; project outputs must stay in their intended dirs (reports/, circuits/, notes/notes.md, reports/debug-scenarios/, bom/variants/<variant>/exports/, datasheets/, orders/, pcb/versions/) and never overwrite hwb.yaml or locks/**. hwb pcb export-sync alone may append export rows to eda/manifest.yaml. bredbord audit refuses to overwrite an existing report unless --force is passed (use --out reports/<new-file>.json for a new report).
`;

const args = process.argv.slice(2);
const command = args[0];
const wantsJson = args.includes('--json');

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

const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};

/** Flags of the running command, read from its usage line: true for a flag that takes a value. */
const usageFlags = (): Map<string, boolean> | null => {
  for (const line of usage.matchAll(/^ {2}npm run hwb -- ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?(.*)$/gm)) {
    if (line[1] !== command || (line[2] !== undefined && line[2] !== args[1])) continue;
    const flags = [...line[3]!.matchAll(/(--[a-z][a-z-]*)( (?=[<a-z]))?/g)];
    return new Map([['--json', false], ...flags.map((flag) => [flag[1]!, flag[2] !== undefined] as const)]);
  }
  return null;
};

const flags = usageFlags();
// The calculators read their own flags.
if (flags !== null && command !== 'hea') {
  for (let i = 1; i < args.length; i++) {
    const [name, inline] = args[i]!.split(/=(.*)/s);
    if (!name!.startsWith('--')) continue;
    const takesValue = flags.get(name!);
    if (takesValue === undefined) fail(`hwb ${command}: unknown flag ${name} (known: ${[...flags.keys()].join(' ')})`);
    if (!takesValue && inline !== undefined) fail(`hwb ${command}: ${name} takes no value`);
    if (takesValue && inline === undefined) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) fail(`hwb ${command}: ${name} requires a value`);
      i++;
    }
  }
}

const positionals = (startIndex: number): string[] => {
  const out: string[] = [];
  for (let i = startIndex; i < args.length; i++) {
    const arg = args[i]!;
    if (arg.startsWith('--')) {
      if (flags?.get(arg) === true) i++;
      continue;
    }
    out.push(arg);
  }
  return out;
};

const positional = (startIndex: number): string | null => positionals(startIndex)[0] ?? null;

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

const parseByFlag = (): 'human' | 'agent' | 'tool' | undefined => {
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

const run = (name: string, input: unknown): Promise<OperationOutcome> =>
  runOperation(name, input, { repoRoot: process.cwd(), caller: 'cli' });

const writeText = (stream: NodeJS.WriteStream, text: string): void => {
  stream.write(text.endsWith('\n') ? text : `${text}\n`);
};

const finish = (
  result: OperationOutcome,
  options: { json?: boolean; defaultJson?: boolean; stderrOnFailure?: boolean } = {},
): never => {
  if (result.error !== undefined) {
    writeText(process.stderr, result.error);
    process.exit(result.exitCode ?? 1);
  }
  const useJson = options.json === true || options.defaultJson === true;
  const text = useJson ? result.json : result.text;
  if (text.length > 0) {
    if (options.stderrOnFailure === true && !result.ok && !useJson) writeText(process.stderr, text);
    else writeText(process.stdout, text);
  }
  process.exit(result.exitCode ?? (result.ok ? 0 : 1));
};

const failUsage = (): never => {
  console.error(usage);
  process.exit(2);
};

const projectDirFlag = (): string => resolve(flagValue('--project') ?? process.cwd());

/** For the commands that also take the project folder as their first argument. */
const projectDirArg = (): string => {
  const dir = positional(1);
  if (dir !== null && flagValue('--project') !== null) fail('Give the project folder once: <project-dir> or --project');
  return dir !== null ? resolve(dir) : projectDirFlag();
};

if (command === 'ops') {
  if (wantsJson) writeText(process.stdout, JSON.stringify(operationInventory(), null, 2));
  else writeText(process.stdout, formatOperationMarkdown());
  process.exit(0);
}

if (command === 'circuit' && args[1] === 'list') {
  finish(await run('circuits_list', {}), { json: wantsJson });
}

if (command === 'circuit' && args[1] === 'read') {
  const path = positional(2) ?? failUsage();
  finish(await run('circuit_read', { path }), { json: wantsJson });
}

if (command === 'circuit' && args[1] === 'write') {
  const path = positional(2) ?? failUsage();
  const file = flagValue('--file');
  const inlineYaml = flagValue('--yaml');
  if ((file === null) === (inlineYaml === null)) failUsage();
  const yaml = inlineYaml !== null ? inlineYaml : readFileSync(resolve(file!), 'utf8');
  finish(
    await run('circuit_write', {
      path,
      yaml,
      layoutReset: args.includes('--layout-reset'),
    }),
    { json: wantsJson },
  );
}

if (command === 'circuit' && args[1] === 'lvs') {
  const path = flagValue('--path') ?? positional(2);
  const file = flagValue('--file');
  const inlineYaml = flagValue('--yaml');
  if (path === null && file === null && inlineYaml === null) failUsage();
  const yaml = inlineYaml ?? (file !== null ? readFileSync(resolve(file), 'utf8') : undefined);
  finish(
    await run('netlist_lvs', {
      ...(path !== null ? { path } : {}),
      ...(yaml !== undefined ? { yaml } : {}),
    }),
    { json: wantsJson },
  );
}

if (command === 'circuit' && args[1] === 'compile') {
  const path = flagValue('--path') ?? positional(2);
  const file = flagValue('--file');
  const inlineYaml = flagValue('--yaml');
  if (path === null && file === null && inlineYaml === null) failUsage();
  const yaml = inlineYaml ?? (file !== null ? readFileSync(resolve(file), 'utf8') : undefined);
  const out = flagValue('--out');
  finish(
    await run('netlist_compile', {
      ...(path !== null ? { path } : {}),
      ...(yaml !== undefined ? { yaml } : {}),
      ...(out !== null ? { deskJsonPath: out } : {}),
    }),
    { json: wantsJson },
  );
}

if (command === 'project' && args[1] === 'new') {
  const target = positional(2) ?? failUsage();
  const mode = flagValue('--mode');
  if (args.some((arg) => arg === '--mode' || arg.startsWith('--mode=')) && mode === null) {
    console.error('hwb project new: --mode requires a value (only --mode full is supported)');
    process.exit(2);
  }
  if (mode !== null && mode !== 'full') {
    console.error('hwb project new: only --mode full is supported by this thin slice');
    process.exit(2);
  }
  const name = flagValue('--name');
  const visualizer = flagValue('--visualizer');
  const schematicAdapter = enumFlag('--schematic', 'schematic adapter', PROJECT_ADAPTERS);
  const pcbAdapter = enumFlag('--pcb', 'pcb adapter', PROJECT_ADAPTERS);
  const buildMedium = enumFlag('--build-medium', 'build medium', ['breadboard', 'perfboard', 'pcb'] as const);
  const deskMode = enumFlag('--desk', 'bredbord desk mode', ['auto', 'skip'] as const);
  const assemblySmd = enumFlag('--assembly-smd', 'SMD assembly strategy', ['direct', 'breakout', 'mixed'] as const);
  const edaGitPolicy = enumFlag('--git-policy', 'EDA git policy', EDA_GIT_POLICIES);
  const verificationMode = enumFlag('--verification-mode', 'verification mode', [
    'full-bench',
    'desk-analysis',
  ] as const);
  const enclosureAdapter = enumFlag('--enclosure', 'enclosure adapter', ['none', 'build123d'] as const);
  const visualizationAdapter = enumFlag('--visualization', 'visualization adapter', ['none', 'blender'] as const);
  const variantName = flagValue('--variant');
  const authorName = flagValue('--actor');
  finish(
    await run('hwb_project_new', {
      dir: resolve(target),
      ...(name !== null ? { name } : {}),
      ...(visualizer !== null ? { visualizerRepo: resolve(visualizer) } : {}),
      ...(schematicAdapter !== undefined ? { schematicAdapter } : {}),
      ...(pcbAdapter !== undefined ? { pcbAdapter } : {}),
      ...(buildMedium !== undefined ? { buildMedium } : {}),
      ...(deskMode !== undefined ? { deskMode } : {}),
      ...(assemblySmd !== undefined ? { assembly: { smd: assemblySmd } } : {}),
      ...(edaGitPolicy !== undefined ? { edaGitPolicy } : {}),
      ...(verificationMode !== undefined ? { verificationMode } : {}),
      ...(visualizationAdapter !== undefined ? { visualizationAdapter } : {}),
      ...(enclosureAdapter !== undefined ? { enclosureAdapter } : {}),
      ...(variantName !== null ? { variantName } : {}),
      ...(authorName !== null ? { authorName } : {}),
    }),
  );
}

if (command === 'visualization' && args[1] === 'status') {
  const variant = flagValue('--variant');
  finish(
    await run('hwb_visualization_status', {
      projectDir: projectDirFlag(),
      ...(variant !== null ? { variant } : {}),
      ...(args.includes('--smoke') ? { smoke: true } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'visualization' && args[1] === 'sync') {
  const revision = flagValue('--revision');
  if (revision === null) {
    console.error('visualization sync requires --revision <id>');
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
    console.error('visualization sync requires at least one --file <abs>:<kind>');
    process.exit(1);
  }
  const variant = flagValue('--variant');
  finish(
    await run('hwb_visualization_sync', {
      projectDir: projectDirFlag(),
      revision,
      files,
      dryRun: args.includes('--dry-run'),
      ...(variant !== null ? { variant } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'enclosure' && ['status', 'build', 'check'].includes(args[1] ?? '')) {
  const action = args[1]!;
  const variant = flagValue('--variant');
  const revision = flagValue('--revision');
  if (variant === null || (action === 'build' && revision === null)) {
    console.error(`enclosure ${action} requires --variant <id>${action === 'build' ? ' and --revision <id>' : ''}`);
    process.exit(1);
  }
  finish(
    await run(`hwb_enclosure_${action}`, {
      projectDir: projectDirFlag(),
      variant,
      ...(revision !== null && action !== 'status' ? { revision } : {}),
      ...(action === 'build' ? { dryRun: args.includes('--dry-run') } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'parts') {
  finish(await run('hwb_parts', { json: wantsJson }), { json: wantsJson });
}

if (command === 'validate') {
  const strict = args.includes('--strict');
  finish(
    await run('hwb_validate', {
      projectDir: projectDirArg(),
      ...(strict ? { strict: true } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'context') {
  finish(await run('hwb_context', { projectDir: projectDirArg(), json: wantsJson }), { json: wantsJson });
}

if (command === 'status') {
  finish(await run('hwb_status', { projectDir: projectDirArg(), json: wantsJson }), { json: wantsJson });
}

if (command === 'prime') {
  finish(await run('hwb_prime', { projectDir: projectDirArg(), json: wantsJson }), { json: wantsJson });
}

if (command === 'file' && args[1] === 'read') {
  const path = positional(2);
  if (path === null) failUsage();
  finish(await run('hwb_project_file_read', { projectDir: projectDirFlag(), path, json: wantsJson }), {
    json: wantsJson,
  });
}

if (command === 'file' && args[1] === 'write') {
  const path = positional(2) ?? failUsage();
  const file = flagValue('--file');
  const contentFlag = flagValue('--content');
  const frozenApproval = flagValue('--frozen-approval');
  if ((file === null) === (contentFlag === null)) failUsage();
  const content = contentFlag !== null ? contentFlag : readFileSync(resolve(file!), 'utf8');
  finish(
    await run('hwb_project_file_write', {
      projectDir: projectDirFlag(),
      path,
      content,
      layoutReset: args.includes('--layout-reset'),
      ...(frozenApproval !== null ? { frozenApproval } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'hea' && args[1] === 'list') {
  finish(await run('hwb_hea_list', { json: wantsJson }), { json: wantsJson });
}

if (command === 'hea' && args[1] === 'status') {
  const variant = flagValue('--variant');
  finish(
    await run('hwb_hea_status', {
      projectDir: projectDirFlag(),
      ...(variant !== null ? { variant } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'hea' && args[1] === 'calc') {
  const calculator = args[2];
  if (calculator !== 'ampacity' && calculator !== 'cpwg' && calculator !== 'thermal-tj') {
    console.error('Usage: hwb hea calc <ampacity|cpwg|thermal-tj> [calculator flags...]');
    process.exit(2);
  }
  finish(await run('hwb_hea_calc', { calculator, argv: args.slice(3) }));
}

if (command === 'hea' && args[1] === 'template') {
  const template = args[2] ?? '';
  finish(await run('hwb_hea_template', { template }));
}

if (command === 'bom' && args[1] === 'export') {
  const vendor = flagValue('--vendor');
  if (vendor === null) failUsage();
  if (vendor !== 'digikey' && vendor !== 'jlcpcb') {
    console.error(`Unsupported --vendor value: ${vendor} (use digikey|jlcpcb)`);
    process.exit(2);
  }
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const revision = flagValue('--revision') ?? undefined;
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
  const quantity = parseNum('--quantity');
  const layers = parseNum('--layers');
  const thickness = parseNum('--thickness');
  const copperOz = parseNum('--copper-oz');
  const board = flagValue('--board');
  const color = flagValue('--color');
  const surface = flagValue('--surface');
  finish(
    await run('hwb_bom_export', {
      projectDir: projectDirFlag(),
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
    }),
    { defaultJson: true },
  );
}

if (command === 'bom' && args[1] === 'import') {
  const file = flagValue('--file');
  const reason = flagValue('--reason');
  if (file === null || reason === null) failUsage();
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const revision = flagValue('--id') ?? undefined;
  const since = flagValue('--since');
  finish(
    await run('hwb_bom_import', {
      projectDir: projectDirFlag(),
      file,
      reason,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(revision !== undefined ? { revision } : {}),
      ...(since !== null ? { since } : {}),
      dryRun: args.includes('--dry-run'),
    }),
    { defaultJson: true },
  );
}

if (command === 'order' && args[1] === 'attach') {
  const files = positionals(2);
  const vendor = flagValue('--vendor');
  const bomRevision = flagValue('--bom-revision');
  if (files.length === 0 || vendor === null || bomRevision === null) failUsage();
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const kind = flagValue('--kind');
  const orderId = flagValue('--order-id');
  const placed = flagValue('--placed');
  const note = flagValue('--note');
  finish(
    await run('hwb_order_attach', {
      projectDir: projectDirFlag(),
      files,
      vendor,
      bomRevision,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(kind !== null ? { kind } : {}),
      ...(orderId !== null ? { orderId } : {}),
      ...(placed !== null ? { placed } : {}),
      ...(note !== null ? { note } : {}),
    }),
    { defaultJson: true },
  );
}

if (command === 'bredbord' && args[1] === 'audit') {
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const bomRevision = flagValue('--bom-revision') ?? undefined;
  const auditNetlist = flagValue('--netlist');
  const auditOut = flagValue('--out');
  finish(
    await run('hwb_bredbord_audit', {
      projectDir: projectDirFlag(),
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(bomRevision !== undefined ? { bomRevision } : {}),
      ...(auditNetlist !== null ? { netlist: auditNetlist } : {}),
      ...(auditOut !== null ? { out: auditOut } : {}),
      force: args.includes('--force'),
      dryRun: args.includes('--dry-run'),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'schematic' && args[1] === 'plan') {
  finish(await run('hwb_schematic_plan', { projectDir: projectDirFlag(), json: wantsJson }), {
    json: wantsJson,
    stderrOnFailure: true,
  });
}

if (command === 'schematic' && args[1] === 'emit') {
  const variant = flagValue('--variant');
  finish(
    await run('hwb_schematic_emit', {
      projectDir: projectDirFlag(),
      ...(variant !== null ? { variant } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'pcb' && args[1] === 'plan') {
  finish(await run('hwb_pcb_plan', { projectDir: projectDirFlag(), json: wantsJson }), {
    json: wantsJson,
    stderrOnFailure: true,
  });
}

if (command === 'pcb' && args[1] === 'emit') {
  const variant = flagValue('--variant');
  finish(
    await run('hwb_pcb_emit', {
      projectDir: projectDirFlag(),
      ...(variant !== null ? { variant } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'pcb' && args[1] === 'fab-check') {
  const variant = flagValue('--variant');
  if (variant === null) failUsage();
  const bundle = flagValue('--bundle');
  if (bundle === null && args.some((arg) => arg.startsWith('--bundle'))) failUsage();
  finish(
    await run('hwb_pcb_fab_check', {
      projectDir: projectDirFlag(),
      variant,
      ...(bundle !== null ? { bundle: resolve(bundle) } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'pcb' && args[1] === 'export-sync') {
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
  const pcbStatus = flagValue('--pcb-status') ?? undefined;
  const variant = flagValue('--variant');
  const fabCheckWaiver = flagValue('--waive-fab-check');
  finish(
    await run('hwb_pcb_export_sync', {
      projectDir: projectDirFlag(),
      revision,
      files,
      dryRun: args.includes('--dry-run'),
      ...(variant !== null ? { variant } : {}),
      ...(pcbStatus !== undefined ? { pcbStatus } : {}),
      ...(fabCheckWaiver !== null ? { fabCheckWaiver } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'schematic' && args[1] === 'explain') {
  const pageRaw = flagValue('--page');
  const page = pageRaw !== null && Number.isFinite(Number(pageRaw)) ? Number(pageRaw) : undefined;
  const net = flagValue('--net');
  const ref = flagValue('--ref');
  const block = flagValue('--block');
  const datasheet = flagValue('--datasheet');
  const section = flagValue('--section');
  finish(
    await run('hwb_schematic_explain', {
      projectDir: projectDirFlag(),
      ...(net !== null ? { net } : {}),
      ...(ref !== null ? { ref } : {}),
      ...(block !== null ? { block } : {}),
      ...(datasheet !== null ? { datasheet } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(section !== null ? { section } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'footprints' && args[1] === 'check') {
  const variant = flagValue('--variant');
  finish(
    await run('hwb_footprints_check', {
      projectDir: projectDirFlag(),
      ...(variant !== null ? { variant } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'adapter' && args[1] === 'list') {
  finish(await run('hwb_adapter_list', { json: wantsJson }), { json: wantsJson });
}

if (command === 'adapter' && args[1] === 'kicad-import') {
  const file = flagValue('--file');
  const filePath = file ?? failUsage();
  const mappingFile = flagValue('--mapping');
  const name = flagValue('--name');
  const out = flagValue('--out');
  finish(
    await run('hwb_adapter_kicad_import', {
      projectDir: projectDirFlag(),
      file: resolve(filePath),
      ...(mappingFile !== null ? { mappingFile: resolve(mappingFile) } : {}),
      ...(name !== null ? { name } : {}),
      ...(out !== null ? { out } : {}),
      allowUnmapped: args.includes('--allow-unmapped'),
      layoutReset: args.includes('--layout-reset'),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'variant' && args[1] === 'new') {
  const id = flagValue('--id');
  if (id === null) failUsage();
  const name = flagValue('--name') ?? undefined;
  const from = flagValue('--from') ?? undefined;
  finish(
    await run('hwb_variant_new', {
      projectDir: projectDirFlag(),
      id,
      ...(name !== undefined ? { name } : {}),
      ...(from !== undefined ? { from } : {}),
      copyLayout: args.includes('--copy-layout'),
    }),
  );
}

if (command === 'bom' && args[1] === 'new-revision') {
  const reason = flagValue('--reason');
  if (reason === null) failUsage();
  const perVariant = flagValue('--variant')?.trim() || undefined;
  const from = flagValue('--from') ?? undefined;
  const revision = flagValue('--id') ?? undefined;
  const since = flagValue('--since');
  finish(
    await run('hwb_bom_new_revision', {
      projectDir: projectDirFlag(),
      reason,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(revision !== undefined ? { revision } : {}),
      ...(since !== null ? { since } : {}),
    }),
  );
}

if (command === 'bom' && args[1] === 'diff') {
  const revs = positionals(2);
  if (revs.length < 2) failUsage();
  const perVariant = flagValue('--variant')?.trim() || undefined;
  finish(
    await run('hwb_bom_diff', {
      projectDir: projectDirFlag(),
      from: revs[0]!,
      to: revs[1]!,
      ...(perVariant !== undefined ? { variant: perVariant } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'datasheet' && args[1] === 'fetch') {
  const mpn = positional(2);
  const url = flagValue('--url');
  const file = flagValue('--file');
  if (mpn === null || (url === null) === (file === null)) failUsage();
  const note = flagValue('--note');
  const source = flagValue('--source');
  finish(
    await run('hwb_datasheet_fetch', {
      projectDir: projectDirFlag(),
      mpn,
      ...(url !== null ? { url } : { file: resolve(file!) }),
      ...(note !== null ? { note } : {}),
      ...(source !== null ? { source } : {}),
    }),
    { defaultJson: true },
  );
}

if (command === 'log' && (args[1] === 'decision' || args[1] === 'session')) {
  const scene = parseSceneFlag();
  const by = parseByFlag();
  const actor = flagValue('--actor');
  if (args[1] === 'decision') {
    const topic = flagValue('--topic');
    const decision = flagValue('--decision');
    if (topic === null || decision === null) failUsage();
    const rejected = parseListFlag('--rejected');
    const refs = parseListFlag('--refs');
    finish(
      await run('hwb_log', {
        projectDir: projectDirFlag(),
        stream: 'decision',
        topic,
        decision,
        ...(scene !== undefined ? { scene } : {}),
        ...(by !== undefined ? { by } : {}),
        ...(actor !== null ? { actor } : {}),
        ...(rejected !== undefined ? { rejected } : {}),
        ...(refs !== undefined ? { refs } : {}),
      }),
      { json: wantsJson },
    );
  }
  const kind = flagValue('--kind');
  const body = flagValue('--body');
  const ref = flagValue('--ref');
  if (kind === null || body === null) failUsage();
  finish(
    await run('hwb_log', {
      projectDir: projectDirFlag(),
      stream: 'session',
      kind,
      body,
      ...(scene !== undefined ? { scene } : {}),
      ...(by !== undefined ? { by } : {}),
      ...(actor !== null ? { actor } : {}),
      ...(args.includes('--needs-you') ? { needsYou: true } : {}),
      ...(args.includes('--resolved') ? { resolved: true } : {}),
      ...(ref !== null ? { ref } : {}),
    }),
    { json: wantsJson },
  );
}

if (command === 'datasheet' && args[1] === 'extract') {
  const mpn = positional(2);
  if (mpn === null) failUsage();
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
  finish(
    await run('hwb_datasheet_extract', {
      projectDir: projectDirFlag(),
      mpn,
      ...(pages !== undefined ? { pages } : {}),
      dryRun: args.includes('--dry-run'),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'datasheet' && args[1] === 'normalize') {
  const mpn = positional(2);
  const file = flagValue('--file');
  if (mpn === null || file === null) failUsage();
  finish(
    await run('hwb_datasheet_normalize', {
      projectDir: projectDirFlag(),
      mpn,
      file: resolve(file!),
      dryRun: args.includes('--dry-run'),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'datasheet' && args[1] === 'check') {
  const mpn = positional(2);
  finish(
    await run('hwb_datasheet_check', {
      projectDir: projectDirFlag(),
      ...(mpn !== null ? { mpn } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'datasheet' && args[1] === 'template') {
  const category = positional(2);
  finish(
    await run('hwb_datasheet_template', {
      ...(category !== null ? { category } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'models') {
  const netlist = flagValue('--netlist');
  finish(
    await run('hwb_model_gaps', {
      projectDir: projectDirFlag(),
      ...(netlist !== null ? { netlist } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'bench' && args[1] === 'verify') {
  finish(await run('hwb_bench_verify', { projectDir: projectDirFlag(), json: wantsJson }), {
    json: wantsJson,
  });
}

if (command === 'sim' && args[1] === 'probe') {
  const kind = flagValue('--kind') ?? 'dcv';
  const red = flagValue('--red');
  if (red === null || !['dcv', 'acv', 'freq', 'cont', 'ohm'].includes(kind)) failUsage();
  const black = flagValue('--black');
  finish(
    await run('hwb_sim_probe', {
      projectDir: projectDirFlag(),
      kind,
      red,
      ...(black !== null ? { black } : {}),
      json: wantsJson,
    }),
    { json: wantsJson },
  );
}

if (command === 'desk') {
  const sub = args[1];
  const variant = flagValue('--variant');
  if (variant === null || !['history', 'commit', 'restore', 'label'].includes(sub ?? '')) failUsage();
  if (sub === 'history') {
    finish(await run('hwb_desk_history', { projectDir: projectDirFlag(), variant }), { json: wantsJson });
  }
  if (sub === 'commit') {
    finish(
      await run('hwb_desk_commit', {
        projectDir: projectDirFlag(),
        variant,
        message: flagValue('--message') ?? '',
      }),
    );
  }
  if (sub === 'restore') {
    const id = positional(2);
    if (id === null) {
      console.error('hwb desk restore <version-id> --variant <id>');
      process.exit(2);
    }
    finish(await run('hwb_desk_restore', { projectDir: projectDirFlag(), variant, versionId: id }));
  }
  if (sub === 'label') {
    const id = positional(2);
    if (id === null) {
      console.error('hwb desk label <version-id> --label <text> --variant <id>');
      process.exit(2);
    }
    finish(
      await run('hwb_desk_label', {
        projectDir: projectDirFlag(),
        variant,
        versionId: id,
        label: flagValue('--label') ?? '',
      }),
    );
  }
}

console.error(usage);
process.exit(command === undefined || command === '--help' || command === '-h' ? 0 : 2);
