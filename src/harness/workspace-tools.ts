// Machine-local toolchain paths + detection for workspace settings.
// Settings live in the dev-server workspace root `.hwb/workspace-settings.json`; non-workspace
// callers (CLI/MCP) resolve the same file at the repository root.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, type Dirent } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  TOOL_KEYS,
  defaultWorkspaceSettings,
  normalizeWorkspaceSettings,
  type ToolKey,
  type WorkspaceSettings,
  type WorkspaceToolStatus,
  type WorkspaceTools,
} from '../shared/workspace-settings';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

/** Repository-root workspace settings file (`.hwb/workspace-settings.json`, gitignored), or HWB_CONFIG_DIR. */
export const repoWorkspaceSettingsPath = (): string => {
  const configDir = process.env.HWB_CONFIG_DIR?.trim();
  if (configDir) return path.join(path.resolve(configDir), 'workspace-settings.json');
  return path.join(REPO_ROOT, '.hwb', 'workspace-settings.json');
};

/** Read repo-root workspace settings; missing/malformed files fall back to template defaults. */
export const readRepoWorkspaceSettings = (): WorkspaceSettings => {
  try {
    const parsed: unknown = JSON.parse(readFileSync(repoWorkspaceSettingsPath(), 'utf8'));
    return normalizeWorkspaceSettings(parsed);
  } catch {
    return defaultWorkspaceSettings();
  }
};

const expandHome = (value: string, home: string): string => {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith(`~${path.sep}`)) {
    return path.join(home, value.slice(2));
  }
  return value;
};

const isExecutableFile = (file: string): boolean => {
  try {
    const stat = statSync(file);
    if (!stat.isFile()) return false;
    if (process.platform === 'win32') return true;
    return (stat.mode & 0o111) !== 0;
  } catch {
    return false;
  }
};

const findOnPath = (command: string, envPath = process.env.PATH ?? ''): string | null => {
  const extensions =
    process.platform === 'win32'
      ? ['', ...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)]
      : [''];
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir.trim()) continue;
    for (const ext of extensions) {
      const candidate = path.join(dir, `${command}${ext}`);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
};

/** Platform default executable when the setting is empty. */
export const defaultToolPath = (key: ToolKey): string => {
  if (key === 'easyedaCli') {
    if (process.platform === 'darwin') return '/Applications/EasyEDA-Pro.app/Contents/MacOS/EasyEDA-Pro';
    return '';
  }
  if (key === 'kicadCli') {
    if (process.platform === 'darwin') return '/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli';
    if (process.platform === 'win32') return 'C:\\Program Files\\KiCad\\bin\\kicad-cli.exe';
    return '/usr/bin/kicad-cli';
  }
  if (key === 'skidlPython') {
    return process.platform === 'win32' ? 'python' : 'python3';
  }
  return 'pdftotext';
};

const isDirectory = (dir: string): boolean => {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
};

/** Find kicad-cli in the usual macOS app locations (app directly, or under a KiCad folder). */
const findKicadInApplications = (home: string): string | null => {
  if (process.platform !== 'darwin') return null;
  const dirs = ['/Applications', path.join(home, 'Applications')];
  const tryApp = (appDir: string): string | null => {
    const cli = path.join(appDir, 'Contents', 'MacOS', 'kicad-cli');
    return isExecutableFile(cli) ? cli : null;
  };
  for (const base of dirs) {
    let entries: string[];
    try {
      entries = readdirSync(base);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!/kicad/i.test(name)) continue;
      const full = path.join(base, name);
      if (name.endsWith('.app')) {
        const hit = tryApp(full);
        if (hit) return hit;
        continue;
      }
      // Folder like /Applications/KiCad/KiCad.app or /Applications/KiCad 10/KiCad.app
      const direct = tryApp(full);
      if (direct) return direct;
      for (const directCli of [path.join(full, 'kicad-cli'), path.join(full, 'bin', 'kicad-cli')]) {
        if (isExecutableFile(directCli)) return directCli;
      }
      try {
        for (const child of readdirSync(full)) {
          if (!child.endsWith('.app')) continue;
          const hit = tryApp(path.join(full, child));
          if (hit) return hit;
        }
      } catch {
        /* not a folder */
      }
    }
  }
  return null;
};

