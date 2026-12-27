// Workspace SPA entry point: mounted from workspace/index.html via Vite's MPA build.

import './workspace.css';
import '../theme.css';
import { startTheme } from '../ui/theme';
import { createWorkspaceApi } from './api';
import { mountWorkspaceShell } from './shell';

function boot(): void {
  startTheme();
  const root = document.getElementById('workspace-root');
  if (!root) {
    console.error('Workspace root container (#workspace-root) is missing.');
    return;
  }
  const api = createWorkspaceApi();
  try {
    mountWorkspaceShell(root, api);
  } catch (error) {
    console.error(error);
    const message = error instanceof Error ? error.message : String(error);
    const box = document.createElement('div');
    box.className = 'ws-boot-error';
    box.setAttribute('role', 'alert');
    box.textContent = `Could not start the workspace: ${message}`;
    root.replaceChildren(box);
  }
}

boot();
