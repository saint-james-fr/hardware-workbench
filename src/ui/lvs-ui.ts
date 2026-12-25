// LVS status pill, shared by the desk and the application pages around it: a green check when clean, or
// a red count of errors (amber for warnings only). It opens the desk's own list (compile-lvs.ts).

import './lvs.css';
import { lvsCountText, lvsSummaryText, type LvsStatus } from '../shared/lvs';

export type LvsStatusTone = 'ok' | 'error' | 'warning';

export const lvsToneOf = (status: LvsStatus): LvsStatusTone =>
  status.ok ? 'ok' : status.errors > 0 ? 'error' : 'warning';

const lvsButtonLabel = (status: LvsStatus): string => {
  if (status.ok) return 'LVS OK';
  if (status.errors > 0) return `${status.errors} error${status.errors === 1 ? '' : 's'}`;
  return `${status.warnings} warning${status.warnings === 1 ? '' : 's'}`;
};

/** Only errors say the wiring is wrong; a warning is a difference or something LVS could not check. */
export const lvsLead = (status: LvsStatus): string =>
  status.ok || status.errors > 0 ? lvsSummaryText(status) : `Worth a look: ${lvsCountText(status)}`;

const lvsButtonTitle = (status: LvsStatus): string => {
  if (status.ok) return 'LVS OK — layout matches YAML netlist (click for details)';
  return `${lvsLead(status)} (click for details)`;
};

/** The in-desk pill is suppressed only when actually framed by a workspace (which paints its own). */
const suppressedByWorkspaceFrame = (): boolean =>
  typeof window !== 'undefined' && document.documentElement.classList.contains('embed') && window.parent !== window;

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
