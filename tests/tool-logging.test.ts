import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject, validateProject } from '../src/harness/project';
import { appendDecisionEvent, appendSessionEvent, appendToolEvent, sha256Artifact } from '../src/harness/tool-log';

const ROOT = join(import.meta.dirname, '..');
const TSX = join(ROOT, 'node_modules/.bin/tsx');
const HWB = join(ROOT, 'scripts/hwb.ts');

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(join(dir, '..'));
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const runHwb = (args: string[], cwd = ROOT) => spawnSync(TSX, [HWB, ...args], { cwd, encoding: 'utf8' });

const readJsonl = (path: string): Record<string, unknown>[] =>
  existsSync(path)
    ? readFileSync(path, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
    : [];

const seedMinimalBom = (project: string): void => {
  mkdirSync(join(project, 'bom/versions'), { recursive: true });
  writeFileSync(
    join(project, 'bom/versions/2026-12-18-a.yaml'),
    'revision: 2026-12-18-a\nreason: "log test"\nsince: "2026-12-18T00:00:00Z"\nitems: []\n',
  );
  writeFileSync(
    join(project, 'bom/current.yaml'),
    'revision: 2026-12-18-a\nreason: "log test"\nsince: "2026-12-18T00:00:00Z"\n',
  );
};

const seedLoggingProject = (name = 'tool-logging'): string => {
  const project = track(makeTempProject({ name }));
  mkdirSync(join(project, 'bom/versions'), { recursive: true });
  writeFileSync(
    join(project, 'bom/versions/2026-12-18-a.yaml'),
    [
      'revision: 2026-12-18-a',
      'reason: "tool logging test BOM"',
      'since: "2026-12-18T00:00:00Z"',
      'items:',
      '  - { ref: U1, mpn: TL072CP, qty: 1, description: "dual op-amp", footprint: DIP-8 }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(project, 'bom/current.yaml'),
    'revision: 2026-12-18-a\nreason: "tool logging test BOM"\nsince: "2026-12-18T00:00:00Z"\n',
  );
  writeFileSync(
    join(project, 'circuits/prototype.yaml'),
    'name: tool-logging\nparts:\n  U1: { type: dip, part: TL072CP }\nnets: {}\n',
  );
  writeFileSync(join(project, 'supplier.csv'), 'ref,mpn,quantity\nU1,TL072CP,1\n');
  writeFileSync(join(project, 'order.csv'), 'ref,mpn,quantity\nU1,TL072CP,1\n');
  writeFileSync(
    join(project, 'board.net'),
    '(export (components (comp (ref "R1") (value "1k") (footprint "R_Axial"))) (nets (net (code 1) (name "SIG") (node (ref "R1") (pin "1")) (node (ref "R1") (pin "2")))))',
  );
  writeFileSync(join(project, 'source.pdf'), Buffer.from('%PDF-1.4\n% tool logging datasheet\n'));
  return project;
};

describe('tool-log helpers', () => {
  it('appendToolEvent creates events/, appends schema-valid lines, and never rewrites prior lines', () => {
    const project = track(makeTempProject({ name: 'tool-log-helper' }));
    const toolPath = join(project, 'events/tool.jsonl');
    const artifactPath = join(project, 'artifact.txt');
    writeFileSync(artifactPath, 'hello artifact\n');
    const digest = sha256Artifact(artifactPath);
    expect(digest).toBe(createHash('sha256').update('hello artifact\n').digest('hex'));
    expect(existsSync(toolPath)).toBe(false);

    const first = appendToolEvent(project, {
      tool: 'demo.tool',
      scene: 4,
      inputs: { ref: 'U1' },
      outputs: { artifact: 'artifact.txt', sha256: digest, artifacts: [{ path: 'artifact.txt', sha256: digest }] },
      exit: 0,
      note: 'first run',
    });
    expect(first).toMatchObject({
      kind: 'tool.run',
      scene: 4,
      by: 'tool',
      tool: 'demo.tool',
      inputs: { ref: 'U1' },
      exit: 0,
      note: 'first run',
    });
    expect(first.ts).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);

    const before = readFileSync(toolPath, 'utf8');
    appendToolEvent(project, { tool: 'demo.tool2', exit: 1 });
    const after = readFileSync(toolPath, 'utf8');
    expect(after.startsWith(before)).toBe(true);
    const rows = readJsonl(toolPath);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ kind: 'tool.run', tool: 'demo.tool2', exit: 1 });
    expect(validateProject(project).findings.filter((finding) => finding.severity === 'error')).toEqual([]);

    expect(() => appendToolEvent(project, { tool: '' })).toThrow(/tool/);
    expect(() => appendToolEvent(project, { tool: 'x', scene: 9 })).toThrow(/scene/);
    expect(() => appendToolEvent(project, { tool: 'x', exit: 1.5 })).toThrow(/exit/);
    expect(() => appendToolEvent(project, { tool: 'x', inputs: [] as unknown as Record<string, unknown> })).toThrow(
      /inputs/,
    );
    expect(readJsonl(toolPath)).toHaveLength(2);
  });

  it('appendDecisionEvent and appendSessionEvent default by to agent and validate', () => {
    const project = track(makeTempProject({ name: 'event-log-helper' }));
    const decision = appendDecisionEvent(project, {
      topic: 'architecture.delay',
      decision: 'BBD v1',
      scene: 1,
      rejected: ['MCU delay'],
      refs: ['spec/goals.md'],
    });
    expect(decision).toMatchObject({
      kind: 'decision',
      by: 'agent',
      topic: 'architecture.delay',
      decision: 'BBD v1',
      scene: 1,
      rejected: ['MCU delay'],
      refs: ['spec/goals.md'],
    });
    const session = appendSessionEvent(project, {
      kind: 'open_question',
      body: 'Lock U2?',
      scene: 4,
      needs_you: true,
    });
    expect(session).toMatchObject({
      kind: 'open_question',
      by: 'agent',
      body: 'Lock U2?',
      scene: 4,
      needs_you: true,
    });
    expect(readJsonl(join(project, 'decisions/log.jsonl'))).toHaveLength(1); // fresh projects start with an empty log
    expect(readJsonl(join(project, 'events/session.jsonl'))).toHaveLength(1);
    expect(validateProject(project).findings.filter((finding) => finding.severity === 'error')).toEqual([]);
    expect(() => appendDecisionEvent(project, { topic: '', decision: 'x' })).toThrow(/topic/);
    expect(() => appendSessionEvent(project, { kind: 'x', body: '' })).toThrow(/body/);
    expect(() => appendSessionEvent(project, { kind: 'x', body: 'y', needs_you: 'yes' as unknown as boolean })).toThrow(
      /needs_you/,
    );
  });
});

