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
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline.ts';
import { buildContext, formatContextMarkdown, validateProject } from '../src/harness/project.ts';
import { buildStatus, formatStatusMarkdown } from '../src/harness/status.ts';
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
Project-level tools: hwb_validate, hwb_status, hwb_context (read-only, pass a project directory such as ~/code/hw/tape-echo).`,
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

const transport = new StdioServerTransport();
await server.connect(transport);