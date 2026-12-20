import { afterEach, describe, expect, it } from 'vitest';

import {
  classifyEdaFile,
  launchEdaOpen,
  planEdaOpen,
  type EdaOpenPlan,
  type PlanEdaOpenInput,
} from '../src/harness/workspace-open';

const baseInput = (overrides: Partial<PlanEdaOpenInput>): PlanEdaOpenInput => ({
  relPath: 'eda/kicad/board.kicad_pcb',
  absPath: '/proj/eda/kicad/board.kicad_pcb',
  projectDir: '/proj',
  platform: 'darwin',
  home: '/home/tester',
  env: {},
  exists: () => false,
  readDir: () => [],
  ...overrides,
});

describe('workspace EDA file launcher plans', () => {
  const originalElectron = process.env.ELECTRON_RUN_AS_NODE;
  afterEach(() => {
    if (originalElectron === undefined) delete process.env.ELECTRON_RUN_AS_NODE;
    else process.env.ELECTRON_RUN_AS_NODE = originalElectron;
  });

  it('classifies supported EasyEDA and KiCad file types', () => {
    expect(classifyEdaFile('eda/demo/demo.eprj3')).toMatchObject({
      family: 'easyeda',
      kind: 'project',
      appName: 'EasyEDA Pro',
    });
    expect(classifyEdaFile('eda/demo/pcb/PCB1.epcb2')).toMatchObject({
      family: 'easyeda',
      kind: 'pcb',
      appName: 'EasyEDA Pro',
    });
    expect(classifyEdaFile('eda/kicad/board.kicad_pcb')).toMatchObject({
      family: 'kicad',
      kind: 'pcb',
      appName: 'KiCad PCB Editor',
    });
    expect(classifyEdaFile('eda/kicad/board.kicad_pro')).toMatchObject({ family: 'kicad', kind: 'project' });
    expect(classifyEdaFile('eda/kicad/board.kicad_sch')).toMatchObject({ family: 'kicad', kind: 'schematic' });
    expect(classifyEdaFile('eda/kicad/notes.md')).toBeNull();
  });

  it('plans opening an EasyEDA project in the macOS app bundle', () => {
    const plan = planEdaOpen(
      baseInput({
        relPath: 'eda/demo/demo.eprj3',
        absPath: '/proj/eda/demo/demo.eprj3',
        exists: (abs) => abs === '/Applications/EasyEDA-Pro.app',
      }),
    );
    expect(plan.appName).toBe('EasyEDA Pro');
    expect(plan.targetRelPath).toBe('eda/demo/demo.eprj3');
    expect(plan.commands).toEqual([
      {
        command: 'open',
        args: ['-a', '/Applications/EasyEDA-Pro.app', '/proj/eda/demo/demo.eprj3'],
        mode: 'sync',
      },
    ]);
  });

  it('opens the sibling .eprj3 project for an EasyEDA .epcb2 document', () => {
    const plan = planEdaOpen(
      baseInput({
        relPath: 'eda/demo/pcb/PCB1.epcb2',
        absPath: '/proj/eda/demo/pcb/PCB1.epcb2',
        exists: (abs) => abs === '/Applications/EasyEDA-Pro.app' || abs === '/proj/eda/demo/demo.eprj3',
        readDir: (dir) => {
          if (dir === '/proj/eda/demo/pcb') return ['PCB1.epcb2'];
          if (dir === '/proj/eda/demo') return ['demo.eprj3'];
          return [];
        },
      }),
    );
    expect(plan.targetPath).toBe('/proj/eda/demo/demo.eprj3');
    expect(plan.targetRelPath).toBe('eda/demo/demo.eprj3');
    expect(plan.commands[0]).toMatchObject({
      command: 'open',
      args: ['-a', '/Applications/EasyEDA-Pro.app', '/proj/eda/demo/demo.eprj3'],
    });
  });

  it('plans KiCad PCB Editor, schematic editor and project manager launches', () => {
    const pcb = planEdaOpen(
      baseInput({
        exists: (abs) => abs === '/Applications/KiCad/KiCad.app/Contents/Applications/pcbnew.app',
      }),
    );
    expect(pcb.commands[0]).toEqual({
      command: 'open',
      args: ['-a', '/Applications/KiCad/KiCad.app/Contents/Applications/pcbnew.app', '/proj/eda/kicad/board.kicad_pcb'],
      mode: 'sync',
    });

    const sch = planEdaOpen(
      baseInput({
        relPath: 'eda/kicad/board.kicad_sch',
        absPath: '/proj/eda/kicad/board.kicad_sch',
        exists: () => false,
      }),
    );
    expect(sch.commands[0]).toEqual({
      command: 'open',
      args: ['-b', 'org.kicad.eeschema', '/proj/eda/kicad/board.kicad_sch'],
      mode: 'sync',
    });
    expect(sch.appName).toBe('KiCad Schematic Editor');

    const project = planEdaOpen(
      baseInput({
        relPath: 'eda/kicad/board.kicad_pro',
        absPath: '/proj/eda/kicad/board.kicad_pro',
        exists: () => false,
      }),
    );
    expect(project.commands[0]).toEqual({
      command: 'open',
      args: ['-b', 'org.kicad.kicad', '/proj/eda/kicad/board.kicad_pro'],
      mode: 'sync',
    });
  });

  it('uses the configured EasyEDA executable CLI on Linux', () => {
    const plan = planEdaOpen(
      baseInput({
        platform: 'linux',
        relPath: 'eda/demo/demo.eprj3',
        absPath: '/proj/eda/demo/demo.eprj3',
        settings: { tools: { pdftotext: '', easyedaCli: '/opt/EasyEDA/easyeda-pro', kicadCli: '', skidlPython: '' } },
        exists: (abs) => abs === '/opt/EasyEDA/easyeda-pro',
      }),
    );
    expect(plan.commands[0]).toEqual({
      command: '/opt/EasyEDA/easyeda-pro',
      args: ['open', '--path', '/proj/eda/demo/demo.eprj3'],
      mode: 'spawn',
    });
  });

  it('rejects unsupported files', () => {
    expect(() => planEdaOpen(baseInput({ relPath: 'eda/kicad/notes.md' }))).toThrow('Unsupported EDA file type');
  });

  it('runs the first successful launcher and strips Electron node-mode env', async () => {
    process.env.ELECTRON_RUN_AS_NODE = '1';
    const seenEnvs: NodeJS.ProcessEnv[] = [];
    const plan: EdaOpenPlan = {
      requestedRelPath: 'eda/demo/demo.eprj3',
      requestedPath: '/proj/eda/demo/demo.eprj3',
      targetPath: '/proj/eda/demo/demo.eprj3',
      targetRelPath: 'eda/demo/demo.eprj3',
      family: 'easyeda',
      kind: 'project',
      appName: 'EasyEDA Pro',
      installHint: 'Install EasyEDA Pro.',
      commands: [
        { command: 'open', args: ['-a', '/Applications/EasyEDA-Pro.app', '/proj/eda/demo/demo.eprj3'], mode: 'sync' },
      ],
    };
    await launchEdaOpen(plan, {
      spawnSyncImpl: ((_cmd: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
        seenEnvs.push(options.env ?? {});
        return { status: 0, error: undefined, stderr: '' };
      }) as unknown as typeof import('node:child_process').spawnSync,
    });
    expect(seenEnvs).toHaveLength(1);
    expect(seenEnvs[0]?.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it('throws a helpful error when every launcher fails', async () => {
    const plan: EdaOpenPlan = {
      requestedRelPath: 'eda/kicad/board.kicad_pcb',
      requestedPath: '/proj/eda/kicad/board.kicad_pcb',
      targetPath: '/proj/eda/kicad/board.kicad_pcb',
      targetRelPath: 'eda/kicad/board.kicad_pcb',
      family: 'kicad',
      kind: 'pcb',
      appName: 'KiCad PCB Editor',
      installHint: 'Install KiCad.',
      commands: [
        { command: 'open', args: ['-b', 'org.kicad.pcbnew', '/proj/eda/kicad/board.kicad_pcb'], mode: 'sync' },
      ],
    };
    await expect(
      launchEdaOpen(plan, {
        spawnSyncImpl: (() => ({
          status: 1,
          error: undefined,
          stderr: 'Unable to find application',
        })) as unknown as typeof import('node:child_process').spawnSync,
      }),
    ).rejects.toThrow(/Could not open eda\/kicad\/board\.kicad_pcb in KiCad PCB Editor.*Install KiCad/);
  });
});
