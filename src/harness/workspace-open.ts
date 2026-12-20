// Launch local EDA desktop apps for workspace "Open ..." buttons.
// Browsers cannot deep-link into EasyEDA Pro or KiCad (neither registers a URL scheme), so the
// local workspace server translates a contained project file path into an OS app launch.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { WorkspaceSettings } from '../shared/workspace-settings';

export type EdaFileFamily = 'easyeda' | 'kicad';
export type EdaFileKind = 'project' | 'pcb' | 'schematic';

export type EdaFileClassification = {
  family: EdaFileFamily;
  kind: EdaFileKind;
  appName: string;
  label: string;
};

const EXTENSIONS: Record<string, EdaFileClassification> = {
  '.eprj3': { family: 'easyeda', kind: 'project', appName: 'EasyEDA Pro', label: 'Open EasyEDA project' },
  '.eproj3': { family: 'easyeda', kind: 'project', appName: 'EasyEDA Pro', label: 'Open EasyEDA project' },
  '.epro': { family: 'easyeda', kind: 'project', appName: 'EasyEDA Pro', label: 'Open EasyEDA project' },
  '.epro2': { family: 'easyeda', kind: 'project', appName: 'EasyEDA Pro', label: 'Open EasyEDA project' },
  '.eprj': { family: 'easyeda', kind: 'project', appName: 'EasyEDA Pro', label: 'Open EasyEDA project' },
  '.epcb2': { family: 'easyeda', kind: 'pcb', appName: 'EasyEDA Pro', label: 'Open EasyEDA PCB' },
  '.kicad_pro': { family: 'kicad', kind: 'project', appName: 'KiCad', label: 'Open KiCad project' },
  '.kicad_pcb': { family: 'kicad', kind: 'pcb', appName: 'KiCad PCB Editor', label: 'Open KiCad PCB' },
  '.kicad_sch': {
    family: 'kicad',
    kind: 'schematic',
    appName: 'KiCad Schematic Editor',
    label: 'Open KiCad schematic',
  },
};

export const classifyEdaFile = (relPath: string): EdaFileClassification | null => {
  const ext = path.extname(relPath).toLowerCase();
  const hit = EXTENSIONS[ext];
  return hit ? { ...hit } : null;
};

export type OpenCommand = {
  command: string;
  args: string[];
  /** `sync` waits briefly for a CLI launcher like macOS `open`; `spawn` detaches the app process. */
  mode: 'sync' | 'spawn';
};

export type EdaOpenPlan = {
  requestedRelPath: string;
  requestedPath: string;
  targetPath: string;
  targetRelPath: string;
  family: EdaFileFamily;
  kind: EdaFileKind;
  appName: string;
  installHint: string;
  commands: OpenCommand[];
};

export type PlanEdaOpenInput = {
  relPath: string;
  absPath: string;
  projectDir: string;
  settings?: Pick<WorkspaceSettings, 'tools'> | null;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  exists?: (absPath: string) => boolean;
  readDir?: (dir: string) => string[];
};

const safeReadDir = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

const appBundleFromExecutable = (executable: string): string | null => {
  if (!executable) return null;
  const lower = executable.toLowerCase();
  const idx = lower.indexOf('.app');
  if (idx < 0) return null;
  return executable.slice(0, idx + 4);
};

