import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { makeTempProject } from '../src/harness/project';

const ROOT = join(import.meta.dirname, '..');
const prototypeYaml = readFileSync(join(ROOT, 'circuits/tape-echo/prototype-v1.yaml'), 'utf8');

const textOf = (result: unknown): string => {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
};

describe('bredbord MCP stdio round-trip', () => {
  it('serves the tape-echo prototype through netlist_lvs and netlist_compile', async () => {
    const transport = new StdioClientTransport({
      command: join(ROOT, 'node_modules/.bin/tsx'),
      args: ['scripts/bredbord-mcp.ts'],
      cwd: ROOT,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'hwb-mcp-smoke', version: '0.0.1' });
    await client.connect(transport);
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(['circuits_list', 'netlist_lvs', 'netlist_compile']),
      );

      const lvs = await client.callTool({
        name: 'netlist_lvs',
        arguments: { yaml: prototypeYaml },
      });
      expect(textOf(lvs)).toBe('LVS: OK');

      const compiled = await client.callTool({
        name: 'netlist_compile',
        arguments: { yaml: prototypeYaml },
      });
      const compiledText = textOf(compiled);
      expect(compiledText).toContain('LVS: OK');
      expect(compiledText).toContain('Circuit: tape-echo');
      expect(compiledText).toContain('"def": "PT2399"');
      expect(compiledText).toContain('"def": "jack-6.35mm"');
    } finally {
      await client.close();
      await transport.close();
    }
  }, 30_000);

  it('serves project-level hwb_validate, hwb_status, and hwb_context over stdio', async () => {
    const project = makeTempProject({ name: 'mcp-project' });
    writeFileSync(
      join(project, 'bom/versions/2026-12-18-a.yaml'),
      'revision: 2026-12-18-a\nreason: "mcp smoke"\nsince: "2026-12-18T00:00:00Z"\nitems: []\n',
    );
    writeFileSync(
      join(project, 'bom/current.yaml'),
      'revision: 2026-12-18-a\nreason: "mcp smoke"\nsince: "2026-12-18T00:00:00Z"\n',
    );
    const transport = new StdioClientTransport({
      command: join(ROOT, 'node_modules/.bin/tsx'),
      args: ['scripts/bredbord-mcp.ts'],
      cwd: ROOT,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'hwb-mcp-project-smoke', version: '0.0.1' });
    await client.connect(transport);
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining(['hwb_validate', 'hwb_status', 'hwb_context']),
      );
      const validation = await client.callTool({
        name: 'hwb_validate',
        arguments: { projectDir: project },
      });
      expect(textOf(validation)).toContain('HWB conventions: OK');
      expect(textOf(validation)).toContain('0 error(s), 0 warning(s)');

      const status = await client.callTool({
        name: 'hwb_status',
        arguments: { projectDir: project, json: true },
      });
      const parsedStatus = JSON.parse(textOf(status)) as { name: string; gates: { id: string; done: boolean }[] };
      expect(parsedStatus.name).toBe('mcp-project');
      expect(parsedStatus.gates.find((gate) => gate.id === 'validate')?.done).toBe(true);

      const context = await client.callTool({
        name: 'hwb_context',
        arguments: { projectDir: project },
      });
      expect(textOf(context)).toContain('# HWB context — mcp-project');

      const missing = await client.callTool({
        name: 'hwb_validate',
        arguments: { projectDir: join(project, 'does-not-exist'), json: true },
      });
      expect(JSON.parse(textOf(missing)).findings[0].code).toBe('PROJECT_DIR_MISSING');
    } finally {
      await client.close();
      await transport.close();
      rmSync(join(project, '..'), { recursive: true, force: true });
    }
  }, 30_000);
});
