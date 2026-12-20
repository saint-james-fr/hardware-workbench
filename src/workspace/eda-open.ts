// Shared UI helper for launching a local EDA/PCB file in its desktop app through the
// workspace server (POST /api/workspace/projects/:id/open). No browser downloads.

import type { WorkspacePageContext } from './types';
import { el } from './ui';

export type OpenEdaResult = { ok: boolean; path: string; opened?: string; app: string };

export async function openEdaFileWithToast(
  ctx: WorkspacePageContext,
  projectId: string,
  path: string,
): Promise<boolean> {
  try {
    const result = await ctx.api.openInApp(projectId, path);
    const opened = result.opened && result.opened !== path ? `${result.opened} (${path})` : path;
    ctx.toast(`Opened ${opened} in ${result.app}`, 'ok');
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.toast(`Could not open ${path} in the desktop app: ${message}`, 'warn');
    return false;
  }
}

export type EdaOpenButtonOptions = {
  path: string;
  label: string;
  testId?: string;
  className?: string;
  title?: string;
  ariaLabel?: string;
  dataEdaKind?: string;
};

/** Button that launches the local desktop EDA app via the workspace server. */
export function edaOpenButton(
  ctx: WorkspacePageContext,
  projectId: string,
  options: EdaOpenButtonOptions,
): HTMLButtonElement {
  const button = el(
    'button',
    {
      type: 'button',
      class: options.className ?? 'btn',
      ...(options.testId ? { 'data-testid': options.testId } : {}),
      ...(options.dataEdaKind ? { 'data-eda-kind': options.dataEdaKind } : {}),
      title: options.title ?? `Open ${options.path} in the desktop EDA app`,
      'aria-label': options.ariaLabel ?? options.label,
    },
    options.label,
  ) as HTMLButtonElement;
  button.addEventListener('click', () => {
    void openEdaFileWithToast(ctx, projectId, options.path);
  });
  return button;
}