/** Find the EasyEDA project index (`.eprj3`) above a `.epcb2` document, inside the project tree. */
const findEasyedaProjectFile = (
  absPath: string,
  projectDir: string,
  exists: (abs: string) => boolean,
  readDir: (dir: string) => string[],
): string | null => {
  const root = path.resolve(projectDir);
  let dir = path.dirname(path.resolve(absPath));
  for (let depth = 0; depth < 8; depth += 1) {
    if (dir !== root && !dir.startsWith(`${root}${path.sep}`)) break;
    const hit = readDir(dir)
      .filter((name) => /\.(eprj3|eproj3|epro|eprj)$/i.test(name))
      .map((name) => path.join(dir, name))
      .filter((abs) => exists(abs))
      .sort()[0];
    if (hit) return hit;
    if (dir === root) break;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
};

const kicadAppCandidates = (
  kind: EdaFileKind,
  home: string,
  exists: (abs: string) => boolean,
  readDir: (dir: string) => string[],
): string[] => {
  const candidates: string[] = [];
  const add = (candidate: string): void => {
    if (!candidates.includes(candidate)) candidates.push(candidate);
  };
  const bases = ['/Applications', path.join(home, 'Applications')];
  if (kind === 'pcb') {
    add('/Applications/KiCad/KiCad.app/Contents/Applications/pcbnew.app');
    add('/Applications/KiCad/PCB Editor.app');
  } else if (kind === 'schematic') {
    add('/Applications/KiCad/KiCad.app/Contents/Applications/eeschema.app');
    add('/Applications/KiCad/Schematic Editor.app');
  } else {
    add('/Applications/KiCad/KiCad.app');
    add('/Applications/KiCad.app');
  }
  for (const base of bases) {
    for (const entry of readDir(base)) {
      if (!/kicad/i.test(entry)) continue;
      const full = path.join(base, entry);
      if (entry.endsWith('.app')) {
        if (kind === 'pcb') add(path.join(full, 'Contents', 'Applications', 'pcbnew.app'));
        else if (kind === 'schematic') add(path.join(full, 'Contents', 'Applications', 'eeschema.app'));
        else add(full);
        continue;
      }
      if (kind === 'pcb') {
        add(path.join(full, 'PCB Editor.app'));
        add(path.join(full, 'KiCad.app', 'Contents', 'Applications', 'pcbnew.app'));
      } else if (kind === 'schematic') {
        add(path.join(full, 'Schematic Editor.app'));
        add(path.join(full, 'KiCad.app', 'Contents', 'Applications', 'eeschema.app'));
      } else {
        add(path.join(full, 'KiCad.app'));
      }
      for (const child of readDir(full)) {
        if (!child.endsWith('.app')) continue;
        const childApp = path.join(full, child);
        if (kind === 'pcb') add(path.join(childApp, 'Contents', 'Applications', 'pcbnew.app'));
        else if (kind === 'schematic') add(path.join(childApp, 'Contents', 'Applications', 'eeschema.app'));
        else add(childApp);
      }
    }
  }
  return candidates.filter(exists);
};

const kicadBundleId = (kind: EdaFileKind): string =>
  kind === 'pcb' ? 'org.kicad.pcbnew' : kind === 'schematic' ? 'org.kicad.eeschema' : 'org.kicad.kicad';

/** Build the OS launch plan for a project-contained EDA file. */
export const planEdaOpen = (input: PlanEdaOpenInput): EdaOpenPlan => {
  const classification = classifyEdaFile(input.relPath);
  if (!classification) throw new Error(`Unsupported EDA file type: ${input.relPath}`);
  const platform = input.platform ?? process.platform;
  const home = input.home ?? process.env.HOME ?? homedir();
  const env = input.env ?? process.env;
  const exists = input.exists ?? existsSync;
  const readDir = input.readDir ?? safeReadDir;
  const configuredEasyeda = (
    env.HWB_EASYEDA_CLI ||
    env.EASYEDA_PRO_CLI ||
    input.settings?.tools?.easyedaCli ||
    ''
  ).trim();

  let targetPath = path.resolve(input.absPath);
  if (classification.family === 'easyeda' && classification.kind === 'pcb') {
    const projectFile = findEasyedaProjectFile(targetPath, input.projectDir, exists, readDir);
    if (projectFile) targetPath = projectFile;
  }
  const targetRelPath = path.relative(path.resolve(input.projectDir), targetPath).split(path.sep).join('/');
  const commands: OpenCommand[] = [];
  const hasConfiguredEasyeda = Boolean(configuredEasyeda) && exists(configuredEasyeda);

  if (platform === 'darwin') {
    if (classification.family === 'easyeda') {
      const appCandidates = [
        appBundleFromExecutable(configuredEasyeda),
        '/Applications/EasyEDA-Pro.app',
        path.join(home, 'Applications', 'EasyEDA-Pro.app'),
        '/Applications/EasyEDA Pro.app',
      ].filter((value): value is string => Boolean(value));
      const app = appCandidates.find(exists);
      if (app) commands.push({ command: 'open', args: ['-a', app, targetPath], mode: 'sync' });
      else commands.push({ command: 'open', args: ['-b', 'com.easyeda.pro', targetPath], mode: 'sync' });
      if (hasConfiguredEasyeda && !app) {
        commands.push({ command: configuredEasyeda, args: ['open', '--path', targetPath], mode: 'spawn' });
      }
    } else {
      const app = kicadAppCandidates(classification.kind, home, exists, readDir)[0];
      if (app) commands.push({ command: 'open', args: ['-a', app, targetPath], mode: 'sync' });
      else {
        commands.push({
          command: 'open',
          args: ['-b', kicadBundleId(classification.kind), targetPath],
          mode: 'sync',
        });
      }
    }
  } else if (platform === 'win32') {
    if (classification.family === 'easyeda' && hasConfiguredEasyeda) {
      commands.push({ command: configuredEasyeda, args: ['open', '--path', targetPath], mode: 'spawn' });
    } else if (classification.family === 'kicad') {
      const binaries =
        classification.kind === 'pcb'
          ? ['pcbnew.exe']
          : classification.kind === 'schematic'
            ? ['eeschema.exe']
            : ['kicad.exe'];
      const dirs = [
        'C:\\Program Files\\KiCad\\bin',
        'C:\\Program Files\\KiCad 9.0\\bin',
        'C:\\Program Files\\KiCad 10.0\\bin',
      ];
      const hit = dirs.flatMap((dir) => binaries.map((bin) => path.join(dir, bin))).find(exists);
      if (hit) commands.push({ command: hit, args: [targetPath], mode: 'spawn' });
    }
    commands.push({ command: 'cmd.exe', args: ['/c', 'start', '', targetPath], mode: 'spawn' });
  } else {
    if (classification.family === 'easyeda' && hasConfiguredEasyeda) {
      commands.push({ command: configuredEasyeda, args: ['open', '--path', targetPath], mode: 'spawn' });
    } else if (classification.family === 'kicad') {
      const binName =
        classification.kind === 'pcb' ? 'pcbnew' : classification.kind === 'schematic' ? 'eeschema' : 'kicad';
      const hit = ['/usr/bin', '/usr/local/bin', '/snap/bin'].map((dir) => path.join(dir, binName)).find(exists);
      if (hit) commands.push({ command: hit, args: [targetPath], mode: 'spawn' });
    }
    commands.push({ command: 'xdg-open', args: [targetPath], mode: 'spawn' });
  }

  return {
    requestedRelPath: input.relPath,
    requestedPath: path.resolve(input.absPath),
    targetPath,
    targetRelPath,
    family: classification.family,
    kind: classification.kind,
    appName: classification.appName,
    installHint:
      classification.family === 'easyeda'
        ? 'Install the EasyEDA Pro desktop client or set Settings → Local toolchain → EasyEDA Pro executable.'
        : 'Install KiCad or add it to /Applications.',
    commands,
  };
};

/** Launch detached with a clean env (never let ELECTRON_RUN_AS_NODE turn EasyEDA into plain node). */
const childEnv = (): NodeJS.ProcessEnv => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.LCEDA_RUN_AS_NODE;
  return env;
};

