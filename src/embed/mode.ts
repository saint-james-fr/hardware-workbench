// Embed mode of the workspace iframe (`/desk/?embed=breadboard|bench`). embed.css hides what is the
// application's job there.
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
    // An embed address opened in its own tab has no page around it: it keeps its own LVS pill.
    const win = doc.defaultView;
    if (win && win.parent !== win) root.classList.add('embed-framed');
  }
  return mode;
}

/**
 * In embed mode `?panel=locks` would open the desk's Locks drawer over the workspace. Drop that param
 * before the UI constructor runs (normal /app behaviour is untouched).
 */
export function sanitizeEmbedUrl(
  loc: Pick<Location, 'href' | 'search'> = location,
  hist: Pick<History, 'replaceState'> = history,
): void {
  const mode = embedModeOf(loc.search);
  if (!mode.active) return;
  if (searchParamsOf(loc.href).get('panel') !== 'locks') return;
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
