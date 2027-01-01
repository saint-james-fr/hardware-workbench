import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import {
  buildContext,
  createProject,
  formatContextMarkdown,
  makeTempProject,
  validateProject,
} from '../src/harness/project';

const temps: string[] = [];
const track = (dir: string): string => {
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('hwb conventions v0', () => {
  it('creates a valid full project from the template', () => {
    const project = track(makeTempProject({ name: 'test-pedal' }));
    const { findings, manifest } = validateProject(project);
    const errors = findings.filter((f) => f.severity === 'error');
    expect(errors).toEqual([]);
    expect(manifest?.name).toBe('test-pedal');
    expect(manifest?.mode).toBe('full');
    expect(manifest?.adapters).toEqual({ schematic: 'easyeda-mcp', pcb: 'easyeda-mcp' });
    expect(existsSync(join(project, 'decisions/log.jsonl'))).toBe(true);
    expect(readFileSync(join(project, 'decisions/log.jsonl'), 'utf8')).toBe('');
    for (const doc of ['benchmark.md', 'goals.md', 'signal-chain.md', 'power.md', 'open-questions.md']) {
      expect(existsSync(join(project, 'spec', doc))).toBe(true);
    }
    expect(readFileSync(join(project, 'spec/benchmark.md'), 'utf8')).toContain('# Circuit benchmark — test-pedal');
    expect(readFileSync(join(project, 'spec/benchmark.md'), 'utf8')).not.toContain('{{project}}');
    expect(readFileSync(join(project, 'spec/goals.md'), 'utf8')).toContain('# Goals — test-pedal');
    expect(existsSync(join(project, 'circuits/.gitkeep'))).toBe(true);
    expect(readFileSync(join(project, 'hwb.yaml'), 'utf8')).toContain('name: test-pedal');
    expect(readFileSync(join(project, 'AGENTS.md'), 'utf8')).toContain('# test-pedal');
    expect(readFileSync(join(project, 'AGENTS.md'), 'utf8')).toContain('docs/workbench/mcp-tools.md');
    expect(readFileSync(join(project, 'AGENTS.md'), 'utf8')).toContain('hardware-engineering-assistant');
    expect(readFileSync(join(project, 'eda/manifest.yaml'), 'utf8')).toContain('eda/test-pedal');
  });

  it('applies adapter and EDA git policy options to hwb.yaml and eda/manifest.yaml', () => {
    const project = track(
      makeTempProject({
        name: 'option-pedal',
        schematicAdapter: 'kicad',
        pcbAdapter: 'import-only',
        edaGitPolicy: 'track',
      }),
    );
    const manifest = validateProject(project).manifest;
    expect(manifest?.adapters).toEqual({ schematic: 'kicad', pcb: 'import-only' });
    expect(manifest?.eda?.git_policy).toBe('track');
    const edaManifest = parseYaml(readFileSync(join(project, 'eda/manifest.yaml'), 'utf8')) as {
      adapter: string;
      git_policy: string;
    };
    expect(edaManifest.adapter).toBe('kicad');
    expect(edaManifest.git_policy).toBe('track');
    expect(validateProject(project).findings.some((f) => f.code === 'EDA_GIT_POLICY_MISMATCH')).toBe(false);
    expect(() =>
      createProject(join(project, 'nested'), {
        name: 'bad-adapter',
        schematicAdapter: 'eagle' as never,
      }),
    ).toThrow(/schematicAdapter must be one of/);
  });

  it('refuses to scaffold into a non-empty directory', () => {
    const base = track(makeTempProject({ name: 'occupied' }));
    expect(() => createProject(base)).toThrow(/not empty/);
  });

  it('reports missing hwb.yaml and invalid adapters', () => {
    const base = track(makeTempProject({ name: 'bad-manifest' }));
    writeFileSync(
      join(base, 'hwb.yaml'),
      'name: bad\nmode: full\nadapters:\n  schematic: eagle\n  pcb: easyeda-mcp\nvisualizer:\n  repo: /x\n  circuits_dir: circuits\n',
    );
    const { findings } = validateProject(base);
    expect(findings.some((f) => f.code === 'HWB_ADAPTER_INVALID')).toBe(true);

    rmSync(join(base, 'hwb.yaml'));
    const missing = validateProject(base).findings;
    expect(missing.some((f) => f.code === 'HWB_MANIFEST_MISSING')).toBe(true);
  });

  it('validates JSONL required fields and bench result enum', () => {
    const base = track(makeTempProject({ name: 'bad-jsonl' }));
    writeFileSync(
      join(base, 'decisions/log.jsonl'),
      [
        '{"ts":"2026-12-18T00:00:00Z","kind":"decision","topic":"ok","decision":"yes"}',
        '{"ts":"2026-12-18T00:00:00Z","kind":"decision","decision":"missing topic"}',
        '{not json',
      ].join('\n') + '\n',
    );
    writeFileSync(
      join(base, 'events/bench.jsonl'),
      '{"ts":"2026-12-18T00:00:00Z","kind":"bench.step","step":1,"result":"maybe"}\n',
    );
    const findings = validateProject(base).findings;
    expect(findings.some((f) => f.code === 'JSONL_FIELD_MISSING' && f.ref === 'decisions/log.jsonl:2')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_PARSE' && f.ref === 'decisions/log.jsonl:3')).toBe(true);
    expect(findings.some((f) => f.code === 'JSONL_FIELD_VALUE' && f.ref === 'events/bench.jsonl:1')).toBe(true);
  });

  it('warns when no circuit/parts benchmark exists', () => {
    const base = track(makeTempProject({ name: 'no-benchmark' }));
    expect(validateProject(base).findings.some((f) => f.code === 'BENCHMARK_MISSING')).toBe(false);
    rmSync(join(base, 'spec/benchmark.md'));
    const findings = validateProject(base).findings;
    expect(findings.some((f) => f.code === 'BENCHMARK_MISSING' && f.severity === 'warning')).toBe(true);
  });

  it('flags markdown and BOM links whose targets do not exist yet, and clears them once created', () => {
    const base = track(makeTempProject({ name: 'link-check' }));
    writeFileSync(
      join(base, 'spec/goals.md'),
      '# Goals\n\nSee [missing](missing.md) and [audit](../reports/audit.md).\n\n[ok](https://example.com).\n',
    );
    mkdirSync(join(base, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(base, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'),
      'revision: 2026-12-18-a\nitems: []\nlinks:\n  spec: spec/missing-spec.md\n  circuit: circuits/missing.yaml\n',
    );
    const findings = validateProject(base).findings;
    expect(
      findings
        .filter((f) => f.code === 'DOC_LINK_MISSING')
        .map((f) => `${f.ref} -> ${f.actual}`)
        .sort(),
    ).toEqual(['spec/goals.md -> ../reports/audit.md', 'spec/goals.md -> missing.md']);
    expect(
      findings
        .filter((f) => f.code === 'BOM_LINK_MISSING')
        .map((f) => `${f.ref} -> ${f.actual}`)
        .sort(),
    ).toEqual([
      'bom/variants/prototype-v1/versions/2026-12-18-a.yaml:links.circuit -> circuits/missing.yaml',
      'bom/variants/prototype-v1/versions/2026-12-18-a.yaml:links.spec -> spec/missing-spec.md',
    ]);
    // As the harness/agent creates the referenced files, the warnings go away.
    writeFileSync(join(base, 'spec/missing.md'), '# Missing doc\n');
    writeFileSync(join(base, 'spec/missing-spec.md'), '# Signal chain\n');
    writeFileSync(join(base, 'reports/audit.md'), '# Audit\n');
    writeFileSync(join(base, 'circuits/missing.yaml'), 'name: missing\nparts: {}\nnets: {}\n');
    const after = validateProject(base).findings;
    expect(after.some((f) => f.code === 'DOC_LINK_MISSING')).toBe(false);
    expect(after.some((f) => f.code === 'BOM_LINK_MISSING')).toBe(false);
  });

  it('checks BOM current pointer resolves to a version file', () => {
    const base = track(makeTempProject({ name: 'bad-bom' }));
    mkdirSync(join(base, 'bom/variants/prototype-v1/versions'), { recursive: true });
    writeFileSync(
      join(base, 'bom/variants/prototype-v1/current.yaml'),
      'revision: 2026-12-18-a\nreason: test\nsince: "2026-12-18T00:00:00Z"\n',
    );
    expect(validateProject(base).findings.some((f) => f.code === 'BOM_VERSION_MISSING')).toBe(true);
    writeFileSync(
      join(base, 'bom/variants/prototype-v1/versions/2026-12-18-a.yaml'),
      'revision: 2026-12-18-a\nitems: []\n',
    );
    expect(validateProject(base).findings.some((f) => f.code === 'BOM_VERSION_MISSING')).toBe(false);
  });

  it('enforces human-only fields on locked lock files', () => {
    const base = track(makeTempProject({ name: 'lock-check' }));
    writeFileSync(
      join(base, 'locks/u2-pt2399.yaml'),
      'ref: U2\nmpn: PT2399\nstatus: locked\npinout:\n  "1": VCO\nevidence:\n  - type: datasheet\n    page: 4\nlocked_at: "2026-12-18T00:00:00Z"\nlocked_by: agent\n',
    );
    const findings = validateProject(base).findings;
    expect(findings.some((f) => f.code === 'LOCK_LOCKED_BY')).toBe(true);
    writeFileSync(
      join(base, 'locks/u2-pt2399.yaml'),
      'ref: U2\nmpn: PT2399\nstatus: locked\npinout:\n  "1": VCO\nevidence:\n  - type: datasheet\n    page: 4\nlocked_at: "2026-12-18T00:00:00Z"\nlocked_by: human\n',
    );
    expect(validateProject(base).findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('strict gate treats warnings as errors and blocks draft locks', () => {
    const base = track(makeTempProject({ name: 'strict-gate' }));
    rmSync(join(base, 'spec/benchmark.md'));
    expect(validateProject(base).findings.find((f) => f.code === 'BENCHMARK_MISSING')?.severity).toBe('warning');
    const strict = validateProject(base, { strict: true }).findings;
    expect(strict.find((f) => f.code === 'BENCHMARK_MISSING')?.severity).toBe('error');
    writeFileSync(
      join(base, 'locks/u1.yaml'),
      'ref: U1\nmpn: NE555\nstatus: draft\npinout:\n  "1": GND\nevidence:\n  - type: datasheet\n',
    );
    const findings = validateProject(base, { strict: true }).findings;
    expect(findings.some((f) => f.code === 'LOCK_NOT_LOCKED' && f.severity === 'error')).toBe(true);
    expect(validateProject(base).findings.some((f) => f.code === 'LOCK_NOT_LOCKED')).toBe(false);
  });

  it('accepts an actor field on JSONL events and rejects an empty one', () => {
    const base = track(makeTempProject({ name: 'actor-jsonl' }));
    writeFileSync(
      join(base, 'decisions/log.jsonl'),
      [
        '{"ts":"2026-12-18T00:00:00Z","kind":"decision","by":"human","actor":"Maxence","topic":"ok","decision":"yes"}',
        '{"ts":"2026-12-18T00:00:01Z","kind":"decision","by":"human","actor":"","topic":"empty","decision":"no"}',
      ].join('\n') + '\n',
    );
    const findings = validateProject(base).findings;
    expect(findings.some((f) => f.code === 'JSONL_FIELD_TYPE' && f.ref === 'decisions/log.jsonl:2')).toBe(true);
    expect(findings.some((f) => f.ref === 'decisions/log.jsonl:1')).toBe(false);
  });

  it('builds a resume context from project files', () => {
    const base = track(makeTempProject({ name: 'context-check' }));
    writeFileSync(join(base, 'spec/goals.md'), '# Goals\n');
    writeFileSync(
      join(base, 'decisions/log.jsonl'),
      '{"ts":"2026-12-18T00:00:00Z","kind":"decision","scene":1,"by":"human","topic":"architecture.delay","decision":"BBD v1","refs":["spec/goals.md"]}\n',
    );
    writeFileSync(
      join(base, 'events/session.jsonl'),
      [
        '{"ts":"2026-12-18T00:00:00Z","kind":"open_question","scene":1,"body":"Bypass topology?","needs_you":true}',
        '{"ts":"2026-12-18T00:01:00Z","kind":"open_question","scene":1,"body":"Resolved question","needs_you":true,"resolved":true}',
      ].join('\n') + '\n',
    );
    const context = buildContext(base);
    expect(context.specFiles).toEqual([
      'spec/benchmark.md',
      'spec/goals.md',
      'spec/open-questions.md',
      'spec/pcb-plan.md',
      'spec/power.md',
      'spec/signal-chain.md',
    ]);
    expect(context.decisions).toHaveLength(1);
    expect(context.openQuestions).toHaveLength(1);
    const markdown = formatContextMarkdown(context);
    expect(markdown).toContain('# HWB context — context-check');
    expect(markdown).toContain('architecture.delay: BBD v1');
    expect(markdown).toContain('Bypass topology?');
    expect(markdown).toContain('**[NEEDS YOU]**');
  });

  it('ships JSON schemas for hwb.yaml and JSONL streams', () => {
    const root = join(import.meta.dirname, '..');
    const projectSchema = JSON.parse(
      readFileSync(join(root, 'docs/conventions/schemas/hwb.project.schema.json'), 'utf8'),
    );
    expect(projectSchema.required).toEqual(['name', 'mode', 'adapters', 'visualizer']);
    expect(projectSchema.$defs.adapter.enum).toEqual(['easyeda-mcp', 'kicad', 'skidl', 'import-only']);
    const jsonlSchema = JSON.parse(
      readFileSync(join(root, 'docs/conventions/schemas/jsonl-events.schema.json'), 'utf8'),
    );
    expect(jsonlSchema.$defs.decision.required).toEqual(['ts', 'kind', 'topic', 'decision']);
    expect(jsonlSchema.$defs.bench.properties.result.enum).toEqual(['pass', 'fail', 'skip']);
  });

  it('creates missing parent directories', () => {
    const parent = track(makeTempProject({ name: 'parent' }));
    const nested = join(parent, 'nested', 'child');
    const created = createProject(nested);
    expect(created).toBe(nested);
    expect(existsSync(join(nested, 'hwb.yaml'))).toBe(true);
    mkdirSync(join(nested, 'new-dir'), { recursive: true });
  });
});
