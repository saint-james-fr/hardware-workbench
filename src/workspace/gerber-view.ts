// "Gerbers in 3D" card: shows the variant's Gerber zips in the bundled VisualGerber viewer
// (`public/gerber-viewer/`, an unmodified third-party page; see THIRD_PARTY_NOTICES.md).

import { GERBER_VIEWER_PATH } from '../shared/urls';
import type { PcbFileRow } from './pcb-model';
import type { WorkspacePageContext } from './types';
import { currentTheme } from '../ui/theme';
import { el } from './ui';

/** The parts of the viewer page this card relies on. */
type ViewerWindow = Window & typeof globalThis & { __viewer?: { set2D: (on: boolean) => void } };

/** Fits the viewer to the card: no title block, side panel on demand, a tool bar that never runs out of view. */
const VIEWER_CSS = `
  aside header, aside .btn.primary, #clearBtn, #empty { display: none }
  aside { width: 280px }
  .file .r2 input[type='range'] { flex: 1 1 0; min-width: 0 }
  body:not(.hwb-panel) aside { display: none }
  .toolbar { left: 12px; right: auto; max-width: calc(100% - 24px); flex-wrap: wrap }
  .toolbar button { white-space: nowrap }
  .toolbar .tlabel { display: none }
`;

/** Its theme button goes auto, light, dark: press it until the viewer has the theme of this page. */
const syncTheme = (view: ViewerWindow): void => {
  const root = view.document.documentElement;
  for (let i = 0; i < 3 && root.dataset.theme !== currentTheme(); i++) {
    view.document.querySelector<HTMLButtonElement>('#themeBtn')?.click();
  }
};

/** Style the viewer page, and let the wheel scroll our page until the person clicks in the viewer. */
const fitViewer = (view: ViewerWindow): void => {
  const style = view.document.createElement('style');
  style.textContent = VIEWER_CSS;
  view.document.head.append(style);
  syncTheme(view);
  view.addEventListener(
    'wheel',
    (event) => {
      if (!event.ctrlKey && !view.document.hasFocus()) event.stopImmediatePropagation();
    },
    { capture: true, passive: true },
  );
};

export const gerberZips = (rows: readonly PcbFileRow[]): PcbFileRow[] =>
  rows.filter((row) => row.exists && row.url && /\.zip$/i.test(row.path) && /gerber/i.test(`${row.path} ${row.label}`));

const viewerOf = (frame: HTMLIFrameElement): ViewerWindow | null => frame.contentWindow as ViewerWindow | null;

/** Hand a zip to the viewer through its own file input, as if a person had picked it. */
export const openInViewer = (view: ViewerWindow, name: string, data: ArrayBuffer): void => {
  const input = view.document.querySelector<HTMLInputElement>('#fileInput');
  if (!view.__viewer || !input) throw new Error('the 3D viewer did not start');
  view.__viewer.set2D(false);
  const transfer = new view.DataTransfer();
  transfer.items.add(new view.File([data], name));
  input.files = transfer.files;
  input.dispatchEvent(new view.Event('change'));
};

export const buildGerberCard = (ctx: WorkspacePageContext, rows: readonly PcbFileRow[]): HTMLElement | null => {
  const zips = gerberZips(rows);
  if (zips.length === 0) return null;

  const select = el('select', {
    class: 'ws-pdf-select',
    'aria-label': 'Gerber file',
    'data-testid': 'pcb-gerber-select',
  });
  const fileName = (zip: PcbFileRow): string => zip.path.split('/').pop()!;
  const labels = new Set(zips.map((zip) => zip.label));
  for (const zip of zips)
    select.appendChild(el('option', { value: zip.path }, labels.size === zips.length ? zip.label : fileName(zip)));
  const frame = el('iframe', {
    class: 'ws-pdf-frame',
    title: 'Gerbers in 3D',
    allow: 'fullscreen',
    loading: 'lazy',
    'data-testid': 'pcb-gerber-frame',
  });
  const status = el('p', { class: 'meta-line', role: 'status' });
  const panelBtn = el(
    'button',
    { type: 'button', class: 'btn', 'aria-pressed': 'false', 'data-testid': 'pcb-gerber-panel' },
    'Layers & settings',
  );
  const syncPanel = (): void => {
    const open = panelBtn.getAttribute('aria-pressed') === 'true';
    frame.contentDocument?.body.classList.toggle('hwb-panel', open);
  };
  panelBtn.addEventListener('click', () => {
    panelBtn.setAttribute('aria-pressed', String(panelBtn.getAttribute('aria-pressed') !== 'true'));
    syncPanel();
  });
  const themeWatch = new MutationObserver(() => {
    if (!frame.isConnected) themeWatch.disconnect();
    else if (viewerOf(frame)?.__viewer) syncTheme(viewerOf(frame)!);
  });
  themeWatch.observe(document.documentElement, { attributeFilter: ['data-theme'] });

  // Every board starts from a fresh viewer page. The viewer reopens its last board from IndexedDB and
  // would mix it with this one, so its storage goes first; the project files are the source.
  const start = (): void => {
    indexedDB.deleteDatabase('gerber3d');
    status.textContent = 'Loading…';
    frame.style.visibility = 'hidden';
    frame.src = GERBER_VIEWER_PATH;
  };

  frame.addEventListener('load', () => {
    const zip = zips.find((row) => row.path === select.value) ?? zips[0]!;
    void (async () => {
      try {
        const view = viewerOf(frame)!;
        fitViewer(view);
        syncPanel();
        const response = await fetch(zip.url!);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.arrayBuffer();
        if (!frame.isConnected || select.value !== zip.path) return;
        openInViewer(view, fileName(zip), data);
        frame.style.visibility = '';
        status.textContent = 'Click the board, then scroll to zoom.';
      } catch (error) {
        const message = `Could not show ${fileName(zip)}: ${error instanceof Error ? error.message : String(error)}`;
        status.textContent = message;
        ctx.toast(message, 'bad');
      }
    })();
  });
  select.addEventListener('change', start);
  start();

  return el(
    'section',
    { class: 'card pad stack-sm ws-pdf-card', 'data-testid': 'pcb-gerbers' },
    el(
      'div',
      { class: 'ws-pdf-head' },
      el('h2', {}, 'Gerbers in 3D'),
      el('div', { class: 'row' }, zips.length > 1 ? select : null, panelBtn),
    ),
    el('div', { class: 'ws-pdf-stage' }, frame),
    status,
  );
};