export type LaunchEdaOptions = {
  spawnSyncImpl?: typeof spawnSync;
  spawnImpl?: typeof spawn;
};

/** Execute a launch plan (tries fallbacks in order); throws a helpful message when all fail. */
export const launchEdaOpen = async (plan: EdaOpenPlan, options: LaunchEdaOptions = {}): Promise<void> => {
  const runSync = options.spawnSyncImpl ?? spawnSync;
  const runSpawn = options.spawnImpl ?? spawn;
  const failures: string[] = [];
  for (const command of plan.commands) {
    if (command.mode === 'sync') {
      const result = runSync(command.command, command.args, {
        encoding: 'utf8',
        timeout: 8000,
        env: childEnv(),
      });
      if (!result.error && result.status === 0) return;
      const detail =
        (result.error && result.error.message) ||
        (typeof result.stderr === 'string' && result.stderr.trim()) ||
        (result.status !== null ? `exited ${result.status}` : 'timed out');
      failures.push(detail);
      continue;
    }
    try {
      await new Promise<void>((resolve, reject) => {
        const child = runSpawn(command.command, command.args, {
          detached: true,
          stdio: 'ignore',
          env: childEnv(),
        });
        child.once('error', reject);
        child.once('spawn', () => {
          child.unref();
          resolve();
        });
      });
      return;
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  const detail = failures.length ? `: ${failures.join('; ')}` : '';
  throw new Error(`Could not open ${plan.requestedRelPath} in ${plan.appName}${detail}. ${plan.installHint}`.trim());
};
