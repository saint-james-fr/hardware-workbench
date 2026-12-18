// LVS status pill + findings modal shared by the standalone desk and the workspace pages.
// The pill shows a green check when clean, or a red count of errors (amber for warnings only).
// Clicking opens a modal listing every finding with a "Copy" action to the clipboard.

import './lvs.css';
import {
  formatLvsClipboard,
  lvsCountText,
  lvsSummaryText,
  type LvsStatus,
} from '../shared/lvs';

export type LvsStatusTone = 'ok' | 'error' | 'warning';

export const lvsToneOf = (status: LvsStatus): LvsStatusTone =>
  status.ok ? 'ok' : status.errors > 0 ? 'error' : 'warning';

const lvsButtonLabel = (status: LvsStatus): string => {
  if (status.ok) return 'LVS OK';
  if (status.errors > 0) return `${status.errors} error${status.errors === 1 ? '' : 's'}`;
  return `${status.warnings} warning${status.warnings === 1 ? '' : 's'}`;
};

const lvsButtonTitle = (status: LvsStatus): string => {
  if (status.ok) return 'LVS OK — layout matches YAML netlist (click for details)';
  return `${lvsCountText(status)} — layout does not match YAML netlist (click for details)`;
};

/** The in-desk pill is suppressed only when actually framed by a workspace (which paints its own). */
const suppressedByWorkspaceFrame = (): boolean =>
  typeof window !== 'undefined' &&
  document.documentElement.classList.contains('embed') &&
  window.parent !== window;

/** Paint an existing button (standalone #lvs-status or a workspace .desk-ctl pill). */
export const paintLvsStatusButton = (button: HTMLButtonElement | null, status: LvsStatus | null): void => {
  if (!button) return;
  if (!status) {
    button.hidden = true;
    delete button.dataset.tone;
    button.replaceChildren();
    button.removeAttribute('aria-label');
    button.removeAttribute('title');
    return;
  }
  const tone = lvsToneOf(status);
  const icon = document.createElement('span');
  icon.className = 'lvs-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = tone === 'ok' ? '✓' : tone === 'error' ? '✕' : '!';
  const label = document.createElement('span');
  label.className = 'lvs-label';
  label.textContent = lvsButtonLabel(status);
  button.replaceChildren(icon, label);
  button.dataset.tone = tone;
  button.hidden = suppressedByWorkspaceFrame();
  const title = lvsButtonTitle(status);
  button.title = title;
  button.setAttribute('aria-label', title);
};

/** Copy text with the async clipboard API, falling back to a hidden textarea + execCommand. */
export const copyTextToClipboard = async (text: string): Promise<void> => {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the execCommand fallback.
    }
  }
  if (typeof document === 'undefined') throw new Error('Clipboard unavailable');
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);
  let copied = false;
  try {
    area.select();
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    area.remove();
  }
  if (!copied) throw new Error('Copy blocked');
};

let activeModalClose: (() => void) | null = null;

/**
 * Opens the LVS findings modal (one at a time). Returns a cleanup function that closes it.
 * Finds the closest `.lvs-modal` in the document and replaces it, restoring focus on close.
 */
