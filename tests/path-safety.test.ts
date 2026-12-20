import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeTempProject } from '../src/harness/project';
import {
  assertSafeRevisionId,
  normalizeRelativePath,
  resolveBomVersionPath,
  resolveInsideRoot,
  resolveProjectOutput,
  resolveRepoFilePath,
} from '../src/harness/safe-path';

const ROOT = join(import.meta.dirname, '..');
const TSX = join(ROOT, 'node_modules/.bin/tsx');
const HWB = join(ROOT, 'scripts/hwb.ts');

const temps: string[] = [];
const trackProject = (): string => {
  const dir = makeTempProject({ name: 'path-safety' });
  temps.push(join(dir, '..'));
  return dir;
};
const trackDir = (dir: string): string => {
  temps.push(dir);
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const runHwb = (args: string[], cwd = ROOT) => spawnSync(TSX, [HWB, ...args], { cwd, encoding: 'utf8' });

const seedBom = (project: string): void => {
  mkdirSync(join(project, 'bom/versions'), { recursive: true });
  writeFileSync(
    join(project, 'bom/versions/2026-12-18-a.yaml'),
    [
      'revision: 2026-12-18-a',
      'reason: "path-safety test BOM"',
      'since: "2026-12-18T00:00:00Z"',
      'items:',
      '  - { ref: U1, mpn: TL072CP, qty: 1, footprint: DIP-8 }',
      '  - { ref: R1, mpn: MFR-25FBF52-1M, qty: 2, footprint: axial }',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(project, 'bom/current.yaml'),
    'revision: 2026-12-18-a\nreason: "path-safety test BOM"\nsince: "2026-12-18T00:00:00Z"\n',
  );
};

const NET_WITH_UNMAPPED =
  '(export (components (comp (ref "R1") (value "1k")) (comp (ref "X1") (value "MYSTERY") (libsource (lib "demo") (part "MYSTERY")))) (nets (net (code 1) (name "SIG") (node (ref "R1") (pin "1")) (node (ref "X1") (pin "1")))))';

describe('path safety helpers', () => {
  it('rejects raw traversal, absolute paths and NUL bytes', () => {
    expect(normalizeRelativePath('circuits/board.yaml')).toBe('circuits/board.yaml');
    expect(normalizeRelativePath('./circuits//sub/board.yaml')).toBe('circuits/sub/board.yaml');
    for (const bad of [
      '',
      '   ',
      '../package.json',
      'circuits/../src/app/ui.ts',
      'circuits/..\\src\\app\\ui.ts',
      '/etc/passwd',
      '~/secret',
      'C:\\Windows\\win.ini',
      'circuits/a\0b.yaml',
    ]) {
      expect(() => normalizeRelativePath(bad)).toThrow();
    }
  });

  it('keeps repo file tools under circuits/ or agent-out/ and inside the repo', () => {
    const root = trackDir(mkdtempSync(join(tmpdir(), 'hwb-repo-')));
    mkdirSync(join(root, 'circuits'), { recursive: true });
    expect(resolveRepoFilePath(root, 'circuits/a.yaml', { write: true })).toBe(join(root, 'circuits/a.yaml'));
    expect(resolveRepoFilePath(root, 'agent-out/out.json', { write: true })).toBe(join(root, 'agent-out/out.json'));
    expect(() => resolveRepoFilePath(root, 'circuits/../src/app/ui.ts')).toThrow(/\.\./);
    expect(() => resolveRepoFilePath(root, '../outside.yaml')).toThrow(/\.\./);
    expect(() => resolveRepoFilePath(root, '/etc/passwd')).toThrow(/relative/);
    expect(() => resolveRepoFilePath(root, 'src/app/ui.ts', { write: true })).toThrow(/must be under/);
    expect(() => resolveRepoFilePath(root, 'hwb.yaml')).toThrow(/must be under/);
  });

  it('constrains project outputs to intended dirs and protected files', () => {
    const project = trackProject();
    mkdirSync(join(project, 'circuits'), { recursive: true });
    expect(resolveProjectOutput(project, 'circuits/board.yaml', { allowedDirs: ['circuits'] })).toBe(
      join(project, 'circuits/board.yaml'),
    );
    expect(resolveProjectOutput(project, 'reports/bredbord-audit-2026-12-18.json', { allowedDirs: ['reports'] })).toBe(
      join(project, 'reports/bredbord-audit-2026-12-18.json'),
    );
    for (const protectedPath of ['hwb.yaml', 'locks/u2.yaml', 'eda/manifest.yaml', 'HWB.YAML']) {
      expect(() =>
        resolveProjectOutput(project, protectedPath, {
          allowedDirs: ['reports', 'circuits', 'bom/exports', 'datasheets', 'orders', 'locks', 'eda'],
        }),
      ).toThrow(/protected/i);
    }
    for (const escapePath of ['../outside.yaml', '/tmp/outside.yaml', 'circuits/../hwb.yaml']) {
      expect(() => resolveProjectOutput(project, escapePath, { allowedDirs: ['circuits'] })).toThrow();
    }
    expect(() => resolveProjectOutput(project, 'reports/x.json', { allowedDirs: ['circuits'] })).toThrow(
      /must stay under circuits/,
    );

    // A symlink inside an allowed dir pointing outside the project must not escape.
    const outside = trackDir(mkdtempSync(join(tmpdir(), 'hwb-outside-')));
    writeFileSync(join(outside, 'escape.txt'), 'outside');
    symlinkSync(outside, join(project, 'circuits/link'), 'dir');
    expect(() => resolveProjectOutput(project, 'circuits/link/escape.txt', { allowedDirs: ['circuits'] })).toThrow(
      /symlink|escapes/,
    );
    expect(() => resolveInsideRoot(project, 'circuits/link/escape.txt')).toThrow(/symlink|escapes/);
  });

  it('validates BOM revision ids before path interpolation', () => {
    const project = trackProject();
    expect(assertSafeRevisionId('2026-12-18-a')).toBe('2026-12-18-a');
    expect(resolveBomVersionPath(project, '2026-12-18-a')).toBe(join(project, 'bom/versions/2026-12-18-a.yaml'));
    for (const bad of [
      '../2026-12-18-a',
      '2026-12-18-../x',
      '2026-12-18-',
      '2026-12-18-A',
      'latest',
      '2026-12-18-a/b',
    ]) {
      expect(() => assertSafeRevisionId(bad)).toThrow(/BOM revision/);
      expect(() => resolveBomVersionPath(project, bad)).toThrow(/BOM revision/);
    }
  });
});

describe('CLI path and flag safety', () => {
  it('rejects KiCad import output escapes/clobber and reports unmapped refs with allowUnmapped parity', () => {
    const project = trackProject();
    const manifestBefore = readFileSync(join(project, 'hwb.yaml'), 'utf8');
    writeFileSync(join(project, 'board.net'), NET_WITH_UNMAPPED);
    const ok = runHwb([
      'adapter',
      'kicad-import',
      '--file',
      join(project, 'board.net'),
      '--project',
      project,
      '--out',
      'circuits/board.yaml',
    ]);
    expect(ok.status).toBe(1); // X1 is unmapped (still writes the partial artifact, like the CLI contract)
    expect(ok.stdout).toContain('KICAD_PART_UNMAPPED');
    expect(ok.stdout).toContain('Unmapped refs (skipped): X1');
    expect(existsSync(join(project, 'circuits/board.yaml'))).toBe(true);

    for (const out of ['hwb.yaml', 'locks/u2.yaml', 'eda/manifest.yaml', '../escape.yaml', 'reports/x.yaml']) {
      const blocked = runHwb([
        'adapter',
        'kicad-import',
        '--file',
        join(project, 'board.net'),
        '--project',
        project,
        '--out',
        out,
      ]);
      expect(blocked.status).not.toBe(0);
      expect(blocked.stderr).toMatch(/protected|must stay under|relative|\.\./i);
    }
    expect(readFileSync(join(project, 'hwb.yaml'), 'utf8')).toBe(manifestBefore);
    expect(existsSync(join(project, '..', 'escape.yaml'))).toBe(false);

    writeFileSync(
      join(project, 'mapping.json'),
      JSON.stringify({ byPart: { MYSTERY: { type: 'dip', part: 'PT2399' } } }),
    );
    const mapped = runHwb([
      'adapter',
      'kicad-import',
      '--file',
      join(project, 'board.net'),
      '--mapping',
      join(project, 'mapping.json'),
      '--project',
      project,
      '--out',
      'circuits/mapped.yaml',
    ]);
    expect(mapped.status, mapped.stderr).toBe(0);
    expect(readFileSync(join(project, 'circuits/mapped.yaml'), 'utf8')).toContain('PT2399');

    const allowed = runHwb([
      'adapter',
      'kicad-import',
      '--file',
      join(project, 'board.net'),
      '--allow-unmapped',
      '--project',
      project,
      '--out',
      'circuits/partial.yaml',
    ]);
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.stdout).toContain('Unmapped refs (skipped): X1');
  }, 30_000);

  it('rejects invalid BOM revision flags early with a clear error and writes nothing outside', () => {
    const project = trackProject();
    seedBom(project);
    writeFileSync(join(project, 'supplier.csv'), 'ref,mpn,quantity\nU1,TL072CP,1\n');
    writeFileSync(join(project, 'order.csv'), 'ref,mpn\nU1,TL072CP\n');
    const cases: string[][] = [
      ['bom', 'export', '--vendor', 'digikey', '--revision', '../2026-12-18-a', '--project', project],
      ['bom', 'diff', '../2026-12-18-a', '2026-12-18-a', '--project', project],
      ['bom', 'new-revision', '--reason', 'bad', '--from', '../2026-12-18-a', '--project', project],
      ['bom', 'new-revision', '--reason', 'bad', '--id', '../2026-12-18-a', '--project', project],
      [
        'bom',
        'import',
        '--file',
        join(project, 'supplier.csv'),
        '--reason',
        'bad',
        '--id',
        '../2026-12-18-b',
        '--project',
        project,
      ],
      [
        'order',
        'attach',
        join(project, 'order.csv'),
        '--vendor',
        'digikey',
        '--bom-revision',
        '../2026-12-18-a',
        '--project',
        project,
      ],
      ['bredbord', 'audit', '--bom-revision', '../2026-12-18-a', '--dry-run', '--project', project],
    ];
    for (const args of cases) {
      const result = runHwb(args);
      expect(result.status, args.join(' ')).not.toBe(0);
      expect(result.stderr, args.join(' ')).toMatch(/BOM revision id must look like/);
    }
    expect(existsSync(join(project, '..', '2026-12-18-a.yaml'))).toBe(false);
  }, 30_000);

  it('parses ordered CLI flags and documents the full flag surface in usage', () => {
    const help = runHwb(['--help']);
    expect(help.status).toBe(0);
    const helpText = `${help.stdout}${help.stderr}`;
    for (const flag of [
      '--mode',
      '--force',
      '--allow-unmapped',
      '--board',
      '--quantity',
      '--layers',
      '--thickness',
      '--copper-oz',
      '--color',
      '--surface',
      '--placed',
      '--note',
    ]) {
      expect(helpText).toContain(flag);
    }

    const base = trackDir(mkdtempSync(join(tmpdir(), 'hwb-cli-')));
    const modeTarget = join(base, 'mode-project');
    const created = runHwb(['project', 'new', '--mode', 'full', modeTarget], base);
    expect(created.status, created.stderr).toBe(0);
    expect(existsSync(join(modeTarget, 'hwb.yaml'))).toBe(true);
    expect(existsSync(join(base, 'full'))).toBe(false);
    const desk = runHwb(['project', 'new', '--mode', 'desk', join(base, 'desk-project')], base);
    expect(desk.status).not.toBe(0);
    expect(desk.stderr).toContain('only --mode full');

    const fullTarget = join(base, 'full-project');
    const fullFlag = runHwb(['project', 'new', fullTarget, '--full'], base);
    expect(fullFlag.status, fullFlag.stderr).toBe(0);
    expect(existsSync(join(fullTarget, 'hwb.yaml'))).toBe(true);

    const project = trackProject();
    seedBom(project);
    const jlc = runHwb([
      'bom',
      'export',
      '--project',
      project,
      '--vendor',
      'jlcpcb',
      '--board',
      'flag-board',
      '--quantity',
      '3',
      '--layers',
      '4',
      '--thickness',
      '1.2',
      '--copper-oz',
      '2',
      '--color',
      'blue',
      '--surface',
      'ENIG',
    ]);
    expect(jlc.status, jlc.stderr).toBe(0);
    const exported = JSON.parse(jlc.stdout) as { artifact: string };
    expect(readFileSync(join(project, exported.artifact), 'utf8')).toContain(
      'flag-board,2026-12-18-a,3,4,1.2,2,blue,ENIG,off',
    );

    writeFileSync(join(project, 'order.csv'), 'ref,mpn\nU1,TL072CP\n');
    const order = runHwb([
      'order',
      'attach',
      join(project, 'order.csv'),
      '--vendor',
      'digikey',
      '--bom-revision',
      '2026-12-18-a',
      '--placed',
      '2026-12-18T00:32:00Z',
      '--note',
      'checked by human',
      '--project',
      project,
    ]);
    expect(order.status, order.stderr).toBe(0);
    const index = readFileSync(join(project, 'orders/2026-12-18-digikey/index.yaml'), 'utf8');
    expect(index).toContain('checked by human');
    expect(index).toContain('2026-12-18T00:32:00Z');
  }, 30_000);

  it('refuses default audit overwrite in CLI unless --force is passed', () => {
    const project = trackProject();
    seedBom(project);
    writeFileSync(
      join(project, 'circuits/prototype.yaml'),
      'name: cli-audit\nparts:\n  U1: { type: dip, part: TL072CP }\nnets: {}\n',
    );
    const first = runHwb(['bredbord', 'audit', '--project', project, '--out', 'reports/cli-audit.json', '--json']);
    expect(first.status, first.stderr).toBe(0);
    const body = readFileSync(join(project, 'reports/cli-audit.json'), 'utf8');
    const refused = runHwb(['bredbord', 'audit', '--project', project, '--out', 'reports/cli-audit.json', '--json']);
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toMatch(/already exists|immutable/i);
    expect(readFileSync(join(project, 'reports/cli-audit.json'), 'utf8')).toBe(body);
    const forced = runHwb([
      'bredbord',
      'audit',
      '--project',
      project,
      '--out',
      'reports/cli-audit.json',
      '--force',
      '--json',
    ]);
    expect(forced.status, forced.stderr).toBe(0);
  }, 30_000);
});
