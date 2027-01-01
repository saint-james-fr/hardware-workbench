import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

import { resolveEffectiveEda } from '../src/harness/eda-config';
import { pcbEmitReport, syncPcbExports } from '../src/harness/pcb';
import { makeTempProject, validateProject } from '../src/harness/project';
import { findProject } from '../src/harness/project-registry';
import type { ProjectSummary } from '../src/shared/project-types';
import { schematicEmitReport } from '../src/harness/schematic';
import { readWorkspaceOverview } from '../src/harness/workspace-data';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const HWB_YAML = [
  'name: dual-eda',
  'mode: full',
  'adapters:',
  '  schematic: easyeda-mcp',
  '  pcb: easyeda-mcp',
  'eda:',
  '  project_dir: eda/default',
  '  git_policy: ignore',
  'visualizer:',
  '  repo: /x',
  '  circuits_dir: circuits',
  '',
].join('\n');

const KICAD_VARIANT = [
  'name: kicad variant',
  'meta:',
  '  layout: netlist',
  '  eda:',
  '    adapters:',
  '      schematic: kicad',
  '      pcb: kicad',
  '    project_dir: eda/dual-kicad',
  '    git_policy: track',
  'parts: {}',
  'nets: {}',
  '',
].join('\n');

const EASYEDA_VARIANT = [
  'name: easyeda variant',
  'meta:',
  '  layout: netlist',
  '  eda:',
  '    adapters:',
  '      schematic: easyeda-mcp',
  '      pcb: easyeda-mcp',
  '    project_dir: eda/dual-easyeda',
  '    project_name: dual-easyeda',
  '    git_policy: track',
  'parts: {}',
  'nets: {}',
  '',
].join('\n');

const MANIFEST_YAML = [
  'project_dir: eda/default',
  'git_policy: ignore',
  'adapter: easyeda-mcp',
  'exports: []',
  'variants:',
  '  kicad-variant:',
  '    adapter: kicad',
  '    project_dir: eda/dual-kicad',
  '    git_policy: track',
  '    schematic:',
  '      source: eda/dual-kicad/dual-kicad.kicad_sch',
  '      source_netlist: circuits/kicad-variant.yaml',
  '      revision: pcb-v2.1',
  '      status: generated',
  '    pcb:',
  '      source: eda/dual-kicad/dual-kicad.kicad_pcb',
  '      revision: draft-kicad',
  '      status: routed-draft',
  '    exports: []',
  '  easyeda-variant:',
  '    adapter: easyeda-mcp',
  '    project_dir: eda/dual-easyeda',
  '    project_name: dual-easyeda',
  '    git_policy: track',
  '    schematic:',
  '      source_netlist: circuits/easyeda-variant.yaml',
  '      revision: 2026-12-19-a',
  '      status: generated',
  '    exports: []',
  '',
].join('\n');

const setup = (name: string): string => {
  const project = track(makeTempProject({ name }));
  writeFileSync(join(project, 'hwb.yaml'), HWB_YAML);
  writeFileSync(join(project, 'circuits/kicad-variant.yaml'), KICAD_VARIANT);
  writeFileSync(join(project, 'circuits/easyeda-variant.yaml'), EASYEDA_VARIANT);
  writeFileSync(join(project, 'eda/manifest.yaml'), MANIFEST_YAML);
  mkdirSync(join(project, 'eda/dual-kicad'), { recursive: true });
  writeFileSync(join(project, 'eda/dual-kicad/dual-kicad.kicad_sch'), '(kicad_sch)');
  writeFileSync(join(project, 'eda/dual-kicad/dual-kicad.kicad_pcb'), '(kicad_pcb)');
  mkdirSync(join(project, 'eda/dual-easyeda'), { recursive: true });
  writeFileSync(join(project, 'eda/dual-easyeda/dual-easyeda.eprj3'), '{}\n');
  return project;
};

const summaryFor = (projectDir: string): ProjectSummary => {
  const root = join(projectDir, '..');
  const summary = findProject([root], 'dual-eda', null);
  if (!summary) throw new Error('summary not found for dual-eda');
  return summary;
};

