import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject, validateProject } from '../src/harness/project';
import { findProject, readProjectDocs } from '../src/harness/project-registry';
import type { ProjectSummary } from '../src/shared/project-types';
import { defaultWorkspaceSettings } from '../src/shared/workspace-settings';
import {
  WorkspaceDataError,
  addDocComment,
  appendDecision,
  appendWorkspaceBenchEvent,
  attachWorkspaceOrder,
  editSpecDoc,
  exportWorkspaceBom,
  importWorkspaceBom,
  readBenchWorkspace,
  readDocLocks,
  readBomWorkspace,
  readWorkspaceContent,
  readSpecWorkspace,
  readWorkspaceOverview,
  deleteWorkspaceProject,
  readWorkspaceNotes,
  readWorkspaceSettings,
  saveWorkspaceAsset,
  scaffoldWorkspaceProject,
  setDocLock,
  workspaceProjectRoots,
  workspaceSettingsPath,
  writeWorkspaceNotes,
  writeWorkspaceSettings,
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
  it('builds the render gallery from manifest exports, missing/hash-mismatch files and drafts', () => {
    const project = tempProject('ws-renders');
    const hwb = readFileSync(join(project, 'hwb.yaml'), 'utf8');
    writeFileSync(
      join(project, 'hwb.yaml'),
      `${hwb.replace(/\n?$/, '\n')}visualization:\n  adapter: blender\n`,
      'utf8',
    );
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
    mkdirSync(join(project, 'visualization/versions/prototype-v1/viz-1'), { recursive: true });
    mkdirSync(join(project, 'visualization/renders'), { recursive: true });
    writeFileSync(join(project, 'visualization/versions/prototype-v1/viz-1/hero.png'), 'hero-bytes');
    writeFileSync(join(project, 'visualization/versions/prototype-v1/viz-1/exploded.mp4'), 'video-bytes');
    writeFileSync(join(project, 'visualization/versions/prototype-v1/viz-1/detail.png'), 'tampered');
    writeFileSync(join(project, 'visualization/renders/draft.png'), 'draft-bytes');
    writeFileSync(
      join(project, 'visualization/manifest.yaml'),
      [
        'adapter: blender',
        'variants:',
        '  prototype-v1:',
        '    adapter: blender',
        '    revision: viz-1',
        '    exports:',
        `      - { ts: 2026-12-21T15:15:00.000Z, kind: hero, path: visualization/versions/prototype-v1/viz-1/hero.png, sha256: "${sha('hero-bytes')}", revision: viz-1 }`,
        `      - { ts: 2026-12-21T15:16:00.000Z, kind: exploded, path: visualization/versions/prototype-v1/viz-1/exploded.mp4, sha256: "${sha('video-bytes')}", revision: viz-1 }`,
        `      - { ts: 2026-12-21T15:17:00.000Z, kind: top, path: visualization/versions/prototype-v1/viz-1/top.png, sha256: "${'b'.repeat(64)}", revision: viz-1 }`,
        `      - { ts: 2026-12-21T15:18:00.000Z, kind: detail, path: visualization/versions/prototype-v1/viz-1/detail.png, sha256: "${sha('original-bytes')}", revision: viz-1 }`,
        '    renders:',
        '      hero: visualization/versions/prototype-v1/viz-1/hero.png',
        '',
      ].join('\n'),
    );

    const overview = readWorkspaceOverview(summaryFor(project), null, { variantId: 'prototype-v1' });
    const gallery = overview.renders;
    expect(gallery).toBeTruthy();
    expect(gallery).toMatchObject({
      configured: true,
      adapter: 'blender',
      projectDir: 'visualization',
      outputDir: 'visualization/renders',
      manifestPath: 'visualization/manifest.yaml',
      manifestExists: true,
      revision: 'viz-1',
      activeVariant: 'prototype-v1',
    });
    const byPath = Object.fromEntries(gallery!.entries.map((entry) => [entry.path, entry]));
    const hero = byPath['visualization/versions/prototype-v1/viz-1/hero.png'];
    expect(hero).toMatchObject({
      kind: 'hero',
      media: 'image',
      variant: 'prototype-v1',
      revision: 'viz-1',
      status: 'synced',
      unsynced: false,
      url: '/api/workspace/projects/ws-renders/content?path=visualization%2Fversions%2Fprototype-v1%2Fviz-1%2Fhero.png',
    });
    expect(byPath['visualization/versions/prototype-v1/viz-1/exploded.mp4']).toMatchObject({
      media: 'video',
      status: 'synced',
    });
    expect(byPath['visualization/versions/prototype-v1/viz-1/top.png']).toMatchObject({
      status: 'missing',
      url: null,
    });
    expect(byPath['visualization/versions/prototype-v1/viz-1/detail.png']).toMatchObject({
      status: 'hash-mismatch',
    });
    expect(byPath['visualization/renders/draft.png']).toMatchObject({
      status: 'draft',
      unsynced: true,
      variant: null,
      url: '/api/workspace/projects/ws-renders/content?path=visualization%2Frenders%2Fdraft.png',
    });
    expect(
      gallery!.warnings.some((warning) =>
        warning.includes('missing on disk: visualization/versions/prototype-v1/viz-1/top.png'),
      ),
    ).toBe(true);
    expect(
      gallery!.warnings.some((warning) =>
        warning.includes('hash mismatch: visualization/versions/prototype-v1/viz-1/detail.png'),
      ),
    ).toBe(true);
    expect(overview.artifacts.find((a) => a.path === 'visualization/manifest.yaml')).toMatchObject({
      group: 'visualization',
      stage: 'pcb',
      kind: 'yaml',
    });
    expect(
      overview.artifacts.find((a) => a.path === 'visualization/versions/prototype-v1/viz-1/hero.png'),
    ).toMatchObject({
      group: 'visualization',
      kind: 'image',
    });
    const served = readWorkspaceContent(project, 'visualization/versions/prototype-v1/viz-1/hero.png');
    expect(served.contentType).toBe('image/png');
    expect(served.data.toString('utf8')).toBe('hero-bytes');

    const otherVariant = readWorkspaceOverview(summaryFor(project), null, { variantId: 'other-variant' });
    expect(otherVariant.renders?.activeVariant).toBe('other-variant');
    expect(otherVariant.renders?.revision).toBeNull();
    expect(otherVariant.renders?.entries.map((entry) => entry.variant)).toContain('prototype-v1');
  });

  it('aggregates stages, BOM/EDA/PCB summaries, history, artifacts, locks and needs-you from real files', () => {
    const project = tempProject('ws-overview');
    writeFileSync(join(project, 'spec/goals.md'), '# Goals\n\nShip a pedal.\n', 'utf8');
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(join(project, 'circuits/prototype-v1.yaml'), 'name: Proto v1\nparts: {}\nnets: {}\n');
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-a.yaml'),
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
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'revision: 2026-12-19-a\nreason: "initial BOM"\nsince: "2026-12-19T00:00:00Z"\n',
      'utf8',
    );
    mkdirSync(join(project, 'bom/variants/prototype-v1/exports'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/exports/digikey-2026-12-19-a.csv'),
      'ref,mpn\nR1,10k\n',
      'utf8',
    );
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
      {
        ts: '2026-12-19T00:10:00Z',
        kind: 'decision',
        scene: 1,
        by: 'human',
        topic: 'architecture',
        decision: 'PT2399',
      },
      { ts: '2026-12-19T00:20:00Z', kind: 'decision', scene: 6, by: 'agent', topic: 'pcb.layer', decision: '2 layers' },
    ]);
    writeJsonl(join(project, 'events/session.jsonl'), [
      { ts: '2026-12-19T00:05:00Z', kind: 'open_question', body: 'Pick enclosure?', needs_you: true },
      {
        ts: '2026-12-19T00:06:00Z',
        kind: 'doc.edit',
        scene: 1,
        by: 'human',
        body: 'Edited spec/goals.md',
        path: 'spec/goals.md',
      },
    ]);
    writeJsonl(join(project, 'events/tool.jsonl'), [
      {
        ts: '2026-12-19T00:07:00Z',
        kind: 'tool.run',
        scene: 3,
        by: 'agent',
        tool: 'netlist_lvs',
        note: 'LVS OK',
        exit: 0,
      },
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
    expect(overview.stages.map((s) => s.id)).toEqual(['kickoff', 'spec', 'bom', 'eda', 'bredbord', 'pcb', 'release']);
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
      expect(stage.href).toMatch(/^\/app\/\?/);
      expect(stage.href).toContain('project=ws-overview');
    }

    expect(overview.bom).not.toBeNull();
    expect(overview.bom!.revision).toBe('2026-12-19-a');
    expect(overview.bom!.reason).toBe('initial BOM');
    expect(overview.bom!.currentFile).toBe('bom/variants/prototype-v1/versions/2026-12-19-a.yaml');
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
    expect(overview.bom!.exports).toEqual(['bom/variants/prototype-v1/exports/digikey-2026-12-19-a.csv']);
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
    expect(
      overview.artifacts.some((a) => a.path === 'pcb/versions/2026-12-19-pcb/board.zip' && a.stage === 'pcb'),
    ).toBe(true);
  });

  it('exposes variant-scoped PCB source, export rows, DRC and KiCad readiness in the overview', () => {
    const project = tempProject('ws-pcb-variant');
    writeFileSync(
      join(project, 'hwb.yaml'),
      [
        'name: ws-pcb-variant',
        'mode: full',
        'adapters:',
        '  schematic: kicad',
        '  pcb: kicad',
        'eda:',
        '  project_dir: eda/kicad',
        '  git_policy: track',
        'visualizer:',
        '  repo: /x',
        '  circuits_dir: circuits',
        '',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(project, 'eda/manifest.yaml'),
      [
        'project_dir: eda/kicad',
        'git_policy: track',
        'adapter: kicad',
        'exports: []',
        'variants:',
        '  prototype-v1:',
        '    adapter: kicad',
        '    project_dir: eda/kicad',
        '    git_policy: track',
        '    schematic:',
        '      source: eda/kicad/board.kicad_sch',
        '      status: clean',
        '    pcb:',
        '      source: eda/kicad/board.kicad_pcb',
        '      revision: pcb-v1',
        '      bom_revision: 2026-12-19-b',
        '      status: ready',
        '      exports:',
        '        gerber: pcb/versions/pcb-v1/board.zip',
        '        drc-report: pcb/versions/pcb-v1/drc-report.txt',
        '    exports:',
        '      - { ts: 2026-12-20T10:00:00Z, kind: gerber, path: pcb/versions/pcb-v1/board.zip, sha256: aaa111 }',
        '      - { ts: 2026-12-20T10:01:00Z, kind: drc-report, path: pcb/versions/pcb-v1/drc-report.txt, sha256: bbb222 }',
        '',
      ].join('\n'),
      'utf8',
    );
    mkdirSync(join(project, 'eda/kicad'), { recursive: true });
    writeFileSync(join(project, 'eda/kicad/board.kicad_sch'), '(kicad_sch)', 'utf8');
    writeFileSync(join(project, 'eda/kicad/board.kicad_pcb'), '(kicad_pcb)', 'utf8');
    mkdirSync(join(project, 'pcb/versions/pcb-v1'), { recursive: true });
    writeFileSync(join(project, 'pcb/versions/pcb-v1/board.zip'), 'zip', 'utf8');
    writeFileSync(join(project, 'pcb/versions/pcb-v1/drc-report.txt'), '** Found 0 DRC violations **\n', 'utf8');

    const overview = readWorkspaceOverview(summaryFor(project), null, { variantId: 'prototype-v1' });
    expect(overview.pcb).toMatchObject({
      revision: 'pcb-v1',
      status: 'ready',
      source: 'eda/kicad/board.kicad_pcb',
      projectDir: 'eda/kicad',
      bomRevision: '2026-12-19-b',
      drc: 'Found 0 DRC violations',
    });
    expect(overview.pcb!.exportRows).toEqual([
      {
        kind: 'gerber',
        path: 'pcb/versions/pcb-v1/board.zip',
        sha256: 'aaa111',
        ts: '2026-12-20T10:00:00Z',
      },
      {
        kind: 'drc-report',
        path: 'pcb/versions/pcb-v1/drc-report.txt',
        sha256: 'bbb222',
        ts: '2026-12-20T10:01:00Z',
      },
    ]);
    expect(overview.pcbReadiness).toMatchObject({
      variant: 'prototype-v1',
      adapter: 'kicad',
      pcbPath: 'eda/kicad/board.kicad_pcb',
      pcbExists: true,
      pcbSource: 'eda/kicad/board.kicad_pcb',
      bomRevision: '2026-12-19-b',
      drc: 'Found 0 DRC violations',
      status: 'draft',
    });
  });

  it('enriches BOM items with thumbnails, datasheet links, source links and search links', () => {
    const project = tempProject('ws-bom-assets');
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-a.yaml'),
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
    writeFileSync(join(project, 'bom/variants/prototype-v1/current.yaml'), 'revision: 2026-12-19-a\n', 'utf8');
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
    // Template files are not work: only the kickoff is done.
    expect(Object.fromEntries(overview.stages.map((stage) => [stage.id, stage.state]))).toEqual({
      kickoff: 'done',
      spec: 'blank',
      bom: 'blank',
      eda: 'blank',
      bredbord: 'blank',
      pcb: 'blank',
      release: 'blank',
    });
    // The template ships eda/manifest.yaml, so a manifest summary exists even with no exports.
    expect(overview.schematic).not.toBeNull();
    expect(overview.schematic!.status).toBeNull();
    expect(overview.schematic!.artifacts).toEqual([]);
    expect(overview.pcb).toBeNull();
    expect(overview.docLocks).toEqual({});
    expect(overview.bom).toBeNull();
    expect(Array.isArray(overview.history)).toBe(true);
    expect(overview.artifacts.some((a) => a.path === 'spec/benchmark.md')).toBe(true);
  });
});