/** Version of SKiDL installed in the site-packages beside a venv interpreter, or null. */
const skidlVersionForBinary = (binary: string): string | null => {
  const dir = path.dirname(binary);
  const base = path.basename(dir);
  const roots: string[] = [];
  if (base === 'bin' || base.toLowerCase() === 'scripts') {
    const venvRoot = path.dirname(dir);
    roots.push(path.join(venvRoot, 'lib'), path.join(venvRoot, 'Lib'));
  }
  for (const root of roots) {
    let entries: string[];
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    const libDirs: string[] = [];
    for (const name of entries) {
      const site = path.join(root, name, 'site-packages');
      if (existsSync(site)) libDirs.push(site);
    }
    if (existsSync(root)) {
      const direct = path.join(root, 'site-packages');
      if (existsSync(direct)) libDirs.push(direct);
    }
    for (const site of libDirs) {
      try {
        const packages = readdirSync(site);
        if (!packages.some((name) => name === 'skidl' || name === 'skidl.py' || /^skidl-.*\.dist-info$/i.test(name))) {
          continue;
        }
        const dist = packages.find((name) => /^skidl-.*\.dist-info$/i.test(name));
        if (dist) {
          try {
            const metadata = readFileSync(path.join(site, dist, 'METADATA'), 'utf8');
            const match = /^Version:\s*(.+)$/m.exec(metadata);
            if (match) return match[1]!.trim();
          } catch {
            /* fall through to installed */
          }
        }
        return 'installed';
      } catch {
        /* unreadable site-packages */
      }
    }
  }
  return null;
};

type SkidlVenv = { binary: string; version: string | null };

/** Search workspace project roots for a `.venv`/`venv` with SKiDL installed. */
const findSkidlVenv = (searchRoots: string[], home: string): SkidlVenv | null => {
  const skipDirs = new Set([
    'node_modules',
    '.git',
    'dist',
    'build',
    'target',
    '.cache',
    '.pytest_cache',
    '.mypy_cache',
  ]);
  const maxDepth = 6;
  for (const rawRoot of searchRoots) {
    const root = path.resolve(expandHome(rawRoot, home));
    if (!isDirectory(root)) continue;
    const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
    while (stack.length > 0) {
      const { dir, depth } = stack.pop()!;
      let entries: Dirent[];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of sorted) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
        const name = entry.name;
        const full = path.join(dir, name);
        if (!isDirectory(full)) continue;
        if (name === '.venv' || name === 'venv') {
          const binary =
            process.platform === 'win32' ? path.join(full, 'Scripts', 'python.exe') : path.join(full, 'bin', 'python');
          if (!isExecutableFile(binary)) continue;
          const version = skidlVersionForBinary(binary);
          if (version !== null) return { binary, version };
          continue;
        }
        if (skipDirs.has(name) || name.startsWith('.')) continue;
        if (depth + 1 < maxDepth) stack.push({ dir: full, depth: depth + 1 });
      }
    }
  }
  return null;
};

/**
 * Resolve a configured/auto tool path to an executable file, or null when not found.
 * Values with a path separator (or ~/...) are checked directly; bare names are searched on PATH.
 */
export const resolveToolBinary = (
  key: ToolKey,
  tools: WorkspaceTools,
  options: { home?: string; envPath?: string } = {},
): string | null => {
  const home = options.home ?? homedir();
  const configured = (tools[key] ?? '').trim();
  const value = configured || defaultToolPath(key);
  if (!value) return null;
  const expanded = expandHome(value, home);
  if (expanded.includes('/') || expanded.includes('\\') || path.isAbsolute(expanded)) {
    if (isExecutableFile(expanded)) return expanded;
    if (!configured && key === 'kicadCli') {
      const onPath = findOnPath('kicad-cli', options.envPath);
      return onPath ?? findKicadInApplications(home);
    }
    return null;
  }
  if (!configured && key === 'kicadCli') {
    return findOnPath(expanded, options.envPath) ?? findKicadInApplications(home);
  }
  return findOnPath(expanded, options.envPath);
};

const firstLine = (text: string): string | null => {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed) return trimmed;
  }
  return null;
};