describe('variant-scoped EDA config', () => {
  it('resolves project defaults and per-variant meta.eda overrides', () => {
    const project = setup('eda-resolve');
    const base = resolveEffectiveEda(project);
    expect(base).toMatchObject({
      variant: null,
      adapters: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' },
      project_dir: 'eda/default',
      git_policy: 'ignore',
      project_name: 'dual-eda',
    });
    const kicad = resolveEffectiveEda(project, { variant: 'kicad-variant' });
    expect(kicad).toMatchObject({
      variant: 'kicad-variant',
      adapters: { schematic: 'kicad', pcb: 'kicad' },
      project_dir: 'eda/dual-kicad',
      git_policy: 'track',
      project_name: 'dual-eda',
    });
    const easyeda = resolveEffectiveEda(project, { variant: 'easyeda-variant' });
    expect(easyeda).toMatchObject({
      adapters: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' },
      project_dir: 'eda/dual-easyeda',
      project_name: 'dual-easyeda',
    });
  });

  it('reports readiness from the selected variant manifest entry and project name', () => {
    const project = setup('eda-emit');
    const kicadSch = schematicEmitReport(project, 'kicad-variant');
    expect(kicadSch).toMatchObject({
      variant: 'kicad-variant',
      adapter: 'kicad',
      projectDir: 'eda/dual-kicad',
      status: 'ready',
      revision: 'pcb-v2.1',
    });
    const easySch = schematicEmitReport(project, 'easyeda-variant');
    expect(easySch).toMatchObject({
      variant: 'easyeda-variant',
      adapter: 'easyeda-mcp',
      projectDir: 'eda/dual-easyeda',
      indexPath: 'eda/dual-easyeda/dual-easyeda.eprj3',
      indexExists: true,
      status: 'ready',
    });
    expect(pcbEmitReport(project, 'kicad-variant')).toMatchObject({
      variant: 'kicad-variant',
      adapter: 'kicad',
      schematicReady: true,
      revision: 'draft-kicad',
      pcbStatus: 'routed-draft',
      pcbSource: 'eda/dual-kicad/dual-kicad.kicad_pcb',
      pcbPath: 'eda/dual-kicad/dual-kicad.kicad_pcb',
      pcbExists: true,
      status: 'missing-exports',
    });
  });

  it('syncs exports only into the selected variant manifest entry', () => {
    const project = setup('eda-sync');
    const src = join(project, 'tmp-fab.zip');
    writeFileSync(src, 'gerber-bytes');
    syncPcbExports(project, {
      revision: '2026-12-19-kicad',
      files: [{ src, kind: 'gerber', destName: 'board.zip' }],
      variant: 'kicad-variant',
      // The stub PCB cannot pass the fabrication gate; this test is about manifest scoping.
      fabCheckWaiver: 'stub board',
    });
    const manifest = parseYaml(readFileSync(join(project, 'eda/manifest.yaml'), 'utf8')) as Record<string, any>;
    expect(manifest.exports).toEqual([]);
    expect(manifest.variants['kicad-variant'].exports).toHaveLength(1);
    expect(manifest.variants['easyeda-variant'].exports).toEqual([]);
    expect(pcbEmitReport(project, 'kicad-variant').gerberPresent).toBe(true);
    // The waiver lets the files in; it does not make the failing board ready.
    expect(pcbEmitReport(project, 'kicad-variant')).toMatchObject({ status: 'draft', fabCheck: { status: 'fail' } });
    expect(pcbEmitReport(project, 'easyeda-variant').gerberPresent).toBe(false);
  });

  it('prefers the selected variant adapter, project dir and manifest in workspace overview', () => {
    const project = setup('eda-overview');
    const summary = summaryFor(project);
    const kicad = readWorkspaceOverview(summary, null, { variantId: 'kicad-variant' });
    expect(kicad.effectiveEda).toMatchObject({
      variant: 'kicad-variant',
      adapters: { schematic: 'kicad', pcb: 'kicad' },
      projectDir: 'eda/dual-kicad',
      gitPolicy: 'track',
    });
    expect(kicad.schematic?.adapter).toBe('kicad');
    expect(kicad.schematic?.projectPath).toBe('eda/dual-kicad');
    expect(kicad.pcb?.revision).toBe('draft-kicad');
    expect(kicad.pcbReadiness?.variant).toBe('kicad-variant');

    const easyeda = readWorkspaceOverview(summary, null, { variantId: 'easyeda-variant' });
    expect(easyeda.effectiveEda).toMatchObject({
      adapters: { schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' },
      projectDir: 'eda/dual-easyeda',
    });
    expect(easyeda.schematic?.adapter).toBe('easyeda-mcp');
    expect(easyeda.schematic?.projectPath).toBe('eda/dual-easyeda');
    expect(easyeda.pcbReadiness?.variant).toBe('easyeda-variant');
  });

  it('validates meta.eda and variant manifest entries', () => {
    const project = setup('eda-validate');
    const clean = validateProject(project).findings.filter((f) => f.code.startsWith('EDA_'));
    expect(clean).toEqual([]);

    writeFileSync(join(project, 'circuits/kicad-variant.yaml'), KICAD_VARIANT.replace('pcb: kicad', 'pcb: eagle'));
    const invalidMeta = validateProject(project).findings.map((f) => f.code);
    expect(invalidMeta).toContain('EDA_VARIANT_ADAPTER_INVALID');
    writeFileSync(join(project, 'circuits/kicad-variant.yaml'), KICAD_VARIANT);

    const manifest = parseYaml(readFileSync(join(project, 'eda/manifest.yaml'), 'utf8')) as Record<string, any>;
    manifest.variants['kicad-variant'].project_dir = 'eda/wrong-dir';
    manifest.variants['kicad-variant'].adapter = 'easyeda-mcp';
    writeFileSync(join(project, 'eda/manifest.yaml'), stringifyYaml(manifest));
    const badManifest = validateProject(project).findings;
    expect(badManifest.map((f) => f.code)).toContain('EDA_PROJECT_DIR_MISMATCH');
    expect(badManifest.map((f) => f.code)).toContain('EDA_VARIANT_ADAPTER_MISMATCH');

    delete manifest.variants['kicad-variant'];
    writeFileSync(join(project, 'eda/manifest.yaml'), stringifyYaml(manifest));
    const missing = validateProject(project).findings;
    expect(missing.map((f) => f.code)).toContain('EDA_VARIANT_MANIFEST_MISSING');
  });
});
