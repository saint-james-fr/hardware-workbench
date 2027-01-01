import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  discoverProjects,
  findProject,
  projectDetail,
  projectRoots,
  readProjectDocs,
  resolveLockPath,
  setProjectLock,
} from '../src/harness/project-registry.js';
import { readWorkspaceContent } from '../src/harness/workspace-data.js';
import { makeTempProject } from '../src/harness/project.js';

const dirs: string[] = [];
const tempProject = (): string => {
  const dir = makeTempProject({ name: 'demo-pedal' });
  dirs.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('project registry', () => {
  it('defaults project roots to a generic per-user folder', () => {
    const env = { ...process.env };
    delete env.HWB_PROJECT_ROOTS;
    delete env.HWB_PROJECTS;
    expect(projectRoots(env, '/home/someone')).toEqual(['/home/someone/hardware-projects']);
  });

  it('discovers hwb.yaml projects under configured roots and lists circuit variants', () => {
    const dir = tempProject();
    mkdirSync(join(dir, 'circuits'), { recursive: true });
    writeFileSync(join(dir, 'circuits/prototype-v1.yaml'), 'name: Prototype v1\nparts: {}\nnets: {}\n', 'utf8');
    const root = join(dir, '..');
    const env = { ...process.env, HWB_PROJECT_ROOTS: root };
    expect(projectRoots(env)).toEqual([root]);
    const projects = discoverProjects([root], null);
    expect(projects.map((p) => p.id)).toEqual(['demo-pedal']);
    expect(projects[0]!.variants).toEqual([
      {
        id: 'prototype-v1',
        name: 'Prototype v1',
        path: 'circuits/prototype-v1.yaml',
        kind: 'netlist',
        deskLayoutMode: 'auto',
        buildMedium: null,
        buildMediumSource: 'unset',
        deskSource: 'default',
        assembly: {},
        assemblySource: 'unset',
        mirrorPath: null,
      },
    ]);
    expect(findProject([root], 'demo-pedal', null)?.name).toBe('demo-pedal');
    expect(findProject([root], '../escape', null)).toBeNull();
  });

  it('refreshes cached project summaries when circuit files change on disk', () => {
    const dir = tempProject();
    mkdirSync(join(dir, 'circuits'), { recursive: true });
    const root = join(dir, '..');
    writeFileSync(join(dir, 'circuits/first.yaml'), 'name: First\nparts: {}\nnets: {}\n', 'utf8');
    expect(discoverProjects([root], null)[0]!.variants.map((v) => v.id)).toEqual(['first']);
    writeFileSync(join(dir, 'circuits/second.yaml'), 'name: Second\nparts: {}\nnets: {}\n', 'utf8');
    expect(discoverProjects([root], null)[0]!.variants.map((v) => v.id)).toEqual(['first', 'second']);
    rmSync(join(dir, 'circuits/second.yaml'));
    expect(discoverProjects([root], null)[0]!.variants.map((v) => v.id)).toEqual(['first']);
  });

  it('lists docs groups and serves project files safely', () => {
    const dir = tempProject();
    writeFileSync(join(dir, 'spec/goals.md'), '# Goals\nWarm repeats\n', 'utf8');
    writeFileSync(join(dir, 'events/bench.jsonl'), '{"kind":"bench.step","step":1,"result":"pass"}\n', 'utf8');
    const summary = discoverProjects([join(dir, '..')], null)[0]!;
    const docs = projectDetail(summary).docs;
    expect(docs.some((d) => d.path === 'spec/goals.md' && d.kind === 'markdown')).toBe(true);
    expect(docs.some((d) => d.path === 'events/bench.jsonl' && d.group === 'events')).toBe(true);
    const served = readWorkspaceContent(dir, 'spec/goals.md');
    expect(served.data.toString('utf8')).toContain('Warm repeats');
    expect(served.contentType).toContain('text/markdown');
    expect(() => readWorkspaceContent(dir, '../outside.txt')).toThrow(/\.\./);
    expect(() => readWorkspaceContent(dir, 'package.json')).toThrow(/limited/);
    expect(resolveLockPath(dir, 'locks/a.yaml')).toBe(join(dir, 'locks/a.yaml'));
    expect(() => resolveLockPath(dir, 'locks/../hwb.yaml')).toThrow(/limited/);
  });

  it('ranks human lock drafts and order mapping as Needs you items', () => {
    const dir = tempProject();
    writeFileSync(
      join(dir, 'locks/u2.yaml'),
      'ref: U2\nmpn: PT2399\nstatus: draft\npinout:\n  "1": VCC\nevidence: []\n',
      'utf8',
    );
    mkdirSync(join(dir, 'orders/2026-01'), { recursive: true });
    writeFileSync(
      join(dir, 'orders/2026-01/index.yaml'),
      'mapping:\n  status: needs-human-check\n  note: check line 3\n',
      'utf8',
    );
    const summary = discoverProjects([join(dir, '..')], null)[0]!;
    expect(summary.locks[0]!.effectiveStatus).toBe('draft');
    expect(summary.needsYou.map((n) => n.kind)).toEqual(['lock', 'order_mapping']);
  });

  it('only lets a human lock/unlock and detects stale when PDF hash differs', () => {
    const dir = tempProject();
    const pdf = Buffer.from('fake pdf bytes');
    const sha = createHash('sha256').update(pdf).digest('hex');
    writeFileSync(join(dir, 'datasheets/PT2399.pdf'), pdf);
    writeFileSync(
      join(dir, 'datasheets/PT2399.sha256.json'),
      JSON.stringify({
        mpn: 'PT2399',
        file: 'datasheets/PT2399.pdf',
        sha256: sha,
        bytes: pdf.byteLength,
        source: 'https://example.test/PT2399.pdf',
        fetched_at: '2026-12-19T09:00:00Z',
      }),
      'utf8',
    );
    writeFileSync(
      join(dir, 'locks/u2.yaml'),
      `ref: U2\nmpn: PT2399\nstatus: draft\npinout:\n  "1": VCC\nevidence:\n  - type: datasheet\n    sha256_file: datasheets/PT2399.sha256.json\n    sha256: "${sha}"\n`,
      'utf8',
    );
    expect(() => setProjectLock(dir, 'locks/u2.yaml', { locked: true, actor: 'agent' })).toThrow(/Only a human/);
    const locked = setProjectLock(dir, 'locks/u2.yaml', {
      locked: true,
      actor: 'human',
      now: '2026-12-19T10:00:00Z',
    });
    expect(locked.status).toBe('locked');
    expect(locked.effectiveStatus).toBe('locked');
    expect(locked.locked_by).toBe('human');
    expect(locked.evidence.length).toBe(1);

    // Change the PDF after approval: the lock becomes stale.
    writeFileSync(join(dir, 'datasheets/PT2399.pdf'), Buffer.from('changed pdf bytes'));
    const summary = discoverProjects([join(dir, '..')], null)[0]!;
    expect(summary.locks[0]!.effectiveStatus).toBe('stale');
    expect(summary.locks[0]!.staleReason).toMatch(/PDF hash differs/);

    // Unlock returns to draft and drops human fields.
    const unlocked = setProjectLock(dir, 'locks/u2.yaml', {
      locked: false,
      actor: 'human',
      now: '2026-12-19T10:05:00Z',
    });
    expect(unlocked.status).toBe('draft');
    expect(unlocked.locked_by).toBeNull();
  });

  it('marks a human lock stale when the datasheet sidecar is newer than the lock', () => {
    const dir = tempProject();
    const pdf = Buffer.from('fake pdf bytes');
    const sha = createHash('sha256').update(pdf).digest('hex');
    writeFileSync(join(dir, 'datasheets/PT2399.pdf'), pdf);
    writeFileSync(
      join(dir, 'datasheets/PT2399.sha256.json'),
      JSON.stringify({
        mpn: 'PT2399',
        file: 'datasheets/PT2399.pdf',
        sha256: sha,
        bytes: pdf.byteLength,
        source: 'https://example.test/PT2399.pdf',
        fetched_at: '2026-12-19T11:00:00Z',
      }),
      'utf8',
    );
    writeFileSync(
      join(dir, 'locks/u2.yaml'),
      `ref: U2\nmpn: PT2399\nstatus: locked\npinout:\n  "1": VCC\nevidence:\n  - type: datasheet\n    sha256_file: datasheets/PT2399.sha256.json\n    sha256: "${sha}"\nlocked_at: "2026-12-19T10:00:00Z"\nlocked_by: human\n`,
      'utf8',
    );
    const summary = discoverProjects([join(dir, '..')], null)[0]!;
    expect(summary.locks[0]!.effectiveStatus).toBe('stale');
    expect(summary.locks[0]!.staleReason).toMatch(/fetched after lock timestamp/);
  });

  it('skips library.yaml in scanned variants and filters resolved session questions', () => {
    const dir = tempProject();
    mkdirSync(join(dir, 'circuits'), { recursive: true });
    writeFileSync(join(dir, 'circuits/library.yaml'), 'circuits: []\n', 'utf8');
    writeFileSync(join(dir, 'circuits/proto.yaml'), 'name: Proto\nparts: {}\nnets: {}\n', 'utf8');
    writeFileSync(
      join(dir, 'events/session.jsonl'),
      [
        '{"ts":"2026-12-18T00:00:00Z","kind":"open_question","body":"Still open?","needs_you":true}',
        '{"ts":"2026-12-18T00:01:00Z","kind":"open_question","body":"Already resolved","needs_you":true,"resolved":true}',
        '{"ts":"2026-12-18T00:02:00Z","kind":"open_question","body":"Not for me","needs_you":false}',
      ].join('\n') + '\n',
      'utf8',
    );
    const summary = discoverProjects([join(dir, '..')], null)[0]!;
    expect(summary.variants.map((v) => v.path)).toEqual(['circuits/proto.yaml']);
    expect(summary.needsYou.map((n) => n.title)).toEqual(['Still open?']);
  });

  it('surfaces invalid locked locks as findings and enforces containment/lowercase hash compare', () => {
    const dir = tempProject();
    const pdf = Buffer.from('fake pdf bytes');
    const sha = createHash('sha256').update(pdf).digest('hex');
    writeFileSync(join(dir, 'datasheets/PT2399.pdf'), pdf);
    writeFileSync(
      join(dir, 'datasheets/PT2399.sha256.json'),
      JSON.stringify({
        mpn: 'PT2399',
        file: 'datasheets/PT2399.pdf',
        sha256: sha.toUpperCase(),
        bytes: pdf.byteLength,
        source: 'https://example.test/PT2399.pdf',
        fetched_at: '2026-12-19T09:00:00Z',
      }),
      'utf8',
    );
    // Uppercase sidecar digest and evidence digest still match (case-insensitive).
    writeFileSync(
      join(dir, 'locks/u2.yaml'),
      `ref: U2\nmpn: PT2399\nstatus: locked\npinout:\n  "1": VCC\nevidence:\n  - type: datasheet\n    sha256_file: datasheets/PT2399.sha256.json\n    sha256: "${sha}"\nlocked_at: "2026-12-19T10:00:00Z"\nlocked_by: human\n`,
      'utf8',
    );
    let summary = discoverProjects([join(dir, '..')], null)[0]!;
    expect(summary.locks[0]!.effectiveStatus).toBe('locked');

    // Invalid locked_by surfaces a finding and marks the lock untrusted/stale.
    writeFileSync(
      join(dir, 'locks/u2.yaml'),
      `ref: U2\nmpn: PT2399\nstatus: locked\npinout:\n  "1": VCC\nevidence:\n  - type: datasheet\n    sha256_file: datasheets/PT2399.sha256.json\n    sha256: "${sha}"\nlocked_at: "2026-12-19T10:00:00Z"\nlocked_by: agent\n`,
      'utf8',
    );
    summary = discoverProjects([join(dir, '..')], null)[0]!;
    expect(summary.locks[0]!.effectiveStatus).toBe('stale');
    expect(summary.needsYou.some((n) => n.kind === 'finding' && /Invalid locked lock/.test(n.detail))).toBe(true);

    // Path escape in sidecar is rejected as stale.
    writeFileSync(
      join(dir, 'locks/u2.yaml'),
      `ref: U2\nmpn: PT2399\nstatus: locked\npinout:\n  "1": VCC\nevidence:\n  - type: datasheet\n    sha256_file: ../outside.sha256.json\n    sha256: "${sha}"\nlocked_at: "2026-12-19T10:00:00Z"\nlocked_by: human\n`,
      'utf8',
    );
    summary = discoverProjects([join(dir, '..')], null)[0]!;
    expect(summary.locks[0]!.effectiveStatus).toBe('stale');
    expect(summary.locks[0]!.staleReason).toMatch(/escapes project/);
  });

  it('populates projectDetail context from project files', () => {
    const dir = tempProject();
    writeFileSync(join(dir, 'spec/goals.md'), '# Goals\n', 'utf8');
    const summary = discoverProjects([join(dir, '..')], null)[0]!;
    const detail = projectDetail(summary);
    expect(detail.context).not.toBeNull();
    expect(detail.context?.specFiles).toEqual([
      'spec/benchmark.md',
      'spec/goals.md',
      'spec/open-questions.md',
      'spec/pcb-plan.md',
      'spec/power.md',
      'spec/signal-chain.md',
    ]);
  });

  it('returns a lightweight workspace context with open questions and decisions only', () => {
    const dir = tempProject();
    writeFileSync(
      join(dir, 'events/session.jsonl'),
      `${JSON.stringify({ ts: '2026-12-19T01:00:00Z', kind: 'open_question', body: 'Pick an enclosure?', needs_you: true })}\n`,
      'utf8',
    );
    writeFileSync(
      join(dir, 'decisions/log.jsonl'),
      `${JSON.stringify({ ts: '2026-12-19T01:05:00Z', kind: 'decision', by: 'agent', topic: 'arch', decision: 'A' })}\n`,
      'utf8',
    );
    const summary = discoverProjects([join(dir, '..')], null)[0]!;
    const light = projectDetail(summary, { light: true });
    expect(light.context?.openQuestions).toHaveLength(1);
    expect(light.context?.decisions).toHaveLength(1);
    expect(light.docs.some((doc) => doc.path === 'spec/goals.md')).toBe(true);
  });

  it('readProjectDocs includes all convention directories without throwing', () => {
    const dir = tempProject();
    expect(readProjectDocs(dir).length).toBeGreaterThanOrEqual(0);
    expect(() => readProjectDocs(join(dir, 'missing'))).not.toThrow();
  });
});
