import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TOOL_NAMES, runOperation } from '../src/harness/operations/index.ts';
import { makeTempProject, validateProject } from '../src/harness/project';
import { sha256Artifact } from '../src/harness/tool-log';

const ROOT = join(import.meta.dirname, '..');
const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const readEvents = (projectDir: string): Array<Record<string, unknown>> =>
  readFileSync(join(projectDir, 'events/tool.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as Record<string, unknown>);

const run = (name: string, input: unknown) => runOperation(name, input, { repoRoot: ROOT, caller: 'mcp' });

describe('desk and migration operations auto-log artifacts', () => {
  it('logs desk commit, restore and label with artifact sha256', async () => {
    expect(TOOL_NAMES.filter((name) => name.startsWith('hwb_bom_'))).toContain('hwb_bom_migrate');
    const project = track(makeTempProject({ name: 'desk-ops-log' }));
    mkdirSync(join(project, 'circuits'), { recursive: true });
    const circuit = join(project, 'circuits/prototype-v1.yaml');
    writeFileSync(circuit, 'name: Desk ops\nparts:\n  R1: { type: resistor, value: 1k }\nnets: {}\n');

    const commit = await run('hwb_desk_commit', {
      projectDir: project,
      variant: 'prototype-v1',
      message: 'agent layout edit',
    });
    expect(commit.ok).toBe(true);
    const firstId = (commit.structured.version as { id: string }).id;

    writeFileSync(circuit, 'name: Desk ops\nparts:\n  R1: { type: resistor, value: 2k }\nnets: {}\n');
    const restored = await run('hwb_desk_restore', {
      projectDir: project,
      variant: 'prototype-v1',
      versionId: firstId,
    });
    expect(restored.ok).toBe(true);

    const labelled = await run('hwb_desk_label', {
      projectDir: project,
      variant: 'prototype-v1',
      versionId: firstId,
      label: 'baseline',
    });
    expect(labelled.ok).toBe(true);

    const events = readEvents(project);
    expect(events.map((event) => event.tool)).toEqual(['hwb_desk_commit', 'hwb_desk_restore', 'hwb_desk_label']);
    const commitOut = events[0]!.outputs as { artifact: string; sha256: string };
    expect(commitOut.artifact).toBe('circuits/prototype-v1.yaml');
    expect(commitOut.sha256).toBe(sha256Artifact(circuit));
    expect((events[2]!.outputs as { artifact: string }).artifact).toBe('.hwb/desk-history/prototype-v1/index.jsonl');
    expect(validateProject(project).findings.filter((finding) => finding.code.startsWith('JSONL'))).toEqual([]);
  });

  it('logs bom migrate with hashed migrated artifacts', async () => {
    const project = track(makeTempProject({ name: 'bom-migrate-log' }));
    mkdirSync(join(project, 'bom/versions'), { recursive: true });
    writeFileSync(
      join(project, 'bom/versions/2026-12-19-a.yaml'),
      'revision: 2026-12-19-a\nreason: "legacy"\nitems:\n  - { ref: U1, mpn: TL072CP, qty: 1 }\n',
    );
    writeFileSync(
      join(project, 'bom/current.yaml'),
      'revision: 2026-12-19-a\nreason: "legacy"\nsince: "2026-12-19T00:00:00Z"\n',
    );
    const migrated = await run('hwb_bom_migrate', { projectDir: project });
    expect(migrated.ok).toBe(true);
    expect(migrated.structured).toMatchObject({ migrated: true });
    const event = readEvents(project).at(-1)!;
    expect(event.tool).toBe('hwb_bom_migrate');
    const outputs = event.outputs as {
      artifact?: string;
      sha256?: string;
      artifacts: Array<{ path: string; sha256: string }>;
    };
    expect(outputs.artifacts.length).toBeGreaterThan(0);
    for (const artifact of outputs.artifacts) {
      expect(artifact.sha256).toBe(sha256Artifact(join(project, artifact.path)));
    }
    if (outputs.artifact) {
      expect(outputs.sha256).toBe(sha256Artifact(join(project, outputs.artifact)));
    }
  });
});