const probeVersion = (
  key: ToolKey,
  binary: string,
): { available: boolean; version: string | null; detail: string | null } => {
  if (key === 'easyedaCli') return { available: true, version: null, detail: null };
  if (key === 'skidlPython') {
    // Venv site-packages metadata answers instantly (and avoids slow imports / font-cache builds).
    const metadataVersion = skidlVersionForBinary(binary);
    if (metadataVersion !== null) return { available: true, version: metadataVersion, detail: null };
  }
  const args =
    key === 'skidlPython'
      ? ['-c', 'import skidl; print(getattr(skidl, "__version__", "installed"))']
      : key === 'pdftotext'
        ? ['-v']
        : ['--version'];
  const result = spawnSync(binary, args, {
    encoding: 'utf8',
    timeout: 2500,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout = typeof result.stdout === 'string' ? result.stdout.trim() : '';
  const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
  if (key === 'skidlPython') {
    if (result.status === 0) {
      return { available: true, version: firstLine(stdout) ?? 'installed', detail: null };
    }
    const failure = `${stderr}\n${result.error?.message ?? ''}`;
    const missingModule = /No module named ['"]?skidl['"]?/i.test(failure);
    return {
      available: false,
      version: null,
      detail: missingModule
        ? 'Python found, but SKiDL is not installed — run: python3 -m pip install skidl'
        : (firstLine(stderr) ?? result.error?.message ?? 'SKiDL check failed'),
    };
  }
  // pdftotext -v writes its version to stderr; kicad-cli --version writes to stdout.
  const combined = `${stdout}\n${stderr}`;
  const versionLine = firstLine(combined);
  const match = /version\s+([\w.+-]+)/i.exec(combined);
  const version = match ? `v${match[1]}` : versionLine ? versionLine.replace(/\s+/g, ' ').slice(0, 80) : null;
  return { available: true, version, detail: null };
};

/** Detect availability + version for each configured tool. */
const DETECT_CACHE_TTL_MS = 20_000;
const detectCache = new Map<string, { at: number; value: WorkspaceToolStatus[] }>();

export const detectWorkspaceTools = (
  tools: WorkspaceTools,
  options: { home?: string; envPath?: string; searchRoots?: string[] } = {},
): WorkspaceToolStatus[] => {
  const home = options.home ?? homedir();
  const cacheKey = JSON.stringify([tools, home, options.envPath ?? null, options.searchRoots ?? null]);
  const now = Date.now();
  const cached = detectCache.get(cacheKey);
  if (cached !== undefined && now - cached.at < DETECT_CACHE_TTL_MS) return cached.value;
  const statuses = TOOL_KEYS.map((key) => {
    const configured = (tools[key] ?? '').trim();
    const resolved = resolveToolBinary(key, tools, options);

    // SKiDL: when no configured path (or PATH python lacks SKiDL), look for a workspace venv
    // that has SKiDL installed (uv / venv projects).
    if (key === 'skidlPython') {
      if (configured && resolved !== null) {
        const probe = probeVersion(key, resolved);
        return { key, configured, resolved, ...probe };
      }
      if (resolved !== null) {
        const probe = probeVersion(key, resolved);
        if (probe.available) return { key, configured, resolved, ...probe };
        const venv = findSkidlVenv(options.searchRoots ?? [], home);
        if (venv) {
          return {
            key,
            configured,
            resolved: venv.binary,
            available: true,
            version: venv.version,
            detail: 'Found in a workspace virtualenv',
          };
        }
        return { key, configured, resolved, ...probe };
      }
      const venv = findSkidlVenv(options.searchRoots ?? [], home);
      if (venv) {
        return {
          key,
          configured,
          resolved: venv.binary,
          available: true,
          version: venv.version,
          detail: 'Found in a workspace virtualenv',
        };
      }
      return {
        key,
        configured,
        resolved: null,
        available: false,
        version: null,
        detail: configured
          ? `Configured path not found: ${configured}`
          : 'Python not found on PATH (install Python 3.10+ and SKiDL: python3 -m pip install skidl)',
      };
    }

    if (resolved === null) {
      const expected = configured || defaultToolPath(key);
      const fallbackDetail =
        key === 'kicadCli' && !configured
          ? 'KiCad CLI not found on PATH or in /Applications — install KiCad (macOS: brew install --cask kicad)'
          : expected
            ? `${configured ? 'Configured path not found' : 'Not found'}: ${expected}`
            : 'Not installed or not on PATH';
      return {
        key,
        configured,
        resolved: null,
        available: false,
        version: null,
        detail: fallbackDetail,
      };
    }
    const probe = probeVersion(key, resolved);
    return {
      key,
      configured,
      resolved,
      available: probe.available,
      version: probe.version,
      detail: probe.detail,
    };
  });
  if (detectCache.size >= 64) {
    const oldest = detectCache.keys().next();
    if (!oldest.done) detectCache.delete(oldest.value);
  }
  detectCache.set(cacheKey, { at: now, value: statuses });
  return statuses;
};

/** Effective pdftotext binary for document extraction (empty setting → PATH lookup → 'pdftotext'). */
export const resolvePdfToTextBinary = (override?: string): string => {
  const explicit = typeof override === 'string' ? override.trim() : '';
  if (explicit) return explicit;
  return resolveToolBinary('pdftotext', readRepoWorkspaceSettings().tools) ?? 'pdftotext';
};

/** Whether a path exists (helper exported for tests/UI diagnostics). */
export const toolPathExists = (file: string): boolean => existsSync(file);
