import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject, validateProject } from '../src/harness/project';
import { findProject, type ProjectSummary } from '../src/harness/project-registry';
import {
  WorkspaceDataError,
  addDocComment,
  appendDecision,
  appendWorkspaceBenchEvent,
  editSpecDoc,
  readBenchWorkspace,
  readDocLocks,
  readWorkspaceContent,
  readSpecWorkspace,
  readWorkspaceOverview,
  scaffoldWorkspaceProject,
  setDocLock,
} from '../src/harness/workspace-data';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

const tempProject = (name: string): string => track(makeTempProject({ name }));

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const summaryFor = (projectDir: string): ProjectSummary => {
  const root = join(projectDir, '..');
  const id = projectDir.split('/').filter(Boolean).at(-1)!;
  const summary = findProject([root], id, null);
  if (!summary) throw new Error(`summary not found for ${id}`);
  return summary;
};

const jsonlErrors = (projectDir: string): string[] =>
  validateProject(projectDir)
    .findings.filter((f) => f.code.startsWith('JSONL'))
    .map((f) => `${f.code}@${f.ref}: ${f.message}`);

const writeJsonl = (file: string, rows: Array<Record<string, unknown>>): void => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`, 'utf8');
};

describe('workspace overview aggregation', () => {
  it('aggregates stages, BOM/EDA/PCB summaries, history, artifacts, locks and needs-you from real files', () => {
    const project = tempProject('ws-overview');
    writeFileSync(join(project, 'spec/goals.md'), '# Goals\n\nShip a pedal.\n', 'utf8');
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(join(project, 'circuits/prototype-v1.yaml'), 'name: Proto v1\nparts: {}\nnets: {}\n');
    writeFileSync(
      join(project, 'bom/versions/2026-12-19-a.yaml'),
      [
        'revision: 2026-12-19-a',
        'reason: "initial BOM"',
        'items:',
        '  - { ref: R1, mpn: "10k", qty: 1, description: "resistor", footprint: axial, note: "1%" }',
        '  - { ref: U1, mpn: TL072CP, qty: 2, description: "dual op-amp" }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/current.yaml'),
      'revision: 2026-12-19-a\nreason: "initial BOM"\nsince: "2026-12-19T00:00:00Z"\n',
      'utf8',
    );
    mkdirSync(join(project, 'bom/exports'), { recursive: true });
    writeFileSync(join(project, 'bom/exports/digikey-2026-12-19-a.csv'), 'ref,mpn\nR1,10k\n', 'utf8');
    mkdirSync(join(project, 'orders/2026-12-19-digikey'), { recursive: true });
    writeFileSync(join(project, 'orders/2026-12-19-digikey/index.yaml'), 'order_id: 1\n');
    mkdirSync(join(project, 'reports/schematic'), { recursive: true });
    writeFileSync(join(project, 'reports/schematic/netlist.json'), '{"nets":{}}\n', 'utf8');
    writeFileSync(
      join(project, 'eda/manifest.yaml'),
      [
        'adapter: easyeda-mcp',
        'project_dir: eda/ws-overview',
        'exports:',
        '  - { kind: schematic-netlist, path: reports/schematic/netlist.json }',
        '  - { kind: gerber, path: pcb/versions/2026-12-19-pcb/board.zip }',
        'schematic:',
        '  status: verified',
        'pcb:',
        '  revision: 2026-12-19-pcb',
        '  status: routed-drc-clean',
        '  exports:',
        '    gerber: pcb/versions/2026-12-19-pcb/board.zip',
        '',
      ].join('\n'),
    );
    mkdirSync(join(project, 'pcb/versions/2026-12-19-pcb'), { recursive: true });
    writeFileSync(join(project, 'pcb/versions/2026-12-19-pcb/board.zip'), 'zip');
    writeJsonl(join(project, 'decisions/log.jsonl'), [
      { ts: '2026-12-19T00:10:00Z', kind: 'decision', scene: 1, by: 'human', topic: 'architecture', decision: 'PT2399' },
      { ts: '2026-12-19T00:20:00Z', kind: 'decision', scene: 6, by: 'agent', topic: 'pcb.layer', decision: '2 layers' },
    ]);
    writeJsonl(join(project, 'events/session.jsonl'), [
      { ts: '2026-12-19T00:05:00Z', kind: 'open_question', body: 'Pick enclosure?', needs_you: true },
      { ts: '2026-12-19T00:06:00Z', kind: 'doc.edit', scene: 1, by: 'human', body: 'Edited spec/goals.md', path: 'spec/goals.md' },
    ]);
    writeJsonl(join(project, 'events/tool.jsonl'), [
      { ts: '2026-12-19T00:07:00Z', kind: 'tool.run', scene: 3, by: 'agent', tool: 'netlist_lvs', note: 'LVS OK', exit: 0 },
    ]);
    writeJsonl(join(project, 'events/bench.jsonl'), [
      { ts: '2026-12-19T00:08:00Z', kind: 'bench.step', scene: 5, by: 'human', step: 1, result: 'pass', note: 'ok' },
    ]);
    writeFileSync(
      join(project, 'doc-locks.json'),
      JSON.stringify({
        version: 1,
        locks: { 'spec/goals.md': { locked: true, by: 'human', at: '2026-12-19T00:09:00Z', note: 'approved' } },
      }),
    );
    writeFileSync(
      join(project, 'events/comments.jsonl'),
      `${JSON.stringify({ id: 'c1', ts: '2026-12-19T00:11:00Z', by: 'agent', doc: 'spec/goals.md', body: 'add detail' })}\n`,
    );

    const overview = readWorkspaceOverview(summaryFor(project), null, { now: '2026-12-19T12:00:00Z' });
    expect(overview.projectId).toBe('ws-overview');
    expect(overview.variantId).toBe('prototype-v1');
    expect(overview.generatedAt).toBe('2026-12-19T12:00:00Z');
    expect(overview.stages.map((s) => s.id)).toEqual([
      'kickoff',
      'spec',
      'bom',
      'eda',
      'bredbord',
      'pcb',
      'release',
    ]);
    const byId = Object.fromEntries(overview.stages.map((s) => [s.id, s]));
    expect(byId.kickoff!.state).toBe('done');
    // open question pending -> spec needs attention
    expect(byId.spec!.state).toBe('needs');
    expect(byId.bom!.state).toBe('done');
    expect(byId.bom!.latest).toContain('2026-12-19-a');
    expect(byId.eda!.state).toBe('done');
    expect(byId.eda!.latest).toBe('verified');
    expect(byId.bredbord!.state).toBe('done');
    expect(byId.pcb!.state).toBe('done');
    expect(byId.release!.state).toBe('needs');
    for (const stage of overview.stages) {
      expect(stage.href).toMatch(/^\/workspace\/\?/);
      expect(stage.href).toContain('project=ws-overview');
    }

    expect(overview.bom).not.toBeNull();
    expect(overview.bom!.revision).toBe('2026-12-19-a');
    expect(overview.bom!.reason).toBe('initial BOM');
    expect(overview.bom!.currentFile).toBe('bom/versions/2026-12-19-a.yaml');
    expect(overview.bom!.items).toEqual([
      {
        ref: 'R1',
        mpn: '10k',
        description: 'resistor',
        qty: 1,
        footprint: 'axial',
        note: '1%',
        searchUrl: 'https://www.digikey.com/en/products/result?keywords=10k',
      },
      {
        ref: 'U1',
        mpn: 'TL072CP',
        description: 'dual op-amp',
        qty: 2,
        searchUrl: 'https://www.digikey.com/en/products/result?keywords=TL072CP',
      },
    ]);
    expect(overview.bom!.versions).toEqual(['2026-12-19-a']);
    expect(overview.bom!.exports).toEqual(['bom/exports/digikey-2026-12-19-a.csv']);
    expect(overview.bom!.orders).toEqual(['orders/2026-12-19-digikey']);

    expect(overview.schematic).not.toBeNull();
    expect(overview.schematic!.adapter).toBe('easyeda-mcp');
    expect(overview.schematic!.projectPath).toBe('eda/ws-overview');
    expect(overview.schematic!.status).toBe('verified');
    expect(overview.schematic!.artifacts).toEqual(['reports/schematic/netlist.json']);
    expect(overview.schematic!.easyedaUrl).toBeNull();

    expect(overview.pcb).not.toBeNull();
    expect(overview.pcb!.revision).toBe('2026-12-19-pcb');
    expect(overview.pcb!.status).toBe('routed-drc-clean');
    expect(overview.pcb!.artifacts).toEqual(['pcb/versions/2026-12-19-pcb/board.zip']);
    expect(overview.pcb!.exports.gerber).toBe('pcb/versions/2026-12-19-pcb/board.zip');

    expect(overview.docLocks['spec/goals.md']).toEqual({
      locked: true,
      by: 'human',
      at: '2026-12-19T00:09:00Z',
      note: 'approved',
    });
    expect(overview.needsYou.some((item) => item.kind === 'open_question')).toBe(true);

    const sources = new Set(overview.history.map((event) => event.source));
    expect(sources.has('decisions')).toBe(true);
    expect(sources.has('events')).toBe(true);
    expect(sources.has('bench')).toBe(true);
    expect(sources.has('docs')).toBe(true);
    expect(overview.history.some((event) => event.kind === 'doc.edit' && event.source === 'docs')).toBe(true);
    expect(overview.history.some((event) => event.kind === 'doc.lock' && event.source === 'docs')).toBe(true);
    expect(overview.history[0]!.ts >= overview.history.at(-1)!.ts).toBe(true);
    expect(overview.recent).toHaveLength(Math.min(8, overview.history.length));

    const goals = overview.artifacts.find((a) => a.path === 'spec/goals.md');
    expect(goals).toMatchObject({
      group: 'spec',
      kind: 'markdown',
      stage: 'spec',
      editable: false,
      url: '/api/workspace/projects/ws-overview/content?path=spec%2Fgoals.md',
    });
    expect(goals!.updatedAt).not.toBeNull();
    expect(overview.artifacts.some((a) => a.path === 'doc-locks.json' && a.group === 'docs')).toBe(true);
    expect(overview.artifacts.some((a) => a.path === 'events/comments.jsonl' && a.stage === 'spec')).toBe(true);
    expect(overview.artifacts.some((a) => a.path === 'pcb/versions/2026-12-19-pcb/board.zip' && a.stage === 'pcb')).toBe(true);
  });

  it('enriches BOM items with thumbnails, datasheet links, source links and search links', () => {
    const project = tempProject('ws-bom-assets');
    writeFileSync(
      join(project, 'bom/versions/2026-12-19-a.yaml'),
      [
        'revision: 2026-12-19-a',
        'reason: "assets"',
        'items:',
        '  - { ref: A1, mpn: SC0917, qty: 1, description: "Pico H" }',
        '  - { ref: R1, mpn: "CFR-25JR-52-10K", qty: 1, description: "resistor" }',
        '  - { ref: U9, mpn: B0505S-1WR3, qty: 1, description: "isolated DC-DC" }',
        '  - { ref: X1, mpn: XYZ999, qty: 1, description: "unmapped part" }',
        '',
      ].join('\n'),
    );
    writeFileSync(join(project, 'bom/current.yaml'), 'revision: 2026-12-19-a\n', 'utf8');
    mkdirSync(join(project, 'datasheets'), { recursive: true });
    writeFileSync(join(project, 'datasheets/B0505S-1WR3.pdf'), '%PDF-1.4\n', 'utf8');
    mkdirSync(join(project, 'assets/bom'), { recursive: true });
    writeFileSync(join(project, 'assets/bom/pico.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(
      join(project, 'assets/bom/manifest.yaml'),
      [
        'entries:',
        '  - refs: [A1]',
        '    image: assets/bom/pico.png',
        '    image_alt: Pico H photo',
        '    datasheet: https://example.com/pico.pdf',
        '    datasheet_label: Pico datasheet',
        '    url: https://example.com/pico',
        '    label: Product page',
        '  - prefixes: [R]',
        '    image: assets/bom/pico.png',
        '',
      ].join('\n'),
    );
    const overview = readWorkspaceOverview(summaryFor(project));
    const byRef = Object.fromEntries(overview.bom!.items.map((item) => [item.ref, item]));
    expect(byRef.A1).toMatchObject({
      imageUrl: '/api/workspace/projects/ws-bom-assets/content?path=assets%2Fbom%2Fpico.png',
      imageAlt: 'Pico H photo',
      datasheetUrl: 'https://example.com/pico.pdf',
      datasheetLabel: 'Pico datasheet',
      sourceUrl: 'https://example.com/pico',
      sourceLabel: 'Product page',
      searchUrl: 'https://www.digikey.com/en/products/result?keywords=SC0917',
    });
    expect(byRef.R1!.imageUrl).toContain('assets%2Fbom%2Fpico.png');
    expect(byRef.U9!.datasheetUrl).toContain('datasheets%2FB0505S-1WR3.pdf');
    expect(byRef.U9!.datasheetLabel).toBe('B0505S-1WR3');
    expect(byRef.X1).toMatchObject({
      searchUrl: 'https://www.digikey.com/en/products/result?keywords=XYZ999',
    });
    expect(byRef.X1!.imageUrl).toBeUndefined();
    expect(byRef.X1!.datasheetUrl).toBeUndefined();
    const asset = readWorkspaceContent(project, 'assets/bom/pico.png');
    expect(asset.contentType).toBe('image/png');
    expect(asset.data.length).toBe(4);
  });

  it('handles a fresh template project gracefully (empty summaries, seven stages)', () => {
    const project = tempProject('ws-fresh');
    const overview = readWorkspaceOverview(summaryFor(project));
    expect(overview.stages).toHaveLength(7);
    // The template ships eda/manifest.yaml, so a manifest summary exists even with no exports.
    expect(overview.schematic).not.toBeNull();
    expect(overview.schematic!.status).toBeNull();
    expect(overview.schematic!.artifacts).toEqual([]);
    expect(overview.pcb).toBeNull();
    expect(overview.docLocks).toEqual({});
    expect(overview.bom!.revision).toBeNull();
    expect(overview.bom!.items).toEqual([]);
    expect(Array.isArray(overview.history)).toBe(true);
    expect(overview.artifacts.some((a) => a.path === 'spec/benchmark.md')).toBe(true);
  });
});

describe('spec workspace', () => {
  it('reads spec docs, decisions, comments, locks and open questions', () => {
    const project = tempProject('ws-spec');
    writeFileSync(join(project, 'spec/goals.md'), '# Goals\n\nLine one.\n', 'utf8');
    mkdirSync(join(project, 'spec/notes'), { recursive: true });
    writeFileSync(join(project, 'spec/notes/clk.md'), '## Not H1\nbody\n', 'utf8');
    writeJsonl(join(project, 'decisions/log.jsonl'), [
      { ts: '2026-12-19T00:00:00Z', kind: 'decision', topic: 't', decision: 'd' },
    ]);
    writeJsonl(join(project, 'events/comments.jsonl'), [
      {
        id: 'c1',
        ts: '2026-12-19T00:10:00Z',
        by: 'agent',
        doc: 'spec/goals.md',
        quote: 'Line one.',
        body: 'Clarify this',
        parent: 'c0',
      },
    ]);
    writeJsonl(join(project, 'events/session.jsonl'), [
      { ts: '2026-12-19T00:02:00Z', kind: 'open_question', body: 'Open?', needs_you: true },
      { ts: '2026-12-19T00:03:00Z', kind: 'doc.edit', scene: 1, by: 'human', body: 'Edited spec/goals.md', path: 'spec/goals.md' },
    ]);
    writeFileSync(
      join(project, 'doc-locks.json'),
      JSON.stringify({
        version: 1,
        locks: {
          'spec/goals.md': { locked: true, by: 'human', at: '2026-12-19T00:05:00Z', note: 'frozen' },
          'spec/notes/clk.md': { locked: false, by: 'human', at: '2026-12-19T00:06:00Z' },
        },
      }),
    );

    const view = readSpecWorkspace(summaryFor(project));
    expect(view.docs.map((d) => d.path)).toEqual(['spec/benchmark.md', 'spec/goals.md', 'spec/notes/clk.md']);
    const goals = view.docs.find((d) => d.path === 'spec/goals.md')!;
    expect(goals.title).toBe('Goals');
    expect(goals.content).toContain('Line one.');
    expect(goals.locked).toBe(true);
    expect(goals.edited).toBe(true);
    expect(goals.lock?.note).toBe('frozen');
    expect(goals.updatedAt).not.toBeNull();
    const clk = view.docs.find((d) => d.path === 'spec/notes/clk.md')!;
    expect(clk.title).toBe('clk');
    expect(clk.locked).toBe(false);
    expect(clk.edited).toBe(true);
    expect(view.decisions).toHaveLength(1);
    expect(view.comments).toEqual([
      {
        id: 'c1',
        ts: '2026-12-19T00:10:00Z',
        by: 'agent',
        doc: 'spec/goals.md',
        quote: 'Line one.',
        body: 'Clarify this',
        parent: 'c0',
      },
    ]);
    expect(view.openQuestions).toHaveLength(1);
    expect(view.docLocks['spec/goals.md']?.locked).toBe(true);
  });
});

describe('bench workspace', () => {
  it('parses YAML scenarios, merges scenario events, and surfaces malformed scenario errors', () => {
    const project = tempProject('ws-bench');
    mkdirSync(join(project, 'reports/debug-scenarios'), { recursive: true });
    writeFileSync(
      join(project, 'reports/debug-scenarios/j2-right-output.yaml'),
      `id: j2-right-output