export const openLvsModal = (status: LvsStatus, doc: Document = document): (() => void) => {
  activeModalClose?.();

  const previousFocus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  const overlay = doc.createElement('div');
  overlay.className = 'lvs-modal';

  const dialog = doc.createElement('div');
  dialog.className = 'lvs-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  const titleId = `lvs-title-${Date.now()}`;
  dialog.setAttribute('aria-labelledby', titleId);

  const head = doc.createElement('div');
  head.className = 'lvs-head';
  const title = doc.createElement('h2');
  title.id = titleId;
  title.textContent = status.ok ? 'Compile / LVS — OK' : `Compile / LVS — ${lvsCountText(status)}`;
  const lead = doc.createElement('p');
  lead.className = 'lvs-lead';
  lead.textContent = lvsSummaryText(status);
  head.append(title, lead);
  dialog.append(head);

  if (status.ok) {
    const ok = doc.createElement('div');
    ok.className = 'lvs-ok';
    const mark = doc.createElement('span');
    mark.className = 'lvs-ok-mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '✓';
    const text = doc.createElement('span');
    text.textContent = 'Layout matches YAML netlist — no LVS findings.';
    ok.append(mark, text);
    dialog.append(ok);
  } else {
    const list = doc.createElement('ul');
    list.className = 'lvs-list';
    for (const finding of status.findings) {
      const item = doc.createElement('li');
      item.className = 'lvs-item';
      item.dataset.severity = finding.severity;
      const tag = doc.createElement('span');
      tag.className = 'lvs-tag';
      tag.textContent = finding.severity === 'error' ? 'Error' : 'Warning';
      const main = doc.createElement('div');
      main.className = 'lvs-main';
      const meta = doc.createElement('div');
      meta.className = 'lvs-meta';
      const code = doc.createElement('span');
      code.className = 'lvs-code';
      code.textContent = `[${finding.code}]`;
      const ref = doc.createElement('span');
      ref.className = 'lvs-ref';
      ref.textContent = finding.ref;
      meta.append(code, ref);
      const message = doc.createElement('div');
      message.className = 'lvs-msg';
      message.textContent = finding.message;
      main.append(meta, message);
      item.append(tag, main);
      list.append(item);
    }
    dialog.append(list);
  }

  const foot = doc.createElement('div');
  foot.className = 'lvs-foot';
  const count = doc.createElement('span');
  count.className = 'lvs-foot-note';
  count.textContent = status.ok ? 'Nothing to fix' : lvsCountText(status);
  const actions = doc.createElement('div');
  actions.className = 'lvs-actions';

  const copyBtn = doc.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'lvs-btn lvs-btn--primary';
  const copyIdle = status.ok ? 'Copy result' : 'Copy list';
  copyBtn.textContent = copyIdle;

  const closeBtn = doc.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'lvs-btn';
  closeBtn.textContent = 'Close';
  actions.append(copyBtn, closeBtn);
  foot.append(count, actions);
  dialog.append(foot);

  overlay.append(dialog);
  // In fullscreen the browser only renders the fullscreen element and its descendants.
  const host = (doc.fullscreenElement as HTMLElement | null) ?? doc.body;
  host.append(overlay);

  let closed = false;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  const close = (): void => {
    if (closed) return;
    closed = true;
    if (resetTimer !== undefined) clearTimeout(resetTimer);
    doc.removeEventListener('keydown', onKeydown, true);
    overlay.remove();
    if (activeModalClose === close) activeModalClose = null;
    previousFocus?.focus?.();
  };
  activeModalClose = close;

  const onKeydown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab') {
      const focusables = Array.from(
        dialog.querySelectorAll<HTMLElement>('button:not([disabled]), [href], input, select, textarea'),
      ).filter((node) => !node.hidden);
      if (focusables.length === 0) return;
      const index = focusables.indexOf(doc.activeElement as HTMLElement);
      event.preventDefault();
      const next = (index + (event.shiftKey ? focusables.length - 1 : 1)) % focusables.length;
      focusables[next]!.focus();
    }
  };
  doc.addEventListener('keydown', onKeydown, true);

  copyBtn.addEventListener('click', () => {
    const text = formatLvsClipboard(status);
    void copyTextToClipboard(text).then(
      () => {
        copyBtn.textContent = 'Copied';
        copyBtn.dataset.copied = 'true';
      },
      () => {
        copyBtn.textContent = 'Copy failed';
        copyBtn.dataset.copied = 'false';
      },
    );
    if (resetTimer !== undefined) clearTimeout(resetTimer);
    resetTimer = setTimeout(() => {
      copyBtn.textContent = copyIdle;
      delete copyBtn.dataset.copied;
    }, 1800);
  });
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
  });

  closeBtn.focus();
  return close;
};
