// What the Schematic and PCB pages share: opening a local EDA file in its desktop app through the workspace
// server, showing its folder, the agent prompt card and the manifest summary.

import type { WorkspacePageContext } from './types';
import { copyWithToast, el, kvRow, manifestRows, sectionTitle } from './ui';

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

/** Button that shows a project folder in the file manager. */
export function revealButton(
  ctx: WorkspacePageContext,
  projectId: string,
  folder: string,
  options: { className?: string; testId?: string; label?: string } = {},
): HTMLButtonElement {
  const button = el(
    'button',
    {
      type: 'button',
      class: options.className ?? 'datasheet-link',
      ...(options.testId ? { 'data-testid': options.testId } : {}),
    },
    options.label ?? `${folder} · Reveal in Finder`,
  );
  button.addEventListener('click', () => {
    void ctx.api
      .revealPath(projectId, folder)
      .then(() => ctx.toast(`Opened ${folder} in Finder`, 'ok'))
      .catch((error: unknown) =>
        ctx.toast(`Could not open folder: ${error instanceof Error ? error.message : String(error)}`, 'warn'),
      );
  });
  return button;
}

/** Card that hands the next step to an agent; test ids are `<testId>-handoff`, `-copy-handoff-prompt`, `-handoff-prompt`. */
export function handoffPromptCard(
  ctx: WorkspacePageContext,
  options: { testId: string; title: string; chip?: HTMLElement; status: string; prompt: string; copied: string },
): HTMLElement {
  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn sm', 'data-testid': `${options.testId}-copy-handoff-prompt` },
    'Copy agent prompt',
  );
  copyBtn.addEventListener('click', () => void copyWithToast(ctx, options.prompt, options.copied));
  return el(
    'section',
    { class: 'card pad stack-sm ws-schem-handoff', 'data-testid': `${options.testId}-handoff` },
    options.chip
      ? sectionTitle(options.title, el('div', { class: 'row wrap' }, options.chip))
      : sectionTitle(options.title),
    el('p', { class: 'meta-line' }, options.status),
    el('div', { class: 'actions' }, copyBtn),
    el(
      'details',
      { class: 'ws-schem-prompt', 'data-testid': `${options.testId}-handoff-prompt` },
      el('summary', {}, 'Agent handoff prompt'),
      el('p', { class: 'small mut' }, 'Paste this into your agent.'),
      el('pre', { class: 'ws-schem-prompt-text' }, options.prompt),
    ),
  );
}

/** The first fields of `eda/manifest.yaml` for this variant. */
export function manifestSummary(manifest: Record<string, unknown> | null | undefined): HTMLElement[] {
  const rows = manifestRows(manifest, 10);
  if (!rows.length) return [];
  return [
    el('div', { class: 'field-label' }, 'Manifest summary'),
    el(
      'div',
      { class: 'kv' },
      rows.map((row) => kvRow(row.key, row.value, { mono: true })),
    ),
  ];
}