describe('history stages', () => {
  it('files records without a scene by artifact, topic or kind and keeps long text whole', () => {
    const project = tempProject('ws-history');
    const long = 'x'.repeat(400);
    writeJsonl(join(project, 'events/tool.jsonl'), [
      { ts: '1', kind: 'tool.run', tool: 'hwb bom export', outputs: { artifact: 'bom/variants/a/exports/a.csv' } },
      { ts: '2', kind: 'tool.run', tool: 'hwb pcb export-sync', outputs: { artifact: 'pcb/versions/a/x.zip' } },
      { ts: '3', kind: 'tool.run', tool: 'hwb_schematic_emit' },
    ]);
    writeJsonl(join(project, 'events/session.jsonl'), [
      { ts: '4', kind: 'project.created', body: long },
      { ts: '5', kind: 'easyeda-repair', body: 'fixed' },
    ]);
    const history = readWorkspaceOverview(summaryFor(project)).history;
    const stageAt = (ts: string): string | undefined => history.find((event) => event.ts === ts)?.stage;
    expect(['1', '2', '3', '4', '5'].map(stageAt)).toEqual(['bom', 'pcb', 'eda', 'kickoff', 'eda']);
    expect(history.find((event) => event.ts === '4')?.detail).toBe(long);
  });
});

