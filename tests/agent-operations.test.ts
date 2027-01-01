import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runOperation } from '../src/harness/operations/index';
import { buildContext, makeTempProject, validateProject } from '../src/harness/project';
import { appendToolEvent } from '../src/harness/tool-log';
import { runHwb } from './helpers/cli';

const temps: string[] = [];
const project = (name = 'agent-ops'): string => {
  const dir = makeTempProject({ name });
  temps.push(join(dir, '..'));
  return dir;
};
const write = (dir: string, rel: string, content: string): void => {
  mkdirSync(dirname(join(dir, rel)), { recursive: true });
  writeFileSync(join(dir, rel), content);
};
const agent = (name: string, input: Record<string, unknown>, caller: 'mcp' | 'cli' = 'mcp') =>
  runOperation(name, input, { repoRoot: process.cwd(), caller });
const codes = (dir: string, strict = false): string[] =>
  validateProject(dir, { strict }).findings.map((finding) => finding.code);

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('a document the user froze', () => {
  const freeze = (dir: string, rel: string): void =>
    write(dir, 'doc-locks.json', JSON.stringify({ version: 1, locks: { [rel]: { locked: true, by: 'human' } } }));

  it('refuses an agent write and tells the agent to ask the user', async () => {
    const dir = project();
    write(dir, 'spec/goals.md', '# Agreed\n');
    freeze(dir, 'spec/goals.md');
    const outcome = await agent('hwb_project_file_write', { projectDir: dir, path: 'spec/goals.md', content: 'x' });
    expect(outcome.ok).toBe(false);
    expect(outcome.structured.code).toBe('DOC_FROZEN');
    expect(outcome.text).toMatch(/ask the user/i);
    expect(readFileSync(join(dir, 'spec/goals.md'), 'utf8')).toBe('# Agreed\n');
  });

  it('writes with the words of the user and logs them', async () => {
    const dir = project();
    write(dir, 'spec/goals.md', '# Agreed\n');
    freeze(dir, 'spec/goals.md');
    const input = { projectDir: dir, path: 'spec/goals.md', content: '# New\n' };
    expect((await agent('hwb_project_file_write', { ...input, frozenApproval: '  ' })).ok).toBe(false);
    const outcome = await agent('hwb_project_file_write', { ...input, frozenApproval: 'yes, change it for me' });
    expect(outcome.ok).toBe(true);
    expect(readFileSync(join(dir, 'spec/goals.md'), 'utf8')).toBe('# New\n');
    const events = readFileSync(join(dir, 'events/tool.jsonl'), 'utf8').trim().split('\n');
    expect(JSON.parse(events.at(-1)!).inputs.frozen_approval).toBe('yes, change it for me');
    expect(codes(dir)).not.toContain('JSONL_TYPE');
  });

  it('refuses when the freeze list cannot be read', async () => {
    const dir = project();
    write(dir, 'doc-locks.json', '{ broken');
    const outcome = await agent('hwb_project_file_write', { projectDir: dir, path: 'spec/goals.md', content: 'x' });
    expect(outcome.ok).toBe(false);
    expect(outcome.text).toContain('doc-locks.json');
  });
});

describe('an open question', () => {
  const ask = (dir: string, lines: Record<string, unknown>[]): void =>
    write(dir, 'events/session.jsonl', lines.map((line) => `${JSON.stringify(line)}\n`).join(''));
  const first = { ts: '2026-12-01T10:00:00Z', kind: 'open_question', body: 'Which jack?', needs_you: true };
  const second = { ts: '2026-12-01T11:00:00Z', kind: 'open_question', body: 'Which knob?' };
  const open = (dir: string) => buildContext(dir).openQuestions.map((event) => event.body);

  it('is closed by a resolved line that points at it', async () => {
    const dir = project();
    ask(dir, [first, second]);
    const outcome = await agent('hwb_log', {
      projectDir: dir,
      stream: 'session',
      kind: 'answer',
      body: '6.35 mm',
      resolved: true,
      ref: first.ts,
    });
    expect(outcome.ok).toBe(true);
    expect(open(dir)).toEqual(['Which knob?']);
    expect(codes(dir).filter((code) => code.startsWith('JSONL'))).toEqual([]);
  });

  it('is closed by its own text, and opens again when it is asked again', () => {
    const dir = project();
    ask(dir, [first, { ts: '2026-12-02T10:00:00Z', kind: 'open_question', body: 'Which jack?', resolved: true }]);
    expect(open(dir)).toEqual([]);
    ask(dir, [
      first,
      { ...first, ts: '2026-12-02T10:00:00Z', resolved: true },
      { ...first, ts: '2026-12-03T10:00:00Z' },
    ]);
    expect(open(dir)).toEqual(['Which jack?']);
  });

  it('is told apart from another one asked in the same second', () => {
    const dir = project();
    const twin = { ...second, ts: first.ts };
    ask(dir, [
      first,
      twin,
      { ts: '2026-12-02T10:00:00Z', kind: 'answer', body: 'Which knob?', resolved: true, ref: first.ts },
    ]);
    expect(open(dir)).toEqual(['Which jack?']);
  });

  it('refuses a ref that matches no open question', async () => {
    const dir = project();
    ask(dir, [first]);
    const outcome = await agent('hwb_log', {
      projectDir: dir,
      stream: 'session',
      kind: 'answer',
      body: 'x',
      resolved: true,
      ref: '2020-01-01T00:00:00Z',
    });
    expect(outcome.ok).toBe(false);
    expect(outcome.text).toContain(first.ts);
  });
});

