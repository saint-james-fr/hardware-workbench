import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  HEA_REPORT_DIR,
  buildHeaStatus,
  formatHeaStatusMarkdown,
  heaCalculatorArgsFromInput,
  readHeaCatalog,
  runHeaCalculator,
} from '../src/harness/hea';
import { buildContext, formatContextMarkdown, makeTempProject, validateProject } from '../src/harness/project';
import { buildStatus, formatPrimeMarkdown, formatStatusMarkdown, primeProject } from '../src/harness/status';

const ROOT = join(import.meta.dirname, '..');
const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const runHwb = (args: string[]) =>
  spawnSync(join(ROOT, 'node_modules/.bin/tsx'), [join(ROOT, 'scripts/hwb.ts'), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
  });

const auditReport = (statusLine = '🟡 PASSED WITH WARNINGS') =>
  [
    '# Schematic Electrical Audit Report',
    '',
    '**Project Name:** test project',
    '**Revision:** pcb-v2.1',
    '**Date:** 2026-12-19',
    '**Auditor:** Hardware Engineering Assistant (HEA)',
    `**Overall Status:** ${statusLine}`,
    '',
    '- [VERIFIED FACT] pinout verified',
    '- [MANUFACTURING RISK] verify footprint',
  ].join('\n');

describe('HEA reference integration', () => {
  it('exposes the vendored HEA catalog (11 skills, 2 templates, 3 calculators)', () => {
    const catalog = readHeaCatalog();
    expect(catalog.source).toBe('docs/workbench/hea');
    expect(catalog.skills).toHaveLength(11);
    expect(catalog.templates.map((template) => template.name).sort()).toEqual([
      'dfm-report-template',
      'electrical-audit-template',
    ]);
    expect(catalog.calculators.map((calculator) => calculator.id).sort()).toEqual(['ampacity', 'cpwg', 'thermal-tj']);
    expect(catalog.skills.map((skill) => skill.name)).toEqual(
      expect.arrayContaining(['schematic-review-audit', 'industrial-emc-and-isolation', 'pcb-dfm-jlcpcb']),
    );
  });

  it('tracks report presence, status, tags and staleness for a variant', () => {
    const project = track(makeTempProject({ name: 'hea-status' }));
    const before = buildHeaStatus(project, 'prototype-v1');
    expect(before.ready).toBe(false);
    expect(before.recommended[0]).toMatchObject({
      kind: 'electrical-audit',
      path: `${HEA_REPORT_DIR}/prototype-v1-electrical-audit.md`,
      present: false,
    });
    expect(before.advisory.join('\n')).toMatch(/No HEA electrical audit report/);

    mkdirSync(join(project, HEA_REPORT_DIR), { recursive: true });
    const reportPath = join(project, HEA_REPORT_DIR, 'prototype-v1-electrical-audit.md');
    writeFileSync(reportPath, auditReport());
    const present = buildHeaStatus(project, 'prototype-v1');
    expect(present.ready).toBe(true);
    expect(present.reports).toHaveLength(1);
    expect(present.reports[0]).toMatchObject({
      path: `${HEA_REPORT_DIR}/prototype-v1-electrical-audit.md`,
      kind: 'electrical-audit',
      variant: 'prototype-v1',
      revision: 'pcb-v2.1',
      status: '🟡 PASSED WITH WARNINGS',
      stale: false,
    });
    expect(present.reports[0]!.tags).toMatchObject({ verifiedFact: 1, manufacturingRisk: 1 });
    expect(formatHeaStatusMarkdown(present)).toContain('Electrical audit:** present');

    const oldTime = new Date(Date.now() - 60_000);
    utimesSync(reportPath, oldTime, oldTime);
    const circuit = join(project, 'circuits/prototype-v1.yaml');
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(circuit, '# touched\nname: prototype\nparts: {}\nnets: {}\n');
    writeFileSync(circuit, '# touched after report\n' + readFileSync(circuit, 'utf8'));
    const stale = buildHeaStatus(project, 'prototype-v1');
    expect(stale.ready).toBe(false);
    expect(stale.reports[0]!.stale).toBe(true);
    expect(stale.advisory.join('\n')).toMatch(/older than circuits\/prototype-v1\.yaml/);
  });

  it('surfaces HEA status in context, status, prime and CLI', () => {
    const project = track(makeTempProject({ name: 'hea-surface' }));
    const context = buildContext(project);
    expect(context.hea.catalog.skills).toHaveLength(11);
    expect(formatContextMarkdown(context)).toContain('## HEA reference & advisory');
    const status = buildStatus(project);
    expect(status.hea.recommended).toHaveLength(2);
    expect(formatStatusMarkdown(status)).toContain('## HEA reference');
    const prime = primeProject(project);
    expect(prime.skills).toContain('hardware-engineering-assistant');
    expect(formatPrimeMarkdown(prime)).toContain('HEA:');

    const list = runHwb(['hea', 'list', '--json']);
    expect(list.status).toBe(0);
    expect((JSON.parse(list.stdout) as { skills: unknown[] }).skills).toHaveLength(11);
    const heaStatus = runHwb(['hea', 'status', '--project', project, '--json']);
    expect(heaStatus.status).toBe(0);
    expect((JSON.parse(heaStatus.stdout) as { recommended: unknown[] }).recommended).toHaveLength(2);
  });

  it('runs deterministic HEA calculators through the harness and CLI', () => {
    const args = heaCalculatorArgsFromInput('ampacity', { current: 1.5, deltaT: 10, copperOz: 1 });
    expect(args).toEqual(['-i', '1.5', '-dt', '10', '-oz', '1']);
    const result = runHeaCalculator('ampacity', args);
    expect(result.ok).toBe(true);
    expect(result.stdout).toContain('IPC-2152 Trace Width Calculation');
    expect(result.stdout).toMatch(/Required Width:\s+\d+\.\d{3} mm/);
    expect(() => heaCalculatorArgsFromInput('ampacity', { bogus: 1 })).toThrow(/Unknown argument/);
    expect(() => runHeaCalculator('ampacity', ['--bogus', '1'])).toThrow(/Unknown flag/);

    const cli = runHwb([
      'hea',
      'calc',
      'thermal-tj',
      '--vin',
      '12',
      '--vout',
      '3.3',
      '--iout',
      '0.3',
      '--pkg',
      'sot-223',
    ]);
    expect(cli.status).toBe(0);
    expect(cli.stdout).toContain('Thermal & Power Dissipation Analysis');
    expect(cli.stdout).toMatch(/Status:\s+\[(PASS|WARNING|CRITICAL FAIL)\]/);
  }, 20_000);

  it('validates variant-scoped BOM revision links in eda/manifest.yaml', () => {
    const project = track(makeTempProject({ name: 'bom-link' }));
    writeFileSync(
      join(project, 'hwb.yaml'),
      [
        'name: bom-link',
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
      join(project, 'circuits/prototype-v1.yaml'),
      [
        'name: pcb variant',
        'meta:',
        '  layout: netlist',
        '  eda:',
        '    adapters: { schematic: kicad, pcb: kicad }',
        '    project_dir: eda/kicad',
        'parts: {}',
        'nets: {}',
        '',
      ].join('\n'),
    );
    writeFileSync(join(project, 'spec/benchmark.md'), '# benchmark\n\n- reference pass\n');
    mkdirSync(join(project, 'eda/kicad'), { recursive: true });
    writeFileSync(join(project, 'eda/kicad/kicad.kicad_sch'), '(kicad_sch)');
    const manifestPath = join(project, 'eda/manifest.yaml');
    const writeManifest = (bomRevision: string, pcbRevision?: string) =>
      writeFileSync(
        manifestPath,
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
          '      source: eda/kicad/kicad.kicad_sch',
          '      revision: pcb-v2.1',
          `      bom_revision: ${bomRevision}`,
          ...(pcbRevision ? ['    pcb:', `      bom_revision: ${pcbRevision}`] : []),
          '    exports: []',
          '',
        ].join('\n'),
      );
    const codes = () => validateProject(project).findings.map((finding) => finding.code);
    writeManifest('not-a-rev');
    expect(codes()).toContain('EDA_BOM_REVISION_INVALID');

    writeManifest('2026-12-19-a');
    expect(codes()).toContain('EDA_BOM_REVISION_MISSING');

    mkdirSync(join(project, 'bom/variants/prototype-v1/versions'), { recursive: true });
    const rev = (version: string) =>
      writeFileSync(
        join(project, `bom/variants/prototype-v1/versions/${version}.yaml`),
        `revision: ${version}\nreason: test\nsince: "2026-12-19T00:00:00Z"\nitems: []\n`,
      );
    rev('2026-12-19-a');
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'variant: prototype-v1\nrevision: 2026-12-19-a\nreason: test\nsince: "2026-12-19T00:00:00Z"\n',
    );
    expect(codes().filter((code) => code.startsWith('EDA_BOM_REVISION'))).toEqual([]);

    rev('2026-12-19-b');
    writeFileSync(
      join(project, 'bom/variants/prototype-v1/current.yaml'),
      'variant: prototype-v1\nrevision: 2026-12-19-b\nreason: pcb edit\nsince: "2026-12-19T00:00:00Z"\n',
    );
    const stale = validateProject(project).findings;
    const staleFinding = stale.find((finding) => finding.code === 'EDA_BOM_REVISION_STALE');
    expect(staleFinding?.severity).toBe('warning');
    expect(staleFinding?.message).toContain('2026-12-19-b');
    expect(formatPrimeMarkdown(primeProject(project))).toContain('hardware-engineering-assistant');
  });
});