describe('hwb log CLI', () => {
  it('appends schema-valid decision and session events and hwb validate passes', () => {
    const project = track(makeTempProject({ name: 'hwb-log-cli' }));
    seedMinimalBom(project);

    const decisionRun = runHwb([
      'log',
      'decision',
      '--project',
      project,
      '--topic',
      'architecture.delay',
      '--decision',
      'BBD v1',
      '--scene',
      '1',
      '--by',
      'agent',
      '--rejected',
      'MCU delay, No delay',
      '--refs',
      'spec/goals.md',
      '--json',
    ]);
    expect(decisionRun.status, decisionRun.stderr).toBe(0);
    const decision = JSON.parse(decisionRun.stdout) as Record<string, unknown>;
    expect(decision).toMatchObject({
      kind: 'decision',
      scene: 1,
      by: 'agent',
      topic: 'architecture.delay',
      decision: 'BBD v1',
      rejected: ['MCU delay', 'No delay'],
      refs: ['spec/goals.md'],
    });

    const sessionRun = runHwb([
      'log',
      'session',
      '--project',
      project,
      '--kind',
      'open_question',
      '--body',
      'Lock U2?',
      '--scene',
      '4',
      '--needs-you',
      '--json',
    ]);
    expect(sessionRun.status, sessionRun.stderr).toBe(0);
    const session = JSON.parse(sessionRun.stdout) as Record<string, unknown>;
    expect(session).toMatchObject({
      kind: 'open_question',
      scene: 4,
      by: 'agent',
      body: 'Lock U2?',
      needs_you: true,
    });

    // hwb log must not self-log a tool.run event.
    expect(existsSync(join(project, 'events/tool.jsonl'))).toBe(false);

    const secondDecision = runHwb([
      'log',
      'decision',
      '--project',
      project,
      '--topic',
      'architecture.delay',
      '--decision',
      'BBD v2',
      '--by',
      'human',
    ]);
    expect(secondDecision.status, secondDecision.stderr).toBe(0);
    expect(secondDecision.stdout).toContain('Logged decision architecture.delay');
    const decisionRows = readJsonl(join(project, 'decisions/log.jsonl'));
    expect(decisionRows).toHaveLength(2); // two appended decisions; fresh projects start with an empty log
    expect(decisionRows.at(-1)).toMatchObject({ by: 'human', decision: 'BBD v2' });

    const validateRun = runHwb(['validate', project]);
    expect(validateRun.status, `${validateRun.stdout}\n${validateRun.stderr}`).toBe(0);
    expect(validateRun.stdout).toContain('0 error(s), 0 warning(s)');
    expect(validateProject(project).findings.filter((finding) => finding.severity === 'error')).toEqual([]);
  }, 30_000);
});

