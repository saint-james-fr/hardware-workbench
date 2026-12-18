import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';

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
});
