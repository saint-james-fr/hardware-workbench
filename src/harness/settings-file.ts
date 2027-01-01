// The workspace settings of this machine, read by the server, the CLI and the MCP tools alike.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  defaultWorkspaceSettings,
  normalizeWorkspaceSettings,
  type WorkspaceSettings,
} from '../shared/workspace-settings';
import { WorkspaceDataError } from './workspace-error.ts';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));

export type WorkspaceSettingsOptions = {
  /** Override the settings file path (tests / custom layouts). */
  settingsPath?: string;
};

/** `$HWB_CONFIG_DIR/workspace-settings.json`, else `.hwb/workspace-settings.json` (gitignored) in the repository. */
export const workspaceSettingsPath = (root: string = REPO_ROOT): string => {
  const configDir = process.env.HWB_CONFIG_DIR?.trim();
  return path.join(path.resolve(configDir || path.join(root, '.hwb')), 'workspace-settings.json');
};

export const settingsFileFor = (root?: string, options: WorkspaceSettingsOptions = {}): string =>
  options.settingsPath?.trim() ? path.resolve(options.settingsPath) : workspaceSettingsPath(root);

/** The settings; a missing file or an invalid field gives the default, and so does a file that is not JSON. */
export const readWorkspaceSettings = (root?: string, options: WorkspaceSettingsOptions = {}): WorkspaceSettings => {
  try {
    return normalizeWorkspaceSettings(JSON.parse(readFileSync(settingsFileFor(root, options), 'utf8')));
  } catch {
    return defaultWorkspaceSettings();
  }
};

/** The same before a save: a file that is there but cannot be read is refused, or the save would empty it. */
export const readWorkspaceSettingsStrict = (
  root: string,
  options: WorkspaceSettingsOptions = {},
): WorkspaceSettings => {
  const file = settingsFileFor(root, options);
  try {
    return normalizeWorkspaceSettings(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return defaultWorkspaceSettings();
    const reason = error instanceof Error ? error.message : String(error);
    throw new WorkspaceDataError(409, 'SETTINGS_UNREADABLE', `Fix ${file} first, nothing was saved: ${reason}`);
  }
};
