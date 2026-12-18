#!/usr/bin/env node
/**
 * MCP server: YAML netlist ↔ compile/LVS ↔ bredbord desk JSON.
 * Wire from another project via Cursor/Claude mcpServers (stdio).
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { stringify as stringifyYaml } from 'yaml';
import {
  ADAPTER_INFO,
  formatAdaptersMarkdown,
  kicadNetlistToBredbordDoc,
  parseKicadNetlist,
  type ImportPartMapping,
} from '../src/harness/adapters.ts';
import { runBredbordAudit } from '../src/harness/audit.ts';
import {
  createBomRevision,
  diffBomRevisions,
  exportBom,
  formatBomDiff,
  importBom,
} from '../src/harness/bom.ts';
import { fetchDatasheetUrl, importDatasheetFile } from '../src/harness/datasheet.ts';
import { attachOrder } from '../src/harness/orders.ts';
import {
  buildContext,
  createProject,
  formatContextMarkdown,
  validateProject,
} from '../src/harness/project.ts';
import { explainSchematic, getSchematicPlan, schematicEmitReport } from '../src/harness/schematic.ts';
import {
  buildStatus,
  formatPrimeMarkdown,
  formatStatusMarkdown,
  primeProject,
} from '../src/harness/status.ts';
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline.ts';
import { listCircuitLibrary } from './circuits-library-fs.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const CIRCUITS_DIR = join(ROOT, 'circuits');

const WRITE_PREFIXES = ['circuits/', 'agent-out/'] as const;

const resolveRepoPath = (rel: string, { write = false } = {}): string => {
  const normalized = rel.replaceAll('\\', '/').replace(/^\//, '');
  if (write) {
    const ok = WRITE_PREFIXES.some((p) => normalized === p.slice(0, -1) || normalized.startsWith(p));
    if (!ok) {
      throw new Error(`Write path must be under ${WRITE_PREFIXES.join(' or ')} (got ${rel})`);
    }
  }
  const abs = resolve(ROOT, normalized);
  const fromRoot = relative(ROOT, abs);
  if (fromRoot.startsWith('..') || fromRoot.includes('..')) {
    throw new Error('Path escapes repository root');
  }
  return abs;
};

const resolveProjectDir = (dir: string): string => {
  const expanded =
    dir === '~' ? homedir() : dir.startsWith('~/') ? join(homedir(), dir.slice(2)) : dir;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(ROOT, expanded);
};

const resolveProjectPath = (projectDir: string, file: string): string => {
  const expanded =
    file === '~' ? homedir() : file.startsWith('~/') ? join(homedir(), file.slice(2)) : file;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(projectDir, expanded);
};

const resolveProjectOutput = (projectDir: string, rel: string): string => {
  const abs = resolveProjectPath(projectDir, rel);
  const inside = relative(projectDir, abs);
  if (inside.startsWith('..') || inside.includes('..')) {
    throw new Error(`Output path must stay inside the project: ${rel}`);
  }
  return abs;
};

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

const server = new McpServer(
  { name: 'bredbord-compile', version: '0.1.0' },
  {
    instructions: `bredbord-compile: edit circuits as YAML netlists, compile to 3D breadboard desk JSON, run LVS.

Syntax: breadborder holes (e.g. 30f, top+12), parts + nets; optional placement/wires or omit for auto solver.
Read resource bredbord://agents for full agent notes. Example netlist: resource bredbord://circuits/breadboard-debug.netlist.yaml.

Workflow from another repo: circuit_write or edit circuits/*.yaml → netlist_compile → import JSON in app (File → Open) or placeNew via saved .breadboard.json.
Project-level tools mirror the hwb CLI workflow (pass projectDir, e.g. ~/code/hw/tape-echo): read/analyze (hwb_validate, hwb_status, hwb_context, hwb_prime, hwb_schematic_plan/explain/emit, hwb_bom_diff, hwb_adapter_list) and write actions (hwb_bom_new_revision/export/import, hwb_order_attach, hwb_bredbord_audit, hwb_adapter_kicad_import, hwb_datasheet_fetch, hwb_project_new).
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
  { description: 'List YAML circuit files in circuits/' },
  async () => textResult(listYamlCircuits().join('\n') || '(no .yaml files)'),
);

server.registerTool(
  'circuit_read',
  {
    description: 'Read a netlist YAML file (path relative to repo root, usually under circuits/)',
    inputSchema: {
      path: z.string().describe('e.g. circuits/breadboard-debug.netlist.yaml'),
    },
  },
  async ({ path }) => {
    const abs = resolveRepoPath(path);
    return textResult(readFileSync(abs, 'utf8'));
  },
);

server.registerTool(
  'circuit_write',
  {
    description: 'Write netlist YAML under circuits/ or agent-out/',
    inputSchema: {
      path: z.string(),
      yaml: z.string(),
    },
  },
  async ({ path, yaml }) => {
    const abs = resolveRepoPath(path, { write: true });
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, yaml.endsWith('\n') ? yaml : `${yaml}\n`, 'utf8');
    return textResult(`Wrote ${relative(ROOT, abs)} (${yaml.length} bytes)`);
  },
);

server.registerTool(
  'netlist_lvs',
  {
    description: 'Run LVS on YAML netlist text (no desk JSON)',
    inputSchema: { yaml: z.string() },
  },
  async ({ yaml }) => {
    const { findings } = lvsFromYaml(yaml);
    return textResult(formatLvs(findings));
  },
);

server.registerTool(
  'netlist_compile',
  {
    description:
      'Compile YAML to bredbord CircuitDoc JSON. Optionally write desk JSON to agent-out/ or circuits/.',
    inputSchema: {
      yaml: z.string(),
      deskJsonPath: z
        .string()
        .optional()
        .describe('Repo-relative path to write CircuitDoc JSON (circuits/ or agent-out/)'),
    },
  },
  async ({ yaml, deskJsonPath }) => {
    const result = compileFromYaml(yaml);
    const lvsText = formatLvs(result.lvs.findings);
    let extra = '';
    if (deskJsonPath !== undefined) {
      const abs = resolveRepoPath(deskJsonPath, { write: true });
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, JSON.stringify(result.doc, null, 2), 'utf8');
      extra = `\n\nWrote desk JSON → ${relative(ROOT, abs)}`;
    }
    const summary = `${lvsText}\n\nCircuit: ${result.doc.name ?? '(unnamed)'} — ${result.doc.parts.length} parts, ${result.doc.wires.length} wires${extra}`;
    if (deskJsonPath !== undefined) {
      return textResult(summary);
    }
    return textResult(`${summary}\n\n--- CircuitDoc JSON ---\n${JSON.stringify(result.doc, null, 2)}`);
  },
);

server.registerTool(
  'hwb_validate',
  {
    description: 'Validate a hardware project directory with hwb conventions (read-only)',
    inputSchema: {
      projectDir: z.string().describe('Project directory, e.g. ~/code/hw/tape-echo or an absolute path'),
      json: z.boolean().optional().describe('Return findings as JSON'),
    },
  },
  async ({ projectDir, json }) => {
    const dir = resolveProjectDir(projectDir);
    const { findings } = validateProject(dir);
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
  'hwb_status',
  {
    description: 'Show hardware project gates, needs-you items, and next step (read-only)',
    inputSchema: {
      projectDir: z.string().describe('Project directory, e.g. ~/code/hw/tape-echo or an absolute path'),
      json: z.boolean().optional().describe('Return status as JSON'),
    },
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
      projectDir: z.string().describe('Project directory, e.g. ~/code/hw/tape-echo or an absolute path'),
      json: z.boolean().optional().describe('Return context as JSON'),
    },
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
      projectDir: z.string().describe('Project directory, e.g. ~/code/hw/tape-echo'),
      json: z.boolean().optional().describe('Return skills + status as JSON'),
    },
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
    description: 'Create a new BOM revision copied from current/--from and update bom/current.yaml',
    inputSchema: {
      projectDir: z.string(),
      reason: z.string(),
      from: z.string().optional(),
      revision: z.string().optional().describe('Explicit revision id (YYYY-MM-DD-<suffix>)'),
      since: z.string().optional(),
    },
  },
  async ({ projectDir, reason, from, revision, since }) => {
    const dir = resolveProjectDir(projectDir);
    const result = createBomRevision(dir, {
      reason,
      ...(from !== undefined ? { from } : {}),
      ...(revision !== undefined ? { revision } : {}),
      ...(since !== undefined ? { since } : {}),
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
      json: z.boolean().optional(),
    },
  },
  async ({ projectDir, from, to, json }) => {
    const diff = diffBomRevisions(resolveProjectDir(projectDir), from, to);
    return textResult(json === true ? JSON.stringify(diff, null, 2) : formatBomDiff(diff));
  },
);

server.registerTool(
  'hwb_bom_export',
  {
    description: 'Export an immutable DigiKey or JLCPCB fab-only CSV from a BOM revision (writes bom/exports/)',
    inputSchema: {
      projectDir: z.string(),
      vendor: z.enum(['digikey', 'jlcpcb']),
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
  },
  async ({ projectDir, vendor, revision, smtAssembly, board, quantity, layers, thicknessMm, copperOz, color, surface }) => {
    const result = exportBom(resolveProjectDir(projectDir), {
      vendor,
      ...(revision !== undefined ? { revision } : {}),
      ...(smtAssembly !== undefined ? { smtAssembly } : {}),
      ...(board !== undefined ? { board } : {}),
      ...(quantity !== undefined ? { quantity } : {}),
      ...(layers !== undefined ? { layers } : {}),
      ...(thicknessMm !== undefined ? { thicknessMm } : {}),
      ...(copperOz !== undefined ? { copperOz } : {}),
      ...(color !== undefined ? { color } : {}),
      ...(surface !== undefined ? { surface } : {}),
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
      revision: z.string().optional(),
      since: z.string().optional(),
      dryRun: z.boolean().optional(),
    },
  },
  async ({ projectDir, file, reason, revision, since, dryRun }) => {
    const dir = resolveProjectDir(projectDir);
    const result = importBom(dir, {
      file: resolveProjectPath(dir, file),
      reason,
      ...(revision !== undefined ? { revision } : {}),
      ...(since !== undefined ? { since } : {}),
      dryRun: dryRun === true,
    });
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
      kind: z.string().optional(),
      orderId: z.string().optional(),
      placed: z.string().optional(),
      note: z.string().optional(),
    },
  },
  async ({ projectDir, files, vendor, bomRevision, kind, orderId, placed, note }) => {
    const dir = resolveProjectDir(projectDir);
    const result = attachOrder(dir, {
      files: files.map((file) => resolveProjectPath(dir, file)),
      vendor,
      bomRevision,
      ...(kind !== undefined ? { kind } : {}),
      ...(orderId !== undefined ? { orderId } : {}),
      ...(placed !== undefined ? { placed } : {}),
      ...(note !== undefined ? { note } : {}),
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
      bomRevision: z.string().optional(),
      netlist: z.string().optional(),
      out: z.string().optional().describe('Project-relative report path'),
      dryRun: z.boolean().optional(),
      json: z.boolean().optional(),
    },
  },
  async ({ projectDir, bomRevision, netlist, out, dryRun, json }) => {
    const dir = resolveProjectDir(projectDir);
    const result = runBredbordAudit(dir, {
      ...(bomRevision !== undefined ? { bomRevision } : {}),
      ...(netlist !== undefined ? { netlist } : {}),
      ...(out !== undefined ? { out } : {}),
      write: dryRun !== true,
    });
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
  },
  async ({ projectDir, json }) => {
    const result = getSchematicPlan(resolveProjectDir(projectDir));
    if (json === true) return textResult(JSON.stringify(result, null, 2));
    return textResult(result.exists && result.markdown !== null ? result.markdown : `Schematic plan not found: ${result.path}`);
  },
);

server.registerTool(
  'hwb_schematic_emit',
  {
    description: 'Report adapter/project/index/manifest readiness for schematic emit (read-only wrapper)',
    inputSchema: { projectDir: z.string(), json: z.boolean().optional() },
  },
  async ({ projectDir, json }) => {
    const report = schematicEmitReport(resolveProjectDir(projectDir));
    if (json === true) return textResult(JSON.stringify(report, null, 2));
    return textResult(
      `Adapter: ${report.adapter ?? '(unconfigured)'}\nProject: ${report.projectDir ?? '(missing)'}\nIndex: ${report.indexPath ?? '(missing)'} (${report.indexExists ? 'present' : 'missing'})\nSchematic: ${report.schematicPage ?? '(none)'} rev=${report.revision ?? '—'} bom=${report.bomRevision ?? '—'}\nExports hashed: ${report.exports}\nStatus: ${report.status}`,
    );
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
  },
  async ({ json }) => textResult(json === true ? JSON.stringify(ADAPTER_INFO, null, 2) : formatAdaptersMarkdown()),
);

server.registerTool(
  'hwb_adapter_kicad_import',
  {
    description: 'Parse a KiCad/SKiDL .net and optionally write a bredbord circuit YAML under the project',
    inputSchema: {
      projectDir: z.string(),
      file: z.string(),
      mapping: z.record(z.string(), z.any()).optional().describe('Mapping keyed by ref: {type,part,pins,...}'),
      mappingFile: z.string().optional(),
      name: z.string().optional(),
      out: z.string().optional().describe('Project-relative output YAML path'),
      json: z.boolean().optional(),
    },
  },
  async ({ projectDir, file, mapping, mappingFile, name, out, json }) => {
    const dir = resolveProjectDir(projectDir);
    const parsed = parseKicadNetlist(readFileSync(resolveProjectPath(dir, file), 'utf8'));
    let map = mapping as Record<string, ImportPartMapping> | undefined;
    if (mappingFile !== undefined) {
      const raw: unknown = JSON.parse(readFileSync(resolveProjectPath(dir, mappingFile), 'utf8'));
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('Mapping JSON must be an object keyed by ref');
      map = raw as Record<string, ImportPartMapping>;
    }
    const result = kicadNetlistToBredbordDoc(parsed, {
      name: name ?? file.replace(/^.*[\\/]/, '').replace(/\.net$/, ''),
      source: resolveProjectPath(dir, file),
      ...(map !== undefined ? { mapping: map } : {}),
    });
    let artifact: string | null = null;
    if (out !== undefined) {
      const abs = resolveProjectOutput(dir, out);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, stringifyYaml(result.doc), 'utf8');
      artifact = relative(dir, abs).split('\\').join('/');
    }
    return textResult(
      json === true
        ? JSON.stringify({ ...result, artifact }, null, 2)
        : `Imported ${Object.keys(result.doc.parts).length} parts, ${Object.keys(result.doc.nets).length} nets, ${result.doc.unconnected.length} unconnected (${result.ncPinCount} NC pins)${artifact !== null ? `\nWrote ${artifact}` : ''}`,
    );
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
  },
  async ({ projectDir, mpn, url, file, source, note }) => {
    const dir = resolveProjectDir(projectDir);
    if ((url === undefined) === (file === undefined)) throw new Error('Provide exactly one of url or file');
    const options = { ...(source !== undefined ? { source } : {}), ...(note !== undefined ? { note } : {}) };
    const sidecar =
      url !== undefined
        ? await fetchDatasheetUrl(dir, mpn, url, options)
        : importDatasheetFile(dir, mpn, resolveProjectPath(dir, file!), options);
    return textResult(JSON.stringify(sidecar, null, 2));
  },
);

server.registerTool(
  'hwb_project_new',
  {
    description: 'Scaffold a new full HWB project directory from the template',
    inputSchema: {
      dir: z.string().describe('Target directory (absolute or relative to repo root)'),
      name: z.string().optional(),
      visualizerRepo: z.string().optional(),
    },
  },
  async ({ dir, name, visualizerRepo }) => {
    const target = isAbsolute(dir) ? resolve(dir) : resolve(ROOT, dir);
    const created = createProject(target, {
      ...(name !== undefined ? { name } : {}),
      ...(visualizerRepo !== undefined ? { visualizerRepo } : {}),
    });
    return textResult(`Created full HWB project at ${created}`);
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);