title: Right output missing
created_by: agent
selection: [J2, U4]
steps:
  - step: 2
    title: Check J2 tip
    probes:
      red: { ref: J2, pin: tip }
      black: { ref: GND }
  - step: check-net
    title: Check net
    probes:
      red: { net: AUDIO_R }
`,
    );
    writeFileSync(join(project, 'reports/debug-scenarios/bad.yaml'), 'id: bad\nsteps:\n  - step: 1\n');
    writeFileSync(
      join(project, 'reports/bench-checklist-2026-12-19.md'),
      '1. **Legacy** — should be ignored when YAML scenarios exist\n',
    );
    writeJsonl(join(project, 'events/bench.jsonl'), [
      { ts: '2026-12-19T00:00:00Z', kind: 'bench.step', step: 2, result: 'fail', scenario: 'j2-right-output' },
      { ts: '2026-12-19T00:01:00Z', kind: 'bench.step', step: 2, result: 'pass', scenario: 'j2-right-output', note: 'fixed' },
      { ts: '2026-12-19T00:02:00Z', kind: 'bench.step', step: 'check-net', result: 'skip', scenario: 'j2-right-output' },
    ]);

    const view = readBenchWorkspace(summaryFor(project));
    const valid = view.scenarios.find((s) => s.id === 'j2-right-output');
    expect(valid).toBeDefined();
    expect(valid!.steps).toHaveLength(2);
    expect(valid!.steps[0]!.status).toBe('pass');
    expect(valid!.steps[0]!.lastEvent?.note).toBe('fixed');
    expect(valid!.steps[1]!.status).toBe('skip');
    expect(view.defaultScenarioId).toBe('j2-right-output');
    expect(view.events).toHaveLength(3);
    expect(view.scenarios.some((s) => s.id === 'legacy-bench')).toBe(false);

    const bad = view.scenarios.find((s) => s.id === 'bad');
    expect(bad).toBeDefined();
    expect(bad!.steps).toEqual([]);
    expect(bad!.errors?.length).toBeGreaterThan(0);
    expect(bad!.sourcePath).toBe('reports/debug-scenarios/bad.yaml');
  });

  it('falls back to legacy bench-checklist markdown as one legacy-bench scenario', () => {
    const project = tempProject('ws-bench-legacy');
    writeFileSync(
      join(project, 'reports/bench-checklist-2026-12-19.md'),
      `---
