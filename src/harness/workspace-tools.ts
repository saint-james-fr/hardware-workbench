// Machine-local toolchain paths + detection for workspace settings.

import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { TOOL_KEYS, type ToolKey, type WorkspaceToolStatus, type WorkspaceTools } from '../shared/workspace-settings';
import { readWorkspaceSettings } from './settings-file.ts';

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
  return 'pdftotext';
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
  const args = key === 'pdftotext' ? ['-v'] : ['--version'];
  const result = spawnSync(binary, args, {
    encoding: 'utf8',
    timeout: 2500,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stdout = typeof result.stdout === 'string' ? result.stdout.trim() : '';
  const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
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
  options: { home?: string; envPath?: string } = {},
): WorkspaceToolStatus[] => {
  const home = options.home ?? homedir();
  const cacheKey = JSON.stringify([tools, home, options.envPath ?? null]);
  const now = Date.now();
  const cached = detectCache.get(cacheKey);
  if (cached !== undefined && now - cached.at < DETECT_CACHE_TTL_MS) return cached.value;
  const statuses = TOOL_KEYS.map((key) => {
    const configured = (tools[key] ?? '').trim();
    const resolved = resolveToolBinary(key, tools, options);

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
  return resolveToolBinary('pdftotext', readWorkspaceSettings().tools) ?? 'pdftotext';
};
