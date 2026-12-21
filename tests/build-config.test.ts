import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProject, makeTempProject, validateProject } from '../src/harness/project';
import { findProject, projectDetail } from '../src/harness/project-registry';
import { resolveVariantBuildConfig } from '../src/harness/build-config';
import { readWorkspaceOverview } from '../src/harness/workspace/read-model';
import { createWorkspaceVariant, updateWorkspaceProjectConfig } from '../src/harness/workspace/commands';
import { resolveEffectiveBuildConfig } from '../src/shared/build-config';
import { compileFromYaml } from '../src/engine/compile/pipeline';
import { drawSchematic } from '../src/engine/schematic/schematic';
import { partRef } from '../src/shared/refs';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const writeVariant = (dir: string, id: string, meta: string, body = 'parts: {}\nnets: {}\n'): void => {
  mkdirSync(join(dir, 'circuits'), { recursive: true });
  writeFileSync(join(dir, `circuits/${id}.yaml`), `name: ${id}\nmeta:\n${meta}${body}`, 'utf8');
};

const writeBom = (dir: string, variant: string, extraItem: string): void => {
  const rel = `bom/variants/${variant}`;
  mkdirSync(join(dir, `${rel}/versions`), { recursive: true });
  writeFileSync(
    join(dir, `${rel}/current.yaml`),
    `variant: ${variant}\nrevision: 2026-12-19-a\nreason: test\nsince: 2026-12-19T00:00:00Z\n`,
    'utf8',
  );
  writeFileSync(
    join(dir, `${rel}/versions/2026-12-19-a.yaml`),
    [
      'revision: 2026-12-19-a',
      `variant: ${variant}`,
      'reason: test',
      'since: 2026-12-19T00:00:00Z',
      'items:',
      '  - { ref: R1, mpn: "10k", qty: 1, description: "resistor" }',
      `  - ${extraItem}`,
      '',
    ].join('\n'),
    'utf8',
  );
};

describe('build configuration resolver', () => {
  it('inherits project defaults and lets variant overrides win', () => {
    const fromMedium = resolveEffectiveBuildConfig({ buildMedium: 'pcb' });
    expect(fromMedium.buildMedium).toBe('pcb');
    expect(fromMedium.buildMediumSource).toBe('project');
    expect(fromMedium.deskMode).toBe('skip');
    expect(fromMedium.deskSource).toBe('build_medium');

    const deskOverride = resolveEffectiveBuildConfig({ buildMedium: 'pcb' }, { layout: 'desk' });
    expect(deskOverride.deskSkipped).toBe(false);
    expect(deskOverride.deskSource).toBe('variant');

    const mixed = resolveEffectiveBuildConfig(
      { buildMedium: 'pcb' },
      { buildMedium: 'perfboard', assembly: { smd: 'breakout', breakouts: ['bob-13655'] } },
    );
    expect(mixed.buildMedium).toBe('perfboard');
    expect(mixed.buildMediumSource).toBe('variant');
    expect(mixed.deskMode).toBe('auto');
    expect(mixed.assembly).toEqual({ smd: 'breakout', breakouts: ['bob-13655'] });
    expect(mixed.assemblySource).toBe('variant');

    const projectSkip = resolveEffectiveBuildConfig({ buildMedium: 'perfboard', deskMode: 'skip' });
    expect(projectSkip.deskSkipped).toBe(true);
    expect(projectSkip.deskSource).toBe('project');

    const explicitAuto = resolveEffectiveBuildConfig({ buildMedium: 'pcb', deskMode: 'skip' }, { desk: 'auto' });
    expect(explicitAuto.deskSkipped).toBe(false);
    expect(explicitAuto.deskSource).toBe('variant');
  });
});

