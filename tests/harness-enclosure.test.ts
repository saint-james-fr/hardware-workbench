import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse, stringify } from 'yaml';

let kicad = '';
vi.mock('../src/harness/workspace-tools.ts', async (original) => ({
  ...(await original<typeof import('../src/harness/workspace-tools.ts')>()),
  resolveToolBinary: () => kicad,
}));

import { buildEnclosure, checkEnclosure } from '../src/harness/enclosure-build';
import { readEnclosureView, validateEnclosureProject } from '../src/harness/enclosure';
import { runOperation } from '../src/harness/operations/index';
import type { Finding } from '../src/harness/finding';
import { makeTempProject } from '../src/harness/project';

const V = 'pcb-v1';
const ROOT = join(import.meta.dirname, '..');
const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const write = (root: string, rel: string, content: string): void => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), content);
};

const executable = (path: string, body: string): string => {
  writeFileSync(path, `#!/usr/bin/env node\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
};

/** Stands in for build123d: writes the files of each part and reports one model per linked part. */
const ENGINE = `
const { writeFileSync, readFileSync } = require('node:fs');
const job = JSON.parse(readFileSync(0, 'utf8'));
const parts = {};
for (const name of Object.keys(job.parts)) {
  if (job.mode === 'build') for (const ext of ['step', 'stl', '3mf']) writeFileSync(job.out_dir + '/' + name + '.' + ext, name);
  parts[name] = { kind: job.parts[name].kind, role: 'fitted', size_mm: [1, 2, 3], mass_g: 4, thinnest_wall_mm: 2,
    nearest_component: 'J1', nearest_component_mm: 0.4, screw_engagement_mm: 4 };
}
if (job.mode === 'build') writeFileSync(job.out_dir + '/assembly.glb', 'glTF');
const findings = job.plugs[0].d > 20 ? [{ code: 'ENC_PLUG_BLOCKED', severity: 'error', ref: 'tray/J1', message: 'blocked' }] : [];
console.log(JSON.stringify({ findings, parts, models: { SOIC: 1 } }));`;

const footprint = (ref: string, lib: string, x: number, model = ''): string =>
  `(footprint "L:${lib}" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}" (at 0 0) (layer "F.SilkS"))
    (pad "1" thru_hole circle (at 0 0) (size 1 1) (drill 0.6) (layers "*.Cu" "*.Mask"))
    ${model ? `(model "\${KICAD9_3DMODEL_DIR}/${model}.step" (offset (xyz 0 0 0)))` : ''})`;

const spec = () => ({
  version: 1,
  variant: V,
  envelopes: { Jack: { solids: [{ box: [-5, -5, 0, 5, 5, 6] }], source: 'drawing p.1' } } as Record<string, unknown>,
  plugs: { Jack: { axis_mm: 3, size_mm: 10, source: 'usual plug', assumed: true } } as Record<string, unknown>,
  parts: {
    tray: {
      kind: 'tray',
      wall_top_mm: 10,
      screw: { d_mm: 3, head_d_mm: 5.6, length_mm: 8, engagement_mm: 4, source: 'BOM' },
    },
  } as Record<string, unknown>,
  waivers: [] as unknown[],
});

const seed = (change?: (s: ReturnType<typeof spec>) => void): string => {
  const root = makeTempProject({ name: 'enclosure' });
  temps.push(join(root, '..'));
  kicad = executable(
    join(root, '../kicad'),
    `require('node:fs').writeFileSync(process.argv[process.argv.indexOf('--output') + 1], 'STEP');`,
  );
  const python = executable(join(root, '../python'), ENGINE);
  const hwb = parse(readFileSync(join(root, 'hwb.yaml'), 'utf8'));
  write(root, 'hwb.yaml', stringify({ ...hwb, enclosure: { adapter: 'build123d', python_path: python } }));
  for (const id of [V, 'pcb-v2']) write(root, `circuits/${id}.yaml`, `name: ${id}\nparts: {}\nnets: {}\n`);
  write(
    root,
    'eda/b.kicad_pcb',
    `(kicad_pcb (version 20260206) (general (thickness 1.6))
      ${footprint('J1', 'Jack', 38)} ${footprint('U1', 'SOIC', 10, 'SOIC')}
      (gr_rect (start 0 0) (end 40 30) (layer "Edge.Cuts")))`,
  );
  write(root, 'eda/manifest.yaml', stringify({ variants: { [V]: { pcb: { source: 'eda/b.kicad_pcb' } } } }));
  const edge_connectors = { J1: { edge: 'right', opening: [2, 0], max_gap_mm: 1, source: 'ds' } };
  write(root, `spec/fab-constraints/${V}.yaml`, stringify({ version: 1, variant: V, edge_connectors }));
  const facts = spec();
  change?.(facts);
  write(root, `spec/enclosures/${V}.yaml`, stringify(facts));
  return root;
};

const errors = (findings: Array<{ code: string; severity: string }>): string[] =>
  findings.filter((finding) => finding.severity === 'error').map((finding) => finding.code);
const build = (root: string, revision = 'enc-a') => buildEnclosure(root, { variant: V, revision });
const view = (root: string, variant = V) => readEnclosureView(root, { variant, projectId: 'p' });
const validation = (root: string): Finding[] => {
  const findings: Finding[] = [];
  validateEnclosureProject(root, findings);
  return findings;
};

describe('3D-printed enclosure', () => {
  it('is optional: a project without the block has no finding and no folder', () => {
    const root = makeTempProject({ name: 'plain' });
    temps.push(join(root, '..'));
    write(root, `circuits/${V}.yaml`, 'name: v\nparts: {}\nnets: {}\n');
    expect(validation(root)).toEqual([]);
    expect(view(root)).toMatchObject({ configured: false, state: 'off', findings: [] });
    expect(() => build(root)).toThrow(/enclosure.adapter: build123d/);
    expect(existsSync(join(root, 'mechanical'))).toBe(false);
  });

  it('keeps a passing build as an immutable revision of its own variant', async () => {
    const root = seed();
    expect(view(root).state).toBe('not-built');
    const result = build(root);
    expect(errors(result.findings)).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(['ENC_PLUG_ASSUMED']);
    expect(view(root)).toMatchObject({ state: 'ready', revision: 'enc-a', printer: { simulated: true } });
    expect(view(root).files.find((file) => file.kind === 'tray.stl')?.url).toContain('tray.stl');
    expect(view(root, 'pcb-v2')).toMatchObject({ state: 'no-spec', revision: null, files: [] });
    expect(validation(root)).toEqual([]);
    expect(() => build(root)).toThrow(/immutable/);
    expect(checkEnclosure(root, { variant: V }).status).toBe('pass');

    const dry = await runOperation(
      'hwb_enclosure_build',
      { projectDir: root, variant: V, revision: 'enc-b', dryRun: true },
      { repoRoot: ROOT, caller: 'cli' },
    );
    expect([dry.ok, existsSync(join(root, 'events/tool.jsonl'))]).toEqual([true, false]);

    const outcome = await runOperation(
      'hwb_enclosure_build',
      { projectDir: root, variant: V, revision: 'enc-b' },
      { repoRoot: ROOT, caller: 'cli' },
    );
    expect(outcome.ok).toBe(true);
    expect(view(root).revision).toBe('enc-b');
    expect(readFileSync(join(root, 'events/tool.jsonl'), 'utf8')).toContain('enc-b');
  });

  it('does not keep a failing build', () => {
    const root = seed((s) => (s.plugs.Jack = { axis_mm: 3, size_mm: 30, source: 'x' }));
    const result = build(root);
    expect(errors(result.findings)).toEqual(['ENC_PLUG_BLOCKED']);
    expect(result.synced).toBe(false);
    expect(existsSync(join(root, 'mechanical/manifest.yaml'))).toBe(false);
    expect(readFileSync(join(root, 'mechanical/drafts/.gitignore'), 'utf8')).toBe('*\n');
  });

  it.each([
    ['ENC_SIZE_MISSING', (s: ReturnType<typeof spec>) => void (s.envelopes = {})],
    ['ENC_PLUG_MISSING', (s: ReturnType<typeof spec>) => void (s.plugs = {})],
    ['ENC_SPEC_INVALID', (s: ReturnType<typeof spec>) => void (s.variant = 'pcb-v2')],
    ['ENC_SPEC_INVALID', (s: ReturnType<typeof spec>) => void (s.envelopes.Typo = s.envelopes.Jack)],
    [
      'ENC_SOURCE_MISSING',
      (s: ReturnType<typeof spec>) => void (s.parts = { p: { kind: 'script', script: '../evil.py' } }),
    ],
  ])('fails with %s on an incomplete spec', (code, change) => {
    const root = seed((s) => {
      change(s);
      if (code === 'ENC_PLUG_MISSING') s.plugs.OTHER = { axis_mm: 1, size_mm: 1, source: 'x' };
    });
    // The stand-in engine reads plugs[0]; without one it must not be the engine that reports it.
    writeFileSync(
      join(root, '../python'),
      `#!/usr/bin/env node\n${ENGINE.replace('job.plugs[0].d', 'job.plugs[0]?.d')}`,
    );
    const result = build(root);
    expect(errors(result.findings)).toContain(code);
    expect(result.synced).toBe(false);
  });

  it('fails when KiCad leaves a linked 3D model out of the STEP', () => {
    const root = seed();
    writeFileSync(join(root, '../python'), `#!/usr/bin/env node\n${ENGINE.replace('SOIC: 1', '')}`);
    expect(errors(build(root).findings)).toEqual(['ENC_SIZE_MISSING']);
  });

  it('takes a waiver only for the finding it names', () => {
    const waiver = { code: 'ENC_PLUG_BLOCKED', ref: 'tray/J1', reason: 'cable is thinner', by: 'PO' };
    const wide = { axis_mm: 3, size_mm: 30, source: 'x' };
    const waived = build(seed((s) => Object.assign(s, { plugs: { Jack: wide }, waivers: [waiver] })));
    expect(waived.status).toBe('pass');
    expect(waived.findings[0]).toMatchObject({ severity: 'warning', message: expect.stringContaining('waived by PO') });
    const other = build(
      seed((s) => Object.assign(s, { plugs: { Jack: wide }, waivers: [{ ...waiver, ref: 'tray/J2' }] })),
    );
    expect(other.status).toBe('fail');
  });

  it('reports a changed board as stale, and an edited or lost file as an error', () => {
    const root = seed();
    build(root);
    const board = readFileSync(join(root, 'eda/b.kicad_pcb'), 'utf8');
    write(root, 'eda/b.kicad_pcb', board.replace('(at 38 10)', '(at 37 10)'));
    expect(view(root).state).toBe('stale');
    expect(errors(checkEnclosure(root, { variant: V }).findings)).toEqual(['ENC_STALE']);
    expect(validation(root)).toMatchObject([{ code: 'ENC_STALE', severity: 'warning' }]);
    write(root, 'eda/b.kicad_pcb', board);

    const stl = `mechanical/versions/${V}/enc-a/tray.stl`;
    write(root, stl, 'edited by hand');
    expect(errors(checkEnclosure(root, { variant: V }).findings)).toEqual(['ENC_EXPORT_CHANGED']);
    expect(view(root).state).toBe('invalid');
    rmSync(join(root, stl));
    expect(errors(checkEnclosure(root, { variant: V }).findings)).toEqual(['ENC_EXPORT_MISSING']);
    expect(errors(validation(root))).toEqual(['ENC_EXPORT_MISSING']);
  });

  const python = join(ROOT, 'scripts/enclosure/.venv/bin/python');
  it.skipIf(!existsSync(python))(
    'the geometry engine finds each broken input (needs npm run enclosure:setup)',
    () => {
      expect(execFileSync(python, [join(ROOT, 'scripts/enclosure/test_enclosure.py')], { encoding: 'utf8' })).toContain(
        'enclosure engine ok',
      );
    },
    120_000,
  );
});
