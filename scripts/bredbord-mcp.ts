#!/usr/bin/env node
/**
 * MCP server: YAML netlist ↔ compile/LVS ↔ bredbord desk JSON.
 * Wire from another project via Cursor/Claude mcpServers (stdio).
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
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

Workflow from another repo: circuit_write or edit circuits/*.yaml → netlist_compile → import JSON in app (File → Open) or placeNew via saved .breadboard.json.`,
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

const transport = new StdioServerTransport();
await server.connect(transport);