describe('project scaffold + workspace config', () => {
  it('makes a build_medium: pcb project desk-skipped across registry, overview and validate', () => {
    const base = mkdtempSync(join(tmpdir(), 'hwb-buildcfg-'));
    temps.push(base);
    const project = createProject(join(base, 'pcb-only'), {
      name: 'pcb-only',
      buildMedium: 'pcb',
      variantName: 'prototype-v1',
    });
    expect(readFileSync(join(project, 'hwb.yaml'), 'utf8')).toContain('build_medium: pcb');
    const { findings } = validateProject(project);
    expect(findings.some((finding) => finding.code === 'DESK_BREDBORD_SKIPPED' && finding.severity === 'info')).toBe(
      true,
    );
    const summary = findProject([base], 'pcb-only', null)!;
    expect(summary.variants[0]!.deskLayoutMode).toBe('skip');
    expect(summary.variants[0]!.buildMedium).toBe('pcb');
    const overview = readWorkspaceOverview(summary, null, { variantId: 'prototype-v1' });
    expect(overview.buildConfig?.effective.deskSkipped).toBe(true);
    const stage = overview.stages.find((row) => row.id === 'bredbord')!;
    expect(stage.state).toBe('skipped');
    expect(stage.href).toContain('page=pcb');
  });

  it('writes project/variant overrides from the workspace config command and supports variant creation overrides', () => {
    const project = track(makeTempProject({ name: 'cfg-edit', buildMedium: 'pcb', variantName: 'v1' }));
    updateWorkspaceProjectConfig(project, {
      project: { deskMode: 'skip' },
      variant: { id: 'v1', buildMedium: 'perfboard', assembly: { smd: 'breakout', breakouts: ['bob-1'] } },
    });
    const effective = resolveVariantBuildConfig(project, 'v1');
    expect(effective.buildMedium).toBe('perfboard');
    expect(effective.deskSkipped).toBe(true);
    expect(effective.assembly.smd).toBe('breakout');
    expect(readFileSync(join(project, 'circuits/v1.yaml'), 'utf8')).toContain('build_medium: perfboard');

    createWorkspaceVariant(project, { id: 'v2', deskMode: 'auto' });
    expect(resolveVariantBuildConfig(project, 'v2').deskSkipped).toBe(false);
    expect(readFileSync(join(project, 'circuits/v2.yaml'), 'utf8')).toContain('desk: auto');
    const detail = projectDetail(findProject([join(project, '..')], 'cfg-edit', null)!);
    expect(detail.variants.find((variant) => variant.id === 'v2')!.deskLayoutMode).toBe('auto');
  });
});

describe('per-variant BOM rules + variant meta validation', () => {
  it('evaluates breakout BOM warnings against the variant build medium and declared assembly', () => {
    const project = track(makeTempProject({ name: 'mixed-bom', buildMedium: 'pcb' }));
    writeVariant(project, 'pcb-v', '  layout: netlist\n');
    writeVariant(
      project,
      'perf-v',
      '  layout: desk\n  build_medium: perfboard\n  assembly:\n    smd: breakout\n    breakouts: [bob-13655]\n',
    );
    const bobItem = '{ ref: BOB1, mpn: BOB-13655, qty: 1, kind: breakout, needed_qty: 1, description: adapter }';
    writeBom(project, 'pcb-v', bobItem);
    writeBom(project, 'perf-v', bobItem);
    let findings = validateProject(project).findings.filter((f) => f.code === 'BOM_BREAKOUT_ON_PCB');
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('warning');
    expect(findings[0]!.ref).toContain('pcb-v');

    // Declaring mixed assembly on a PCB variant downgrades the rule to info.
    writeVariant(project, 'pcb-v', '  layout: netlist\n  assembly:\n    smd: mixed\n    breakouts: [bob-13655]\n');
    findings = validateProject(project).findings.filter((f) => f.code === 'BOM_BREAKOUT_ON_PCB');
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('info');
  });

  it('validates variant meta, module references and breakout module records', () => {
    const project = track(makeTempProject({ name: 'meta-check' }));
    writeVariant(
      project,
      'bad',
      ['  build_medium: toaster', '  assembly:', '    smd: glue', '    breakouts: [missing-bob]', ''].join('\n'),
      'parts:\n  U1: { type: dip, part: "TLP2355", pins: 6, module: also-missing }\nnets: {}\n',
    );
    const codes = validateProject(project).findings.map((f) => f.code);
    expect(codes).toContain('VARIANT_BUILD_MEDIUM_INVALID');
    expect(codes).toContain('VARIANT_ASSEMBLY_SMD_INVALID');
    expect(codes).toContain('ASSEMBLY_BREAKOUT_MISSING');
    expect(codes).toContain('CIRCUIT_MODULE_MISSING');
  });
});

describe('PCB-only live schematic', () => {
  it('draws all parts and declared nets from a desk-skipped netlist (including SMD generic packages)', () => {
    const yaml = `name: pcb-fixture
meta:
  layout: netlist
parts:
  U1:
    type: dip
    part: "TLP2355(TPL,E)"
    pins: 6
  R1:
    type: resistor
    value: 1k
  C1:
    type: cap-ceramic
    value: 100n
nets:
  VCC: [U1.6, R1.1]
  SIG: [R1.2, C1.1]
  GND: [C1.2, U1.4]
`;
    const compiled = compileFromYaml(yaml);
    expect(compiled.doc.parts).toHaveLength(3);
    expect(compiled.doc.compileMeta?.deskSkipped).toBe(true);
    const sch = drawSchematic(compiled.doc, {
      refOf: (id) => partRef(compiled.doc, id),
      title: 'PCB fixture',
      date: '1 January 2026',
    });
    expect(sch.sheets.length).toBeGreaterThan(0);
    expect(
      sch.sheets
        .flatMap((sheet) => sheet.parts)
        .map((part) => part.id)
        .sort(),
    ).toEqual(['C1', 'R1', 'U1']);
    expect(sch.nets.map((net) => net.name)).toEqual(expect.arrayContaining(['VCC', 'SIG', 'GND']));
  });
});