selection: [J2, U4, AUDIO_R]
---

# Bench checklist — right channel dead

1. **DC bias at U4 pin 3** — expect ~4.5 V.
2. **Continuity J2 tip** — expect < 1 Ω.
`,
      'utf8',
    );
    writeJsonl(join(project, 'events/bench.jsonl'), [
      { ts: '2026-12-19T00:00:00Z', kind: 'bench.step', step: 1, result: 'pass', note: '4.5 V' },
      { ts: '2026-12-19T00:01:00Z', kind: 'bench.step', step: 2, result: 'fail' },
    ]);
    const view = readBenchWorkspace(summaryFor(project));
    expect(view.scenarios).toHaveLength(1);
    const legacy = view.scenarios[0]!;
    expect(legacy.id).toBe('legacy-bench');
    expect(legacy.legacy).toBe(true);
    expect(legacy.sourcePath).toBe('reports/bench-checklist-2026-12-19.md');
    expect(legacy.title).toContain('Bench checklist');
    expect(legacy.selection).toEqual(['J2', 'U4', 'AUDIO_R']);
    expect(legacy.steps.map((s) => s.step)).toEqual([1, 2]);
    expect(legacy.steps[0]!.status).toBe('pass');
    expect(legacy.steps[1]!.status).toBe('fail');
    expect(view.defaultScenarioId).toBe('legacy-bench');
  });
});

describe('safe write helpers', () => {
  const frozenProject = (name: string): string => {
    const project = tempProject(name);
    writeFileSync(join(project, 'spec/goals.md'), '# Goals\noriginal\n', 'utf8');
    return project;
  };

  it('edits spec markdown, appends a validate-compatible doc.edit event, and rejects frozen docs', () => {
    const project = frozenProject('ws-edit');
    const doc = editSpecDoc(
      project,
      { path: 'spec/goals.md', content: '# Goals\n\nupdated\n', summary: 'tighten goals' },
      { now: '2026-12-19T03:00:00Z' },
    );
    expect(doc.path).toBe('spec/goals.md');
    expect(doc.title).toBe('Goals');
    expect(doc.edited).toBe(true);
    expect(doc.locked).toBe(false);
    expect(readFileSync(join(project, 'spec/goals.md'), 'utf8')).toContain('updated');
    const session = readFileSync(join(project, 'events/session.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const editEvent = session.at(-1)!;
    expect(editEvent).toMatchObject({
      ts: '2026-12-19T03:00:00Z',
      kind: 'doc.edit',
      scene: 1,
      by: 'human',
      body: 'tighten goals',
      path: 'spec/goals.md',
      summary: 'tighten goals',
    });
    expect(jsonlErrors(project)).toEqual([]);

    // Nested spec docs can be created too.
    const nested = editSpecDoc(project, { path: 'spec/notes/new.md', content: '# Note\n' });
    expect(nested.path).toBe('spec/notes/new.md');
    expect(existsSync(join(project, 'spec/notes/new.md'))).toBe(true);

    const locked = setDocLock(
      project,
      'spec/goals.md',
      { locked: true, note: 'freeze until review' },
      { now: '2026-12-19T03:05:00Z' },
    );
    expect(locked.lock).toEqual({
      locked: true,
      by: 'human',
      at: '2026-12-19T03:05:00Z',
      note: 'freeze until review',
    });
    let thrown: unknown;
    try {
      editSpecDoc(project, { path: 'spec/goals.md', content: 'should not write' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(WorkspaceDataError);
    expect((thrown as WorkspaceDataError).status).toBe(409);
    expect((thrown as WorkspaceDataError).code).toBe('DOC_FROZEN');
    expect(readFileSync(join(project, 'spec/goals.md'), 'utf8')).toContain('updated');
    expect(readFileSync(join(project, 'spec/goals.md'), 'utf8')).not.toContain('should not write');
  });

  it('rejects spec path escapes and writes outside spec/', () => {
    const project = frozenProject('ws-paths');
    for (const badPath of [
      '../escape.md',
      'spec/../escape.md',
      'spec/../../escape.md',
      '/etc/passwd',
      'other/doc.md',
      'spec/file.txt',
      'spec/..',
    ]) {
      expect(() => editSpecDoc(project, { path: badPath, content: 'x' })).toThrow(WorkspaceDataError);
    }
    expect(existsSync(join(project, '..', 'escape.md'))).toBe(false);
    expect(existsSync(join(project, 'escape.md'))).toBe(false);
    expect(existsSync(join(project, 'spec/file.txt'))).toBe(false);
  });

  it('appends comments only for existing project docs and rejects missing/traversal paths', () => {
    const project = frozenProject('ws-comment');
    const comment = addDocComment(
      project,
      { doc: 'spec/goals.md', body: '  needs a value  ', quote: 'original', parent: 'c0' },
      { id: 'fixed-id', now: '2026-12-19T04:00:00Z' },
    );
    expect(comment).toEqual({
      id: 'fixed-id',
      ts: '2026-12-19T04:00:00Z',
      by: 'human',
      doc: 'spec/goals.md',
      quote: 'original',
      body: 'needs a value',
      parent: 'c0',
    });
    const line = JSON.parse(readFileSync(join(project, 'events/comments.jsonl'), 'utf8').trim());
    expect(line).toEqual(comment);
    expect(readSpecWorkspace(summaryFor(project)).comments).toEqual([comment]);

    expect(() => addDocComment(project, { doc: 'spec/missing.md', body: 'x' })).toThrow(WorkspaceDataError);
    expect(() => addDocComment(project, { doc: '../hwb.yaml', body: 'x' })).toThrow(WorkspaceDataError);
    expect(() => addDocComment(project, { doc: 'spec/goals.md', body: '   ' })).toThrow(WorkspaceDataError);
  });

  it('writes doc-locks.json atomically, keeps lock entries on unlock, and rejects non-docs', () => {
    const project = frozenProject('ws-doclocks');
    const { lock, docLocks } = setDocLock(
      project,
      'spec/goals.md',
      { locked: true, note: 'approved' },
      { now: '2026-12-19T05:00:00Z' },
    );
    expect(lock).toEqual({ locked: true, by: 'human', at: '2026-12-19T05:00:00Z', note: 'approved' });
    expect(docLocks['spec/goals.md']?.locked).toBe(true);
    const onDisk = JSON.parse(readFileSync(join(project, 'doc-locks.json'), 'utf8')) as {
      version: number;
      locks: Record<string, unknown>;
    };
    expect(onDisk.version).toBe(1);
    expect(onDisk.locks['spec/goals.md']).toEqual(lock);
    expect(readDocLocks(project)).toEqual(docLocks);

    const unlocked = setDocLock(
      project,
      'spec/goals.md',
      { locked: false },
      { now: '2026-12-19T05:05:00Z' },
    );
    expect(unlocked.lock.locked).toBe(false);
    expect(unlocked.docLocks['spec/goals.md']?.locked).toBe(false);

    expect(() => setDocLock(project, 'spec/missing.md', { locked: true })).toThrow(WorkspaceDataError);
    expect(() => setDocLock(project, '../hwb.yaml', { locked: true })).toThrow(WorkspaceDataError);
    expect(() => setDocLock(project, 'unknown/doc.md', { locked: true })).toThrow(WorkspaceDataError);
  });

  it('appends decisions valid for the existing JSONL schema and refuses empty topics', () => {
    const project = frozenProject('ws-decisions');
    const decision = appendDecision(
      project,
      {
        topic: 'pcb.layer',
        decision: 'Use 2 layers',
        rejected: ['4 layers'],
        refs: ['spec/goals.md'],
        scene: 6,
        supersedes: 'pcb.layer@v1',
        note: 'cost',
      },
      { now: '2026-12-19T06:00:00Z' },
    );
    expect(decision).toMatchObject({
      ts: '2026-12-19T06:00:00Z',
      kind: 'decision',
      scene: 6,
      by: 'human',
      topic: 'pcb.layer',
      decision: 'Use 2 layers',
      rejected: ['4 layers'],
      refs: ['spec/goals.md'],
      supersedes: 'pcb.layer@v1',
      note: 'cost',
    });
    const lines = readFileSync(join(project, 'decisions/log.jsonl'), 'utf8').trim().split('\n');
    expect(lines.at(-1)).toBe(JSON.stringify(decision));
    expect(JSON.parse(lines.at(-1)!)).toEqual(decision);
    expect(jsonlErrors(project)).toEqual([]);
    // Default scene is 1 (kickoff/spec) and is still valid.
    const defaulted = appendDecision(project, { topic: 'spec.one', decision: 'yes' });
    expect(defaulted.scene).toBe(1);
    expect(() => appendDecision(project, { topic: '  ', decision: 'x' })).toThrow(WorkspaceDataError);
    expect(() =>
      appendDecision(project, { topic: 'x', decision: 'y', scene: 9 }),
    ).toThrow(WorkspaceDataError);
    expect(() =>
      appendDecision(project, { topic: 'x', decision: 'y', rejected: [1 as unknown as string] }),
    ).toThrow(WorkspaceDataError);
  });

  it('appends scenario/probes bench events compatible with validation and workspace merge', () => {
    const project = frozenProject('ws-bench-write');
    mkdirSync(join(project, 'reports/debug-scenarios'), { recursive: true });
    writeFileSync(
      join(project, 'reports/debug-scenarios/j2.yaml'),
      `id: j2
