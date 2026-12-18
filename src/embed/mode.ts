// Embed mode detection + chrome cleanup for the workspace iframe (`/app/?embed=breadboard|bench`).
// Kept free of Three.js/UI imports so it can be called before the app boots and tested in node.

import {
  embedClasses,
  embedModeOf,
  removeUrlParams,
  searchParamsOf,
  type EmbedKind,
  type EmbedMode,
} from '../shared/urls';

export { embedClasses, embedModeOf };
export type { EmbedKind, EmbedMode };

/** Applies the embed classes to the current document (idempotent; inline script already does this early). */
export function applyEmbedClasses(doc: Document = document, search: string = location.search): EmbedMode {
  const mode = embedModeOf(search);
  if (mode.active) {
    const root = doc.documentElement;
    for (const name of embedClasses(mode)) root.classList.add(name);
  }
  return mode;
}

/** Elements hidden/disabled in embed mode (matched by src/embed/embed.css and DOM cleanup). */
export const EMBED_HIDDEN_SELECTORS = [
  '#home',
  '.bar1 .name',
  '#proj-ctx',
  '#saved',
  '#docs-drawer',
  '#bench-panel',
  '#docs-btn',
  '#bench-btn',
  '#empty',
  '#menu-main [data-file="new"]',
  '#menu-main [data-file="open"]',
  '#menu-main [data-file="import-yaml"]',
  '#menu-main [data-file="add"]',
  '#menu-main [data-file="save"]',
  '#menu-main [data-file="workspace-save"]',
  '#menu-main [data-workspaces]',
  '#menu-main #workspaces-sub',
  '#menu-main #circuit-library-sub',
  '#menu-main [data-circuit-library]',
  '#menu-main a.mi[href*="github"]',
  '#menu-main > .msep',
] as const;

/** Menu entries kept in embed mode (everything else under `#menu-main` is file/project/library chrome). */
export const EMBED_KEPT_MENU_LABELS = ['Settings', 'Shortcuts'] as const;

/**
 * Hides and disables non-desk chrome in embed mode. CSS does this from first paint; this also sets
 * `hidden`/`disabled`/`aria-hidden` so the controls are not keyboard-reachable or announced.
 */
export function cleanupEmbedChrome(doc: Document = document): void {
  if (!doc.documentElement.classList.contains('embed')) return;
  for (const selector of EMBED_HIDDEN_SELECTORS) {
    for (const el of doc.querySelectorAll<HTMLElement>(selector)) {
      el.hidden = true;
      el.setAttribute('aria-hidden', 'true');
      if (el instanceof HTMLButtonElement) el.disabled = true;
      if (el instanceof HTMLAnchorElement) el.tabIndex = -1;
    }
  }
  for (const el of doc.querySelectorAll<HTMLElement>('#docs-drawer, #bench-panel')) {
    el.hidden = true;
    el.setAttribute('aria-hidden', 'true');
  }
  // The LVS pill stays visible when an embed URL is opened in its own tab (no parent workspace
  // to render the status near fullscreen); hide the in-desk one only when actually framed.
  const win = doc.defaultView;
  if (win && win.parent !== win) {
    doc.documentElement.classList.add('embed-framed');
    for (const el of doc.querySelectorAll<HTMLElement>('#lvs-status')) {
      el.hidden = true;
      el.setAttribute('aria-hidden', 'true');
      if (el instanceof HTMLButtonElement) el.disabled = true;
    }
  }
}

/**
 * In embed mode `?panel=docs` would open the app's docs drawer over the workspace. Drop that param
 * before the UI constructor runs (normal /app behaviour is untouched).
 */
export function sanitizeEmbedUrl(
  loc: Pick<Location, 'href' | 'search'> = location,
  hist: Pick<History, 'replaceState'> = history,
): void {
  const mode = embedModeOf(loc.search);
  if (!mode.active) return;
  if (searchParamsOf(loc.href).get('panel') !== 'docs') return;
  hist.replaceState(null, '', removeUrlParams(loc.href, ['panel']));
}

/** Blocks Ctrl/Cmd+S and Ctrl/Cmd+O (save/open file shortcuts) in embed mode; workspace owns saving. */
export function guardEmbedFileShortcuts(win: Window = window): () => void {
  if (!win.document.documentElement.classList.contains('embed')) return () => {};
  const onKey = (event: KeyboardEvent): void => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== 's' && key !== 'o') return;
    event.preventDefault();
    event.stopPropagation();
  };
  win.addEventListener('keydown', onKey, true);
  return () => win.removeEventListener('keydown', onKey, true);
}