describe('BOM revisions workspace', () => {
  it('lists revisions, selects one, computes diff vs previous and preserves item enrichment', () => {
    const project = tempProject('ws-bom-rev');
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-a.yaml'),
      [
        'revision: 2026-12-19-a',
        'reason: "initial build"',
        'since: "2026-12-19T00:00:00Z"',
        'source: seed',
        'links:',
        '  spec: spec/goals.md',
        'items:',
        '  - { ref: R1, mpn: "10k", qty: 1, description: "resistor", footprint: axial }',
        '  - { ref: R2, mpn: "1k", qty: 1, description: "old resistor", footprint: axial }',
        '  - { ref: U1, mpn: TL072CP, qty: 1, description: "op-amp", footprint: DIP-8 }',
        '  - { ref: U2, mpn: TL072CDT, lcsc: C6961, qty: 1, description: "op-amp", footprint: SO-8 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-b.yaml'),
      [
        'revision: 2026-12-19-b',
        'reason: "cost-aware revision"',
        'since: "2026-12-19T01:00:00Z"',
        'source: benchmark',
        'status: draft',
        'items:',
        '  - { ref: R1, mpn: "22k", qty: 2, description: "resistor", footprint: axial, grade: "1%" }',
        '  - { ref: U1, mpn: TL072CP, qty: 1, description: "op-amp", footprint: DIP-8 }',
        '  - { ref: C1, mpn: "100n", qty: 1, description: "capacitor", footprint: radial }',
        '  - { ref: U2, mpn: TL072CDT, lcsc: C7063, qty: 1, description: "op-amp", footprint: SO-8 }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'revision: 2026-12-19-b\nreason: "cost-aware revision"\n',
      'utf8',
    );

    const summary = summaryFor(project);
    const view = readBomWorkspace(summary);
    expect(view.projectId).toBe('ws-bom-rev');
    expect(view.currentRevision).toBe('2026-12-19-b');
    expect(view.selected?.revision).toBe('2026-12-19-b');
    expect(view.selected?.reason).toBe('cost-aware revision');
    expect(view.selected?.links).toEqual({});
    expect(view.selected?.items.find((i) => i.ref === 'R1')?.grade).toBe('1%');
    expect(view.versions.map((v) => [v.revision, v.isCurrent, v.itemCount])).toEqual([
      ['2026-12-19-a', false, 4],
      ['2026-12-19-b', true, 4],
    ]);
    expect(view.previousRevision).toBe('2026-12-19-a');
    const byRef = Object.fromEntries(view.diff.map((d) => [d.ref, d]));
    expect(byRef.R1?.status).toBe('changed');
    expect(byRef.R1?.changes.map((c) => c.field).sort()).toEqual(['grade', 'mpn', 'qty']);
    expect(byRef.R2?.status).toBe('removed');
    expect(byRef.C1?.status).toBe('added');
    expect(byRef.U1).toBeUndefined();
    expect(byRef.U2?.changes).toEqual([{ field: 'lcsc', before: 'C6961', after: 'C7063' }]);

    const first = readBomWorkspace(summary, { revision: '2026-12-19-a' });
    expect(first.selected?.revision).toBe('2026-12-19-a');
    expect(first.selected?.links).toEqual({ spec: 'spec/goals.md' });
    expect(first.previousRevision).toBeNull();
    expect(first.diff).toEqual([]);

    let thrown: unknown;
    try {
      readBomWorkspace(summary, { revision: '2099-01-01-z' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(WorkspaceDataError);
    expect((thrown as WorkspaceDataError).code).toBe('BOM_REVISION_NOT_FOUND');
    expect((thrown as WorkspaceDataError).status).toBe(404);
  });
});

describe('BOM workspace actions', () => {
  const seedBom = (project: string): void => {
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/versions/2026-12-19-a.yaml'),
      [
        'revision: 2026-12-19-a',
        'reason: "initial"',
        'items:',
        '  - { ref: R1, mpn: "10k", qty: 1, description: "resistor" }',
        '  - { ref: U1, mpn: TL072CP, qty: 1, description: "op-amp" }',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'revision: 2026-12-19-a\nreason: "initial"\n',
      'utf8',
    );
  };

  it('exports a revision directly to a vendor CSV and logs a tool event', () => {
    const project = tempProject('ws-bom-export');
    seedBom(project);
    const result = exportWorkspaceBom(project, { vendor: 'digikey', revision: '2026-12-19-a' });
    expect(result.vendor).toBe('digikey');
    expect(result.revision).toBe('2026-12-19-a');
    expect(result.artifact).toMatch(/^bom\/variants\/prototype-v1\/exports\/digikey-2026-12-19-a-.*\.csv$/);
    expect(result.rows).toBe(2);
    const csv = readFileSync(join(project, result.artifact), 'utf8');
    expect(csv).toContain('R1,10k,1,resistor');
    expect(readFileSync(join(project, 'events/tool.jsonl'), 'utf8')).toContain('"tool":"hwb bom export"');
    let thrown: unknown;
    try {
      exportWorkspaceBom(project, { vendor: 'bogus' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(WorkspaceDataError);
    expect((thrown as WorkspaceDataError).code).toBe('INVALID_VENDOR');
  });

  it('imports an uploaded CSV as a new revision', () => {
    const project = tempProject('ws-bom-import');
    seedBom(project);
    const csv = 'ref,mpn,quantity,description\nR1,10k,1,resistor\nU1,TL072CP,1,op-amp\nC1,100n,1,cap\n';
    const result = importWorkspaceBom(project, {
      fileName: 'supplier.csv',
      dataUrl: `data:text/csv;base64,${Buffer.from(csv).toString('base64')}`,
      reason: 'supplier upload',
      revision: '2026-12-19-b',
    });
    expect(result.revision).toBe('2026-12-19-b');
    expect(result.versionPath).toBe('bom/variants/prototype-v1/versions/2026-12-19-b.yaml');
    expect(result.items).toBe(3);
    expect(result.source).toBe('supplier.csv');
    expect(Array.isArray(result.warnings)).toBe(true);
    expect(readFileSync(join(project, 'bom/variants/prototype-v1/current.yaml'), 'utf8')).toContain(
      'revision: 2026-12-19-b',
    );
    expect(readFileSync(join(project, 'events/tool.jsonl'), 'utf8')).toContain('"tool":"hwb bom import"');

    let thrown: unknown;
    try {
      importWorkspaceBom(project, { fileName: '../evil.csv', dataUrl: 'data:text/csv;base64,cmVm' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(WorkspaceDataError);
    expect((thrown as WorkspaceDataError).code).toBe('INVALID_FILE_NAME');
  });

  it('attaches an uploaded order PDF/CSV and maps it to the BOM revision', () => {
    const project = tempProject('ws-order-attach');
    seedBom(project);
    const pdf = Buffer.from('%PDF-1.4\n').toString('base64');
    const csv = Buffer.from('ref,mpn,qty\nR1,10k,1\nU1,TL072CP,1\n').toString('base64');
    const result = attachWorkspaceOrder(project, {
      files: [
        { name: 'invoice.pdf', dataUrl: `data:application/pdf;base64,${pdf}` },
        { name: 'order.csv', dataUrl: `data:text/csv;base64,${csv}` },
      ],
      vendor: 'digikey',
      bomRevision: '2026-12-19-a',
      kind: 'parts',
      orderId: 'test-order',
      note: 'uploaded from workspace',
    });
    expect(result.orderId).toBe('test-order');
    expect(result.mappingStatus).toBe('matched');
    expect(result.files.map((f) => f.path)).toEqual(['orders/test-order/invoice.pdf', 'orders/test-order/order.csv']);
    expect(existsSync(join(project, 'orders/test-order/index.yaml'))).toBe(true);
    expect(readFileSync(join(project, 'events/tool.jsonl'), 'utf8')).toContain('"tool":"hwb order attach"');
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
      {
        ts: '2026-12-19T00:03:00Z',
        kind: 'doc.edit',
        scene: 1,
        by: 'human',
        body: 'Edited spec/goals.md',
        path: 'spec/goals.md',
      },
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
    expect(view.docs.map((d) => d.path)).toEqual([
      'spec/benchmark.md',
      'spec/goals.md',
      'spec/notes/clk.md',
      'spec/open-questions.md',
      'spec/pcb-plan.md',
      'spec/power.md',
      'spec/signal-chain.md',
    ]);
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
      {
        ts: '2026-12-19T00:01:00Z',
        kind: 'bench.step',
        step: 2,
        result: 'pass',
        scenario: 'j2-right-output',
        note: 'fixed',
      },
      {
        ts: '2026-12-19T00:02:00Z',
        kind: 'bench.step',
        step: 'check-net',
        result: 'skip',
        scenario: 'j2-right-output',
      },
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

  it('ignores legacy bench-checklist markdown when no debug scenarios exist', () => {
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
    expect(view.scenarios).toEqual([]);
    expect(view.defaultScenarioId).toBeNull();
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

    const unlocked = setDocLock(project, 'spec/goals.md', { locked: false }, { now: '2026-12-19T05:05:00Z' });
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
    expect(() => appendDecision(project, { topic: 'x', decision: 'y', scene: 9 })).toThrow(WorkspaceDataError);
    expect(() => appendDecision(project, { topic: 'x', decision: 'y', rejected: [1 as unknown as string] })).toThrow(
      WorkspaceDataError,
    );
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

    // Numeric step + no optional fields stays parseable as a bench event.
    const numeric = appendWorkspaceBenchEvent(project, { step: 2, result: 'fail' });
    expect(numeric.step).toBe(2);
    expect(jsonlErrors(project)).toEqual([]);

    expect(() => appendWorkspaceBenchEvent(project, { step: 'x', result: 'maybe' as unknown as 'pass' })).toThrow(
      WorkspaceDataError,
    );
    expect(() => appendWorkspaceBenchEvent(project, { step: '', result: 'pass' })).toThrow(WorkspaceDataError);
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

    expectCode(() => scaffoldWorkspaceProject({ dir: outside }, { roots: [root] }), 'OUTSIDE_ROOTS', 400);
    expect(existsSync(outside)).toBe(false);
    expectCode(() => scaffoldWorkspaceProject({ dir: '../escape-proj' }, { roots: [root] }), 'OUTSIDE_ROOTS', 400);
    expectCode(
      () => scaffoldWorkspaceProject({ dir: join(root, 'my-pedal') }, { roots: [root] }),
      'TARGET_NOT_EMPTY',
      409,
    );
    expectCode(() => scaffoldWorkspaceProject({ dir: join(root, 'Bad Name') }, { roots: [root] }), 'INVALID_NAME', 400);
    expectCode(() => scaffoldWorkspaceProject({ dir: '   ' }, { roots: [root] }), 'INVALID_DIR', 400);
  });
});

describe('deleteWorkspaceProject', () => {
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

  it('moves a project folder into .hwb-trash under its configured root', () => {
    const project = tempProject('ws-delete');
    const root = join(project, '..');
    const summary = summaryFor(project);
    const result = deleteWorkspaceProject(summary, {
      roots: [root],
      now: new Date('2026-12-19T12:00:00Z'),
    });
    expect(result.ok).toBe(true);
    expect(result.id).toBe('ws-delete');
    expect(existsSync(project)).toBe(false);
    expect(result.trashedTo).toBe(join(root, '.hwb-trash', 'ws-delete-2026-12-19T12-00-00-000Z'));
    expect(existsSync(join(result.trashedTo, 'hwb.yaml'))).toBe(true);
    expect(findProject([root], 'ws-delete', null)).toBeNull();
  });

  it('refuses missing manifests, project roots themselves and paths outside roots', () => {
    const project = tempProject('ws-delete-guard');
    const root = join(project, '..');
    const summary = summaryFor(project);
    expectCode(
      () => deleteWorkspaceProject({ ...summary, dir: join(root, 'missing') }, { roots: [root] }),
      'PROJECT_NOT_FOUND',
      404,
    );
    expectCode(() => deleteWorkspaceProject({ ...summary, dir: root }, { roots: [root] }), 'PROJECT_NOT_FOUND', 404);
    const outsideRoot = mkdtempSync(join(tmpdir(), 'hwb-ws-outside-'));
    temps.push(outsideRoot);
    expectCode(() => deleteWorkspaceProject(summary, { roots: [outsideRoot] }), 'OUTSIDE_ROOTS', 400);
    expect(existsSync(project)).toBe(true);
  });
});

describe('workspace settings and scaffold defaults', () => {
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

  it('reads/writes validated defaults under .hwb/workspace-settings.json with template fallbacks', () => {
    const root = mkdtempSync(join(tmpdir(), 'hwb-ws-settings-'));
    temps.push(root);
    const defaults = defaultWorkspaceSettings();
    delete process.env.HWB_CONFIG_DIR;
    expect(workspaceSettingsPath(root)).toBe(join(root, '.hwb/workspace-settings.json'));
    expect(readWorkspaceSettings(root)).toEqual(defaults);

    // Partial write merges with existing/default settings.
    const partial = writeWorkspaceSettings(root, { edaGitPolicy: 'track' });
    expect(partial).toEqual({ ...defaults, edaGitPolicy: 'track' });
    expect(readWorkspaceSettings(root)).toEqual(partial);

    const full = writeWorkspaceSettings(root, {
      adapters: { schematic: 'kicad', pcb: 'skidl' },
      edaGitPolicy: 'manifest_only',
      projectRoots: ['~/my-hardware', '/tmp/projects'],
      verificationMode: 'desk-analysis',
      defaultVariantName: 'rev-2',
      authorName: 'Maxence',
      gateStrictness: 'strict',
      tools: { pdftotext: '/opt/homebrew/bin/pdftotext', kicadCli: '/tmp/kicad-cli' },
      retention: { deskHistoryMaxVersions: 50, deskHistoryMaxAgeDays: 30 },
    });
    expect(full).toEqual({
      ...defaults,
      adapters: { schematic: 'kicad', pcb: 'skidl' },
      edaGitPolicy: 'manifest_only',
      projectRoots: ['~/my-hardware', '/tmp/projects'],
      verificationMode: 'desk-analysis',
      defaultVariantName: 'rev-2',
      authorName: 'Maxence',
      gateStrictness: 'strict',
      tools: {
        pdftotext: '/opt/homebrew/bin/pdftotext',
        easyedaCli: '',
        kicadCli: '/tmp/kicad-cli',
      },
      retention: { deskHistoryMaxVersions: 50, deskHistoryMaxAgeDays: 30 },
    });
    expect(readWorkspaceSettings(root)).toEqual(full);
    expect(JSON.parse(readFileSync(workspaceSettingsPath(root), 'utf8'))).toEqual(full);

    // Invalid writes are rejected with clear 400 codes and leave the stored file intact.
    expectCode(() => writeWorkspaceSettings(root, null), 'INVALID_SETTINGS', 400);
    expectCode(() => writeWorkspaceSettings(root, []), 'INVALID_SETTINGS', 400);
    expectCode(() => writeWorkspaceSettings(root, { adapters: { schematic: 'bogus' } }), 'INVALID_ADAPTER', 400);
    expectCode(() => writeWorkspaceSettings(root, { adapters: 'kicad' }), 'INVALID_ADAPTER', 400);
    expectCode(() => writeWorkspaceSettings(root, { edaGitPolicy: 'bogus' }), 'INVALID_GIT_POLICY', 400);
    expectCode(() => writeWorkspaceSettings(root, { projectRoots: 'not-a-list' }), 'INVALID_PROJECT_ROOTS', 400);
    expectCode(() => writeWorkspaceSettings(root, { projectRoots: ['relative/path'] }), 'INVALID_PROJECT_ROOTS', 400);
    expectCode(
      () => writeWorkspaceSettings(root, { verificationMode: 'bench-only' }),
      'INVALID_VERIFICATION_MODE',
      400,
    );
    expectCode(() => writeWorkspaceSettings(root, { defaultVariantName: '../bad' }), 'INVALID_VARIANT_NAME', 400);
    expectCode(() => writeWorkspaceSettings(root, { authorName: 'line1\nline2' }), 'INVALID_AUTHOR_NAME', 400);
    expectCode(() => writeWorkspaceSettings(root, { gateStrictness: 'ultra' }), 'INVALID_GATE_STRICTNESS', 400);
    expectCode(() => writeWorkspaceSettings(root, { tools: { bogus: '/tmp/x' } }), 'INVALID_TOOLS', 400);
    expectCode(() => writeWorkspaceSettings(root, { tools: { pdftotext: 42 } }), 'INVALID_TOOLS', 400);
    expectCode(
      () => writeWorkspaceSettings(root, { retention: { deskHistoryMaxVersions: -1 } }),
      'INVALID_RETENTION',
      400,
    );
    expectCode(() => writeWorkspaceSettings(root, { retention: 'lots' }), 'INVALID_RETENTION', 400);
    expect(readWorkspaceSettings(root)).toEqual(full);

    // Missing/corrupt/partially invalid files fall back to template defaults per field.
    writeFileSync(workspaceSettingsPath(root), '{not json', 'utf8');
    expect(readWorkspaceSettings(root)).toEqual(defaults);
    writeFileSync(
      workspaceSettingsPath(root),
      JSON.stringify({ adapters: { schematic: 'bogus', pcb: 'kicad' }, edaGitPolicy: 42 }),
      'utf8',
    );
    expect(readWorkspaceSettings(root)).toEqual({
      ...defaults,
      adapters: { schematic: 'easyeda-mcp', pcb: 'kicad' },
    });
  });

  it('resolves project roots from settings, with env override and default fallback', () => {
    const root = mkdtempSync(join(tmpdir(), 'hwb-ws-roots-'));
    temps.push(root);
    const original = process.env.HWB_PROJECT_ROOTS;
    const originalAlias = process.env.HWB_PROJECTS;
    try {
      delete process.env.HWB_PROJECT_ROOTS;
      delete process.env.HWB_PROJECTS;
      expect(workspaceProjectRoots(root)).toEqual([join(process.env.HOME ?? '', 'hardware-projects')]);
      writeWorkspaceSettings(root, { projectRoots: ['~/my-hardware', '/tmp/elsewhere'] });
      expect(workspaceProjectRoots(root)).toEqual([join(process.env.HOME ?? '', 'my-hardware'), '/tmp/elsewhere']);
      process.env.HWB_PROJECT_ROOTS = '/tmp/env-root';
      expect(workspaceProjectRoots(root)).toEqual(['/tmp/env-root']);
    } finally {
      if (original === undefined) delete process.env.HWB_PROJECT_ROOTS;
      else process.env.HWB_PROJECT_ROOTS = original;
      if (originalAlias === undefined) delete process.env.HWB_PROJECTS;
      else process.env.HWB_PROJECTS = originalAlias;
    }
  });

  it('applies verification mode, variant name and author identity defaults on scaffold', () => {
    const root = mkdtempSync(join(tmpdir(), 'hwb-ws-scaffold-extras-'));
    temps.push(root);
    const settings = {
      ...defaultWorkspaceSettings(),
      verificationMode: 'desk-analysis' as const,
      defaultVariantName: 'rev-2',
      authorName: 'Maxence',
    };
    const created = scaffoldWorkspaceProject({ dir: join(root, 'mode-b-pedal') }, { roots: [root], settings });
    expect(existsSync(join(created.dir, 'circuits', 'rev-2.yaml'))).toBe(true);
    const decisions = readFileSync(join(created.dir, 'decisions', 'log.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      kind: 'decision',
      scene: 1,
      by: 'human',
      actor: 'Maxence',
      topic: 'verification.mode',
    });
    expect(String(decisions[0]!.decision)).toContain('Mode B');
    expect(validateProject(created.dir).findings.filter((f) => f.severity === 'error')).toEqual([]);

    // Per-project verification mode override.
    const overridden = scaffoldWorkspaceProject(
      { dir: join(root, 'mode-a-pedal'), verificationMode: 'full-bench' },
      { roots: [root], settings },
    );
    const overrideDecision = JSON.parse(
      readFileSync(join(overridden.dir, 'decisions', 'log.jsonl'), 'utf8')
        .trim()
        .split('\n')[0]!,
    ) as Record<string, unknown>;
    expect(String(overrideDecision.decision)).toContain('Mode A');
    expect(overrideDecision.actor).toBe('Maxence');
    expectCode(
      () =>
        scaffoldWorkspaceProject(
          { dir: join(root, 'bad-mode'), verificationMode: 'bogus' as unknown as 'full-bench' },
          { roots: [root], settings },
        ),
      'INVALID_VERIFICATION_MODE',
      400,
    );
    expect(existsSync(join(root, 'bad-mode'))).toBe(false);
  });

  it('attaches the configured human actor name to workspace-written events', () => {
    const project = tempProject('ws-actor');
    const actor = 'Maxence';
    const decision = appendDecision(project, { topic: 'spec.goals', decision: 'Keep it simple' }, { actor });
    expect(decision.actor).toBe(actor);
    const comment = addDocComment(project, { doc: 'spec/goals.md', body: 'looks good' }, { actor });
    expect(comment.actor).toBe(actor);
    const lock = setDocLock(project, 'spec/goals.md', { locked: true }, { actor });
    expect(lock.lock.actor).toBe(actor);
    // Freezing another document rewrites the file: the first author stays in it.
    setDocLock(project, 'spec/open-questions.md', { locked: true });
    expect(readDocLocks(project)['spec/goals.md']?.actor).toBe(actor);
    const bench = appendWorkspaceBenchEvent(project, { step: 1, result: 'pass' }, { actor });
    expect(bench.actor).toBe(actor);
    writeWorkspaceNotes(project, { content: '# Notes\n' }, { actor });
    const findings = validateProject(project).findings.filter((f) => f.severity === 'error');
    expect(findings).toEqual([]);
  });

  it('scaffolds projects with request overrides, workspace defaults and validation errors', () => {
    const root = mkdtempSync(join(tmpdir(), 'hwb-ws-scaffold-options-'));
    temps.push(root);

    const direct = scaffoldWorkspaceProject(
      {
        dir: join(root, 'direct-pedal'),
        name: 'direct-pedal',
        adapters: { schematic: 'kicad', pcb: 'skidl' },
        edaGitPolicy: 'track',
      },
      { roots: [root], repoRoot: '/tmp/visualizer-repo' },
    );
    const directManifest = readFileSync(join(direct.dir, 'hwb.yaml'), 'utf8');
    expect(directManifest).toMatch(/^\s*schematic:\s*kicad(?:\s+#.*)?$/m);
    expect(directManifest).toMatch(/^\s*pcb:\s*skidl(?:\s+#.*)?$/m);
    expect(directManifest).toMatch(/^\s*git_policy:\s*track(?:\s+#.*)?$/m);

    const settings = {
      ...defaultWorkspaceSettings(),
      adapters: { schematic: 'import-only' as const, pcb: 'kicad' as const },
      edaGitPolicy: 'manifest_only' as const,
    };
    const fromSettings = scaffoldWorkspaceProject({ dir: join(root, 'settings-pedal') }, { roots: [root], settings });
    const settingsManifest = readFileSync(join(fromSettings.dir, 'hwb.yaml'), 'utf8');
    expect(settingsManifest).toMatch(/^\s*schematic:\s*import-only(?:\s+#.*)?$/m);
    expect(settingsManifest).toMatch(/^\s*pcb:\s*kicad(?:\s+#.*)?$/m);
    expect(settingsManifest).toMatch(/^\s*git_policy:\s*manifest_only(?:\s+#.*)?$/m);

    const overridden = scaffoldWorkspaceProject(
      {
        dir: join(root, 'override-pedal'),
        adapters: { schematic: 'easyeda-mcp' },
        edaGitPolicy: 'ignore',
      },
      { roots: [root], settings },
    );
    const overrideManifest = readFileSync(join(overridden.dir, 'hwb.yaml'), 'utf8');
    expect(overrideManifest).toMatch(/^\s*schematic:\s*easyeda-mcp(?:\s+#.*)?$/m);
    expect(overrideManifest).toMatch(/^\s*pcb:\s*kicad(?:\s+#.*)?$/m);
    expect(overrideManifest).toMatch(/^\s*git_policy:\s*ignore(?:\s+#.*)?$/m);

    expectCode(
      () =>
        scaffoldWorkspaceProject(
          { dir: join(root, 'bad-adapter'), adapters: { schematic: 'bogus' as unknown as 'kicad' } },
          { roots: [root], settings },
        ),
      'INVALID_ADAPTER',
      400,
    );
    expect(existsSync(join(root, 'bad-adapter'))).toBe(false);
    expectCode(
      () =>
        scaffoldWorkspaceProject(
          { dir: join(root, 'bad-git'), edaGitPolicy: 'bogus' as unknown as 'track' },
          { roots: [root], settings },
        ),
      'INVALID_GIT_POLICY',
      400,
    );
    expect(existsSync(join(root, 'bad-git'))).toBe(false);
  });
});

describe('workspace artifact content', () => {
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

const PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n3sAAAAASUVORK5CYII=';

describe('notes notebook + image assets', () => {
  it('uploads content-addressed raster assets and rejects SVG or fake images', () => {
    const project = tempProject('ws-assets');
    const asset = saveWorkspaceAsset(project, 'ws-assets', { dataUrl: PNG_DATA_URL });
    expect(asset.path).toMatch(/^assets\/notes\/[a-f0-9]{16}\.png$/);
    expect(asset.contentType).toBe('image/png');
    expect(asset.sha256).toHaveLength(64);
    expect(asset.bytes).toBeGreaterThan(0);
    expect(asset.url).toBe(`/api/workspace/projects/ws-assets/content?path=${encodeURIComponent(asset.path)}`);
    expect(existsSync(join(project, asset.path))).toBe(true);

    // Content-addressed: the same image returns the same path without duplicating files.
    const again = saveWorkspaceAsset(project, 'ws-assets', { dataUrl: PNG_DATA_URL });
    expect(again.path).toBe(asset.path);
    expect(readdirSync(join(project, 'assets/notes'))).toHaveLength(1);

    expect(() =>
      saveWorkspaceAsset(project, 'ws-assets', {
        dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
      }),
    ).toThrow(WorkspaceDataError);
    expect(() =>
      saveWorkspaceAsset(project, 'ws-assets', {
        dataUrl: `data:image/png;base64,${Buffer.from('not a png').toString('base64')}`,
      }),
    ).toThrow(WorkspaceDataError);
    expect(() => saveWorkspaceAsset(project, 'ws-assets', { dataUrl: '' })).toThrow(WorkspaceDataError);

    const served = readWorkspaceContent(project, asset.path);
    expect(served.contentType).toBe('image/png');
    expect(served.data.length).toBe(asset.bytes);
  });

  it('reads/writes notes/notes.md, appends a session doc.edit event, and surfaces it in docs/artifacts', () => {
    const project = tempProject('ws-notes');
    expect(readWorkspaceNotes(project)).toEqual({
      path: 'notes/notes.md',
      content: '',
      exists: false,
      updatedAt: null,
    });
    const saved = writeWorkspaceNotes(
      project,
      { content: '# Notes\n\nfirst note\n', summary: 'Added note' },
      { now: '2026-12-19T10:00:00Z' },
    );
    expect(saved).toMatchObject({ path: 'notes/notes.md', content: '# Notes\n\nfirst note\n', exists: true });
    expect(readWorkspaceNotes(project).content).toBe('# Notes\n\nfirst note\n');
    const session = readFileSync(join(project, 'events/session.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(session.at(-1)).toMatchObject({
      kind: 'doc.edit',
      by: 'human',
      path: 'notes/notes.md',
      summary: 'Added note',
    });

    // Unchanged content is a no-op (no extra session event).
    writeWorkspaceNotes(project, { content: '# Notes\n\nfirst note\n' });
    expect(readFileSync(join(project, 'events/session.jsonl'), 'utf8').trim().split('\n')).toHaveLength(1);

    const asset = saveWorkspaceAsset(project, 'ws-notes', { dataUrl: PNG_DATA_URL });
    writeWorkspaceNotes(project, {
      content: `# Notes\n\n![scope](../${asset.path})\n`,
      summary: 'Added scope photo',
    });
    expect(readProjectDocs(project).some((d) => d.path === 'notes/notes.md' && d.group === 'notes')).toBe(true);
    expect(readWorkspaceContent(project, 'notes/notes.md').contentType).toContain('text/markdown');

    const overview = readWorkspaceOverview(summaryFor(project), null, { now: '2026-12-19T12:00:00Z' });
    expect(overview.artifacts.some((a) => a.path === 'notes/notes.md' && a.group === 'notes')).toBe(true);
    expect(overview.artifacts.some((a) => a.path === asset.path && a.kind === 'image' && a.group === 'notes')).toBe(
      true,
    );
    expect(jsonlErrors(project)).toEqual([]);
  });

  it('attaches validated image paths to comments and bench events', () => {
    const project = tempProject('ws-attachments');
    writeFileSync(join(project, 'spec/goals.md'), '# Goals\n', 'utf8');
    const asset = saveWorkspaceAsset(project, 'ws-attachments', { dataUrl: PNG_DATA_URL });

    const comment = addDocComment(
      project,
      { doc: 'spec/goals.md', body: 'see photo', images: [asset.path] },
      { now: '2026-12-19T10:00:00Z', id: 'c1' },
    );
    expect(comment.images).toEqual([asset.path]);
    expect(readSpecWorkspace(summaryFor(project)).comments[0]?.images).toEqual([asset.path]);

    const event = appendWorkspaceBenchEvent(
      project,
      { scenario: 's1', step: 2, result: 'fail', images: [asset.path] },
      { now: '2026-12-19T10:01:00Z' },
    );
    expect(event.images).toEqual([asset.path]);
    expect(readBenchWorkspace(summaryFor(project)).events[0]?.images).toEqual([asset.path]);
    expect(jsonlErrors(project)).toEqual([]);

    expect(() => addDocComment(project, { doc: 'spec/goals.md', body: 'bad', images: ['../secret.png'] })).toThrow(
      WorkspaceDataError,
    );
    expect(() =>
      addDocComment(project, {
        doc: 'spec/goals.md',
        body: 'missing',
        images: ['assets/notes/0000000000000000.png'],
      }),
    ).toThrow(WorkspaceDataError);
    expect(() => appendWorkspaceBenchEvent(project, { step: 2, result: 'pass', images: ['spec/goals.md'] })).toThrow(
      WorkspaceDataError,
    );
    expect(() => addDocComment(project, { doc: 'spec/goals.md', body: 'svg', images: ['assets/notes/x.svg'] })).toThrow(
      WorkspaceDataError,
    );
  });
});
