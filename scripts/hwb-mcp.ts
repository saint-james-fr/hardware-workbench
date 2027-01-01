#!/usr/bin/env node
/**
 * MCP server: YAML netlist ↔ compile/LVS ↔ bredbord desk JSON + hardware-project workflow.
 *
 * Tool definitions, input schemas, safe-path checks, auto-logging and structured outcomes live
 * once in `src/harness/operations/index.ts`; this file is only the stdio MCP adapter.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { OPERATIONS, operationInventory, runOperation } from '../src/harness/operations/index.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const CIRCUITS_DIR = join(ROOT, 'circuits');

const inventory = operationInventory();
const readOnlyCount = inventory.filter((item) => item.readOnly).length;
const writeCount = inventory.length - readOnlyCount;
const toolList = inventory.map((item) => (item.readOnly ? `${item.name} (read)` : item.name)).join(', ');

const server = new McpServer(
  { name: 'hardware-workbench', version: '0.1.0' },
  {
    instructions: `hardware-workbench: edit circuits as YAML netlists, compile to 3D breadboard desk JSON, run LVS, and drive linked hardware-project workflows.

Syntax: breadborder holes (e.g. 30f, top+12), parts + nets; optional placement/wires or omit for auto solver.
Read resource bredbord://agents for repo agent notes. Example netlist: resource bredbord://circuits/breadboard-debug.netlist.yaml.

Workflow from another repo: circuit_write or edit circuits/*.yaml → netlist_compile → import JSON in app (File → Open) or placeNew via saved .breadboard.json.
Catalog: hwb_parts lists supported YAML part types, desk DIP ids, desk palette and simulator-model availability.
Project-level tools (pass projectDir, e.g. /path/to/your-project) cover validate/status/context/prime, project file read/write (spec, notes, bench scenarios, variant netlists), BOM/variants/orders, schematic/PCB readiness and handoff prompts, footprints, datasheets, HEA advisory audits/calculators/templates, model gaps, bench verification, desk history, and decision/session logging.
Every tool returns structuredContent ({ ok, ...payload }) plus text; tools that accept json:true also return pretty JSON text. Mutating project writes append one schema-valid tool.run event to <project>/events/tool.jsonl with inputs, artifact paths + sha256 and exit status; dry-runs and read-only calls do not log; hwb_log appends decisions/session events and does not self-log a tool event.
HEA (Hardware Engineering Assistant) is the vendored advisory reference for pre-layout schematic audits and pre-fab DFM. Read skills/templates under docs/workbench/hea/, run the audit, iterate until findings are fixed or explicitly waived, and save reports under reports/hea/ (hwb_hea_status shows expected paths/status; hwb_hea_calc wraps the deterministic calculators; hwb_hea_template prints the report templates).
Desk versions: a human's desk is autosaved into the project variant YAML (placement/wires, meta.layout: desk) and versioned. When you edit a desk-pinned YAML, change parts/nets and leave placement/wires in place (new parts are placed around them); then call hwb_desk_commit with a one-line message so the human sees your change in History. hwb_desk_history lists versions; hwb_desk_restore restores one; hwb_desk_label names one.
Frozen documents: when a write answers DOC_FROZEN, ask the user to unfreeze the document or to allow the edit; pass their words as frozenApproval only after they said yes.
Human-only surfaces: physical-fact lock/unlock is NOT exposed as an agent MCP tool (human lock UI/API only); hwb_validate remains read-only.
${inventory.length} tools total (${readOnlyCount} read-only, ${writeCount} write/workflow): ${toolList}.`,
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

for (const operation of OPERATIONS) {
  server.registerTool(
    operation.name,
    {
      description: operation.description,
      inputSchema: operation.inputSchema.shape,
      annotations: operation.annotations,
    },
    async (args) => {
      const result = await runOperation(operation.name, args, { repoRoot: ROOT, caller: 'mcp' });
      const wantsJson =
        (typeof args === 'object' && args !== null && 'json' in args && args.json === true) ||
        operation.mcpDefaultJson === true;
      return {
        content: [{ type: 'text' as const, text: wantsJson ? result.json : result.text }],
        structuredContent: result.structured,
        ...(result.isError === true ? { isError: true } : {}),
      };
    },
  );
}

const transport = new StdioServerTransport();
await server.connect(transport);
