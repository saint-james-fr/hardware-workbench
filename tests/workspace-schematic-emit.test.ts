import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject, validateProject } from '../src/harness/project';
import { findProject } from '../src/harness/project-registry';
import type { ProjectSummary } from '../src/shared/project-types';
import { WorkspaceDataError, emitWorkspaceSchematic } from '../src/harness/workspace-data';
import { buildEdaHandoffPrompt } from '../src/workspace/eda-handoff-prompt';

const temps: string[] = [];

function tempProject(name: string): string {
  const dir = makeTempProject({ name });
  temps.push(join(dir, '..'));
  return dir;
}

const summaryFor = (projectDir: string): ProjectSummary => {
  const root = join(projectDir, '..');
  const id = projectDir.split('/').filter(Boolean).at(-1)!;
  const summary = findProject([root], id, null);
  if (!summary) throw new Error(`summary not found for ${id}`);
  return summary;
};

const MINI_NETLIST = `name: Proto v1
meta: { board: bb830 }
parts:
  R1: { type: resistor, value: 1k }
  R2: { type: resistor, value: 2k }
nets:
  A: [R1.1, R2.1]
  B: [R1.2, R2.2]
`;

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('workspace schematic emit', () => {
  it('compiles the variant netlist, saves a PDF under reports/schematic/ and logs a tool event', () => {
    const project = tempProject('ws-schem-emit');
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(join(project, 'circuits/proto.yaml'), MINI_NETLIST, 'utf8');
    const summary = summaryFor(project);

    const result = emitWorkspaceSchematic(summary, { variantId: 'proto' });
    expect(result.variantId).toBe('proto');
    expect(result.source).toBe('circuits/proto.yaml');
    expect(result.artifact).toBe('reports/schematic/proto-schematic.pdf');
    expect(result.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(result.bytes).toBeGreaterThan(100);
    expect(result.sheets).toBeGreaterThan(0);
    expect(result.symbols).toBeGreaterThanOrEqual(2);
    expect(result.nets).toBeGreaterThan(0);
    expect(result.url).toContain('/api/workspace/projects/');
    expect(result.url).toContain('proto-schematic.pdf');

    const pdf = readFileSync(join(project, result.artifact));
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(pdf.byteLength).toBe(result.bytes);

    expect(existsSync(join(project, 'events/tool.jsonl'))).toBe(true);
    const events = readFileSync(join(project, 'events/tool.jsonl'), 'utf8');
    expect(events).toContain('workspace schematic emit');
    const jsonlErrors = validateProject(project)
      .findings.filter((f) => f.code.startsWith('JSONL'))
      .map((f) => `${f.code}@${f.ref}: ${f.message}`);
    expect(jsonlErrors).toEqual([]);
  });

  it('rejects an unknown variant with a structured workspace error', () => {
    const project = tempProject('ws-schem-emit-bad');
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(join(project, 'circuits/proto.yaml'), MINI_NETLIST, 'utf8');
    const summary = summaryFor(project);
    expect(() => emitWorkspaceSchematic(summary, { variantId: 'nope' })).toThrow(WorkspaceDataError);
    expect(() => emitWorkspaceSchematic(summary, { variantId: 'nope' })).toThrow(/No circuit variant/);
  });

  it('rejects a malformed netlist with SCHEMATIC_COMPILE_FAILED', () => {
    const project = tempProject('ws-schem-emit-compile');
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(
      join(project, 'circuits/broken.yaml'),
      'name: broken\nparts:\n  U9: { type: dip, part: NOPE }\nnets: {}\n',
      'utf8',
    );
    const summary = summaryFor(project);
    try {
      emitWorkspaceSchematic(summary, { variantId: 'broken' });
      throw new Error('expected emit to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(WorkspaceDataError);
      expect((error as WorkspaceDataError).code).toBe('SCHEMATIC_COMPILE_FAILED');
    }
  });

  it('builds an EasyEDA handoff prompt with structured sections, skills, and live workspace snapshot', () => {
    const prompt = buildEdaHandoffPrompt({
      projectId: 'demo-pedal',
      name: 'demo-pedal',
      dir: '/tmp/demo-pedal',
      variantId: 'prototype-v1',
      circuitPath: 'circuits/prototype-v1.yaml',
      adapter: 'easyeda-mcp',
      edaProjectDir: 'eda/demo-pedal',
      primaryPath: 'eda/demo-pedal/demo-pedal.eprj3',
      hasProject: true,
      manifestSourceNetlist: 'circuits/old.yaml',
      stale: true,
      bomRevision: '2026-12-18-d',
      edaGitPolicy: 'track',
      locks: [
        { ref: 'U1', mpn: 'TL072CP', effectiveStatus: 'locked' },
        { ref: 'U2', mpn: 'PT2399', effectiveStatus: 'stale', staleReason: 'datasheet hash changed' },
      ],
      needsYou: [{ title: 'Re-lock U2 pinout', detail: 'G2' }],
    });
    expect(prompt).toContain('# EDA Schematic Handoff');
    expect(prompt).toContain('## Read first (skills & project state)');
    expect(prompt).toContain('.agents/skills/hardware-eda-sync/SKILL.md');
    expect(prompt).toContain('.agents/skills/hardware-pin-bridge/SKILL.md');
    expect(prompt).toContain('.agents/skills/hardware-datasheet/SKILL.md');
    expect(prompt).toContain('circuits/prototype-v1.yaml');
    expect(prompt).toContain('circuits/old.yaml');
    expect(prompt).toContain('2026-12-18-d');
    expect(prompt).toContain('U2 (PT2399) [stale: datasheet hash changed]');
    expect(prompt).toContain('/tmp/demo-pedal/eda/demo-pedal/demo-pedal.eprj3');
    expect(prompt).toContain('node scripts/easyeda-cli.mjs');
    expect(prompt).toContain('net-label wiring');
    expect(prompt).toContain('eda/manifest.yaml');
    expect(prompt).toContain('never launch EasyEDA Pro from a sandboxed shell');
  });

  it('builds a KiCad/SKiDL schematic handoff prompt with adapter-specific steps', () => {
    const prompt = buildEdaHandoffPrompt({
      projectId: 'clocker',
      name: 'clocker',
      dir: '/tmp/clocker',
      variantId: 'perfboard',
      circuitPath: 'circuits/perfboard.yaml',
      adapter: 'skidl',
      edaProjectDir: 'eda/clocker',
      bomRevision: '2026-12-18-b',
      locks: [{ ref: 'U1', mpn: 'TLP2355', effectiveStatus: 'locked' }],
    });
    expect(prompt).toContain('skidl-circuit-design');
    expect(prompt).toContain('1 human-locked (U1)');
    expect(prompt).toContain('BOM revision `2026-12-18-b`');
    // Without the variant the command answers for the default one.
    expect(prompt.match(/hwb schematic emit --project \/tmp\/clocker --variant perfboard/g)).toHaveLength(2);
    expect(prompt).not.toContain('easyeda-cli.mjs');
  });
});
