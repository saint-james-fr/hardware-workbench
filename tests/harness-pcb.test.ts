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
});
