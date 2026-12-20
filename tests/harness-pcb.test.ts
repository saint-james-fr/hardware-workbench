import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

import { getPcbPlan, pcbEmitReport, syncPcbExports } from '../src/harness/pcb';
import { makeTempProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('pcb harness', () => {
  it('getPcbPlan reads spec/pcb-plan.md from the project template', () => {
    const project = track(makeTempProject({ name: 'pcb-plan-missing' }));
    const plan = getPcbPlan(project);
    expect(plan.path).toBe('spec/pcb-plan.md');
    expect(plan.exists).toBe(true);
    expect(plan.markdown).toContain('PCB plan');
  });

  it('pcbEmitReport requires schematic ready before PCB for easyeda-mcp', () => {
    const project = track(makeTempProject({ name: 'pcb-emit-gate' }));
    writeFileSync(
      join(project, 'hwb.yaml'),
      [
        'name: pcb-emit-gate',
        'mode: full',
        'adapters:',
        '  schematic: easyeda-mcp',
        '  pcb: easyeda-mcp',
        'visualizer:',
        '  repo: /x',
        '  circuits_dir: circuits',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'eda/manifest.yaml'),
      ['project_dir: eda/pcb-emit-gate', 'git_policy: ignore', 'adapter: easyeda-mcp', 'exports: []', ''].join('\n'),
    );
    expect(pcbEmitReport(project).status).toBe('schematic-not-ready');
    mkdirSync(join(project, 'eda/pcb-emit-gate'), { recursive: true });
    writeFileSync(join(project, 'eda/pcb-emit-gate/pcb-emit-gate.eprj3'), '{}\n');
    expect(pcbEmitReport(project).status).toBe('schematic-not-ready');
  });

  it('syncPcbExports copies files and appends manifest exports', () => {
    const project = track(makeTempProject({ name: 'pcb-sync' }));
    writeFileSync(
      join(project, 'eda/manifest.yaml'),
      ['project_dir: eda/pcb-sync', 'git_policy: ignore', 'adapter: easyeda-mcp', 'exports: []', ''].join('\n'),
    );
    const src = join(project, 'tmp-export.zip');
    writeFileSync(src, 'gerber-bytes');
    const result = syncPcbExports(project, {
      revision: '2026-12-19-test',
      files: [{ src, kind: 'gerber', destName: 'board.zip' }],
    });
    expect(result.versionDir).toBe('pcb/versions/2026-12-19-test');
    expect(result.files[0]?.path).toBe('pcb/versions/2026-12-19-test/board.zip');
    const manifest = parseYaml(readFileSync(join(project, 'eda/manifest.yaml'), 'utf8')) as Record<string, unknown>;
    expect(Array.isArray(manifest.exports)).toBe(true);
    expect((manifest.exports as unknown[]).length).toBe(1);
    expect(pcbEmitReport(project).gerberPresent).toBe(true);
  });

  it('dry-run export-sync does not write manifest', () => {
    const project = track(makeTempProject({ name: 'pcb-sync-dry' }));
    const manifestBefore = ['project_dir: eda/x', 'git_policy: ignore', 'adapter: easyeda-mcp', 'exports: []', ''].join(
      '\n',
    );
    writeFileSync(join(project, 'eda/manifest.yaml'), manifestBefore);
    const src = join(project, 'fab.zip');
    writeFileSync(src, 'x');
    syncPcbExports(project, {
      revision: 'dry-rev',
      files: [{ src, kind: 'gerber' }],
      dryRun: true,
    });
    expect(readFileSync(join(project, 'eda/manifest.yaml'), 'utf8')).toBe(manifestBefore);
  });

  it('detects a KiCad PCB from the variant manifest pcb.source and parses its DRC report', () => {
    const project = track(makeTempProject({ name: 'pcb-kicad-source' }));
    writeFileSync(
      join(project, 'hwb.yaml'),
      [
        'name: pcb-kicad-source',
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
        '        gerber: pcb/versions/pcb-v1/board-gerbers.zip',
        '        drc-report: pcb/versions/pcb-v1/drc-report.txt',
        '    exports:',
        '      - { ts: 2026-12-19T10:00:00Z, kind: gerber, path: pcb/versions/pcb-v1/board-gerbers.zip, sha256: abc123 }',
        '      - { ts: 2026-12-20T10:00:00Z, kind: drc-report, path: pcb/versions/pcb-v1/drc-report.txt, sha256: def456 }',
        '',
      ].join('\n'),
    );
    mkdirSync(join(project, 'eda/kicad'), { recursive: true });
    writeFileSync(join(project, 'eda/kicad/board.kicad_sch'), '(kicad_sch)');
    writeFileSync(join(project, 'eda/kicad/board.kicad_pcb'), '(kicad_pcb)');
    mkdirSync(join(project, 'pcb/versions/pcb-v1'), { recursive: true });
    writeFileSync(join(project, 'pcb/versions/pcb-v1/board-gerbers.zip'), 'zip');
    writeFileSync(
      join(project, 'pcb/versions/pcb-v1/drc-report.txt'),
      '** Found 0 DRC violations **\n** Found 0 unconnected pads **\n',
    );

    const report = pcbEmitReport(project, 'prototype-v1');
    expect(report).toMatchObject({
      adapter: 'kicad',
      pcbPath: 'eda/kicad/board.kicad_pcb',
      pcbExists: true,
      pcbSource: 'eda/kicad/board.kicad_pcb',
      revision: 'pcb-v1',
      bomRevision: '2026-12-19-b',
      status: 'ready',
      gerberPresent: true,
      drc: 'Found 0 DRC violations',
    });
  });

  it('finds an EasyEDA .epcb2 via manifest source or project walk and reports missing sources', () => {
    const project = track(makeTempProject({ name: 'pcb-easyeda-source' }));
    writeFileSync(
      join(project, 'hwb.yaml'),
      [
        'name: pcb-easyeda-source',
        'mode: full',
        'adapters:',
        '  schematic: easyeda-mcp',
        '  pcb: easyeda-mcp',
        'eda:',
        '  project_dir: eda/easy',
        '  git_policy: track',
        'visualizer:',
        '  repo: /x',
        '  circuits_dir: circuits',
        '',
      ].join('\n'),
    );
    writeFileSync(
      join(project, 'eda/manifest.yaml'),
      [
        'adapter: easyeda-mcp',
        'project_dir: eda/easy',
        'git_policy: track',
        'exports: []',
        'pcb:',
        '  source: eda/easy/pcb/PCB1.epcb2',
        '  status: missing-declared',
        '',
      ].join('\n'),
    );
    mkdirSync(join(project, 'eda/easy'), { recursive: true });
    writeFileSync(join(project, 'eda/easy/pcb-easyeda-source.eprj3'), '{}\n');
    const missing = pcbEmitReport(project);
    expect(missing).toMatchObject({
      status: 'missing-pcb',
      pcbSource: 'eda/easy/pcb/PCB1.epcb2',
      pcbPath: 'eda/easy/pcb/PCB1.epcb2',
      pcbExists: false,
    });

    mkdirSync(join(project, 'eda/easy/pcb'), { recursive: true });
    writeFileSync(join(project, 'eda/easy/pcb/PCB1.epcb2'), '{}\n');
    const found = pcbEmitReport(project);
    expect(found).toMatchObject({
      pcbPath: 'eda/easy/pcb/PCB1.epcb2',
      pcbExists: true,
      status: 'missing-exports',
    });
  });
});