describe('CLI automatic tool logging', () => {
  it('appends exactly one tool event per mutating action with artifact hashes; dry-run/read-only do not append', () => {
    const project = seedLoggingProject();
    const toolPath = join(project, 'events/tool.jsonl');
    const events = () => readJsonl(toolPath);

    const expectLastEvent = (tool: string, artifact?: string) => {
      const list = events();
      const event = list.at(-1)!;
      expect(event.kind).toBe('tool.run');
      expect(event.by).toBe('tool');
      expect(event.tool).toBe(tool);
      expect(typeof event.ts).toBe('string');
      expect(typeof event.exit).toBe('number');
      const outputs = event.outputs as Record<string, unknown> | undefined;
      expect(outputs).toBeDefined();
      if (artifact !== undefined) {
        expect(outputs!.artifact).toBe(artifact);
        expect(outputs!.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(outputs!.sha256).toBe(sha256Artifact(join(project, artifact)));
        const artifacts = outputs!.artifacts as { path: string; sha256: string }[];
        expect(artifacts.some((entry) => entry.path === artifact && entry.sha256 === outputs!.sha256)).toBe(true);
      }
      return event;
    };

    const newRevision = runHwb([
      'bom',
      'new-revision',
      '--project',
      project,
      '--reason',
      'logging test revision',
      '--from',
      '2026-12-18-a',
      '--id',
      '2026-12-18-b',
    ]);
    expect(newRevision.status, newRevision.stderr).toBe(0);
    expectLastEvent('hwb bom new-revision', 'bom/variants/prototype/versions/2026-12-18-b.yaml');
    expect(events()).toHaveLength(1);
    expect((events()[0]!.inputs as Record<string, unknown>).from).toBe('2026-12-18-a');

    const exported = runHwb([
      'bom',
      'export',
      '--project',
      project,
      '--vendor',
      'jlcpcb',
      '--revision',
      '2026-12-18-b',
      '--board',
      'tool-log',
    ]);
    expect(exported.status, exported.stderr).toBe(0);
    const exportedJson = JSON.parse(exported.stdout) as { artifact: string; rows: number };
    const exportEvent = expectLastEvent('hwb bom export', exportedJson.artifact);
    expect((exportEvent.outputs as Record<string, unknown>).rows).toBe(exportedJson.rows);
    expect(events()).toHaveLength(2);

    const imported = runHwb([
      'bom',
      'import',
      '--project',
      project,
      '--file',
      join(project, 'supplier.csv'),
      '--reason',
      'supplier csv',
      '--id',
      '2026-12-18-c',
    ]);
    expect(imported.status, imported.stderr).toBe(0);
    const importEvent = expectLastEvent('hwb bom import', 'bom/variants/prototype/versions/2026-12-18-c.yaml');
    expect((importEvent.outputs as Record<string, unknown>).warnings).toBe(0);
    expect(events()).toHaveLength(3);

    const dryImport = runHwb([
      'bom',
      'import',
      '--project',
      project,
      '--file',
      join(project, 'supplier.csv'),
      '--reason',
      'dry supplier csv',
      '--id',
      '2026-12-18-d',
      '--dry-run',
    ]);
    expect(dryImport.status, dryImport.stderr).toBe(0);
    expect(events()).toHaveLength(3);

    const order = runHwb([
      'order',
      'attach',
      join(project, 'order.csv'),
      '--project',
      project,
      '--vendor',
      'digikey',
      '--bom-revision',
      '2026-12-18-b',
      '--order-id',
      '2026-12-18-digikey',
    ]);
    expect(order.status, order.stderr).toBe(0);
    expectLastEvent('hwb order attach', 'orders/2026-12-18-digikey/index.yaml');
    expect(events()).toHaveLength(4);

    const audit = runHwb(['bredbord', 'audit', '--project', project, '--out', 'reports/tool-log-audit.json', '--json']);
    expect(audit.status, audit.stderr).toBe(0);
    const auditEvent = expectLastEvent('hwb bredbord audit', 'reports/tool-log-audit.json');
    expect(auditEvent.outputs as Record<string, unknown>).toMatchObject({
      errors: 0,
      warnings: expect.any(Number),
      infos: expect.any(Number),
    });
    expect(events()).toHaveLength(5);

    const dryAudit = runHwb(['bredbord', 'audit', '--project', project, '--dry-run', '--json']);
    expect(dryAudit.status, dryAudit.stderr).toBe(0);
    expect(events()).toHaveLength(5);

    const kicad = runHwb([
      'adapter',
      'kicad-import',
      '--project',
      project,
      '--file',
      join(project, 'board.net'),
      '--out',
      'circuits/kicad.yaml',
      '--json',
    ]);
    expect(kicad.status, kicad.stderr).toBe(0);
    const kicadEvent = expectLastEvent('hwb adapter kicad-import', 'circuits/kicad.yaml');
    expect((kicadEvent.outputs as Record<string, unknown>).unmapped_refs).toEqual([]);
    expect(events()).toHaveLength(6);

    const kicadNoOut = runHwb(['adapter', 'kicad-import', '--project', project, '--file', join(project, 'board.net')]);
    expect(kicadNoOut.status, kicadNoOut.stderr).toBe(0);
    expect(events()).toHaveLength(6);

    const datasheet = runHwb([
      'datasheet',
      'fetch',
      'PT2399',
      '--project',
      project,
      '--file',
      join(project, 'source.pdf'),
      '--source',
      'cli-test',
    ]);
    expect(datasheet.status, datasheet.stderr).toBe(0);
    const sidecar = JSON.parse(datasheet.stdout) as { sha256: string; file: string };
    const datasheetEvent = expectLastEvent('hwb datasheet fetch', 'datasheets/PT2399.pdf');
    expect((datasheetEvent.outputs as Record<string, unknown>).sha256).toBe(sidecar.sha256);
    expect(sidecar.file).toBe('datasheets/PT2399.pdf');
    expect(events()).toHaveLength(7);

    const created = join(project, '..', 'created-by-cli');
    const createdRun = runHwb(['project', 'new', created, '--name', 'created-by-cli']);
    expect(createdRun.status, createdRun.stderr).toBe(0);
    const createdEvents = readJsonl(join(created, 'events/tool.jsonl'));
    expect(createdEvents).toHaveLength(1);
    expect(createdEvents[0]).toMatchObject({ kind: 'tool.run', by: 'tool', tool: 'hwb project new', exit: 0 });
    expect((createdEvents[0]!.outputs as Record<string, unknown>).sha256).toBe(
      sha256Artifact(join(created, 'hwb.yaml')),
    );

    const countBeforeReadOnly = events().length;
    const readOnlyCalls: string[][] = [
      ['validate', project],
      ['status', project],
      ['context', project],
      ['prime', project],
      ['bom', 'diff', '2026-12-18-a', '2026-12-18-b', '--project', project],
      ['schematic', 'plan', '--project', project],
      ['schematic', 'emit', '--project', project],
      ['schematic', 'explain', '--project', project],
      ['adapter', 'list'],
    ];
    for (const args of readOnlyCalls) runHwb(args);
    expect(events()).toHaveLength(countBeforeReadOnly);

    const validateRun = runHwb(['validate', project]);
    expect(validateRun.status, `${validateRun.stdout}\n${validateRun.stderr}`).toBe(0);
    expect(validateRun.stdout).toContain('0 error(s)');
    expect(validateProject(project).findings.filter((finding) => finding.severity === 'error')).toEqual([]);
  }, 30_000);
});
