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

  it('serves write-capable project workflow tools over stdio', async () => {
    const project = makeTempProject({ name: 'mcp-write-project' });
    writeFileSync(
      join(project, 'bom/versions/2026-12-18-a.yaml'),
      [
        'revision: 2026-12-18-a',
        'reason: "mcp write smoke"',
        'since: "2026-12-18T00:00:00Z"',
        'items:',
        '  - { ref: U1, mpn: TL072CP, qty: 1, footprint: DIP-8 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/current.yaml'),
      'revision: 2026-12-18-a\nreason: "mcp write smoke"\nsince: "2026-12-18T00:00:00Z"\n',
    );
    writeFileSync(
      join(project, 'circuits/prototype.yaml'),
      'name: mcp-circuit\nparts:\n  U2: { type: dip, part: PT2399 }\n  C1: { type: cap-ceramic, value: 1n }\nnets:\n  PWR_5V: [U2.1, C1.1]\n',
    );
    writeFileSync(join(project, 'spec/schematic-plan.md'), '# Plan\nmcp plan\n');
    writeFileSync(join(project, 'supplier.csv'), 'ref,mpn,quantity\nU1,TL072CP,1\n');
    writeFileSync(join(project, 'order.csv'), 'ref,mpn\nU1,TL072CP\n');
    writeFileSync(
      join(project, 'board.net'),
      '(export (components (comp (ref "R1") (value "1k") (footprint "R_Axial"))) (nets (net (code 1) (name "SIG") (node (ref "R1") (pin "1")) (node (ref "R1") (pin "2")))))',
    );
    writeFileSync(join(project, 'source.pdf'), Buffer.from('%PDF-1.4\n% mcp datasheet\n'));

    const transport = new StdioClientTransport({
      command: join(ROOT, 'node_modules/.bin/tsx'),
      args: ['scripts/bredbord-mcp.ts'],
      cwd: ROOT,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'hwb-mcp-write-smoke', version: '0.0.1' });
    await client.connect(transport);
    try {
      const callJson = async (name: string, args: Record<string, unknown>) => {
        const r = await client.callTool({ name, arguments: args });
        return JSON.parse(textOf(r)) as Record<string, unknown>;
      };

      const newRev = await callJson('hwb_bom_new_revision', {
        projectDir: project,
        reason: 'mcp revision',
        from: '2026-12-18-a',
        revision: '2026-12-18-b',
      });
      expect(newRev.revision).toBe('2026-12-18-b');
      expect(textOf(await client.callTool({ name: 'hwb_bom_diff', arguments: { projectDir: project, from: '2026-12-18-a', to: '2026-12-18-b', json: true } }))).toContain('entries');

      const exported = await callJson('hwb_bom_export', {
        projectDir: project,
        vendor: 'jlcpcb',
        revision: '2026-12-18-b',
        board: 'mcp-write-project',
      });
      expect(String(exported.artifact)).toContain('bom/exports/jlcpcb-pcb-fab-only-2026-12-18-b-');

      const imported = await callJson('hwb_bom_import', {
        projectDir: project,
        file: 'supplier.csv',
        reason: 'mcp import',
        revision: '2026-12-18-c',
      });
      expect(imported.revision).toBe('2026-12-18-c');

      const order = await callJson('hwb_order_attach', {
        projectDir: project,
        files: ['order.csv'],
        vendor: 'digikey',
        bomRevision: '2026-12-18-b',
        orderId: '2026-12-18-digikey',
        placed: '2026-12-18T00:32:00Z',
      });
      expect(order.indexPath).toBe('orders/2026-12-18-digikey/index.yaml');

      const audit = await callJson('hwb_bredbord_audit', {
        projectDir: project,
        dryRun: true,
        json: true,
      });
      expect((audit.report as { seeded: boolean }).seeded).toBe(false);

      expect(textOf(await client.callTool({ name: 'hwb_schematic_plan', arguments: { projectDir: project } }))).toContain('mcp plan');
      const emit = await callJson('hwb_schematic_emit', { projectDir: project, json: true });
      expect(emit.adapter).toBe('easyeda-mcp');
      expect(textOf(await client.callTool({ name: 'hwb_adapter_list', arguments: {} }))).toContain('`import-only`');

      const kicad = await callJson('hwb_adapter_kicad_import', {
        projectDir: project,
        file: 'board.net',
        name: 'mcp-kicad',
        out: 'circuits/mcp-kicad.yaml',
        json: true,
      });
      expect(kicad.artifact).toBe('circuits/mcp-kicad.yaml');
      expect(textOf(await client.callTool({ name: 'hwb_schematic_explain', arguments: { projectDir: project, net: 'PWR_5V' } }))).toContain('net PWR_5V');

      const datasheet = await callJson('hwb_datasheet_fetch', {
        projectDir: project,
        mpn: 'PT2399',
        file: 'source.pdf',
        source: 'mcp-test',
      });
      expect(datasheet.mpn).toBe('PT2399');

      expect(textOf(await client.callTool({ name: 'hwb_prime', arguments: { projectDir: project } }))).toContain('hardware-workbench');

      const created = await client.callTool({
        name: 'hwb_project_new',
        arguments: { dir: join(project, '..', 'mcp-created'), name: 'mcp-created' },
      });
      expect(textOf(created)).toContain('Created full HWB project');
    } finally {
      await client.close();
      await transport.close();
      rmSync(join(project, '..'), { recursive: true, force: true });
    }
  }, 30_000);
});