title: J2 continuity
created_by: agent
steps:
  - step: check-net
    title: Check net
    probes:
      red: { net: AUDIO_R }
`,
    );
    const event = appendWorkspaceBenchEvent(
      project,
      {
        scenario: 'j2',
        step: 'check-net',
        result: 'pass',
        measurement: { ohms: 0.2 },
        probes: { red: { net: 'AUDIO_R' }, black: { ref: 'GND' } },
        selection: ['J2', 'AUDIO_R'],
        note: 'continuity restored',
      },
      { now: '2026-12-19T07:00:00Z' },
    );
    expect(event).toMatchObject({
      ts: '2026-12-19T07:00:00Z',
      kind: 'bench.step',
      scene: 5,
      by: 'human',
      scenario: 'j2',
      step: 'check-net',
      result: 'pass',
      measurement: { ohms: 0.2 },
      probes: { red: { net: 'AUDIO_R' }, black: { ref: 'GND' } },
      selection: ['J2', 'AUDIO_R'],
      note: 'continuity restored',
    });
    expect(jsonlErrors(project)).toEqual([]);
    const bench = readBenchWorkspace(summaryFor(project));
    expect(bench.scenarios[0]!.steps[0]!.status).toBe('pass');
    expect(bench.scenarios[0]!.steps[0]!.lastEvent?.probes).toEqual(event.probes);

    // Numeric step + no optional fields stays compatible with bench-checklist parsers.
    const numeric = appendWorkspaceBenchEvent(project, { step: 2, result: 'fail' });
    expect(numeric.step).toBe(2);
    expect(jsonlErrors(project)).toEqual([]);

    expect(() =>
      appendWorkspaceBenchEvent(project, { step: 'x', result: 'maybe' as unknown as 'pass' }),
    ).toThrow(WorkspaceDataError);
    expect(() =>
      appendWorkspaceBenchEvent(project, { step: '', result: 'pass' }),
    ).toThrow(WorkspaceDataError);
    expect(() =>
      appendWorkspaceBenchEvent(project, { step: 1, result: 'pass', selection: [1 as unknown as string] }),
    ).toThrow(WorkspaceDataError);
  });

  it('scaffolds only inside configured roots, into empty/nonexistent dirs, with kebab-case names', () => {
    const root = mkdtempSync(join(tmpdir(), 'hwb-ws-scaffold-'));
    temps.push(root);
    const outside = join(root, '..', `escape-${Date.now()}`);

    const created = scaffoldWorkspaceProject(
      { dir: join(root, 'my-pedal') },
      { roots: [root], repoRoot: '/tmp/visualizer-repo' },
    );
    expect(created).toEqual({ id: 'my-pedal', dir: join(root, 'my-pedal'), name: 'my-pedal' });
    expect(existsSync(join(created.dir, 'hwb.yaml'))).toBe(true);
    expect(readFileSync(join(created.dir, 'hwb.yaml'), 'utf8')).toContain('/tmp/visualizer-repo');

    // Relative paths resolve under the first configured root.
    const relative = scaffoldWorkspaceProject({ dir: 'relative-pedal', name: 'relative-pedal' }, { roots: [root] });
    expect(relative.dir).toBe(join(root, 'relative-pedal'));

    // Existing empty directory is allowed.
    const emptyDir = join(root, 'empty-pedal');
    mkdirSync(emptyDir);
    const fromEmpty = scaffoldWorkspaceProject({ dir: emptyDir }, { roots: [root] });
    expect(fromEmpty.name).toBe('empty-pedal');
    expect(existsSync(join(emptyDir, 'hwb.yaml'))).toBe(true);

    const expectCode = (fn: () => unknown, code: string, status?: number): void => {
      let thrown: unknown;
      try {
        fn();
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(WorkspaceDataError);
      expect((thrown as WorkspaceDataError).code).toBe(code);
      if (status !== undefined) expect((thrown as WorkspaceDataError).status).toBe(status);
    };

    expectCode(
      () => scaffoldWorkspaceProject({ dir: outside }, { roots: [root] }),
      'OUTSIDE_ROOTS',
      400,
    );
    expect(existsSync(outside)).toBe(false);
    expectCode(
      () => scaffoldWorkspaceProject({ dir: '../escape-proj' }, { roots: [root] }),
      'OUTSIDE_ROOTS',
      400,
    );
    expectCode(() => scaffoldWorkspaceProject({ dir: join(root, 'my-pedal') }, { roots: [root] }), 'TARGET_NOT_EMPTY', 409);
    expectCode(
      () => scaffoldWorkspaceProject({ dir: join(root, 'Bad Name') }, { roots: [root] }),
      'INVALID_NAME',
      400,
    );
    expectCode(() => scaffoldWorkspaceProject({ dir: '   ' }, { roots: [root] }), 'INVALID_DIR', 400);
  });
});


describe('legacy bench scenario inference', () => {
  it('infers refs and probe targets from the legacy markdown checklist', () => {
    const project = tempProject('ws-legacy');
    writeFileSync(
      join(project, 'reports/bench-checklist-2026-12-19.md'),
      [
        '---',
        'selection: [J2, U4, AUDIO_R, GND]',
        '---',
        '# Bench checklist — right channel dead',
        '',
        '## Steps',
        '1. **DC bias at U4 pin 3** — expect ~4.5 V.',
        '2. **Continuity J2 tip to U4 input** — expect < 1 ohm.',
        '3. **Continuity J2 sleeve to GND** — expect < 1 ohm.',
        '4. **Audio check on right output** — listen.',
        '',
      ].join('\n'),
    );
    const view = readBenchWorkspace(summaryFor(project));
    expect(view.scenarios).toHaveLength(1);
    const scenario = view.scenarios[0]!;
    expect(scenario.id).toBe('legacy-bench');
    expect(scenario.legacy).toBe(true);
    expect(scenario.steps[0]!.refs).toContain('U4');
    expect(scenario.steps[0]!.probes).toEqual({ red: { ref: 'U4', pin: 3 }, black: { ref: 'GND' } });
    expect(scenario.steps[1]!.probes).toEqual({ red: { ref: 'J2', pin: 'tip' }, black: { ref: 'GND' } });
    expect(scenario.steps[2]!.probes).toEqual({ red: { ref: 'J2', pin: 'sleeve' }, black: { ref: 'GND' } });
    expect(scenario.selection).toContain('J2');
  });

  it('reads workspace artifact content safely, including pcb and root files, and blocks escapes', () => {
    const project = tempProject('ws-content');
    mkdirSync(join(project, 'pcb/versions/v1'), { recursive: true });
    writeFileSync(join(project, 'pcb/versions/v1/report.json'), '{"ok":true}\n');
    writeFileSync(join(project, 'doc-locks.json'), '{"version":1,"locks":{}}\n');
    const pcb = readWorkspaceContent(project, 'pcb/versions/v1/report.json');
    expect(pcb.contentType).toContain('application/json');
    expect(pcb.data.toString('utf8')).toContain('"ok":true');
    expect(readWorkspaceContent(project, 'doc-locks.json').data.toString('utf8')).toContain('version');
    expect(() => readWorkspaceContent(project, '../../etc/passwd')).toThrow(WorkspaceDataError);
    expect(() => readWorkspaceContent(project, 'README.md')).toThrow(WorkspaceDataError);
  });
});
