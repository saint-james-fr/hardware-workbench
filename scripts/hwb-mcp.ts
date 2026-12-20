#!/usr/bin/env node
/**
 * MCP server: YAML netlist ↔ compile/LVS ↔ bredbord desk JSON.
 * Wire from another project via Cursor/Claude mcpServers (stdio).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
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
import { createProjectVariant } from '../src/harness/variants.ts';
import { fetchDatasheetUrl, importDatasheetFile } from '../src/harness/datasheet.ts';
import { extractDatasheet } from '../src/harness/datasheet-extract.ts';
import { analyzeModelGaps } from '../src/harness/model-gaps.ts';
import { crossCheckBenchAgainstSimulator } from '../src/harness/bench.ts';
import { attachOrder } from '../src/harness/orders.ts';
import { buildContext, createProject, formatContextMarkdown, validateProject } from '../src/harness/project.ts';
import { getPcbPlan, pcbEmitReport, syncPcbExports } from '../src/harness/pcb.ts';
import { checkFootprints } from '../src/harness/footprints.ts';
import { explainSchematic, getSchematicPlan, schematicEmitReport } from '../src/harness/schematic.ts';
import { buildStatus, formatPrimeMarkdown, formatStatusMarkdown, primeProject } from '../src/harness/status.ts';
import {
  buildHeaStatus,
  formatHeaStatusMarkdown,
  heaCalculatorArgsFromInput,
  isHeaCalculatorId,
  runHeaCalculator,
} from '../src/harness/hea.ts';
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline.ts';
import {
  resolveProjectInputPath,
  resolveProjectOutput as resolveProjOutput,
  resolveRepoFilePath,
} from '../src/harness/safe-path.ts';
import { listCircuitLibrary } from './circuits-library-fs.js';
import {
  appendDecisionEvent,
  appendSessionEvent,
  appendToolEvent,
  sha256Artifact,
  type EventBy,
} from '../src/harness/tool-log.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CIRCUITS_DIR = join(ROOT, 'circuits');

const resolveRepoPath = (rel: string, { write = false } = {}): string => resolveRepoFilePath(ROOT, rel, { write });

const resolveProjectDir = (dir: string): string => {
  const expanded = dir === '~' ? homedir() : dir.startsWith('~/') ? join(homedir(), dir.slice(2)) : dir;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(ROOT, expanded);
};

const resolveProjectPath = (projectDir: string, file: string): string => resolveProjectInputPath(projectDir, file);

const resolveProjectOutput = (projectDir: string, rel: string, allowedDirs: readonly string[]): string =>
  resolveProjOutput(projectDir, rel, { allowedDirs, label: 'Output path' });

const validatedRevision = (revision: string, label: string): string => {
  try {
    return assertValidBomRevisionId(revision);
  } catch (error) {
    throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`);
  }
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

const formatValidateFinding = (finding: ReturnType<typeof validateProject>['findings'][number]): string => {
  const level = finding.severity === 'error' ? 'ERROR' : 'WARN';
  const hints: string[] = [];
  if (finding.expected !== undefined) hints.push(`expected=${finding.expected}`);
  if (finding.actual !== undefined) hints.push(`actual=${finding.actual}`);
  if (finding.next_action !== undefined) hints.push(`next=${finding.next_action}`);
  const base = `${level} [${finding.code}] ${finding.ref}: ${finding.message}`;
  return hints.length > 0 ? `${base}\n  (${hints.join('; ')})` : base;
};

const listYamlCircuits = (): string[] =>
  listCircuitLibrary(ROOT)
    .filter((i) => i.kind === 'netlist' && i.path.startsWith('circuits/'))
    .map((i) => i.path.slice('circuits/'.length))
    .sort();

const formatLvs = (findings: readonly { severity: string; code: string; ref: string; message: string }[]) =>
  findings.length === 0
    ? 'LVS: OK'
    : findings.map((f) => `${f.severity} [${f.code}] ${f.ref}: ${f.message}`).join('\n');

const textResult = (text: string) => ({ content: [{ type: 'text' as const, text }] });

const resultWithStructured = (text: string, structuredContent: Record<string, unknown>, isError = false) => ({
  content: [{ type: 'text' as const, text }],
  structuredContent,
  ...(isError ? { isError: true } : {}),
});

const READ_ONLY = { readOnlyHint: true, destructiveHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: true } as const;
const WRITE_OPEN_WORLD = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const readNetlistInput = (yaml: string | undefined, path: string | undefined): string => {
  if (yaml !== undefined && path !== undefined) {
    throw new Error('Provide either yaml or path, not both');
  }
  if (path !== undefined) {
    return readFileSync(resolveRepoPath(path, { write: false }), 'utf8');
  }
  if (yaml !== undefined) return yaml;
  throw new Error('Provide yaml or path');
};

const slugify = (value: string): string =>
  value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);

const server = new McpServer(
  { name: 'hardware-workbench', version: '0.1.0' },
  {
    instructions: `hardware-workbench: edit circuits as YAML netlists, compile to 3D breadboard desk JSON, run LVS.

Syntax: breadborder holes (e.g. 30f, top+12), parts + nets; optional placement/wires or omit for auto solver.
Read resource bredbord://agents for full agent notes. Example netlist: resource bredbord://circuits/breadboard-debug.netlist.yaml.

Workflow from another repo: circuit_write or edit circuits/*.yaml → netlist_compile → import JSON in app (File → Open) or placeNew via saved .breadboard.json.
Catalog: hwb_parts lists supported YAML part types, desk DIP ids, desk palette and simulator-model availability.
Project-level tools mirror the hwb CLI workflow (pass projectDir, e.g. /path/to/your-project): read/analyze (hwb_validate, hwb_status, hwb_context, hwb_prime, hwb_schematic_plan/explain/emit, hwb_bom_diff, hwb_adapter_list, hwb_hea_status, hwb_hea_calc), write actions (hwb_bom_new_revision/export/import, hwb_order_attach, hwb_bredbord_audit, hwb_adapter_kicad_import, hwb_datasheet_fetch, hwb_project_new), and event logging (hwb_log → decisions/log.jsonl or events/session.jsonl; defaults by: agent).
HEA (Hardware Engineering Assistant) is the vendored advisory reference for pre-layout schematic audits and pre-fab DFM. Read skills/templates under docs/workbench/hea/, run the audit, iterate until findings are fixed or explicitly waived, and save reports under reports/hea/ (hwb_hea_status shows expected paths/status; hwb_hea_calc wraps the deterministic calculators).
Auto-logging: successful mutating project write actions append one schema-valid tool.run event to <project>/events/tool.jsonl with inputs, artifact paths + sha256, exit status; dry-runs and read-only tools do not log; hwb_log does not self-log a tool event. 36 tools total.
Desk versions: a human's desk is autosaved into the project variant YAML (placement/wires, meta.layout: desk) and versioned. When you edit a desk-pinned YAML, change parts/nets and leave placement/wires in place (new parts are placed around them); then call hwb_desk_commit with a one-line message so the human sees your change in History. hwb_desk_history lists versions.
Human-only surfaces: physical-fact lock/unlock is NOT exposed as an agent MCP tool (human lock UI/API only); hwb_validate remains read-only.`,
  },
);

server.registerResource(
  'agents',
  'bredbord://agents',
  { description: 'AGENTS.md — netlist format, commands, architecture', mimeType: 'text/markdown' },
  async () => ({
    contents: [
      {
        uri: 'bredbord://agents',
        mimeType: 'text/markdown',
        text: readFileSync(join(ROOT, 'AGENTS.md'), 'utf8'),
      },
    ],
  }),
);

server.registerResource(
  'example-netlist',
  'bredbord://circuits/breadboard-debug.netlist.yaml',
  { description: 'Minimal netlist-only example (solver places parts)', mimeType: 'text/yaml' },
  async () => ({
    contents: [
      {
        uri: 'bredbord://circuits/breadboard-debug.netlist.yaml',
        mimeType: 'text/yaml',
        text: readFileSync(join(CIRCUITS_DIR, 'breadboard-debug.netlist.yaml'), 'utf8'),
      },
    ],
  }),
);

server.registerTool(
  'circuits_list',
  { description: 'List YAML circuit files in circuits/', annotations: READ_ONLY },
  async () => textResult(listYamlCircuits().join('\n') || '(no .yaml files)'),
);

server.registerTool(
  'circuit_read',
  {
    description: 'Read a netlist YAML file under circuits/ or agent-out/ (repo-relative)',
    inputSchema: {
      path: z.string().describe('e.g. circuits/breadboard-debug.netlist.yaml'),
    },
    annotations: READ_ONLY,
  },
  async ({ path }) => {
    const abs = resolveRepoPath(path);
    return textResult(readFileSync(abs, 'utf8'));
  },
);

server.registerTool(
  'circuit_write',
  {
    description:
      'Write netlist YAML under circuits/ or agent-out/ (overwrites an existing file in those dirs). A file whose layout a human arranged on the desk (meta.layout: desk) keeps its placement/wires: edit parts/nets and leave those sections in place (new parts are placed around them on load); dropping them needs layoutReset: true.',
    inputSchema: {
      path: z.string(),
      yaml: z.string(),
      layoutReset: z
        .boolean()
        .optional()
        .describe('Allow discarding a desk-pinned placement/wires layout (the human loses their arrangement)'),
    },
    annotations: WRITE,
  },
  async ({ path, yaml, layoutReset }) => {
    const abs = resolveRepoPath(path, { write: true });
    if (existsSync(abs) && layoutReset !== true) {
      const before = (parseYaml(readFileSync(abs, 'utf8')) ?? {}) as Record<string, unknown>;
      const after = (parseYaml(yaml) ?? {}) as Record<string, unknown>;
      const pinned = (before.meta as Record<string, unknown> | undefined)?.layout === 'desk';
      if (pinned && (after.placement === undefined || after.wires === undefined))
        return resultWithStructured(
          `Refused: ${path} holds a layout a human arranged on the desk (meta.layout: desk). Keep its placement/wires sections (edit parts/nets only; new parts are placed around them), or pass layoutReset: true to discard it.`,
          { ok: false, code: 'DESK_LAYOUT_KEPT' },
          true,
        );
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, yaml.endsWith('\n') ? yaml : `${yaml}\n`, 'utf8');
    return textResult(`Wrote ${relative(ROOT, abs)} (${yaml.length} bytes)`);
  },
);

server.registerTool(
  'netlist_lvs',
  {
    description: 'Run LVS on a netlist (yaml text or repo-relative path under circuits/ or agent-out/)',
    inputSchema: {
      yaml: z.string().optional().describe('YAML netlist text (alternative to path)'),
      path: z
        .string()
        .optional()
        .describe('Repo-relative netlist YAML path under circuits/ or agent-out/ (alternative to yaml)'),
    },
    annotations: READ_ONLY,
  },
  async ({ yaml, path }) => {
    const source = readNetlistInput(yaml, path);
    const { findings } = lvsFromYaml(source);
    const hasError = findings.some((finding) => finding.severity === 'error');
    const structuredFindings = findings.map((finding) => ({
      severity: finding.severity,
      code: finding.code,
      ref: finding.ref,
      message: finding.message,
    }));
    return resultWithStructured(formatLvs(findings), { ok: !hasError, findings: structuredFindings }, hasError);
  },
);

server.registerTool(
  'netlist_compile',
  {
    description:
      'Compile a netlist to bredbord CircuitDoc JSON. Always writes desk JSON to deskJsonPath or spills to agent-out/ and returns the path + summary (never the full JSON inline).',
    inputSchema: {
      yaml: z.string().optional().describe('YAML netlist text (alternative to path)'),
      path: z
        .string()
        .optional()
        .describe('Repo-relative netlist YAML path under circuits/ or agent-out/ (alternative to yaml)'),
      deskJsonPath: z
        .string()
        .optional()
        .describe(
          'Repo-relative output path for CircuitDoc JSON (circuits/ or agent-out/); default spills to agent-out/',
        ),
    },
    annotations: WRITE,
  },
  async ({ yaml, path, deskJsonPath }) => {
    const source = readNetlistInput(yaml, path);
    const result = compileFromYaml(source);
    const lvsFindings = result.lvs.findings;
    const hasError = lvsFindings.some((finding) => finding.severity === 'error');
    const lvsText = formatLvs(lvsFindings);
    let relOut: string;
    if (deskJsonPath !== undefined) {
      const abs = resolveRepoPath(deskJsonPath, { write: true });
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, JSON.stringify(result.doc, null, 2), 'utf8');
      relOut = relative(ROOT, abs).split('\\').join('/');
    } else {
      const baseName =
        path !== undefined
          ? (path.replaceAll('\\', '/').split('/').pop() ?? '')
          : typeof result.doc.name === 'string'
            ? result.doc.name
            : '';
      const slug = slugify(baseName.replace(/\.(ya?ml)$/i, '')) || 'circuit';
      const stamp = new Date()
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d+Z$/, 'Z');
      const candidate = `agent-out/${slug}-${stamp}-${randomBytes(3).toString('hex')}.breadboard.json`;
      const abs = resolveRepoPath(candidate, { write: true });
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, JSON.stringify(result.doc, null, 2), 'utf8');
      relOut = relative(ROOT, abs).split('\\').join('/');
    }
    const summary = `${lvsText}\n\nCircuit: ${result.doc.name ?? '(unnamed)'} — ${result.doc.parts.length} parts, ${result.doc.wires.length} wires\n\nWrote desk JSON → ${relOut}`;
    return resultWithStructured(
      summary,
      {
        ok: !hasError,
        circuit: result.doc.name ?? null,
        parts: result.doc.parts.length,
        wires: result.doc.wires.length,
        artifact: relOut,
        lvs: {
          ok: !hasError,
          findings: lvsFindings.map((finding) => ({
            severity: finding.severity,
            code: finding.code,
            ref: finding.ref,
            message: finding.message,
          })),
        },
      },
      hasError,
    );
  },
);

server.registerTool(
  'hwb_parts',
  {
    description:
      'List supported YAML part types, desk DIP ids, desk palette parts and simulator-model availability (read-only)',
    inputSchema: { json: z.boolean().optional().describe('Return catalog as JSON') },
    annotations: READ_ONLY,
  },
  async ({ json }) => {
    const { buildPartsCatalog, formatPartsCatalogMarkdown } = await import('../src/harness/catalog.ts');
    const catalog = buildPartsCatalog();
    return textResult(json === true ? JSON.stringify(catalog, null, 2) : formatPartsCatalogMarkdown(catalog));
  },
);

server.registerTool(
  'hwb_validate',
  {
    description: 'Validate a hardware project directory with hwb conventions (read-only)',
    inputSchema: {
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      json: z.boolean().optional().describe('Return findings as JSON'),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, json }) => {
    const dir = resolveProjectDir(projectDir);
    const { readRepoWorkspaceSettings } = await import('../src/harness/workspace-tools.ts');
    const { findings } = validateProject(dir, {
      strict: readRepoWorkspaceSettings().gateStrictness === 'strict',
    });
    if (json === true) return textResult(JSON.stringify({ projectDir: dir, findings }, null, 2));
    const errors = findings.filter((finding) => finding.severity === 'error').length;
    const warnings = findings.filter((finding) => finding.severity === 'warning').length;
    const body =
      findings.length === 0
        ? `HWB conventions: OK\n\n0 error(s), 0 warning(s)`
        : `${findings.map(formatValidateFinding).join('\n')}\n\n${errors} error(s), ${warnings} warning(s)`;
    return textResult(body);
  },
);

server.registerTool(
  'hwb_desk_history',
  {
    description:
      'Version history of a project variant desk (Google-Docs style: every desk autosave, agent commit, direct file edit and restore), newest first (read-only)',
    inputSchema: {
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      variant: z.string().describe('Variant id, e.g. prototype-v1 (circuits/<variant>.yaml)'),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, variant }) => {
    const { listVersions } = await import('../src/harness/desk-state.ts');
    const versions = listVersions(resolveProjectDir(projectDir), variant, `circuits/${variant}.yaml`);
    const lines = versions.map(
      (v) => `${v.id}  ${v.ts}  ${v.author}  ${v.label ? `[${v.label}] ` : ''}${v.message ?? v.summary}`,
    );
    return resultWithStructured(lines.join('\n') || '(no versions yet)', { versions });
  },
);

server.registerTool(
  'hwb_desk_commit',
  {
    description:
      'After editing circuits/<variant>.yaml in a project, sign the current file as an agent version with what you changed (shows in the desk History as "Agent"; the open desk takes it in live and Ctrl+Z can undo it)',
    inputSchema: {
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      variant: z.string().describe('Variant id, e.g. prototype-v1'),
      message: z.string().describe('What you changed and why, one line'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false } as const,
  },
  async ({ projectDir, variant, message }) => {
    const { commitAgentVersion } = await import('../src/harness/desk-state.ts');
    const { readRepoWorkspaceSettings } = await import('../src/harness/workspace-tools.ts');
    const limits = readRepoWorkspaceSettings().retention;
    const version = commitAgentVersion(
      resolveProjectDir(projectDir),
      variant,
      `circuits/${variant}.yaml`,
      message,
      undefined,
      { maxVersions: limits.deskHistoryMaxVersions, maxAgeDays: limits.deskHistoryMaxAgeDays },
    );
    return resultWithStructured(`Version ${version.id} by agent: ${version.message ?? version.summary}`, { version });
  },
);

server.registerTool(
  'hwb_status',
  {
    description: 'Show hardware project gates, needs-you items, and next step (read-only)',
    inputSchema: {
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      json: z.boolean().optional().describe('Return status as JSON'),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, json }) => {
    const dir = resolveProjectDir(projectDir);
    const status = buildStatus(dir);
    return textResult(json === true ? JSON.stringify(status, null, 2) : formatStatusMarkdown(status));
  },
);

server.registerTool(
  'hwb_context',
  {
    description: 'Return the cold-agent resume pack for a hardware project (read-only)',
    inputSchema: {
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      json: z.boolean().optional().describe('Return context as JSON'),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, json }) => {
    const dir = resolveProjectDir(projectDir);
    const context = buildContext(dir);
    return textResult(json === true ? JSON.stringify(context, null, 2) : formatContextMarkdown(context));
  },
);

server.registerTool(
  'hwb_prime',
  {
    description: 'Session primer for a hardware project: reviewed skills + gates/next state (read-only)',
    inputSchema: {
      projectDir: z.string().describe('Project directory (absolute path or ~/...)'),
      json: z.boolean().optional().describe('Return skills + status as JSON'),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, json }) => {
    const prime = primeProject(resolveProjectDir(projectDir));
    return textResult(
      json === true
        ? JSON.stringify({ skills: prime.skills, status: prime.status }, null, 2)
        : formatPrimeMarkdown(prime),
    );
  },
);

server.registerTool(
  'hwb_bom_new_revision',
  {
    description:
      'Create a new BOM revision for a variant copied from that variant current/--from (or empty items on first revision) and update bom/variants/<variant>/current.yaml',
    inputSchema: {
      projectDir: z.string(),
      reason: z.string(),
      variant: z.string().optional().describe('Circuit variant id (defaults to the project first variant)'),
      from: z.string().optional(),
      revision: z.string().optional().describe('Explicit revision id (YYYY-MM-DD-<suffix>)'),
      since: z.string().optional(),
    },
    annotations: WRITE,
  },
  async ({ projectDir, reason, variant, from, revision, since }) => {
    const dir = resolveProjectDir(projectDir);
    const safeFrom = from !== undefined ? validatedRevision(from, 'from') : undefined;
    const safeRevision = revision !== undefined ? validatedRevision(revision, 'revision') : undefined;
    const result = createBomRevision(dir, {
      reason,
      ...(variant !== undefined ? { variant } : {}),
      ...(safeFrom !== undefined ? { from: safeFrom } : {}),
      ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
      ...(since !== undefined ? { since } : {}),
    });
    const versionSha = sha256Artifact(join(dir, result.versionPath));
    const currentSha = sha256Artifact(join(dir, result.currentPath));
    appendToolEvent(dir, {
      tool: 'hwb_bom_new_revision',
      inputs: {
        variant: result.variant,
        from: result.from,
        ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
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
    return textResult(JSON.stringify(result, null, 2));
  },
);

server.registerTool(
  'hwb_variant_new',
  {
    description: 'Create a new circuit variant (circuits/<id>.yaml + its variant-scoped BOM namespace)',
    inputSchema: {
      projectDir: z.string(),
      id: z.string(),
      name: z.string().optional(),
      from: z.string().optional().describe('Copy parts/nets/unconnected from an existing variant id'),
      copyLayout: z.boolean().optional().describe('Also copy desk layout (placement/wires) from --from'),
    },
    annotations: WRITE,
  },
  async ({ projectDir, id, name, from, copyLayout }) => {
    const dir = resolveProjectDir(projectDir);
    const result = createProjectVariant(dir, {
      id,
      ...(name !== undefined ? { name } : {}),
      ...(from !== undefined ? { from } : {}),
      ...(copyLayout === true ? { copyLayout: true } : {}),
    });
    const yamlSha = sha256Artifact(join(dir, result.path));
    appendToolEvent(dir, {
      tool: 'hwb_variant_new',
      inputs: {
        variant: id,
        ...(name !== undefined ? { name } : {}),
        ...(from !== undefined ? { from } : {}),
        copy_layout: copyLayout === true,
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
    return textResult(JSON.stringify(result, null, 2));
  },
);

server.registerTool(
  'hwb_bom_diff',
  {
    description: 'Diff two BOM revisions (per-ref added/removed/changed fields)',
    inputSchema: {
      projectDir: z.string(),
      from: z.string(),
      to: z.string(),
      variant: z.string().optional(),
      json: z.boolean().optional(),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, from, to, variant, json }) => {
    const safeFrom = validatedRevision(from, 'from');
    const safeTo = validatedRevision(to, 'to');
    const diff = diffBomRevisions(resolveProjectDir(projectDir), safeFrom, safeTo, variant);
    return textResult(json === true ? JSON.stringify(diff, null, 2) : formatBomDiff(diff));
  },
);

server.registerTool(
  'hwb_bom_export',
  {
    description:
      'Export an immutable DigiKey or JLCPCB fab-only CSV from a variant BOM revision (writes bom/variants/<variant>/exports/)',
    inputSchema: {
      projectDir: z.string(),
      vendor: z.enum(['digikey', 'jlcpcb']),
      variant: z.string().optional(),
      revision: z.string().optional(),
      smtAssembly: z.boolean().optional(),
      board: z.string().optional(),
      quantity: z.number().optional(),
      layers: z.number().optional(),
      thicknessMm: z.number().optional(),
      copperOz: z.number().optional(),
      color: z.string().optional(),
      surface: z.string().optional(),
    },
    annotations: WRITE,
  },
  async ({
    projectDir,
    vendor,
    variant,
    revision,
    smtAssembly,
    board,
    quantity,
    layers,
    thicknessMm,
    copperOz,
    color,
    surface,
  }) => {
    const safeRevision = revision !== undefined ? validatedRevision(revision, 'revision') : undefined;
    const dir = resolveProjectDir(projectDir);
    const result = exportBom(dir, {
      vendor,
      ...(variant !== undefined ? { variant } : {}),
      ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
      ...(smtAssembly !== undefined ? { smtAssembly } : {}),
      ...(board !== undefined ? { board } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(layers !== undefined ? { layers } : {}),
      ...(thicknessMm !== undefined ? { thicknessMm } : {}),
      ...(copperOz !== undefined ? { copperOz } : {}),
      ...(color !== undefined ? { color } : {}),
      ...(surface !== undefined ? { surface } : {}),
    });
    appendToolEvent(dir, {
      tool: 'hwb_bom_export',
      inputs: {
        vendor,
        variant: result.variant,
        revision: result.revision,
        smt_assembly: smtAssembly ?? false,
        ...(board !== undefined ? { board } : {}),
        ...(quantity !== undefined ? { quantity } : {}),
        ...(layers !== undefined ? { layers } : {}),
        ...(thicknessMm !== undefined ? { thickness_mm: thicknessMm } : {}),
        ...(copperOz !== undefined ? { copper_oz: copperOz } : {}),
        ...(color !== undefined ? { color } : {}),
        ...(surface !== undefined ? { surface } : {}),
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
    return textResult(JSON.stringify(result, null, 2));
  },
);

server.registerTool(
  'hwb_bom_import',
  {
    description: 'Normalize a supplier BOM/SBOM CSV or JSON into a new source:import BOM revision with warnings',
    inputSchema: {
      projectDir: z.string(),
      file: z.string().describe('Supplier CSV/JSON path (absolute or relative to projectDir)'),
      reason: z.string(),
      variant: z.string().optional(),
      revision: z.string().optional(),
      since: z.string().optional(),
      dryRun: z.boolean().optional(),
    },
    annotations: WRITE,
  },
  async ({ projectDir, file, reason, variant, revision, since, dryRun }) => {
    const dir = resolveProjectDir(projectDir);
    const safeRevision = revision !== undefined ? validatedRevision(revision, 'revision') : undefined;
    const result = importBom(dir, {
      file: resolveProjectPath(dir, file),
      reason,
      ...(variant !== undefined ? { variant } : {}),
      ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
      ...(since !== undefined ? { since } : {}),
      dryRun: dryRun === true,
    });
    if (!result.dryRun && result.versionPath !== null && result.currentPath !== null) {
      const versionSha = sha256Artifact(join(dir, result.versionPath));
      const currentSha = sha256Artifact(join(dir, result.currentPath));
      appendToolEvent(dir, {
        tool: 'hwb_bom_import',
        inputs: {
          file: displayProjectPath(dir, fileUriToPath(result.source)),
          reason,
          ...(variant !== undefined ? { variant } : {}),
          ...(safeRevision !== undefined ? { revision: safeRevision } : {}),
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
    return textResult(JSON.stringify(result, null, 2));
  },
);

server.registerTool(
  'hwb_order_attach',
  {
    description: 'Attach order files under orders/<id>/ and write a traceable index.yaml',
    inputSchema: {
      projectDir: z.string(),
      files: z.array(z.string()).min(1),
      vendor: z.string(),
      bomRevision: z.string(),
      variant: z.string().optional(),
      kind: z.string().optional(),
      orderId: z.string().optional(),
      placed: z.string().optional(),
      note: z.string().optional(),
    },
    annotations: WRITE,
  },
  async ({ projectDir, files, vendor, bomRevision, variant, kind, orderId, placed, note }) => {
    const dir = resolveProjectDir(projectDir);
    const safeBomRevision = validatedRevision(bomRevision, 'bomRevision');
    const result = attachOrder(dir, {
      files: files.map((file) => resolveProjectPath(dir, file)),
      vendor,
      bomRevision: safeBomRevision,
      ...(variant !== undefined ? { variant } : {}),
      ...(kind !== undefined ? { kind } : {}),
      ...(orderId !== undefined ? { orderId } : {}),
      ...(placed !== undefined ? { placed } : {}),
      ...(note !== undefined ? { note } : {}),
    });
    const indexSha = sha256Artifact(join(dir, result.indexPath));
    appendToolEvent(dir, {
      tool: 'hwb_order_attach',
      inputs: {
        vendor,
        variant: result.variant,
        bom_revision: safeBomRevision,
        ...(kind !== undefined ? { kind } : {}),
        order_id: result.orderId,
        ...(placed !== undefined ? { placed } : {}),
        ...(note !== undefined ? { note } : {}),
        files: result.files.map((file) => file.path),
      },
      outputs: {
        artifact: result.indexPath,
        sha256: indexSha,
        artifacts: [
          { path: result.indexPath, sha256: indexSha },
          ...result.files.map((file) => ({
            path: file.path,
            sha256: sha256Artifact(join(dir, file.path)),
          })),
        ],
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
    return textResult(JSON.stringify(result, null, 2));
  },
);

server.registerTool(
  'hwb_bredbord_audit',
  {
    description: 'Build (and normally archive) a structured bredbord audit report for a project',
    inputSchema: {
      projectDir: z.string(),
      variant: z.string().optional(),
      bomRevision: z.string().optional(),
      netlist: z.string().optional(),
      out: z.string().optional().describe('Project-relative report path under reports/'),
      dryRun: z.boolean().optional(),
      json: z.boolean().optional(),
      force: z.boolean().optional().describe('Allow overwriting an existing report artifact'),
    },
    annotations: WRITE,
  },
  async ({ projectDir, variant, bomRevision, netlist, out, dryRun, json, force }) => {
    const dir = resolveProjectDir(projectDir);
    const safeBomRevision = bomRevision !== undefined ? validatedRevision(bomRevision, 'bomRevision') : undefined;
    const write = dryRun !== true;
    const result = runBredbordAudit(dir, {
      ...(variant !== undefined ? { variant } : {}),
      ...(safeBomRevision !== undefined ? { bomRevision: safeBomRevision } : {}),
      ...(netlist !== undefined ? { netlist } : {}),
      ...(out !== undefined ? { out } : {}),
      force: force === true,
      write,
    });
    if (write && result.artifact !== null) {
      const auditSha = result.sha256 ?? sha256Artifact(join(dir, result.artifact));
      appendToolEvent(dir, {
        tool: 'hwb_bredbord_audit',
        inputs: {
          ...(variant !== undefined ? { variant } : {}),
          ...(safeBomRevision !== undefined ? { bom_revision: safeBomRevision } : {}),
          ...(netlist !== undefined ? { netlist } : {}),
          ...(out !== undefined ? { out } : {}),
          force: force === true,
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
    if (json === true) return textResult(JSON.stringify(result, null, 2));
    return textResult(
      `Audit ${result.artifact ?? '(dry-run)'} — ${result.report.summary.error} error(s), ${result.report.summary.warning} warning(s), ${result.report.summary.info} info\n` +
        result.report.findings
          .map((finding) => `${finding.severity.toUpperCase()} [${finding.code}] ${finding.ref}: ${finding.actual}`)
          .join('\n'),
    );
  },
);

server.registerTool(
  'hwb_schematic_plan',
  {
    description: 'Read spec/schematic-plan.md for a project (read-only)',
    inputSchema: { projectDir: z.string(), json: z.boolean().optional() },
    annotations: READ_ONLY,
  },
  async ({ projectDir, json }) => {
    const result = getSchematicPlan(resolveProjectDir(projectDir));
    if (json === true) return textResult(JSON.stringify(result, null, 2));
    return textResult(
      result.exists && result.markdown !== null
        ? result.markdown
        : `Schematic plan not found: ${result.path}\nCreate spec/schematic-plan.md before schematic emit (scene 3); see docs/conventions/eda-storage.md and docs/agents/agent-routing.md §B.`,
    );
  },
);

server.registerTool(
  'hwb_schematic_emit',
  {
    description: 'Report adapter/project/index/manifest readiness for schematic emit (read-only wrapper)',
    inputSchema: { projectDir: z.string(), variant: z.string().optional(), json: z.boolean().optional() },
    annotations: READ_ONLY,
  },
  async ({ projectDir, variant, json }) => {
    const report = schematicEmitReport(resolveProjectDir(projectDir), variant ?? null);
    if (json === true) return textResult(JSON.stringify(report, null, 2));
    return textResult(
      `${report.variant ? `Variant: ${report.variant}\n` : ''}Adapter: ${report.adapter ?? '(unconfigured)'}\nProject: ${report.projectDir ?? '(missing)'}\nIndex: ${report.indexPath ?? '(missing)'} (${report.indexExists ? 'present' : 'missing'})\nSchematic: ${report.schematicPage ?? '(none)'} rev=${report.revision ?? '—'} bom=${report.bomRevision ?? '—'}\nExports hashed: ${report.exports}\nStatus: ${report.status}`,
    );
  },
);

server.registerTool(
  'hwb_pcb_plan',
  {
    description: 'Read spec/pcb-plan.md for a project (read-only)',
    inputSchema: { projectDir: z.string(), json: z.boolean().optional() },
    annotations: READ_ONLY,
  },
  async ({ projectDir, json }) => {
    const result = getPcbPlan(resolveProjectDir(projectDir));
    if (json === true) return textResult(JSON.stringify(result, null, 2));
    return textResult(
      result.exists && result.markdown !== null
        ? result.markdown
        : `PCB plan not found: ${result.path}\nCreate spec/pcb-plan.md before pcb layout (scene 6).`,
    );
  },
);

server.registerTool(
  'hwb_pcb_emit',
  {
    description: 'Report schematic gate, PCB document, and fab-export readiness (read-only)',
    inputSchema: { projectDir: z.string(), variant: z.string().optional(), json: z.boolean().optional() },
    annotations: READ_ONLY,
  },
  async ({ projectDir, variant, json }) => {
    const report = pcbEmitReport(resolveProjectDir(projectDir), variant ?? null);
    if (json === true) return textResult(JSON.stringify(report, null, 2));
    const exitOk = report.status === 'ready' || report.status === 'draft';
    const body = `${report.variant ? `Variant: ${report.variant}\n` : ''}Adapter: ${report.adapter ?? '(unconfigured)'}\nSchematic ready: ${report.schematicReady}\nPCB: ${report.pcbPath ?? '(missing)'} (${report.pcbExists ? 'present' : 'missing'})\nGerber in manifest: ${report.gerberPresent}\nStatus: ${report.status}\n${report.message}`;
    return exitOk ? textResult(body) : { ...textResult(body), isError: true };
  },
);

server.registerTool(
  'hwb_pcb_export_sync',
  {
    description:
      'Copy EasyEDA export files into pcb/versions/<revision>/ and append hashed export rows to eda/manifest.yaml',
    inputSchema: {
      projectDir: z.string(),
      revision: z.string(),
      files: z.array(z.object({ src: z.string(), kind: z.string(), destName: z.string().optional() })),
      pcbStatus: z.string().optional(),
      variant: z.string().optional(),
      dryRun: z.boolean().optional(),
      json: z.boolean().optional(),
    },
    annotations: WRITE,
  },
  async ({ projectDir, revision, files, pcbStatus, variant, dryRun, json }) => {
    const dir = resolveProjectDir(projectDir);
    const result = syncPcbExports(dir, {
      revision,
      files,
      dryRun: dryRun === true,
      ...(variant !== undefined ? { variant } : {}),
      ...(pcbStatus !== undefined ? { pcbStatus } : {}),
    });
    if (dryRun !== true) {
      appendToolEvent(dir, {
        tool: 'hwb_pcb_export_sync',
        inputs: { revision, files: files.map((f) => f.src), kinds: files.map((f) => f.kind) },
        outputs: {
          artifact: result.versionDir,
          artifacts: result.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
        },
        exit: 0,
        note: `manifest ${result.manifestPath}`,
      });
    }
    const payload = JSON.stringify(result, null, 2);
    return json === true
      ? textResult(payload)
      : textResult(`Synced ${result.files.length} file(s) into ${result.versionDir}`);
  },
);

server.registerTool(
  'hwb_footprints_check',
  {
    description:
      'Validate spec/footprint-assignments.yaml against a variant circuit and effective EDA adapter (read-only)',
    inputSchema: { projectDir: z.string(), variant: z.string().optional(), json: z.boolean().optional() },
    annotations: READ_ONLY,
  },
  async ({ projectDir, variant, json }) => {
    const report = checkFootprints(resolveProjectDir(projectDir), variant ?? null);
    if (json === true) return textResult(JSON.stringify(report, null, 2));
    const body = `${report.path}: ${report.coveredRefs}/${report.totalRefs} refs · ${report.message}\nready=${report.counts.ready} online=${report.counts.online} create-custom=${report.counts.createCustom}`;
    return report.status === 'ok' ? textResult(body) : { ...textResult(body), isError: true };
  },
);

server.registerTool(
  'hwb_schematic_explain',
  {
    description: 'File-based schematic explain over circuits/locks/datasheets with citations (read-only)',
    inputSchema: {
      projectDir: z.string(),
      net: z.string().optional(),
      ref: z.string().optional(),
      block: z.string().optional(),
      datasheet: z.string().optional(),
      page: z.number().optional(),
      section: z.string().optional(),
      json: z.boolean().optional(),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, net, ref, block, datasheet, page, section, json }) => {
    const result = explainSchematic(resolveProjectDir(projectDir), {
      ...(net !== undefined ? { net } : {}),
      ...(ref !== undefined ? { ref } : {}),
      ...(block !== undefined ? { block } : {}),
      ...(datasheet !== undefined ? { datasheet } : {}),
      ...(page !== undefined ? { page } : {}),
      ...(section !== undefined ? { section } : {}),
    });
    return textResult(json === true ? JSON.stringify(result, null, 2) : result.markdown);
  },
);

server.registerTool(
  'hwb_adapter_list',
  {
    description: 'List EDA adapter capabilities/matrix (read-only)',
    inputSchema: { json: z.boolean().optional() },
    annotations: READ_ONLY,
  },
  async ({ json }) => textResult(json === true ? JSON.stringify(ADAPTER_INFO, null, 2) : formatAdaptersMarkdown()),
);

server.registerTool(
  'hwb_adapter_kicad_import',
  {
    description:
      'Parse a KiCad/SKiDL .net and optionally write a bredbord circuit YAML under the project (writes circuits/ only). Reports warnings, unmapped refs, and allowUnmapped parity with the CLI.',
    inputSchema: {
      projectDir: z.string(),
      file: z.string(),
      mapping: z
        .record(z.string(), z.any())
        .optional()
        .describe('Mapping keyed by ref: {type,part,pins,...} or { byRef, byPart }'),
      mappingFile: z.string().optional(),
      name: z.string().optional(),
      out: z.string().optional().describe('Project-relative output YAML path under circuits/'),
      allowUnmapped: z
        .boolean()
        .optional()
        .describe('Accept partial import with unmapped refs (otherwise the tool result is marked isError)'),
      json: z.boolean().optional(),
    },
    annotations: WRITE,
  },
  async ({ projectDir, file, mapping, mappingFile, name, out, allowUnmapped, json }) => {
    const dir = resolveProjectDir(projectDir);
    const fileAbs = resolveProjectPath(dir, file);
    const parsed = parseKicadNetlist(readFileSync(fileAbs, 'utf8'));
    let parsedMapping: ReturnType<typeof parseImportMapping> = mapping !== undefined ? parseImportMapping(mapping) : {};
    const mappingFileAbs = mappingFile !== undefined ? resolveProjectPath(dir, mappingFile) : undefined;
    if (mappingFileAbs !== undefined) {
      parsedMapping = parseImportMapping(readFileSync(mappingFileAbs, 'utf8'));
    }
    const result = kicadNetlistToBredbordDoc(parsed, {
      name: name ?? file.replace(/^.*[\\/]/, '').replace(/\.net$/, ''),
      source: fileAbs,
      ...parsedMapping,
    });
    let artifact: string | null = null;
    let artifactAbs: string | null = null;
    if (out !== undefined) {
      const abs = resolveProjectOutput(dir, out, ['circuits']);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, stringifyYaml(result.doc), 'utf8');
      artifact = relative(dir, abs).split('\\').join('/');
      artifactAbs = abs;
    }
    const partialFailure = result.unmappedRefs.length > 0 && allowUnmapped !== true;
    if (artifact !== null && artifactAbs !== null) {
      const artifactSha = sha256Artifact(artifactAbs);
      appendToolEvent(dir, {
        tool: 'hwb_adapter_kicad_import',
        inputs: {
          file: displayProjectPath(dir, fileAbs),
          ...(mappingFileAbs !== undefined ? { mapping_file: displayProjectPath(dir, mappingFileAbs) } : {}),
          ...(mapping !== undefined ? { mapping: 'inline' } : {}),
          name: name ?? file.replace(/^.*[\\/]/, '').replace(/\.net$/, ''),
          allow_unmapped: allowUnmapped === true,
        },
        outputs: {
          artifact,
          sha256: artifactSha,
          artifacts: [{ path: artifact, sha256: artifactSha }],
          parts: Object.keys(result.doc.parts).length,
          nets: Object.keys(result.doc.nets).length,
          unconnected: result.doc.unconnected.length,
          nc_pins: result.ncPinCount,
          warnings: result.warnings.length,
          warning_codes: result.warnings.map((warning) => warning.code),
          unmapped_refs: result.unmappedRefs,
        },
        exit: partialFailure ? 1 : 0,
        ...(partialFailure ? { note: 'unmapped refs present; pass allowUnmapped: true to accept partial import' } : {}),
      });
    }
    const lines: string[] = [
      `Imported ${Object.keys(result.doc.parts).length} parts, ${Object.keys(result.doc.nets).length} nets, ${result.doc.unconnected.length} unconnected (${result.ncPinCount} NC pins)`,
    ];
    for (const warning of result.warnings) {
      lines.push(
        `${warning.severity.toUpperCase()} [${warning.code}]${warning.ref !== undefined ? ` ${warning.ref}` : ''}: ${warning.message}`,
      );
    }
    if (result.unmappedRefs.length > 0) {
      lines.push(
        `Unmapped refs (skipped): ${result.unmappedRefs.join(', ')}${
          allowUnmapped === true ? '' : ' — pass allowUnmapped: true to accept a partial import'
        }`,
      );
    }
    if (artifact !== null) lines.push(`Wrote ${artifact}`);
    const text = json === true ? JSON.stringify({ ...result, artifact }, null, 2) : lines.join('\n');
    return {
      content: [{ type: 'text' as const, text }],
      ...(partialFailure ? { isError: true } : {}),
    };
  },
);

server.registerTool(
  'hwb_datasheet_fetch',
  {
    description: 'Import or fetch a datasheet PDF + sha256 sidecar for an MPN (writes datasheets/)',
    inputSchema: {
      projectDir: z.string(),
      mpn: z.string(),
      url: z.string().url().optional(),
      file: z.string().optional().describe('Local PDF path (absolute or relative to projectDir)'),
      source: z.string().optional(),
      note: z.string().optional(),
    },
    annotations: WRITE_OPEN_WORLD,
  },
  async ({ projectDir, mpn, url, file, source, note }) => {
    const dir = resolveProjectDir(projectDir);
    if ((url === undefined) === (file === undefined)) throw new Error('Provide exactly one of url or file');
    const options = { ...(source !== undefined ? { source } : {}), ...(note !== undefined ? { note } : {}) };
    const fileAbs = file !== undefined ? resolveProjectPath(dir, file) : undefined;
    const sidecar =
      url !== undefined
        ? await fetchDatasheetUrl(dir, mpn, url, options)
        : importDatasheetFile(dir, mpn, fileAbs!, options);
    const sidecarPath = `datasheets/${mpn}.sha256.json`;
    const sidecarSha = sha256Artifact(join(dir, sidecarPath));
    appendToolEvent(dir, {
      tool: 'hwb_datasheet_fetch',
      inputs: {
        mpn,
        ...(url !== undefined ? { url } : { file: displayProjectPath(dir, fileAbs!) }),
        ...(source !== undefined ? { source } : {}),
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
    return textResult(JSON.stringify(sidecar, null, 2));
  },
);

server.registerTool(
  'hwb_project_new',
  {
    description:
      'Scaffold a new full HWB project directory from the template (build medium, schematic/pcb adapters, eda git policy, verification mode, starter variant name and author identity options; workspace UI scaffold applies workspace settings defaults)',
    inputSchema: {
      dir: z.string().describe('Target directory (absolute or relative to repo root)'),
      name: z.string().optional(),
      visualizerRepo: z.string().optional(),
      buildMedium: z.enum(['breadboard', 'perfboard', 'pcb']).optional(),
      schematicAdapter: z.enum(['easyeda-mcp', 'kicad', 'skidl', 'import-only']).optional(),
      pcbAdapter: z.enum(['easyeda-mcp', 'kicad', 'skidl', 'import-only']).optional(),
      edaGitPolicy: z.enum(['track', 'ignore', 'manifest_only']).optional(),
      verificationMode: z.enum(['full-bench', 'desk-analysis']).optional(),
      variantName: z.string().optional(),
      authorName: z.string().optional(),
    },
    annotations: WRITE,
  },
  async ({
    dir,
    name,
    visualizerRepo,
    buildMedium,
    schematicAdapter,
    pcbAdapter,
    edaGitPolicy,
    verificationMode,
    variantName,
    authorName,
  }) => {
    const target = isAbsolute(dir) ? resolve(dir) : resolve(ROOT, dir);
    const created = createProject(target, {
      ...(name !== undefined ? { name } : {}),
      ...(visualizerRepo !== undefined ? { visualizerRepo } : {}),
      ...(buildMedium !== undefined ? { buildMedium } : {}),
      ...(schematicAdapter !== undefined ? { schematicAdapter } : {}),
      ...(pcbAdapter !== undefined ? { pcbAdapter } : {}),
      ...(edaGitPolicy !== undefined ? { edaGitPolicy } : {}),
      ...(verificationMode !== undefined ? { verificationMode } : {}),
      ...(variantName !== undefined ? { variantName } : {}),
      ...(authorName !== undefined ? { authorName } : {}),
    });
    const hwbYamlSha = sha256Artifact(join(created, 'hwb.yaml'));
    appendToolEvent(created, {
      tool: 'hwb_project_new',
      inputs: {
        dir: created,
        ...(name !== undefined ? { name } : {}),
        ...(visualizerRepo !== undefined ? { visualizer_repo: visualizerRepo } : {}),
        ...(buildMedium !== undefined ? { build_medium: buildMedium } : {}),
        ...(schematicAdapter !== undefined ? { schematic_adapter: schematicAdapter } : {}),
        ...(pcbAdapter !== undefined ? { pcb_adapter: pcbAdapter } : {}),
        ...(edaGitPolicy !== undefined ? { eda_git_policy: edaGitPolicy } : {}),
        ...(verificationMode !== undefined ? { verification_mode: verificationMode } : {}),
        ...(variantName !== undefined ? { variant: variantName } : {}),
        ...(authorName !== undefined ? { actor: authorName } : {}),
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
    return textResult(`Created full HWB project at ${created}`);
  },
);

server.registerTool(
  'hwb_log',
  {
    description:
      'Append a schema-valid decision (stream decision → decisions/log.jsonl) or session event (stream session → events/session.jsonl); defaults by: agent and returns the JSON event (does not self-log a tool event)',
    inputSchema: {
      projectDir: z.string(),
      stream: z.enum(['decision', 'session']),
      kind: z
        .string()
        .optional()
        .describe('Session event kind (required for session; decision defaults to kind decision)'),
      topic: z.string().optional().describe('Decision topic (required for decision stream)'),
      decision: z.string().optional().describe('Decision text (required for decision stream)'),
      body: z.string().optional().describe('Session body text (required for session stream)'),
      scene: z.number().int().min(1).max(7).optional(),
      by: z.enum(['human', 'agent', 'tool']).optional().describe('Defaults to agent'),
      rejected: z.array(z.string()).optional().describe('Rejected alternatives (decision stream)'),
      refs: z.array(z.string()).optional().describe('Paths or URLs (decision stream)'),
      needsYou: z.boolean().optional().describe('Marks an open question needing the PO (session stream)'),
      needs_you: z.boolean().optional().describe('Alias of needsYou (JSONL field name)'),
      resolved: z.boolean().optional().describe('Marks a session item resolved'),
    },
    annotations: WRITE,
  },
  async ({
    projectDir,
    stream,
    kind,
    topic,
    decision,
    body,
    scene,
    by,
    rejected,
    refs,
    needsYou,
    needs_you,
    resolved,
  }) => {
    const dir = resolveProjectDir(projectDir);
    const eventBy: EventBy | undefined = by;
    if (stream === 'decision') {
      if (topic === undefined || decision === undefined) {
        throw new Error('hwb_log decision stream requires `topic` and `decision`');
      }
      const event = appendDecisionEvent(dir, {
        ...(kind !== undefined ? { kind } : {}),
        topic,
        decision,
        ...(scene !== undefined ? { scene } : {}),
        ...(eventBy !== undefined ? { by: eventBy } : {}),
        ...(rejected !== undefined ? { rejected } : {}),
        ...(refs !== undefined ? { refs } : {}),
      });
      return textResult(JSON.stringify(event, null, 2));
    }
    if (kind === undefined || body === undefined) {
      throw new Error('hwb_log session stream requires `kind` and `body`');
    }
    const event = appendSessionEvent(dir, {
      kind,
      body,
      ...(scene !== undefined ? { scene } : {}),
      ...(eventBy !== undefined ? { by: eventBy } : {}),
      ...(needsYou !== undefined || needs_you !== undefined ? { needs_you: needsYou ?? needs_you } : {}),
      ...(resolved !== undefined ? { resolved } : {}),
    });
    return textResult(JSON.stringify(event, null, 2));
  },
);

server.registerTool(
  'hwb_datasheet_extract',
  {
    description:
      'Extract pin-table candidate rows from a datasheet PDF (pdftotext -layout) into datasheets/extracted/<MPN>.json (drafting aid; human still locks evidence)',
    inputSchema: {
      projectDir: z.string(),
      mpn: z.string(),
      pages: z
        .array(z.number().int().min(1))
        .optional()
        .describe('Optional explicit pages (default: first pages up to 10)'),
      dryRun: z.boolean().optional().describe('Do not write the extraction artifact'),
    },
    annotations: WRITE,
  },
  async ({ projectDir, mpn, pages, dryRun }) => {
    const dir = resolveProjectDir(projectDir);
    const result = extractDatasheet(dir, mpn, {
      ...(pages !== undefined ? { pages } : {}),
      write: dryRun !== true,
    });
    if (dryRun !== true) {
      const outputAbs = join(dir, result.output);
      appendToolEvent(dir, {
        tool: 'hwb_datasheet_extract',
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
    return textResult(JSON.stringify(result, null, 2));
  },
);

server.registerTool(
  'hwb_model_gaps',
  {
    description:
      'Analyze 3D representation gaps (specific/precision/mechanical/enclosure) and unmodelled simulation parts; suggests assets + hardware-3d-model skill (read-only)',
    inputSchema: {
      projectDir: z.string(),
      netlist: z.string().optional().describe('Optional explicit netlist path (absolute or project-relative)'),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, netlist }) => {
    const analysis = analyzeModelGaps(resolveProjectDir(projectDir), {
      ...(netlist !== undefined ? { netlist } : {}),
    });
    return textResult(JSON.stringify(analysis, null, 2));
  },
);

server.registerTool(
  'hwb_bench_verify',
  {
    description:
      'Advisory debug-scenario expect-range cross-check against the headless simulator/net rules (returns checks + BENCH_SIM_MISMATCH warnings; physical human results remain authoritative)',
    inputSchema: { projectDir: z.string() },
    annotations: READ_ONLY,
  },
  async ({ projectDir }) => {
    const result = crossCheckBenchAgainstSimulator(resolveProjectDir(projectDir));
    return textResult(JSON.stringify(result, null, 2));
  },
);

server.registerTool(
  'hwb_hea_status',
  {
    description:
      'HEA advisory reference status for a project variant: catalog of vendored skills/templates/calculators, audit report paths/status/staleness, and recommended next HEA loop (read-only)',
    inputSchema: {
      projectDir: z.string(),
      variant: z.string().optional(),
      json: z.boolean().optional(),
    },
    annotations: READ_ONLY,
  },
  async ({ projectDir, variant, json }) => {
    const status = buildHeaStatus(resolveProjectDir(projectDir), variant ?? null);
    return textResult(json === true ? JSON.stringify(status, null, 2) : formatHeaStatusMarkdown(status));
  },
);

server.registerTool(
  'hwb_hea_calc',
  {
    description:
      'Run a deterministic HEA calculator (ampacity IPC-2152, cpwg impedance, thermal-tj regulator dissipation/junction temperature); read-only advisory text',
    inputSchema: {
      calculator: z.enum(['ampacity', 'cpwg', 'thermal-tj']),
      args: z.record(z.union([z.string(), z.number(), z.boolean()])).optional(),
      json: z.boolean().optional(),
    },
    annotations: READ_ONLY,
  },
  async ({ calculator, args, json }) => {
    if (!isHeaCalculatorId(calculator)) throw new Error(`Unknown HEA calculator: ${String(calculator)}`);
    const scriptArgs = heaCalculatorArgsFromInput(calculator, args ?? {});
    const result = runHeaCalculator(calculator, scriptArgs);
    const body =
      json === true
        ? JSON.stringify(result, null, 2)
        : `${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`.trim();
    return result.ok ? textResult(body) : { ...textResult(body), isError: true };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
