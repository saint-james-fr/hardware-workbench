// Compile / LVS on the desk: the pill in the top bar, and the list it opens beside the board. Picking a
// finding lights its wires and pins and turns the camera to them. The list stays open while the wiring is
// changed, and follows it. The application pages show the same pill (hwb:lvs) and open this same list.

import {
  formatLvsClipboard,
  formatLvsFinding,
  lvsCountText,
  lvsStatusOf,
  lvsTitle,
  type LvsFinding,
  type LvsStatus,
} from '../shared/lvs';
import { copyToClipboard } from './clipboard';
import { el } from './dom';
import { lvsLead, paintLvsStatusButton } from './lvs-ui';

/** Lights a finding on the desk (null: nothing); `look` also turns the camera. False if it is nowhere on it. */
type ShowFinding = (finding: LvsFinding | null, look: boolean) => boolean;

let current: LvsStatus | null = null;
let show: ShowFinding | null = null;
let panel: HTMLElement | null = null;
/** The finding that is lit, as text: the list is rebuilt after every check. */
let picked: string | null = null;
let previousFocus: HTMLElement | null = null;
const listeners = new Set<(status: LvsStatus | null) => void>();

const panelButton = (): HTMLButtonElement | null => document.querySelector<HTMLButtonElement>('#lvs-status');
const keyOf = (f: LvsFinding): string => `${f.code} ${f.ref}`;

const button = (className: string, text: string, onClick: (b: HTMLButtonElement) => void): HTMLButtonElement => {
  // `dd`: keeps the focus after a click (see bindKeys in ui.ts).
  const b = el('button', `${className} dd`, text);
  b.type = 'button';
  b.addEventListener('click', () => onClick(b));
  return b;
};

const copy = (text: string, b: HTMLButtonElement): void => {
  const idle = b.textContent;
  const say = (label: string): void => {
    b.textContent = label;
    setTimeout(() => (b.textContent = idle), 1800);
  };
  void copyToClipboard(text).then(
    () => say('Copied'),
    () => say('Blocked: select the text'),
  );
};

const pick = (finding: LvsFinding | null, look: boolean): void => {
  picked = finding && keyOf(finding);
  const found = show?.(finding, look) ?? false;
  for (const item of panel?.querySelectorAll<HTMLElement>('.lvs-item') ?? []) {
    const on = item.dataset.key === picked;
    item.classList.toggle('on', on);
    item.querySelector('.lvs-pick')?.setAttribute('aria-pressed', String(on));
    const where = item.querySelector<HTMLElement>('.lvs-where');
    if (where) where.hidden = !on || found;
  }
};

const findingItem = (finding: LvsFinding): HTMLElement => {
  const item = el('li', 'lvs-item');
  item.dataset.severity = finding.severity;
  item.dataset.key = keyOf(finding);
  const head = button('lvs-pick', '', () => pick(finding, true));
  head.append(
    el('span', 'lvs-tag', finding.severity === 'error' ? 'Error' : 'Warning'),
    el('b', 'lvs-title', lvsTitle(finding)),
    el('span', 'lvs-ref', finding.ref),
  );
  const where = el('p', 'lvs-where', 'This one has no place on the board.');
  where.hidden = true;
  item.append(
    head,
    el('p', 'lvs-msg', finding.message),
    where,
    button('lvs-copy', 'Copy', (b) => copy(formatLvsFinding(finding), b)),
  );
  // The text can be selected; a plain click anywhere on it picks the finding too.
  item.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('button') || getSelection()?.toString()) return;
    pick(finding, true);
  });
  return item;
};

const render = (): void => {
  if (!panel || !current) return;
  const status = current;
  const focused = panel.contains(document.activeElement)
    ? (document.activeElement?.closest<HTMLElement>('.lvs-item')?.dataset.key ?? '')
    : null;
  const scroll = panel.querySelector('.lvs-list')?.scrollTop ?? 0;
  const head = el('header', 'lvs-head');
  const title = el('h2', '', status.ok ? 'Wiring check passed' : `Wiring check: ${lvsCountText(status)}`);
  title.tabIndex = -1;
  const close = button('lvs-close', '×', closeLvsPanel);
  close.setAttribute('aria-label', 'Close the wiring check');
  head.append(title, close);
  panel.replaceChildren(head);
  if (status.ok) {
    panel.append(el('p', 'lvs-ok', `✓ ${lvsLead(status)}`));
  } else {
    const list = el('ul', 'lvs-list');
    list.append(...status.findings.map(findingItem));
    const foot = el('footer', 'lvs-foot');
    foot.append(
      el('span', '', 'Pick one to see it on the board. The list follows your changes.'),
      button('lvs-copy', 'Copy all', (b) => copy(formatLvsClipboard(status), b)),
    );
    panel.append(list, foot);
    list.scrollTop = scroll;
  }
  if (focused !== null) {
    const same = [...panel.querySelectorAll<HTMLElement>('.lvs-item')].find((i) => i.dataset.key === focused);
    (same?.querySelector<HTMLElement>('.lvs-pick') ?? title).focus({ preventScroll: true });
  }
};

const closeLvsPanel = (): void => {
  if (!panel) return;
  const hadFocus = panel.contains(document.activeElement);
  panel.remove();
  panel = null;
  pick(null, false);
  panelButton()?.setAttribute('aria-expanded', 'false');
  if (hadFocus) previousFocus?.focus();
};

export const toggleLvsPanel = (): void => {
  if (panel) return closeLvsPanel();
  if (!current) return;
  previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  panel = el('section', 'lvs-panel');
  panel.setAttribute('aria-label', 'Wiring check');
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeLvsPanel();
  });
  (document.querySelector('#work') ?? document.body).append(panel);
  panelButton()?.setAttribute('aria-expanded', 'true');
  render();
  pick(current.findings[0] ?? null, true);
  panel.querySelector('h2')?.focus();
};

/** How much of the bottom of the desk the list covers: on a narrow screen it is a sheet there. */
export const lvsSheetHeight = (): number =>
  panel && matchMedia('(max-width: 700px)').matches ? panel.offsetHeight : 0;

const changed = (): void => {
  paintLvsStatusButton(panelButton(), current);
  if (!current) closeLvsPanel();
  else if (panel) {
    render();
    // What was lit stays lit where it is now; fixed, its light goes out. The camera stays put.
    pick(current.findings.find((f) => keyOf(f) === picked) ?? null, false);
  }
  for (const listener of [...listeners]) {
    try {
      listener(current);
    } catch (error: unknown) {
      console.error(error);
    }
  }
};

/** Wires the #lvs-status pill once the app markup exists. */
export const installCompileLvs = (showFinding: ShowFinding): void => {
  show = showFinding;
  panelButton()?.addEventListener('click', toggleLvsPanel);
  paintLvsStatusButton(panelButton(), current);
};

/** Shows the LVS outcome of the wiring on the desk. */
export const showCompileLvs = (findings: readonly LvsFinding[]): void => {
  current = lvsStatusOf(findings);
  changed();
};

/** Clears the LVS indicator (a scratch/desk circuit with no netlist check). */
export const clearCompileLvs = (): void => {
  if (current === null) return;
  current = null;
  changed();
};

export const getCompileLvsStatus = (): LvsStatus | null => current;

/** Subscribe to LVS status changes (used by the embed bridge). */
export const onCompileLvsChange = (listener: (status: LvsStatus | null) => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
