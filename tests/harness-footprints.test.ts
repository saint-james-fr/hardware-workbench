import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { checkFootprints } from '../src/harness/footprints';
import { makeTempProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const setup = (manifest: string): string => {
  const project = track(makeTempProject({ name: 'fp-check' }));
  writeFileSync(
    join(project, 'hwb.yaml'),
    [
      'name: fp-check',
      'mode: full',
      'adapters:',
      '  schematic: kicad',
      '  pcb: kicad',
      'visualizer:',
      '  repo: /x',
      '  circuits_dir: circuits',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(project, 'circuits/kicad-v.yaml'),
    [
      'name: kicad variant',
      'meta:',
      '  layout: netlist',
      '  eda:',
      '    adapters: { schematic: kicad, pcb: kicad }',
      '    project_dir: eda/kicad',
      'parts:',
      '  R1: { type: resistor, value: "1k" }',
      '  J1: { type: jack-3.5mm, terminals: [tip, sleeve] }',
      '  RV1: { type: potentiometer, value: 10k }',
      'nets: {}',
      '',
    ].join('\n'),
  );
  writeFileSync(join(project, 'spec/footprint-assignments.yaml'), manifest);
  return project;
};

const KICAD_MANIFEST = [
  'version: 2',
  'variants:',
  '  kicad-v:',
  '    adapter: kicad',
  '    project_lib: eda/kicad/Clocker.pretty',
  'groups:',
  '  - refs: [R1]',
  '    mpn: 1k 0603',
  '    kicad: { footprint: "Resistor_SMD:R_0603_1608Metric", status: ready, source: kicad-stock }',
  '    easyeda: { status: online, lcsc: C21190, footprint: 0603 }',
  '  - refs: [J1]',
  '    mpn: Switchcraft 35RAPC2AH3',
  '    kicad: { footprint: "Clocker:Jack_Switchcraft_35RAPC2AH3_RA", status: ready, source: project-lib }',
  '    easyeda: { status: create-custom, note: "Create from Switchcraft drawing" }',
  '  - refs: [RV1]',
  '    mpn: Alpha B10K Tall Trimmer 9mm',
  '    kicad: { footprint: "Clocker:Alpha_Tall_Trimmer_B10K", status: ready, source: project-lib }',
  '    easyeda: { status: ready, source: user-lib, note: "reuse move_your_bibi footprint" }',
  '',
].join('\n');

describe('footprints manifest check', () => {
  it('validates complete per-EDA footprint coverage for a variant', () => {
    const project = setup(KICAD_MANIFEST);
    const report = checkFootprints(project, 'kicad-v');
    expect(report.status).toBe('ok');
    expect(report).toMatchObject({
      exists: true,
      variant: 'kicad-v',
      adapter: 'kicad',
      eda: 'kicad',
      totalRefs: 3,
      coveredRefs: 3,
      counts: { ready: 3, online: 0, createCustom: 0 },
      problems: [],
    });
    expect(report.entries.map((entry) => entry.ref).sort()).toEqual(['J1', 'R1', 'RV1']);
  });

  it('flags missing refs, invalid status, missing custom guidance, and unknown refs', () => {
    const broken = [
      'version: 2',
      'variants:',
      '  kicad-v:',
      '    adapter: kicad',
      'groups:',
      '  - refs: [R1, R99]',
      '    kicad: { footprint: R_0603, status: not-a-status }',
      '  - refs: [J1]',
      '    kicad: { status: create-custom }',
      '',
    ].join('\n');
    const project = setup(broken);
    const report = checkFootprints(project, 'kicad-v');
    const codes = report.problems.map((problem) => problem.code);
    expect(report.status).toBe('needs-review');
    expect(codes).toContain('FOOTPRINT_STATUS');
    expect(codes).toContain('FOOTPRINT_CUSTOM_GUIDANCE');
    expect(codes).toContain('FOOTPRINT_REF_UNMAPPED');
    expect(codes).toContain('FOOTPRINT_UNKNOWN_REF');
  });

  it('uses the groups of the variant itself when it declares them', () => {
    const own = KICAD_MANIFEST.replace(
      '    project_lib: eda/kicad/Clocker.pretty',
      '    groups:\n      - refs: [R1]\n        kicad: { footprint: "Resistor_SMD:R_1206_3216Metric", status: ready }',
    );
    const report = checkFootprints(setup(own), 'kicad-v');
    expect(report.entries).toMatchObject([{ ref: 'R1', footprint: 'Resistor_SMD:R_1206_3216Metric' }]);
    expect(report.problems.map((p) => p.ref)).toEqual(['J1', 'RV1']); // nothing inherited from another package set
  });

  it('reports missing file and missing variant entry', () => {
    const project = setup(KICAD_MANIFEST);
    const missingVariant = checkFootprints(project, 'other-v');
    expect(missingVariant.problems.map((problem) => problem.code)).toContain('FOOTPRINT_VARIANT_MISSING');
    rmSync(join(project, 'spec/footprint-assignments.yaml'));
    const missing = checkFootprints(project, 'kicad-v');
    expect(missing.status).toBe('missing');
    expect(missing.problems[0]?.code).toBe('FOOTPRINT_FILE_MISSING');
  });
});
