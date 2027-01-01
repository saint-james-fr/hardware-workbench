import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runOperation } from '../src/harness/operations/index.ts';
import { makeTempProject } from '../src/harness/project';
import { runHwb } from './helpers/cli';

const ROOT = join(import.meta.dirname, '..');

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const run = (name: string, input: unknown) => runOperation(name, input, { repoRoot: ROOT, caller: 'mcp' });

describe('project file operations', () => {
  it('reads and writes spec, notes, bench scenarios and variant netlists with safe-path guards', async () => {
    const project = track(makeTempProject({ name: 'file-ops' }));
    const goals = await run('hwb_project_file_read', { projectDir: project, path: 'spec/goals.md' });
    expect(goals.ok).toBe(true);
    expect(goals.text).toContain('#');
    expect(goals.structured).toMatchObject({ path: 'spec/goals.md' });

    const spec = '# Goals\n\nWrite through MCP.\n';
    const specWrite = await run('hwb_project_file_write', {
      projectDir: project,
      path: 'spec/goals.md',
      content: spec,
    });
    expect(specWrite.ok).toBe(true);
    expect(specWrite.text).toContain('Wrote spec/goals.md');
    expect(readFileSync(join(project, 'spec/goals.md'), 'utf8')).toBe(spec);
    const toolEvents = readFileSync(join(project, 'events/tool.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { tool: string; outputs?: { artifact?: string } });
    expect(toolEvents.at(-1)).toMatchObject({
      tool: 'hwb_project_file_write',
      outputs: { artifact: 'spec/goals.md' },
    });

    const notes = await run('hwb_project_file_write', {
      projectDir: project,
      path: 'notes/notes.md',
      content: 'Bench note\n',
    });
    expect(notes.ok).toBe(true);
    expect(readFileSync(join(project, 'notes/notes.md'), 'utf8')).toBe('Bench note\n');

    const scenario = await run('hwb_project_file_write', {
      projectDir: project,
      path: 'reports/debug-scenarios/boot.yaml',
      content: 'id: boot\nsteps:\n  - id: s1\n    title: Check rail\n    kind: observe\n',
    });
    expect(scenario.ok).toBe(true);
    expect(existsSync(join(project, 'reports/debug-scenarios/boot.yaml'))).toBe(true);

    const blocked = await Promise.all([
      run('hwb_project_file_write', { projectDir: project, path: 'hwb.yaml', content: 'x' }),
      run('hwb_project_file_write', { projectDir: project, path: 'locks/u1.yaml', content: 'x' }),
      run('hwb_project_file_write', { projectDir: project, path: 'events/tool.jsonl', content: 'x' }),
      run('hwb_project_file_write', { projectDir: project, path: '../escape.md', content: 'x' }),
      run('hwb_project_file_read', { projectDir: project, path: '../escape.md' }),
    ]);
    for (const result of blocked) {
      expect(result.ok).toBe(false);
      expect(result.isError).toBe(true);
    }
  });

  it('preserves desk-pinned circuit layouts unless layoutReset is explicit', async () => {
    const project = track(makeTempProject({ name: 'file-ops-desk' }));
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(
      join(project, 'circuits/prototype-v1.yaml'),
      [
        'name: desk layout',
        'meta:',
        '  layout: desk',
        'parts:',
        '  R1: { type: resistor, value: 1k }',
        'nets: {}',
        'placement:',
        '  R1: { x: 1, y: 2 }',
        'wires: []',
        '',
      ].join('\n'),
    );
    const preserved = await run('hwb_project_file_write', {
      projectDir: project,
      path: 'circuits/prototype-v1.yaml',
      content: 'name: desk layout\nmeta:\n  layout: desk\nparts:\n  R1: { type: resistor, value: 2k }\nnets: {}\n',
    });
    expect(preserved.ok).toBe(false);
    expect(preserved.structured).toMatchObject({ code: 'DESK_LAYOUT_KEPT' });
    expect(readFileSync(join(project, 'circuits/prototype-v1.yaml'), 'utf8')).toContain('placement:');

    const kept = await run('hwb_project_file_write', {
      projectDir: project,
      path: 'circuits/prototype-v1.yaml',
      content: [
        'name: desk layout',
        'meta:',
        '  layout: desk',
        'parts:',
        '  R1: { type: resistor, value: 2k }',
        'nets: {}',
        'placement:',
        '  R1: { x: 1, y: 2 }',
        'wires: []',
        '',
      ].join('\n'),
    });
    expect(kept.ok).toBe(true);

    const reset = await run('hwb_project_file_write', {
      projectDir: project,
      path: 'circuits/prototype-v1.yaml',
      content: 'name: reset\nparts:\n  R1: { type: resistor, value: 3k }\nnets: {}\n',
      layoutReset: true,
    });
    expect(reset.ok).toBe(true);
    expect(readFileSync(join(project, 'circuits/prototype-v1.yaml'), 'utf8')).toContain('3k');
  });

  it('supports CLI file read/write parity', () => {
    const project = track(makeTempProject({ name: 'file-ops-cli' }));
    const write = runHwb([
      'file',
      'write',
      'spec/goals.md',
      '--project',
      project,
      '--content',
      '# CLI goals\n',
      '--json',
    ]);
    expect(write.status, write.stderr).toBe(0);
    expect(JSON.parse(write.stdout).path).toBe('spec/goals.md');
    expect(readFileSync(join(project, 'spec/goals.md'), 'utf8')).toBe('# CLI goals\n');

    const read = runHwb(['file', 'read', 'spec/goals.md', '--project', project]);
    expect(read.status, read.stderr).toBe(0);
    expect(read.stdout).toBe('# CLI goals\n');
  });

  it('refuses a circuit_write that empties a desk-pinned layout, and writes one that keeps it', async () => {
    const repoRoot = track(makeTempProject({ name: 'circuit-write' }));
    const path = 'circuits/pinned.yaml';
    const head = 'name: pinned\nmeta: { layout: desk }\nparts:\n  R1: { type: resistor, value: 1k }\nnets: {}\n';
    const layout = 'placement:\n  R1: { a: 1a, b: 5a }\nwires:\n  - [1b, 5b]\n';
    mkdirSync(join(repoRoot, 'circuits'), { recursive: true });
    writeFileSync(join(repoRoot, path), head + layout);
    const write = (yaml: string, layoutReset?: boolean) =>
      runOperation('circuit_write', { path, yaml, layoutReset }, { repoRoot, caller: 'mcp' });

    for (const lost of [head, `${head}placement:\nwires:\n`, `${head}placement: {}\nwires: []\n`]) {
      expect((await write(lost)).structured).toMatchObject({ ok: false, code: 'DESK_LAYOUT_KEPT' });
    }
    expect(readFileSync(join(repoRoot, path), 'utf8')).toBe(head + layout);
    expect((await write(head.replace('1k', '2k') + layout)).ok).toBe(true);
    expect((await write(head, true)).ok).toBe(true);
  });
});
