import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runOperation } from '../src/harness/operations/index.ts';
import { makeTempProject } from '../src/harness/project';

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

const seedCircuit = (project: string): void => {
  mkdirSync(join(project, 'circuits'), { recursive: true });
  writeFileSync(
    join(project, 'circuits/prototype-v1.yaml'),
    [
      'name: probe-fixture',
      'meta:',
      '  board: bb830',
      'parts:',
      '  U5: { type: lm78l05 }',
      '  R1: { type: resistor, value: 1k }',
      'nets:',
      '  PWR_9V: [U5.3, R1.1]',
      '  PWR_5V: [U5.1]',
      '  GND: [U5.2, R1.2]',
      '',
    ].join('\n'),
    'utf8',
  );
};

describe('headless circuit probe', () => {
  it('returns an advisory DC voltage and continuity result through the operation seam', async () => {
    const project = track(makeTempProject({ name: 'sim-probe' }));
    seedCircuit(project);
    const dc = await runOperation(
      'hwb_sim_probe',
      { projectDir: project, kind: 'dcv', red: 'PWR_9V', black: 'GND' },
      { repoRoot: ROOT, caller: 'mcp' },
    );
    expect(dc.ok).toBe(true);
    expect(dc.structured).toMatchObject({ supported: true, unit: 'V', kind: 'dcv' });
    expect(dc.structured.value).toBe(9);
    expect(dc.structured).toHaveProperty('advisory', true);

    const cont = await runOperation(
      'hwb_sim_probe',
      { projectDir: project, kind: 'cont', red: 'PWR_9V', black: 'GND' },
      { repoRoot: ROOT, caller: 'mcp' },
    );
    expect(cont.structured).toMatchObject({ supported: true, open: true, source: 'net-connectivity' });
    expect(cont.json).toContain('"open": true');
  });

  it('supports CLI parity and exits non-zero for unknown flags only', () => {
    const project = track(makeTempProject({ name: 'sim-probe-cli' }));
    seedCircuit(project);
    const result = spawnSync(
      TSX,
      [HWB, 'sim', 'probe', '--project', project, '--kind', 'dcv', '--red', 'PWR_9V', '--black', 'GND', '--json'],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ supported: true, value: 9, unit: 'V' });

    const bad = spawnSync(TSX, [HWB, 'sim', 'probe', '--project', project, '--kind', 'bogus', '--red', 'GND'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(bad.status).toBe(2);
  });
});
