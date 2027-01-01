import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

import { derivePcbDrc, getPcbPlan, pcbEmitReport, syncPcbExports } from '../src/harness/pcb';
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
      // The stub board has no fab constraints, so the gate fails.
      status: 'draft',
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

  const drcProject = (files: Record<string, string>): string => {
    const project = track(makeTempProject({ name: 'pcb-drc' }));
    mkdirSync(join(project, 'pcb/versions/r1'), { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(project, 'pcb/versions/r1', name), text);
    return project;
  };
  const report = (counts: { violations?: number; unconnected?: number; parity?: number }): string =>
    JSON.stringify({
      violations: Array(counts.violations ?? 0).fill({}),
      unconnected_items: Array(counts.unconnected ?? 0).fill({}),
      schematic_parity: Array(counts.parity ?? 0).fill({}),
    });
  const scope = (names: string[], drc?: unknown): Record<string, unknown> => ({
    pcb: { revision: 'r1', ...(drc === undefined ? {} : { drc }) },
    exports: names.map((name) => ({ kind: name.replace(/\.\w+$/, ''), path: `pcb/versions/r1/${name}` })),
  });

  it('counts open nets and parity errors, not only rule violations', () => {
    const project = drcProject({
      'drc-open.json': report({ unconnected: 2 }),
      'drc-parity.json': report({ parity: 1 }),
      'drc-clean.json': report({}),
      'drc-open.txt': '** Found 0 DRC violations **\n** Found 2 unconnected pads **\n** Found 0 Footprint errors **\n',
    });
    expect(derivePcbDrc(project, scope(['drc-open.json']))).toBe('Found 0 DRC violations, 2 unconnected');
    expect(derivePcbDrc(project, scope(['drc-open.txt']))).toBe('Found 0 DRC violations, 2 unconnected');
    expect(derivePcbDrc(project, scope(['drc-parity.json']))).toBe('Found 0 DRC violations, 1 parity errors');
    expect(derivePcbDrc(project, scope(['drc-clean.json']))).toBe('Found 0 DRC violations');
  });

  it('reports the worst of the recorded result and every board report', () => {
    const project = drcProject({
      'main-drc.json': report({}),
      'faceplate-drc.json': report({ violations: 22 }),
      'schematic-drc.json': report({ violations: 5 }),
    });
    expect(derivePcbDrc(project, scope(['main-drc.json', 'faceplate-drc.json']))).toBe('Found 22 DRC violations');
    expect(derivePcbDrc(project, scope(['faceplate-drc.json'], '0 errors'))).toBe('Found 22 DRC violations');
    expect(derivePcbDrc(project, scope(['main-drc.json'], { main: '0 errors', faceplate: '2 errors' }))).toBe(
      '2 errors',
    );
    expect(derivePcbDrc(project, scope(['main-drc.json'], { erc: '3 errors' }))).toBe('Found 0 DRC violations');
    expect(derivePcbDrc(project, scope(['schematic-drc.json']))).toBeNull();
  });

  it('drops the files and the DRC result of the previous revision', () => {
    const project = track(makeTempProject({ name: 'pcb-respin' }));
    const manifestPath = join(project, 'eda/manifest.yaml');
    writeFileSync(manifestPath, 'project_dir: eda/x\ngit_policy: ignore\nadapter: easyeda-mcp\nexports: []\n');
    const src = (name: string, text: string): string => {
      writeFileSync(join(project, name), text);
      return join(project, name);
    };
    const gerber = src('board.zip', 'gerbers');
    syncPcbExports(project, {
      revision: 'r1',
      files: [
        { src: gerber, kind: 'gerber' },
        { src: src('drc.json', report({})), kind: 'drc-report' },
      ],
    });
    expect(pcbEmitReport(project).drc).toBe('Found 0 DRC violations');
    syncPcbExports(project, { revision: 'r2', files: [{ src: src('drc.txt', 'x'), kind: 'notes' }] });
    const scopeNow = parseYaml(readFileSync(manifestPath, 'utf8')) as Record<string, any>;
    expect(scopeNow.pcb).toMatchObject({ revision: 'r2', exports: { notes: 'pcb/versions/r2/drc.txt' } });
    expect(scopeNow.exports).toHaveLength(3);
    expect(pcbEmitReport(project)).toMatchObject({ gerberPresent: false });
    expect(pcbEmitReport(project).drc).not.toBe('Found 0 DRC violations');
  });

  it('refuses a call that would overwrite a file, before copying anything', () => {
    const project = track(makeTempProject({ name: 'pcb-sync-clash' }));
    writeFileSync(
      join(project, 'eda/manifest.yaml'),
      'adapter: easyeda-mcp\nexports: []\nvariants:\n  a: {adapter: easyeda-mcp}\n  b: {adapter: easyeda-mcp}\n',
    );
    mkdirSync(join(project, 'out/face'), { recursive: true });
    writeFileSync(join(project, 'out/drc.txt'), 'main');
    writeFileSync(join(project, 'out/face/drc.txt'), 'face');
    const main = { src: join(project, 'out/drc.txt'), kind: 'drc-main' };
    const face = { src: join(project, 'out/face/drc.txt'), kind: 'drc-face' };
    expect(() => syncPcbExports(project, { revision: 'r1', variant: 'a', files: [main, face] })).toThrow(/Two files/);
    expect(() => syncPcbExports(project, { revision: 'r1', variant: 'nope', files: [main] })).toThrow(/variants\.nope/);
    expect(existsSync(join(project, 'pcb/versions/r1'))).toBe(false);
    syncPcbExports(project, { revision: 'r1', variant: 'a', files: [main] });
    expect(() => syncPcbExports(project, { revision: 'r1', variant: 'b', files: [face] })).toThrow(/another variant/);
    expect(readFileSync(join(project, 'pcb/versions/r1/drc.txt'), 'utf8')).toBe('main');
  });
});