describe('a decision', () => {
  const decision = { stream: 'decision', topic: 'jack', decision: '6.35 mm', by: 'human', actor: 'Alice' };
  const last = (dir: string) =>
    JSON.parse(readFileSync(join(dir, 'decisions/log.jsonl'), 'utf8').trim().split('\n').at(-1)!);

  it('recorded for a person by an agent says so', async () => {
    const dir = project();
    await agent('hwb_log', { projectDir: dir, ...decision });
    expect(last(dir)).toMatchObject({ by: 'human', actor: 'Alice', via: 'agent' });
    await agent('hwb_log', { projectDir: dir, ...decision }, 'cli');
    expect(last(dir)).not.toHaveProperty('via');
    expect(codes(dir).filter((code) => code.startsWith('JSONL'))).toEqual([]);
  });

  it('is never logged into a folder that is not a project', async () => {
    const parent = join(project(), '..');
    const typo = join(parent, 'typo');
    for (const [name, extra] of [
      ['hwb_log', decision],
      ['hwb_status', {}],
      ['hwb_context', {}],
      ['hwb_prime', {}],
      ['hwb_project_file_write', { path: 'spec/goals.md', content: 'x' }],
    ] as const) {
      const outcome = await agent(name, { projectDir: typo, ...extra });
      expect(outcome.ok, name).toBe(false);
      expect(outcome.text, name).toContain('hwb.yaml');
    }
    expect(existsSync(typo)).toBe(false);
  });
});

describe('validate', () => {
  it.skipIf(process.getuid?.() === 0)('reports a file it cannot read', () => {
    const dir = project();
    write(dir, 'events/bench.jsonl', '{"broken"\n');
    write(dir, 'locks/u1-x.yaml', 'ref: U1\n');
    for (const rel of ['hwb.yaml', 'events/bench.jsonl', 'locks/u1-x.yaml']) {
      chmodSync(join(dir, rel), 0o000);
      const found = validateProject(dir).findings.filter((finding) => finding.code === 'FILE_UNREADABLE');
      chmodSync(join(dir, rel), 0o644);
      expect(found.map((finding) => [finding.ref, finding.severity])).toEqual([[rel, 'error']]);
    }
  });

  it('blocks on a stale lock in strict mode, as on a draft', () => {
    const dir = project();
    for (const [status, blocked] of [
      ['draft', true],
      ['stale', true],
      ['locked', false],
    ] as const) {
      write(dir, 'locks/u1-x.yaml', `ref: U1\nmpn: X\nstatus: ${status}\npinout: { 1: A }\n`);
      expect(codes(dir, true).includes('LOCK_NOT_LOCKED'), status).toBe(blocked);
    }
  });

  it('reports a circuit whose parts or nets have the wrong shape', () => {
    const dir = project();
    const shape = (yaml: string): string[] => {
      write(dir, 'circuits/v1.yaml', yaml);
      return validateProject(dir)
        .findings.filter((finding) => finding.code === 'CIRCUIT_SHAPE_INVALID')
        .map((finding) => finding.ref);
    };
    expect(shape('nets: {}\n')).toEqual(['circuits/v1.yaml#parts']);
    expect(shape('parts:\n  - R1\nnets: {}\n')).toEqual(['circuits/v1.yaml#parts']);
    expect(shape('parts: { R1: { type: resistor, value: 1k } }\nnets: { A: R1.1 }\n')).toEqual([
      'circuits/v1.yaml#nets.A',
    ]);
    expect(shape('parts: {}\nnets: [A]\n')).toEqual(['circuits/v1.yaml#nets']);
    expect(shape('parts: {}\nnets: {}\n')).toEqual([]);
  });

  it('accepts every line its own writer makes', () => {
    const dir = project();
    expect(() => appendToolEvent(dir, { tool: 'x', note: '' })).toThrow(/note/);
    appendToolEvent(dir, { tool: 'x', note: 'fine' });
    expect(codes(dir).filter((code) => code.startsWith('JSONL'))).toEqual([]);
  });
});

describe('hwb command line', () => {
  it('uses --project and the flags of the command, and refuses the others', () => {
    const here = project('here');
    const there = project('there');
    expect(runHwb(['status', '--project', there], here).stdout).toContain('there');
    expect(runHwb(['status', there], here).stdout).toContain('there');
    expect(runHwb(['status', here, '--project', there], here).status).toBe(2);

    const typo = runHwb(['validate', '--stirct'], here);
    expect(typo.status).toBe(2);
    expect(typo.stderr).toContain('--stirct');
    const missing = runHwb(['bom', 'export', '--vendor', '--json'], here);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('--vendor');

    const parent = join(here, '..');
    expect(runHwb(['project', 'new', '--desk', 'skip', '--assembly-smd', 'breakout', 'p1'], parent).status).toBe(0);
    expect(existsSync(join(parent, 'p1/hwb.yaml'))).toBe(true);
    expect(existsSync(join(parent, 'skip'))).toBe(false);
    expect(readFileSync(join(parent, 'p1/hwb.yaml'), 'utf8')).toMatch(/^desk: skip$/m);
  });
});
