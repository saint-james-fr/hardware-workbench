import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject } from '../src/harness/project';
import { findProject } from '../src/harness/project-registry';
import { readBenchWorkspace } from '../src/harness/workspace-data';
import { parseDebugScenarioYaml } from '../src/shared/debug-scenarios';

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const scenarioYaml = (id: string, variant?: string): string =>
  [
    `id: ${id}`,
    `title: ${id} scenario`,
    'created_by: agent',
    ...(variant ? [`variant: ${variant}`] : []),
    'steps:',
    '  - step: 1',
    '    title: check',
    '',
  ].join('\n');

describe('bench scenarios scoped by variant', () => {
  it('parses the optional variant field and rejects an empty one', () => {
    const ok = parseDebugScenarioYaml(scenarioYaml('a', 'prototype-v1'));
    expect(ok.ok && ok.scenario.variant).toBe('prototype-v1');
    const bad = parseDebugScenarioYaml(
      'id: a\ntitle: a\ncreated_by: agent\nvariant: ""\nsteps:\n  - step: 1\n    title: x\n',
    );
    expect(bad.ok).toBe(false);
  });

  it('shows a variant only its own scenarios plus project-wide ones', () => {
    const project = makeTempProject({ name: 'bench-variant-scope', variantName: 'prototype-v1' });
    temps.push(join(project, '..'));
    const dir = join(project, 'reports/debug-scenarios');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'a-proto.yaml'), scenarioYaml('a-proto', 'prototype-v1'));
    writeFileSync(join(dir, 'b-rev2.yaml'), scenarioYaml('b-rev2', 'rev-2'));
    writeFileSync(join(dir, 'common.yaml'), scenarioYaml('common'));
    const summary = findProject([join(project, '..')], project.split('/').filter(Boolean).at(-1)!, null);
    if (!summary) throw new Error('summary not found');

    const ids = (variant?: string) =>
      readBenchWorkspace(summary, variant === undefined ? {} : { variant }).scenarios.map((s) => s.id);
    expect(ids()).toEqual(['a-proto', 'b-rev2', 'common']);
    expect(ids('prototype-v1')).toEqual(['a-proto', 'common']);
    expect(ids('rev-2')).toEqual(['b-rev2', 'common']);
    expect(readBenchWorkspace(summary, { variant: 'rev-2' }).defaultScenarioId).toBe('b-rev2');
  });
});
