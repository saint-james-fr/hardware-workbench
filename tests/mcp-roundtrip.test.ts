import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { makeTempProject } from '../src/harness/project';
import { TOOL_NAMES } from '../src/harness/operations/index.ts';
import { sha256Artifact } from '../src/harness/tool-log';

const ROOT = join(import.meta.dirname, '..');
const sampleYaml = readFileSync(join(ROOT, 'circuits/pico-blink.yaml'), 'utf8');

const textOf = (result: unknown): string => {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n');
};

describe('bredbord MCP stdio round-trip', () => {
  it('serves a sample netlist through netlist_lvs and netlist_compile', async () => {
    const transport = new StdioClientTransport({
      command: join(ROOT, 'node_modules/.bin/tsx'),
      args: ['scripts/hwb-mcp.ts'],
      cwd: ROOT,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'hwb-mcp-smoke', version: '0.0.1' });
    await client.connect(transport);
    const spillFiles: string[] = [];
    try {
      const tools = await client.listTools();
      expect(tools.tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
      expect(tools.tools.map((tool) => tool.name)).toEqual(
        expect.arrayContaining([
          'circuits_list',
          'circuit_read',
          'circuit_write',
          'netlist_lvs',
          'netlist_compile',
          'hwb_log',
          'hwb_datasheet_extract',
          'hwb_datasheet_normalize',
          'hwb_datasheet_check',
          'hwb_datasheet_template',
          'hwb_model_gaps',
          'hwb_bench_verify',
          'hwb_desk_history',
          'hwb_desk_commit',
          'hwb_variant_new',
          'hwb_pcb_plan',
          'hwb_pcb_emit',
          'hwb_pcb_fab_check',
          'hwb_pcb_export_sync',
          'hwb_footprints_check',
          'hwb_hea_status',
          'hwb_hea_calc',
          'hwb_hea_list',
          'hwb_hea_template',
          'hwb_desk_restore',
          'hwb_desk_label',
          'hwb_project_file_read',
          'hwb_project_file_write',
        ]),
      );
      expect(tools.tools.find((tool) => tool.name === 'circuits_list')?.annotations?.readOnlyHint).toBe(true);
      expect(tools.tools.find((tool) => tool.name === 'circuit_read')?.annotations?.readOnlyHint).toBe(true);
      expect(tools.tools.find((tool) => tool.name === 'circuit_write')?.annotations?.destructiveHint).toBe(true);
      expect(tools.tools.find((tool) => tool.name === 'circuit_write')?.annotations?.readOnlyHint).toBe(false);
      expect(tools.tools.find((tool) => tool.name === 'hwb_log')?.annotations?.readOnlyHint).toBe(false);
      expect(tools.tools.find((tool) => tool.name === 'hwb_model_gaps')?.annotations?.readOnlyHint).toBe(true);
      expect(tools.tools.find((tool) => tool.name === 'hwb_bench_verify')?.annotations?.readOnlyHint).toBe(true);
      expect(tools.tools.find((tool) => tool.name === 'hwb_datasheet_extract')?.annotations?.readOnlyHint).toBe(false);
      expect(tools.tools.find((tool) => tool.name === 'hwb_datasheet_normalize')?.annotations?.readOnlyHint).toBe(
        false,
      );
      expect(tools.tools.find((tool) => tool.name === 'hwb_datasheet_check')?.annotations?.readOnlyHint).toBe(true);
      expect(tools.tools.find((tool) => tool.name === 'hwb_datasheet_template')?.annotations?.readOnlyHint).toBe(true);

      const lvs = await client.callTool({
        name: 'netlist_lvs',
        arguments: { yaml: sampleYaml },
      });
      expect(textOf(lvs)).toBe('LVS: OK');

      const lvsByPath = await client.callTool({
        name: 'netlist_lvs',
        arguments: { path: 'circuits/pico-blink.yaml' },
      });
      expect(textOf(lvsByPath)).toBe('LVS: OK');

      const compiled = await client.callTool({
        name: 'netlist_compile',
        arguments: { yaml: sampleYaml },
      });
      const compiledText = textOf(compiled);
      expect(compiledText).toContain('LVS: OK');
      expect(compiledText).toContain('Circuit: Pico blink');
      expect(compiledText).not.toContain('--- CircuitDoc JSON ---');
      const spillMatch = /Wrote desk JSON → (agent-out\/[^\s]+)/.exec(compiledText);
      expect(spillMatch).not.toBeNull();
      const spillAbs = join(ROOT, spillMatch![1]!);
      spillFiles.push(spillAbs);
      expect(spillAbs.startsWith(join(ROOT, 'agent-out/'))).toBe(true);
      const spilledRaw = readFileSync(spillAbs, 'utf8');
      expect(spilledRaw).toContain('"def": "pico"');
      expect(spilledRaw).toContain('"def": "led-green"');

      const explicitRel = `agent-out/mcp-roundtrip-${process.pid}-${Date.now()}.breadboard.json`;
      const explicitAbs = join(ROOT, explicitRel);
      spillFiles.push(explicitAbs);
      const compiledExplicit = await client.callTool({
        name: 'netlist_compile',
        arguments: { path: 'circuits/pico-blink.yaml', deskJsonPath: explicitRel },
      });
      expect(textOf(compiledExplicit)).toContain(`Wrote desk JSON → ${explicitRel}`);
      expect(textOf(compiledExplicit)).not.toContain('--- CircuitDoc JSON ---');
      expect(readFileSync(explicitAbs, 'utf8')).toContain('"def": "pico"');

      const protectedTarget = join(ROOT, 'src/harness/audit.ts');
      const protectedBefore = readFileSync(protectedTarget, 'utf8');
      const rejected = [
        { name: 'circuit_read', arguments: { path: 'circuits/../src/harness/audit.ts' } },
        { name: 'circuit_read', arguments: { path: '/etc/passwd' } },
        { name: 'circuit_write', arguments: { path: 'src/harness/audit.ts', yaml: 'name: hack\n' } },
        { name: 'netlist_lvs', arguments: { path: '../package.json' } },
        {
          name: 'netlist_compile',
          arguments: { yaml: sampleYaml, deskJsonPath: 'circuits/../src/harness/audit.ts' },
        },
      ];
      for (const call of rejected) {
        const result = await client.callTool(call);
        expect((result as { isError?: boolean }).isError).toBe(true);
        expect(textOf(result)).toMatch(/\.\.|relative|escapes|must be under|not contain/i);
      }
      expect(readFileSync(protectedTarget, 'utf8')).toBe(protectedBefore);

      const badLvs = await client.callTool({
        name: 'netlist_lvs',
        arguments: {
          yaml: 'name: bad\nparts:\n  U1: { type: resistor, value: 1k }\nnets:\n  A: [U1.1]\n  B: [U1.1]\n',
        },
      });
      expect((badLvs as { isError?: boolean }).isError).toBe(true);
      expect(textOf(badLvs)).toContain('error');
      expect((badLvs as { structuredContent?: { ok?: boolean } }).structuredContent?.ok).toBe(false);
    } finally {
      for (const file of spillFiles) rmSync(file, { force: true });
      await client.close();
      await transport.close();
    }
  }, 30_000);

  it('serves project-level hwb_validate, hwb_status, and hwb_context over stdio', async () => {
    const project = makeTempProject({ name: 'mcp-project' });
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'),
      'revision: 2026-12-18-a\nreason: "mcp smoke"\nsince: "2026-12-18T00:00:00Z"\nitems: []\n',
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'revision: 2026-12-18-a\nreason: "mcp smoke"\nsince: "2026-12-18T00:00:00Z"\n',
    );
    const transport = new StdioClientTransport({
      command: join(ROOT, 'node_modules/.bin/tsx'),
      args: ['scripts/hwb-mcp.ts'],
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

      // Read-only tools must not append tool events.
      expect(existsSync(join(project, 'events/tool.jsonl'))).toBe(false);
    } finally {
      await client.close();
      await transport.close();
      rmSync(join(project, '..'), { recursive: true, force: true });
    }
  }, 30_000);

  it('serves write-capable project workflow tools over stdio', async () => {
    const project = makeTempProject({ name: 'mcp-write-project' });
    mkdirSync(join(project, 'bom/variants/prototype/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype/versions/2026-12-18-a.yaml'),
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
      join(project, 'bom/variants/prototype/current.yaml'),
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
      args: ['scripts/hwb-mcp.ts'],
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
      expect(
        textOf(
          await client.callTool({
            name: 'hwb_bom_diff',
            arguments: { projectDir: project, from: '2026-12-18-a', to: '2026-12-18-b', json: true },
          }),
        ),
      ).toContain('entries');

      const exported = await callJson('hwb_bom_export', {
        projectDir: project,
        vendor: 'jlcpcb',
        revision: '2026-12-18-b',
        board: 'mcp-write-project',
      });
      expect(String(exported.artifact)).toContain('bom/variants/prototype/exports/jlcpcb-pcb-fab-only-2026-12-18-b-');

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

      const hwbBeforeAudit = readFileSync(join(project, 'hwb.yaml'), 'utf8');
      const blockedAudit = await client.callTool({
        name: 'hwb_bredbord_audit',
        arguments: { projectDir: project, out: 'hwb.yaml' },
      });
      expect((blockedAudit as { isError?: boolean }).isError).toBe(true);
      expect(textOf(blockedAudit)).toMatch(/protected|must stay under/i);
      expect(readFileSync(join(project, 'hwb.yaml'), 'utf8')).toBe(hwbBeforeAudit);

      const firstAudit = await client.callTool({
        name: 'hwb_bredbord_audit',
        arguments: { projectDir: project, out: 'reports/mcp-audit.json', json: true },
      });
      expect((firstAudit as { isError?: boolean }).isError).not.toBe(true);
      const secondAudit = await client.callTool({
        name: 'hwb_bredbord_audit',
        arguments: { projectDir: project, out: 'reports/mcp-audit.json', json: true },
      });
      expect((secondAudit as { isError?: boolean }).isError).toBe(true);
      expect(textOf(secondAudit)).toMatch(/already exists|immutable/i);

      expect(
        textOf(await client.callTool({ name: 'hwb_schematic_plan', arguments: { projectDir: project } })),
      ).toContain('mcp plan');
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

      // Output safety: protected files and escapes are rejected in MCP too.
      for (const out of ['hwb.yaml', 'locks/u1.yaml', 'eda/manifest.yaml', '../escape.yaml', 'reports/x.yaml']) {
        const blocked = await client.callTool({
          name: 'hwb_adapter_kicad_import',
          arguments: { projectDir: project, file: 'board.net', out, json: true },
        });
        expect((blocked as { isError?: boolean }).isError).toBe(true);
        expect(textOf(blocked)).toMatch(/protected|must stay under|relative|escapes|\.\./i);
      }

      // Unmapped refs are surfaced in non-JSON output and fail unless allowUnmapped is true.
      writeFileSync(
        join(project, 'unmapped.net'),
        '(export (components (comp (ref "R1") (value "1k")) (comp (ref "X1") (value "MYSTERY") (libsource (lib "demo") (part "MYSTERY")))) (nets (net (code 1) (name "SIG") (node (ref "R1") (pin "1")) (node (ref "X1") (pin "1")))))',
      );
      const partial = await client.callTool({
        name: 'hwb_adapter_kicad_import',
        arguments: { projectDir: project, file: 'unmapped.net' },
      });
      expect((partial as { isError?: boolean }).isError).toBe(true);
      expect(textOf(partial)).toContain('KICAD_PART_UNMAPPED');
      expect(textOf(partial)).toContain('Unmapped refs (skipped): X1');
      const partialAllowed = await client.callTool({
        name: 'hwb_adapter_kicad_import',
        arguments: { projectDir: project, file: 'unmapped.net', allowUnmapped: true, json: true },
      });
      expect((partialAllowed as { isError?: boolean }).isError).not.toBe(true);
      expect(JSON.parse(textOf(partialAllowed)).unmappedRefs).toEqual(['X1']);
      const mappedByPart = await client.callTool({
        name: 'hwb_adapter_kicad_import',
        arguments: {
          projectDir: project,
          file: 'unmapped.net',
          mapping: { byPart: { MYSTERY: { type: 'dip', part: 'PT2399' } } },
          json: true,
        },
      });
      expect((mappedByPart as { isError?: boolean }).isError).not.toBe(true);
      expect(JSON.parse(textOf(mappedByPart)).unmappedRefs).toEqual([]);
      expect(
        textOf(
          await client.callTool({ name: 'hwb_schematic_explain', arguments: { projectDir: project, net: 'PWR_5V' } }),
        ),
      ).toContain('net PWR_5V');

      const datasheet = await callJson('hwb_datasheet_fetch', {
        projectDir: project,
        mpn: 'PT2399',
        file: 'source.pdf',
        source: 'mcp-test',
      });
      expect(datasheet.mpn).toBe('PT2399');

      const loggedDecision = await callJson('hwb_log', {
        projectDir: project,
        stream: 'decision',
        topic: 'mcp.logging',
        decision: 'Log decisions through hwb_log',
        scene: 4,
        refs: ['spec/schematic-plan.md'],
      });
      expect(loggedDecision).toMatchObject({
        kind: 'decision',
        by: 'agent',
        topic: 'mcp.logging',
        decision: 'Log decisions through hwb_log',
        scene: 4,
        refs: ['spec/schematic-plan.md'],
      });
      const loggedSession = await callJson('hwb_log', {
        projectDir: project,
        stream: 'session',
        kind: 'open_question',
        body: 'MCP open question?',
        needsYou: true,
      });
      expect(loggedSession).toMatchObject({
        kind: 'open_question',
        by: 'agent',
        body: 'MCP open question?',
        needs_you: true,
      });
      expect(
        JSON.parse(readFileSync(join(project, 'decisions/log.jsonl'), 'utf8').trim().split('\n').at(-1)!),
      ).toMatchObject({
        topic: 'mcp.logging',
        by: 'agent',
      });
      expect(
        JSON.parse(readFileSync(join(project, 'events/session.jsonl'), 'utf8').trim().split('\n').at(-1)!),
      ).toMatchObject({
        kind: 'open_question',
        body: 'MCP open question?',
        needs_you: true,
      });

      expect(textOf(await client.callTool({ name: 'hwb_prime', arguments: { projectDir: project } }))).toContain(
        'hardware-workbench',
      );

      const toolPath = join(project, 'events/tool.jsonl');
      const toolEvents = readFileSync(toolPath, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(toolEvents.map((event) => event.tool)).toEqual([
        'hwb_bom_new_revision',
        'hwb_bom_export',
        'hwb_bom_import',
        'hwb_order_attach',
        'hwb_bredbord_audit',
        'hwb_adapter_kicad_import',
        'hwb_datasheet_fetch',
      ]);
      for (const event of toolEvents) {
        expect(event.kind).toBe('tool.run');
        expect(event.by).toBe('tool');
        expect(typeof event.exit).toBe('number');
        const outputs = event.outputs as {
          artifact: string;
          sha256: string;
          artifacts: { path: string; sha256: string }[];
        };
        expect(outputs.artifact).toBeTypeOf('string');
        expect(outputs.sha256).toBe(sha256Artifact(join(project, outputs.artifact)));
        expect(
          outputs.artifacts.some((entry) => entry.path === outputs.artifact && entry.sha256 === outputs.sha256),
        ).toBe(true);
      }

      const createdDir = join(project, '..', 'mcp-created');
      const created = await client.callTool({
        name: 'hwb_project_new',
        arguments: {
          dir: createdDir,
          name: 'mcp-created',
          schematicAdapter: 'skidl',
          pcbAdapter: 'kicad',
          edaGitPolicy: 'track',
        },
      });
      expect(textOf(created)).toContain('Created full HWB project');
      expect(readFileSync(join(createdDir, 'hwb.yaml'), 'utf8')).toContain('schematic: skidl');
      expect(readFileSync(join(createdDir, 'hwb.yaml'), 'utf8')).toContain('pcb: kicad');
      expect(readFileSync(join(createdDir, 'hwb.yaml'), 'utf8')).toContain('git_policy: track');
      expect(readFileSync(join(createdDir, 'decisions/log.jsonl'), 'utf8')).toBe('');
      const createdEvents = readFileSync(join(createdDir, 'events/tool.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(createdEvents).toHaveLength(1);
      expect(createdEvents[0]).toMatchObject({ tool: 'hwb_project_new', by: 'tool', exit: 0 });
      expect((createdEvents[0]!.outputs as { sha256: string }).sha256).toBe(
        sha256Artifact(join(createdDir, 'hwb.yaml')),
      );
      const firstBom = await callJson('hwb_bom_new_revision', {
        projectDir: createdDir,
        reason: 'mcp initial BOM',
        revision: '2026-12-18-a',
      });
      expect(firstBom.from).toBeNull();
      expect(firstBom.revision).toBe('2026-12-18-a');
    } finally {
      await client.close();
      await transport.close();
      rmSync(join(project, '..'), { recursive: true, force: true });
    }
  }, 30_000);
});
