import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildContext, formatContextMarkdown, makeTempProject } from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('cold-agent context pack', () => {
  it('includes spec content, notes, comments, doc locks, circuits and scenario progress', () => {
    const project = track(makeTempProject({ name: 'context-rich' }));
    writeFileSync(join(project, 'spec/goals.md'), '# Goals\n\nShip the rich context pack.\n', 'utf8');
    mkdirSync(join(project, 'notes'), { recursive: true });
    writeFileSync(join(project, 'notes/notes.md'), 'Bench note: PT2399 gets warm.\n', 'utf8');
    mkdirSync(join(project, 'circuits'), { recursive: true });
    writeFileSync(join(project, 'circuits/prototype-v1.yaml'), 'name: Context circuit\nparts: {}\nnets: {}\n', 'utf8');
    writeFileSync(
      join(project, 'doc-locks.json'),
      JSON.stringify({
        version: 1,
        locks: { 'spec/goals.md': { locked: true, by: 'human', at: '2026-12-19T00:00:00Z', note: 'approved' } },
      }),
      'utf8',
    );
    mkdirSync(join(project, 'events'), { recursive: true });
    writeFileSync(
      join(project, 'events/comments.jsonl'),
      `${JSON.stringify({
        id: 'c1',
        ts: '2026-12-19T01:00:00Z',
        by: 'agent',
        doc: 'spec/goals.md',
        body: 'Clarify the input power?',
      })}\n`,
      'utf8',
    );
    mkdirSync(join(project, 'reports/debug-scenarios'), { recursive: true });
    writeFileSync(
      join(project, 'reports/debug-scenarios/power.yaml'),
      [
        'id: power',
        'title: Power rail smoke test',
        'created_by: agent',
        'steps:',
        '  - step: 1',
        '    title: Check rail',
        '  - step: 2',
        '    title: Check ground',
        '',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(project, 'events/bench.jsonl'),
      [
        JSON.stringify({ ts: '2026-12-19T02:00:00Z', scenario: 'power', step: 1, result: 'pass' }),
        JSON.stringify({ ts: '2026-12-19T02:01:00Z', scenario: 'power', step: 2, result: 'fail' }),
        JSON.stringify({ ts: '2026-12-19T02:02:00Z', scenario: 'power', step: 2, result: 'pass' }),
        '',
      ].join('\n'),
      'utf8',
    );

    const context = buildContext(project);
    expect(context.specDocs.find((doc) => doc.path === 'spec/goals.md')).toEqual({
      path: 'spec/goals.md',
      content: '# Goals\n\nShip the rich context pack.\n',
    });
    expect(context.notes).toMatchObject({
      path: 'notes/notes.md',
      exists: true,
      content: 'Bench note: PT2399 gets warm.\n',
    });
    expect(context.comments).toHaveLength(1);
    expect(context.docLocks).toMatchObject({
      'spec/goals.md': { locked: true, by: 'human', note: 'approved' },
    });
    expect(context.circuits).toContain('circuits/prototype-v1.yaml');
    expect(context.scenarios).toEqual([
      {
        id: 'power',
        path: 'reports/debug-scenarios/power.yaml',
        title: 'Power rail smoke test',
        steps: 2,
        errors: 0,
        passed: 2,
        failed: 0,
      },
    ]);

    const markdown = formatContextMarkdown(context);
    expect(markdown).toContain('Ship the rich context pack.');
    expect(markdown).toContain('Bench note: PT2399 gets warm.');
    expect(markdown).toContain('Clarify the input power?');
    expect(markdown).toContain('`spec/goals.md` (locked by human — approved)');
    expect(markdown).toContain('circuits/prototype-v1.yaml');
    expect(markdown).toContain('Scenario `power`');
    expect(markdown).toContain('2 pass, 0 fail');
  });
});
