// BOM & orders: Spec-style revisions sidebar + main column (selected revision, diff,
// items table), separate Exports & orders tab, and direct header actions for
// export / import / order upload plus quick access to previous exports.

import type {
  ArtifactEntry,
  BomDiffEntry,
  BomItem,
  BomVersionSummary,
  BomWorkspaceView,
  BomRevisionCreateResult,
  OrderAttachUploadResult,
  WorkspaceOverview,
  WorkspaceUploadFile,
} from '../../shared/workspace-types';
import { supplierUrls } from '../../shared/urls';
import { groupBomItems, type BomItemGroup, type BomViewMode } from '../bom-group';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  copyWithToast,
  createTabs,
  el,
  errorBlock,
  fileTypeLabel,
  findArtifactByPath,
  formatTimestamp,
  icon,
  loadingBlock,
  metaCell,
  pageHead,
  safeHttpUrl,
  type TabDef,
  type TabsController,
} from '../ui';

let alive = false;
let mountSeq = 0;
let closeActiveModal: (() => void) | null = null;

const PAGE_LEAD = 'Browse revisions, compare changes, open part links and reach exports and orders.';

type BomTabId = 'bom' | 'exports';
type BomActionId = 'export-digikey' | 'export-jlcpcb' | 'import' | 'order' | 'new-revision' | null;

type BomPageState = {
  overview: WorkspaceOverview;
  view: BomWorkspaceView;
  busyRevision: string | null;
  busyAction: BomActionId;
  activeTab: BomTabId;
  itemsView: BomViewMode;
};

const ITEMS_VIEW_STORAGE_KEY = 'hwb.bom.itemsView';

function readItemsViewPreference(): BomViewMode {
  try {
    return localStorage.getItem(ITEMS_VIEW_STORAGE_KEY) === 'compact' ? 'compact' : 'expanded';
  } catch {
    return 'expanded';
  }
}

function saveItemsViewPreference(mode: BomViewMode): void {
  try {
    localStorage.setItem(ITEMS_VIEW_STORAGE_KEY, mode);
  } catch {
    // preference persistence is best-effort
  }
}

type BomHandlers = {
  onSelectRevision: (revision: string) => void;
  onNewRevision: () => void;
  onExport: (vendor: 'digikey' | 'jlcpcb') => void;
  onImport: () => void;
  onUploadOrder: () => void;
  onShowExports: () => void;
  onItemsViewChange: (mode: BomViewMode) => void;
};

const looksLikeFile = (value: string): boolean => {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return /\.[a-z0-9]{1,8}($|[?#])/i.test(trimmed);
};

function artifactHref(
  ctx: WorkspacePageContext,
  projectId: string,
  artifacts: ArtifactEntry[],
  value: string,
): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const exact = findArtifactByPath(artifacts, trimmed);
  if (exact?.url) return exact.url;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (looksLikeFile(trimmed)) return ctx.api.contentUrl(projectId, trimmed);
  return null;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error(`Could not read ${file.name}`));
    };
    reader.readAsDataURL(file);
  });
}

const simpleHead = (variant?: string | null): HTMLElement =>
  pageHead({
    eyebrow: 'PROJECT',
    title: 'BOM & orders',
    lead: variant
      ? `BOM revisions for variant ${variant} — compare changes, export vendor CSVs and attach orders.`
      : PAGE_LEAD,
  });

/** Static fallback glyph when a BOM item has no project photo (selected by ref prefix only). */
function bomFallbackThumb(ref: string): HTMLElement {
  const prefix = (ref.match(/^[A-Za-z]+/)?.[0] ?? ref.slice(0, 1) ?? '?').toUpperCase();
  const glyphs: Record<string, string> = {
    R: '<path d="M4 20h5l2-6 4 12 4-12 4 12 2-6h11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    C: '<path d="M5 20h11M24 20h11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M16 9v22M24 9v22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/>',
    U: '<rect x="11" y="11" width="18" height="18" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15 6v5M20 6v5M25 6v5M6 15h5M6 20h5M6 25h5M15 29v5M20 29v5M25 29v5M29 15h5M29 20h5M29 25h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    J: '<circle cx="20" cy="20" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><circle cx="20" cy="20" r="3" fill="currentColor"/><path d="M20 11V5M20 35v-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    D: '<path d="M11 12l18 8-18 8z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="M7 20h4M29 20h4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    Q: '<circle cx="20" cy="20" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 20h16M20 11v5M20 24v5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
    L: '<circle cx="20" cy="20" r="8" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M20 12V6M20 34v-6M12 20H6M34 20h-6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  };
  const body =
    glyphs[prefix] ??
    '<rect x="9" y="9" width="22" height="22" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M15 20h10M20 15v10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
  const wrap = el('span', { class: 'bom-thumb bom-thumb--glyph', 'aria-hidden': 'true' });
  wrap.innerHTML = `<svg viewBox="0 0 40 40" focusable="false">${body}</svg>`;
  return wrap;
}

type BomThumbPreviewData = {
  ref: string;
  refs: string[];
  mpn: string;
  description: string;
  imageUrl: string | null;
  imageAlt: string;
};

const THUMB_PREVIEW_ID = 'bom-thumb-preview';
const THUMB_PREVIEW_DELAY_MS = 120;

type ActiveThumbPreview = {
  anchor: HTMLElement;
  node: HTMLElement;
  cleanup: () => void;
};

let thumbPreviewTimer: number | null = null;
let thumbPreviewTarget: HTMLElement | null = null;
let activeThumbPreview: ActiveThumbPreview | null = null;

function clearThumbPreviewTimer(): void {
  if (thumbPreviewTimer !== null) {
    window.clearTimeout(thumbPreviewTimer);
    thumbPreviewTimer = null;
  }
  thumbPreviewTarget = null;
}

function dismissThumbPreview(): void {
  clearThumbPreviewTimer();
  if (!activeThumbPreview) return;
  const { anchor, node, cleanup } = activeThumbPreview;
  activeThumbPreview = null;
  cleanup();
  node.remove();
  anchor.removeAttribute('aria-describedby');
}

function dismissThumbPreviewFor(anchor: HTMLElement): void {
  if (thumbPreviewTarget === anchor) clearThumbPreviewTimer();
  if (activeThumbPreview?.anchor === anchor) dismissThumbPreview();
}

function buildThumbPreview(data: BomThumbPreviewData): HTMLElement {
  const tip = el('div', {
    class: 'bom-thumb-preview',
    id: THUMB_PREVIEW_ID,
    role: 'tooltip',
  });
  const frame = el('div', { class: 'bom-thumb-preview-frame' });
  const emptyNote = el('div', { class: 'bom-thumb-preview-empty' }, 'Generic placeholder — no photo yet');
  const showPlaceholder = (): void => {
    data.imageUrl = null;
    frame.classList.add('bom-thumb-preview-frame--placeholder');
    frame.replaceChildren(bomFallbackThumb(data.ref));
    emptyNote.hidden = false;
  };
  if (data.imageUrl) {
    emptyNote.hidden = true;
    const img = el('img', {
      class: 'bom-thumb-preview-img',
      src: data.imageUrl,
      alt: data.imageAlt,
      decoding: 'async',
    });
    img.addEventListener('error', showPlaceholder);
    frame.appendChild(img);
  } else {
    showPlaceholder();
  }
  const caption = el('div', { class: 'bom-thumb-preview-caption' });
  const refLabel = data.refs.length ? data.refs.join(', ') : data.ref;
  const title = [refLabel, data.mpn].filter(Boolean).join(' · ');
  caption.appendChild(el('div', { class: 'bom-thumb-preview-title' }, title || 'BOM item'));
  if (data.description.trim()) {
    caption.appendChild(el('div', { class: 'bom-thumb-preview-desc' }, data.description));
  }
  caption.appendChild(emptyNote);
  tip.append(frame, caption);
  return tip;
}

function positionThumbPreview(node: HTMLElement, anchor: HTMLElement): void {
  const margin = 12;
  const gap = 10;
  const rect = anchor.getBoundingClientRect();
  const nodeRect = node.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let left = rect.right + gap;
  if (left + nodeRect.width > vw - margin) {
    const leftSide = rect.left - gap - nodeRect.width;
    left = leftSide >= margin ? leftSide : Math.min(rect.left, vw - nodeRect.width - margin);
  }
  left = Math.max(margin, left);
  let top = rect.top + (rect.height - nodeRect.height) / 2;
  top = Math.max(margin, Math.min(top, vh - nodeRect.height - margin));
  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(top)}px`;
}

function showThumbPreview(anchor: HTMLElement, data: BomThumbPreviewData): void {
  if (activeThumbPreview) dismissThumbPreview();
  const node = buildThumbPreview(data);
  document.body.appendChild(node);
  positionThumbPreview(node, anchor);
  anchor.setAttribute('aria-describedby', THUMB_PREVIEW_ID);
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') dismissThumbPreview();
  };
  const onViewportChange = (): void => dismissThumbPreview();
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onViewportChange);
  window.addEventListener('scroll', onViewportChange, true);
  activeThumbPreview = {
    anchor,
    node,
    cleanup: () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    },
  };
}

function scheduleThumbPreview(anchor: HTMLElement, data: BomThumbPreviewData): void {
  if (activeThumbPreview?.anchor === anchor || thumbPreviewTarget === anchor) return;
  clearThumbPreviewTimer();
  if (activeThumbPreview) dismissThumbPreview();
  thumbPreviewTarget = anchor;
  thumbPreviewTimer = window.setTimeout(() => {
    thumbPreviewTimer = null;
    thumbPreviewTarget = null;
    showThumbPreview(anchor, data);
  }, THUMB_PREVIEW_DELAY_MS);
}

function attachBomThumbPreview(anchor: HTMLElement, data: BomThumbPreviewData): void {
  let touchPointer = false;
  anchor.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return;
    touchPointer = false;
    scheduleThumbPreview(anchor, data);
  });
  anchor.addEventListener('pointerleave', () => {
    dismissThumbPreviewFor(anchor);
  });
  anchor.addEventListener('pointerdown', (event) => {
    touchPointer = event.pointerType === 'touch';
    dismissThumbPreviewFor(anchor);
  });
  anchor.addEventListener('focus', () => {
    if (touchPointer || !anchor.matches(':focus-visible')) return;
    scheduleThumbPreview(anchor, data);
  });
  anchor.addEventListener('blur', () => {
    dismissThumbPreviewFor(anchor);
  });
}

type ItemLink = { label: string; href: string; title: string };

function bomItemLinks(item: BomItem): ItemLink[] {
  const links: ItemLink[] = [];
  if (item.datasheetUrl) {
    links.push({
      label: 'Datasheet',
      href: safeHttpUrl(item.datasheetUrl) ?? item.datasheetUrl,
      title: item.datasheetLabel ? `${item.datasheetLabel} datasheet` : 'Datasheet',
    });
  }
  if (item.sourceUrl) {
    const href = safeHttpUrl(item.sourceUrl);
    if (href) {
      links.push({
        label: 'Manufacturer',
        href,
        title: item.sourceLabel ? `${item.sourceLabel} — manufacturer/product page` : 'Manufacturer / product page',
      });
    }
  }
  const mpn = item.mpn.trim();
  if (mpn) {
    links.push({
      label: 'DigiKey',
      href: safeHttpUrl(item.searchUrl) ?? supplierUrls.digikey(mpn),
      title: `Search ${mpn} on DigiKey`,
    });
    links.push({
      label: 'Mouser',
      href: supplierUrls.mouser(mpn),
      title: `Search ${mpn} on Mouser`,
    });
  }
  return links;
}

function fileRow(args: {
  badge: string;
  title: string;
  sub: string;
  href: string | null;
  ariaLabel?: string;
}): HTMLElement {
  const children: Array<Node | HTMLElement> = [
    el('span', { class: 'fi', 'aria-hidden': 'true' }, args.badge),
  ];
  const grow = el('span', { class: 'grow' });
  grow.appendChild(el('span', { class: 'title mono' }, args.title));
  grow.appendChild(el('span', { class: 'sub' }, args.sub));
  children.push(grow);
  if (args.href) {
    children.push(el('span', { class: 'datasheet-link' }, 'Open ↗'));
    return el(
      'a',
      {
        class: 'list-row click',
        href: args.href,
        target: '_blank',
        rel: 'noopener',
        'aria-label': args.ariaLabel ?? `Open ${args.title} in a new tab`,
      },
      ...children,
    );
  }
  return el('div', { class: 'list-row' }, ...children);
}

function listCard(
  title: string,
  count: number | null,
  rows: HTMLElement[],
  emptyText: string,
  testId?: string,
): HTMLElement {
  const card = el('section', { class: 'card', ...(testId ? { 'data-testid': testId } : {}) });
  const cardHead = el('div', { class: 'card-h' });
  cardHead.append(
    el('h2', {}, title),
    count === null ? el('span') : el('span', { class: 'mut small' }, String(count)),
  );
  card.appendChild(cardHead);
  if (!rows.length) {
    card.appendChild(el('div', { class: 'card-b' }, el('p', { class: 'small mut' }, emptyText)));
  } else {
    const list = el('div', { class: 'list' });
    for (const row of rows) list.appendChild(row);
    card.appendChild(list);
  }
  return card;
}

function resolvedRange(values: string[] | null | undefined): Array<{ raw: string; label: string }> {
  if (!Array.isArray(values)) return [];
  return values.map((raw) => {
    const clean = String(raw).trim();
    const label = clean.split('/').pop() || clean;
    return { raw: clean, label };
  });
}

function exportSub(raw: string): string {
  const vendor = /digikey/i.test(raw) ? 'DigiKey' : /jlc/i.test(raw) ? 'JLCPCB' : 'Vendor';
  const revMatch = /(20\d{2}-\d{2}-\d{2}-[a-z0-9]+)/i.exec(raw);
  return `${vendor}${revMatch ? ` · rev ${revMatch[1]}` : ''} export`;
}

const FIELD_LABELS: Record<string, string> = {
  mpn: 'MPN',
  description: 'Description',
  qty: 'Qty',
  footprint: 'Footprint',
  grade: 'Grade',
  note: 'Note',
};

const diffSummary = (entry: BomDiffEntry): string => {
  if (entry.status === 'added' && entry.after) {
    const bits = [
      entry.after.mpn,
      entry.after.description,
      entry.after.qty !== '' ? `qty ${String(entry.after.qty)}` : '',
    ].filter(Boolean);
    return bits.join(' · ') || 'item added';
  }
  if (entry.status === 'removed' && entry.before) {
    const bits = [
      entry.before.mpn,
      entry.before.description,
      entry.before.qty !== '' ? `qty ${String(entry.before.qty)}` : '',
    ].filter(Boolean);
    return bits.join(' · ') || 'item removed';
  }
  return '';
};

function buildHead(
  ctx: WorkspacePageContext,
  projectId: string,
  state: BomPageState,
  artifacts: ArtifactEntry[],
  handlers: BomHandlers,
): HTMLElement {
  const busy = state.busyAction;
  const selectedRevision = state.view.selected?.revision ?? state.view.currentRevision;
  const exportRevision = selectedRevision ?? undefined;
  const variant = state.view.variant ?? ctx.variantId ?? null;

  const newRevisionBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn primary',
      'data-testid': 'bom-new-revision',
      ...(busy ? { disabled: true } : {}),
    },
    busy === 'new-revision' ? 'Creating…' : 'New revision',
  ) as HTMLButtonElement;
  newRevisionBtn.addEventListener('click', () => handlers.onNewRevision());

  const importBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn',
      'data-testid': 'bom-import-btn',
      ...(busy ? { disabled: true } : {}),
    },
    busy === 'import' ? 'Importing…' : 'Import supplier BOM…',
  ) as HTMLButtonElement;
  importBtn.addEventListener('click', () => handlers.onImport());

  const orderBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn',
      'data-testid': 'bom-upload-order-btn',
      ...(busy || !selectedRevision ? { disabled: true } : {}),
    },
    'Upload order…',
  ) as HTMLButtonElement;
  orderBtn.addEventListener('click', () => handlers.onUploadOrder());

  const exportDigikeyBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn',
      'data-testid': 'bom-export-digikey',
      ...(busy || !selectedRevision ? { disabled: true } : {}),
    },
    busy === 'export-digikey' ? 'Exporting…' : 'Export DigiKey CSV',
  ) as HTMLButtonElement;
  exportDigikeyBtn.addEventListener('click', () => handlers.onExport('digikey'));

  const exportRows = resolvedRange(state.view.exports)
    .slice()
    .reverse()
    .slice(0, 5)
    .map(({ raw, label }) => {
      const href = artifactHref(ctx, projectId, artifacts, raw) ?? ctx.api.contentUrl(projectId, raw);
      return el(
        'a',
        {
          class: 'bom-menu-item',
          href,
          target: '_blank',
          rel: 'noopener',
        },
        el('span', {}, label),
        el('span', { class: 'sub' }, exportSub(raw)),
      );
    });

  const exportMenuPanel = el('div', { class: 'bom-menu-panel' });
  const jlcBtn = el(
    'button',
    {
      type: 'button',
      class: 'bom-menu-item',
      ...(busy ? { disabled: true } : {}),
    },
    el('span', {}, busy === 'export-jlcpcb' ? 'Exporting JLCPCB…' : 'Export JLCPCB CSV'),
    el('span', { class: 'sub' }, 'PCB fabrication CSV for the selected revision'),
  ) as HTMLButtonElement;
  jlcBtn.addEventListener('click', () => {
    handlers.onExport('jlcpcb');
  });
  exportMenuPanel.appendChild(jlcBtn);
  exportMenuPanel.appendChild(el('div', { class: 'bom-menu-sep' }));
  exportMenuPanel.appendChild(
    el(
      'div',
      { class: 'bom-menu-label' },
      `Previous exports (${state.view.exports.length})`,
    ),
  );
  if (exportRows.length) {
    for (const row of exportRows) exportMenuPanel.appendChild(row);
  } else {
    exportMenuPanel.appendChild(
      el('p', { class: 'bom-menu-empty small mut' }, 'No previous exports for this project yet.'),
    );
  }
  exportMenuPanel.appendChild(el('div', { class: 'bom-menu-sep' }));
  const allExportsBtn = el(
    'button',
    { type: 'button', class: 'bom-menu-item', 'data-testid': 'bom-view-exports' },
    el('span', {}, 'All exports & orders →'),
    el('span', { class: 'sub' }, `${state.view.exports.length} export(s) · ${state.view.orders.length} order(s)`),
  ) as HTMLButtonElement;
  allExportsBtn.addEventListener('click', () => handlers.onShowExports());
  exportMenuPanel.appendChild(allExportsBtn);

  const menuDetails = el(
    'details',
    { class: 'bom-menu' },
    el(
      'summary',
      { class: 'btn', 'data-testid': 'bom-exports-menu' },
      `Exports (${state.view.exports.length}) ▾`,
    ),
    exportMenuPanel,
  );

  void exportRevision;
  return pageHead({
    eyebrow: 'PROJECT',
    title: 'BOM & orders',
    lead: variant
      ? `Variant ${variant} · BOM revisions are variant-scoped — compare changes, export vendor CSVs and attach orders.`
      : PAGE_LEAD,
    actions: [newRevisionBtn, importBtn, orderBtn, exportDigikeyBtn, menuDetails],
  });
}

function renderSelected(
  ctx: WorkspacePageContext,
  projectId: string,
  view: BomWorkspaceView,
  onSelect: (revision: string) => void,
  busyRevision: string | null,
): HTMLElement {
  const selected = view.selected;
  const card = el('section', { class: 'card', id: 'bom-revision', 'data-testid': 'bom-selected' });
  if (!selected) {
    card.appendChild(
      el('div', { class: 'card-b' }, el('p', { class: 'small mut' }, 'No BOM revision selected.')),
    );
    return card;
  }
  const cardHead = el('div', { class: 'card-h' });
  const left = el('div', { class: 'row wrap' });
  left.appendChild(el('h2', {}, selected.revision));
  left.appendChild(
    el(
      'span',
      { class: 'mut small' },
      selected.revision === view.currentRevision
        ? 'Current revision'
        : `Historical · current is ${view.currentRevision ?? '—'}`,
    ),
  );
  cardHead.appendChild(left);
  const actions = el('div', { class: 'actions' });
  if (busyRevision) actions.appendChild(el('span', { class: 'mut small' }, `Loading ${busyRevision}…`));
  if (selected.revision !== view.currentRevision && view.currentRevision) {
    const currentBtn = el('button', { type: 'button', class: 'btn sm' }, 'Back to current') as HTMLButtonElement;
    currentBtn.disabled = busyRevision !== null;
    currentBtn.addEventListener('click', () => onSelect(view.currentRevision!));
    actions.appendChild(currentBtn);
  }
  if (selected.file) {
    actions.appendChild(
      el(
        'a',
        {
          class: 'datasheet-link',
          href: ctx.api.contentUrl(projectId, selected.file),
          target: '_blank',
          rel: 'noopener',
          'aria-label': `Open ${selected.file} YAML in a new tab`,
        },
        'Open YAML ↗',
      ),
    );
  }
  cardHead.appendChild(actions);
  card.appendChild(cardHead);

  const body = el('div', { class: 'card-b stack' });
  const grid = el('div', { class: 'meta-grid' });
  grid.append(
    metaCell('Variant', selected.variant || view.variant || '—'),
    metaCell('Revision', selected.revision),
    metaCell('Reason', selected.reason || '—'),
    metaCell('Since', selected.since ? formatTimestamp(selected.since) : '—'),
    metaCell('Source', selected.source || '—'),
    metaCell('Items', String(selected.items.length)),
  );
  const linkEntries = Object.entries(selected.links ?? {});
  if (linkEntries.length) {
    const linksWrap = el('div', { class: 'row wrap' });
    for (const [key, value] of linkEntries) {
      const href = /^https?:\/\//i.test(value) ? value : ctx.api.contentUrl(projectId, value);
      linksWrap.appendChild(
        el(
          'a',
          {
            class: 'datasheet-link bom-link',
            href,
            title: value,
            target: '_blank',
            rel: 'noopener',
          },
          key,
        ),
      );
    }
    grid.appendChild(metaCell('Links', linksWrap));
  }
  body.appendChild(grid);
  card.appendChild(body);
  return card;
}

function renderDiff(previousRevision: string | null, diff: BomDiffEntry[]): HTMLElement {
  const card = el('section', { class: 'card bom-diff', id: 'bom-changes', 'data-testid': 'bom-diff' });
  const cardHead = el('div', { class: 'card-h' });
  const left = el('div', { class: 'row wrap' });
  left.appendChild(el('h2', {}, previousRevision ? `Changes from ${previousRevision}` : 'Initial revision'));
  cardHead.appendChild(left);
  if (previousRevision) {
    const changed = diff.filter((d) => d.status === 'changed').length;
    const added = diff.filter((d) => d.status === 'added').length;
    const removed = diff.filter((d) => d.status === 'removed').length;
    cardHead.appendChild(
      el(
        'span',
        { class: 'mut small' },
        diff.length ? `${changed} changed · ${added} added · ${removed} removed` : 'No item changes',
      ),
    );
  }
  card.appendChild(cardHead);

  const body = el('div', { class: 'card-b' });
  if (!previousRevision) {
    body.appendChild(el('p', { class: 'small mut' }, 'Initial revision — no earlier revision to compare.'));
  } else if (!diff.length) {
    body.appendChild(el('p', { class: 'small mut' }, `No item changes from ${previousRevision}.`));
  } else {
    const list = el('div', { class: 'bom-diff-list' });
    for (const entry of diff) {
      const row = el('div', { class: `bom-diff-entry bom-diff-entry--${entry.status}` });
      const mark = entry.status === 'added' ? '+' : entry.status === 'removed' ? '−' : '~';
      row.appendChild(el('span', { class: 'bom-diff-mark', 'aria-hidden': 'true' }, mark));
      row.appendChild(el('span', { class: 'bom-diff-ref mono' }, entry.ref));
      const content = el('div', { class: 'bom-diff-content' });
      if (entry.status === 'changed') {
        for (const change of entry.changes) {
          const line = el('div', { class: 'bom-diff-line' });
          line.append(
            el('span', { class: 'bom-diff-field mut' }, FIELD_LABELS[change.field] ?? change.field),
            el('span', { class: 'bom-diff-before' }, change.before || '—'),
            el('span', { class: 'mut' }, '→'),
            el('span', { class: 'bom-diff-after' }, change.after || '—'),
          );
          content.appendChild(line);
        }
      } else {
        content.appendChild(el('div', { class: 'bom-diff-line' }, diffSummary(entry)));
      }
      row.appendChild(content);
      list.appendChild(row);
    }
    body.appendChild(list);
  }
  card.appendChild(body);
  return card;
}

type ItemRowData = {
  item: BomItem;
  refs: string[];
  qty: number | string;
  lineCount: number;
};

function itemTableRow(ctx: WorkspacePageContext, rowData: ItemRowData): HTMLElement {
  const { item, refs, qty, lineCount } = rowData;
  const links = bomItemLinks(item);
  const primaryHref = links[0]?.href ?? null;
  const linkTarget = primaryHref ? { target: '_blank', rel: 'noopener' } : {};
  const row = el('tr', {});

  const thumbAnchor = el('a', {
    class: 'bom-thumb-link',
    href: primaryHref ?? '#',
    'aria-label': `Open details for ${refs.join(', ') || item.ref} ${item.mpn}`.trim(),
    ...linkTarget,
  });
  const previewData: BomThumbPreviewData = {
    ref: item.ref,
    refs: refs.length ? refs : item.ref ? [item.ref] : [],
    mpn: item.mpn,
    description: item.description,
    imageUrl: item.imageUrl ?? null,
    imageAlt: item.imageAlt ?? `${item.mpn || item.ref} part photo`,
  };
  if (item.imageUrl) {
    const img = el('img', {
      class: 'bom-thumb',
      src: item.imageUrl,
      alt: previewData.imageAlt,
      loading: 'lazy',
      decoding: 'async',
    });
    img.addEventListener('error', () => {
      previewData.imageUrl = null;
      img.replaceWith(bomFallbackThumb(item.ref));
    });
    thumbAnchor.appendChild(img);
  } else {
    thumbAnchor.appendChild(bomFallbackThumb(item.ref));
  }
  if (!primaryHref) thumbAnchor.removeAttribute('href');
  attachBomThumbPreview(thumbAnchor, previewData);
  row.appendChild(el('td', { class: 'bom-thumb-col' }, thumbAnchor));

  if (lineCount > 1) {
    const refSummary = el(
      'span',
      {
        class: 'bom-ref-summary',
        title: refs.join(', '),
        'aria-label': `${refs.length} references: ${refs.join(', ')}`,
      },
      `${refs.length || lineCount} refs`,
    );
    row.appendChild(el('td', { class: 'mono' }, refSummary));
  } else {
    row.appendChild(el('td', { class: 'mono' }, el('strong', {}, item.ref || '—')));
  }

  const mpnCell = el('td', { class: 'bom-mpn-cell' });
  const mpn = item.mpn.trim();
  if (mpn) {
    const mpnWrap = el('div', { class: 'bom-mpn-wrap' });
    const copyBtn = el(
      'button',
      {
        type: 'button',
        class: 'bom-copy-btn',
        'data-testid': 'bom-copy-mpn',
        'aria-label': `Copy MPN ${mpn}`,
        title: `Copy MPN ${mpn}`,
      },
      icon('copy'),
    ) as HTMLButtonElement;
    copyBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      void copyWithToast(ctx, mpn, `Copied MPN ${mpn}`);
    });
    mpnWrap.appendChild(copyBtn);
    mpnWrap.appendChild(
      primaryHref
        ? el('a', { class: 'bom-mpn-link', href: primaryHref, title: mpn, ...linkTarget }, mpn)
        : el('code', { title: mpn }, mpn),
    );
    mpnCell.appendChild(mpnWrap);
  } else {
    mpnCell.appendChild(el('code', {}, '—'));
  }
  row.appendChild(mpnCell);

  row.appendChild(el('td', { class: 'bom-desc' }, item.description || '—'));
  row.appendChild(el('td', { class: 'num' }, qty === '' || qty === null || qty === undefined ? '' : String(qty)));
  row.appendChild(el('td', { class: 'bom-footprint' }, item.footprint || '—'));

  const linksCell = el('td', { class: 'bom-links' });
  for (const link of links) {
    linksCell.appendChild(
      el(
        'a',
        {
          class: 'datasheet-link bom-link',
          href: link.href,
          title: link.title,
          target: '_blank',
          rel: 'noopener',
        },
        link.label,
      ),
    );
  }
  if (!linksCell.childElementCount) linksCell.appendChild(el('span', { class: 'mut' }, '—'));
  row.appendChild(linksCell);

  const noteBits = [item.grade, item.note].filter((v): v is string => typeof v === 'string' && !!v.trim());
  row.appendChild(el('td', { class: 'mut bom-note' }, noteBits.length ? noteBits.join(' · ') : '—'));
  return row;
}

function renderItems(
  ctx: WorkspacePageContext,
  items: BomItem[],
  fileHref: string | null,
  viewMode: BomViewMode,
  onViewChange: (mode: BomViewMode) => void,
): HTMLElement {
  if (!items.length) {
    const emptyCard = el('section', { class: 'card pad stack-sm', id: 'bom-items' });
    emptyCard.append(
      el('h2', {}, 'No parsed BOM line items'),
      el(
        'p',
        { class: 'small mut' },
        'This BOM revision has no line items yet. Open the YAML file to edit it or let your agent fill it.',
      ),
    );
    if (fileHref) {
      const links = el('div', { class: 'actions' });
      links.appendChild(
        el('a', { class: 'btn sm', href: fileHref, target: '_blank', rel: 'noopener' }, 'Open BOM file ↗'),
      );
      emptyCard.appendChild(links);
    }
    return emptyCard;
  }

  const groups: BomItemGroup[] = viewMode === 'compact' ? groupBomItems(items) : [];

  const tableCard = el('section', { class: 'card', id: 'bom-items' });
  const tableHead = el('div', { class: 'card-h' });
  const countLabel =
    viewMode === 'compact'
      ? `${groups.length} group${groups.length === 1 ? '' : 's'} · ${items.length} line${items.length === 1 ? '' : 's'}`
      : `${items.length} line${items.length === 1 ? '' : 's'}`;
  const makeViewBtn = (mode: BomViewMode, label: string, testId: string): HTMLButtonElement => {
    const btn = el(
      'button',
      {
        type: 'button',
        class: `doc-mode-btn${viewMode === mode ? ' on' : ''}`,
        'aria-pressed': String(viewMode === mode),
        'data-testid': testId,
      },
      label,
    ) as HTMLButtonElement;
    btn.addEventListener('click', () => {
      if (viewMode === mode) return;
      onViewChange(mode);
    });
    return btn;
  };
  const viewToggle = el(
    'span',
    { class: 'doc-mode-toggle bom-view-toggle', role: 'group', 'aria-label': 'BOM item grouping' },
    makeViewBtn('compact', 'Compact', 'bom-view-compact'),
    makeViewBtn('expanded', 'Expanded', 'bom-view-expanded'),
  );
  const headRight = el('div', { class: 'row wrap' });
  headRight.append(el('span', { class: 'mut small', 'data-testid': 'bom-items-count' }, countLabel), viewToggle);
  tableHead.append(el('h2', {}, 'Items'), headRight);
  tableCard.appendChild(tableHead);
  const wrap = el('div', { class: 'table-wrap' });
  const table = el('table', { class: 'data bom-table', 'aria-label': 'BOM items' });
  const colgroup = el('colgroup');
  for (const width of [52, 66, 168, null, 48, 116, 190, 220]) {
    const col = el('col');
    if (width !== null) col.style.width = `${width}px`;
    colgroup.appendChild(col);
  }
  table.appendChild(colgroup);
  const thead = el('thead');
  const headerRow = el('tr');
  for (const [label, cls] of [
    ['', 'bom-thumb-col'],
    ['Ref', ''],
    ['MPN', ''],
    ['Description', ''],
    ['Qty', 'num'],
    ['Footprint', ''],
    ['Links', ''],
    ['Grade / note', ''],
  ] as Array<[string, string]>) {
    const th = el('th', { class: cls }, label);
    if (!label) th.appendChild(el('span', { class: 'sr-only' }, 'Part image'));
    headerRow.appendChild(th);
  }
  thead.appendChild(headerRow);
  table.appendChild(thead);
  const tbody = el('tbody');
  if (viewMode === 'compact') {
    for (const group of groups) {
      tbody.appendChild(
        itemTableRow(ctx, {
          item: group.item,
          refs: group.refs,
          qty: group.qty,
          lineCount: group.lineCount,
        }),
      );
    }
  } else {
    for (const item of items) {
      tbody.appendChild(
        itemTableRow(ctx, {
          item,
          refs: item.ref ? [item.ref] : [],
          qty: item.qty,
          lineCount: 1,
        }),
      );
    }
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  tableCard.appendChild(wrap);
  return tableCard;
}

function renderRevisionsNav(
  view: BomWorkspaceView,
  busyRevision: string | null,
  onSelect: (revision: string) => void,
): HTMLElement {
  const nav = el('nav', { class: 'doc-nav bom-nav', 'aria-label': 'BOM revisions and sections' });
  nav.appendChild(el('div', { class: 'dn-label' }, 'Revisions'));
  if (!view.versions.length) {
    nav.appendChild(el('span', { class: 'mut small doc-nav-empty' }, 'None yet'));
  }
  for (const version of view.versions) {
    const selected = version.revision === view.selected?.revision;
    const button = el(
      'button',
      {
        type: 'button',
        class: selected ? 'on' : '',
        'data-revision': version.revision,
        'data-testid': 'bom-revision',
        'aria-current': selected ? 'true' : undefined,
        title: version.reason || version.revision,
        ...(busyRevision ? { disabled: true } : {}),
      },
      el('span', { class: 'bom-nav-rev' }, version.revision),
    );
    if (version.isCurrent) button.appendChild(el('span', { class: 'doc-nav-state' }, 'current'));
    if (busyRevision === version.revision) button.appendChild(el('span', { class: 'doc-nav-state' }, 'loading…'));
    button.addEventListener('click', () => onSelect(version.revision));
    nav.appendChild(button);
  }
  nav.appendChild(el('div', { class: 'dn-label dn-label-gap' }, 'Sections'));
  nav.appendChild(el('a', { href: '#bom-revision' }, 'Revision'));
  nav.appendChild(el('a', { href: '#bom-changes' }, 'Changes'));
  nav.appendChild(el('a', { href: '#bom-items' }, 'BOM items'));
  return nav;
}

function buildExportsTab(
  ctx: WorkspacePageContext,
  projectId: string,
  view: BomWorkspaceView,
  artifacts: ArtifactEntry[],
): HTMLElement {
  const stack = el('div', { class: 'stack' });
  const exportRows = resolvedRange(view.exports).map(({ raw, label }) => {
    const href = artifactHref(ctx, projectId, artifacts, raw) ?? ctx.api.contentUrl(projectId, raw);
    return fileRow({
      badge: fileTypeLabel(raw, 'csv'),
      title: label,
      sub: exportSub(raw),
      href,
      ariaLabel: `Open export ${label} in a new tab`,
    });
  });
  stack.appendChild(
    listCard(
      'Exports',
      exportRows.length,
      exportRows,
      'No exports yet. Use Export DigiKey CSV or Exports ▾ in the header to create one.',
      'bom-exports',
    ),
  );

  const orderRows = resolvedRange(view.orders).map(({ raw, label }) => {
    const prefix = raw.replace(/\/+$/, '');
    const orderArtifacts = artifacts.filter(
      (artifact) => artifact.path === raw || artifact.path.startsWith(`${prefix}/`),
    );
    const preferred =
      orderArtifacts.find((artifact) => /(^|\/)index\.ya?ml$/i.test(artifact.path)) ?? orderArtifacts[0];
    const href = preferred?.url ?? artifactHref(ctx, projectId, artifacts, raw);
    return fileRow({
      badge: /order/i.test(raw) ? 'ORD' : 'DIR',
      title: label,
      sub: raw,
      href,
      ariaLabel: `Open order ${label} in a new tab`,
    });
  });
  stack.appendChild(
    listCard(
      'Orders',
      orderRows.length,
      orderRows,
      'No orders attached yet. Use Upload order… in the header to attach a PDF, CSV or invoice.',
      'bom-orders',
    ),
  );
  return stack;
}

function renderBom(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  projectId: string,
  state: BomPageState,
  handlers: BomHandlers,
  setTabs: (controller: TabsController | null) => void,
): void {
  dismissThumbPreview();
  const { overview, view, busyRevision } = state;
  const artifacts = overview.artifacts ?? [];

  if (!view.selected && !view.versions.length) {
    const headNode = buildHead(ctx, projectId, state, artifacts, handlers);
    const card = el('div', { class: 'card pad stack-sm' });
    const emptyNewBtn = el(
      'button',
      { type: 'button', class: 'btn sm primary', 'data-testid': 'bom-empty-new-revision' },
      'New revision',
    ) as HTMLButtonElement;
    emptyNewBtn.addEventListener('click', () => handlers.onNewRevision());
    const emptyImportBtn = el(
      'button',
      { type: 'button', class: 'btn sm' },
      'Import supplier BOM…',
    ) as HTMLButtonElement;
    emptyImportBtn.addEventListener('click', () => handlers.onImport());
    card.append(
      el('h2', {}, view.variant ? `No BOM revisions for ${view.variant}` : 'No BOM revisions found'),
      el(
        'p',
        { class: 'small mut' },
        view.variant
          ? `Create the first BOM revision for variant ${view.variant} (copying the current one, or empty), or import a supplier BOM/SBOM. Each variant keeps its own revision history.`
          : 'No parseable BOM revision was found for this project yet. Import a supplier BOM/SBOM or let your agent create the first revision.',
      ),
      el(
        'div',
        { class: 'actions' },
        emptyNewBtn,
        emptyImportBtn,
        el('a', { class: 'btn sm', href: ctx.hrefFor('artifacts') }, 'Open artifacts'),
        el('a', { class: 'btn sm', href: ctx.hrefFor('spec') }, 'Spec & decisions'),
      ),
    );
    root.replaceChildren(headNode, card);
    setTabs(null);
    return;
  }

  const headNode = buildHead(ctx, projectId, state, artifacts, handlers);

  const tabs: TabDef[] = [
    {
      id: 'bom',
      label: 'BOM',
      count: view.selected?.items.length ?? 0,
      content: () => {
        const shell = el('div', { class: 'bom-shell' });
        const nav = renderRevisionsNav(view, busyRevision, handlers.onSelectRevision);
        const main = el('div', { class: 'stack bom-main' });
        main.append(
          renderSelected(ctx, projectId, view, handlers.onSelectRevision, busyRevision),
          renderDiff(view.previousRevision, view.diff),
          renderItems(
            ctx,
            view.selected?.items ?? [],
            view.selected?.file ? ctx.api.contentUrl(projectId, view.selected.file) : null,
            state.itemsView,
            handlers.onItemsViewChange,
          ),
        );
        shell.append(nav, main);
        return shell;
      },
    },
    {
      id: 'exports',
      label: 'Exports & orders',
      count: view.exports.length + view.orders.length,
      content: () => buildExportsTab(ctx, projectId, view, artifacts),
    },
  ];
  const controller = createTabs(tabs, {
    label: 'BOM views',
    idPrefix: 'bom-tabs',
    initial: state.activeTab,
  });
  controller.element.classList.add('bom-tabs');
  controller.element.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.tab;
      if (id === 'bom' || id === 'exports') state.activeTab = id;
    });
  });
  setTabs(controller);
  root.replaceChildren(headNode, controller.element);
}

type NewRevisionDialogOptions = {
  ctx: WorkspacePageContext;
  projectId: string;
  variant: string | null;
  versions: BomVersionSummary[];
  defaultRevision: string | null;
  busy: boolean;
  onDone: (result: BomRevisionCreateResult) => Promise<void> | void;
};

function openNewRevisionDialog(options: NewRevisionDialogOptions): void {
  closeActiveModal?.();
  const { ctx, projectId, variant, versions, defaultRevision, onDone } = options;
  const backdrop = el('div', { class: 'ws-modal-backdrop', role: 'presentation' });
  const modal = el('div', {
    class: 'ws-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'bom-new-revision-title',
  });
  const headEl = el('div', { class: 'ws-modal-head' });
  const closeBtn = el(
    'button',
    { type: 'button', class: 'btn sm', 'aria-label': 'Close new revision dialog' },
    'Close',
  ) as HTMLButtonElement;
  closeBtn.addEventListener('click', () => close());
  headEl.append(
    el('h2', { id: 'bom-new-revision-title' }, variant ? `New BOM revision — ${variant}` : 'New BOM revision'),
    closeBtn,
  );
  const body = el('div', { class: 'ws-modal-body' });
  const form = el('form', { class: 'stack', novalidate: 'true' }) as HTMLFormElement;

  const reasonField = el('div', { class: 'field' });
  reasonField.appendChild(el('label', { for: 'bom-new-reason' }, 'Reason'));
  const reasonInput = el('input', {
    id: 'bom-new-reason',
    type: 'text',
    placeholder: 'swap op-amp for lower noise',
    required: 'required',
    'data-testid': 'bom-new-revision-reason',
  }) as HTMLInputElement;
  reasonField.appendChild(reasonInput);
  form.appendChild(reasonField);

  const fromField = el('div', { class: 'field' });
  fromField.appendChild(el('label', { for: 'bom-new-from' }, 'Copy items from'));
  const fromSelect = el('select', { id: 'bom-new-from' }) as HTMLSelectElement;
  if (!versions.length) {
    fromSelect.appendChild(el('option', { value: '' }, 'Empty revision (first revision)'));
  } else {
    for (const version of versions) {
      const opt = el('option', { value: version.revision }, version.revision) as HTMLOptionElement;
      if (version.revision === (defaultRevision ?? versions[0]?.revision)) opt.selected = true;
      fromSelect.appendChild(opt);
    }
    fromSelect.appendChild(el('option', { value: '' }, 'Empty revision'));
  }
  fromField.appendChild(fromSelect);
  fromField.appendChild(
    el('p', { class: 'meta-line' }, 'The new revision is immutable — the source revision is never modified.'),
  );
  form.appendChild(fromField);

  const idField = el('div', { class: 'field' });
  idField.appendChild(el('label', { for: 'bom-new-id' }, 'Revision id (optional)'));
  const idInput = el('input', {
    id: 'bom-new-id',
    type: 'text',
    placeholder: 'auto: YYYY-MM-DD-a',
  }) as HTMLInputElement;
  idField.appendChild(idInput);
  form.appendChild(idField);

  const errorEl = el('p', { class: 'form-error', role: 'alert', hidden: true });
  form.appendChild(errorEl);
  const submitBtn = el(
    'button',
    { type: 'submit', class: 'btn primary', 'data-testid': 'bom-new-revision-submit' },
    'Create revision',
  ) as HTMLButtonElement;
  const cancelBtn = el('button', { type: 'button', class: 'btn' }, 'Cancel') as HTMLButtonElement;
  form.appendChild(el('div', { class: 'ws-modal-actions' }, cancelBtn, submitBtn));

  const showError = (message: string): void => {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  };
  cancelBtn.addEventListener('click', () => close());
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  let submitting = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submitting) return;
    const reason = reasonInput.value.trim();
    if (!reason) {
      showError('Enter a reason for this revision.');
      reasonInput.focus();
      return;
    }
    showError('');
    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Creating…';
    const from = fromSelect.value.trim();
    const revision = idInput.value.trim();
    void ctx.api
      .newBomRevision(projectId, {
        reason,
        ...(variant ? { variant } : {}),
        ...(from ? { from } : {}),
        ...(revision ? { revision } : {}),
      })
      .then(async (result) => {
        await onDone(result);
        close();
      })
      .catch((error: unknown) => {
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Create revision';
        showError(error instanceof Error ? error.message : String(error));
      });
  });

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  function close(): void {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (closeActiveModal === close) closeActiveModal = null;
  }
  body.appendChild(form);
  modal.append(headEl, body);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  closeActiveModal = close;
  reasonInput.focus();
}

type OrderDialogOptions = {
  ctx: WorkspacePageContext;
  projectId: string;
  variant: string | null;
  versions: BomVersionSummary[];
  defaultRevision: string | null;
  defaultVendor?: string;
  onDone: (result: OrderAttachUploadResult, submitted: { bomRevision: string; vendor: string }) => Promise<void> | void;
};

function openOrderDialog(options: OrderDialogOptions): void {
  closeActiveModal?.();
  const { ctx, projectId, variant, versions, defaultRevision, onDone } = options;

  const backdrop = el('div', { class: 'ws-modal-backdrop', role: 'presentation' });
  const modal = el('div', {
    class: 'ws-modal',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': 'bom-order-dialog-title',
  });
  const headEl = el('div', { class: 'ws-modal-head' });
  headEl.append(
    el('h2', { id: 'bom-order-dialog-title' }, variant ? `Upload order — ${variant}` : 'Upload order'),
    (() => {
      const closeBtn = el(
        'button',
        { type: 'button', class: 'btn sm', 'aria-label': 'Close upload order dialog' },
        'Close',
      ) as HTMLButtonElement;
      closeBtn.addEventListener('click', () => close());
      return closeBtn;
    })(),
  );
  const body = el('div', { class: 'ws-modal-body' });
  const form = el('form', { class: 'stack', novalidate: 'true' }) as HTMLFormElement;

  const fileId = 'bom-order-files';
  const fileField = el('div', { class: 'field' });
  fileField.appendChild(el('label', { for: fileId }, 'Order files (PDF, CSV, invoice…)'));
  const fileInput = el('input', {
    id: fileId,
    type: 'file',
    multiple: 'true',
    accept: '.pdf,.csv,.tsv,.json,.png,.jpg,.jpeg,.webp',
  }) as HTMLInputElement;
  fileField.appendChild(fileInput);
  const fileHint = el('p', { class: 'meta-line' }, 'Attach one or more files. PDFs and CSVs stay recoverable under orders/.');
  fileField.appendChild(fileHint);
  form.appendChild(fileField);

  const vendorId = 'bom-order-vendor';
  const vendorListId = 'bom-order-vendor-list';
  const vendorField = el('div', { class: 'field' });
  vendorField.appendChild(el('label', { for: vendorId }, 'Vendor'));
  const vendorInput = el('input', {
    id: vendorId,
    type: 'text',
    list: vendorListId,
    value: options.defaultVendor ?? 'digikey',
    placeholder: 'digikey, mouser, jlcpcb…',
    required: 'required',
  }) as HTMLInputElement;
  const vendorList = el('datalist', { id: vendorListId });
  for (const vendor of ['digikey', 'mouser', 'lcsc', 'jlcpcb']) {
    vendorList.appendChild(el('option', { value: vendor }));
  }
  vendorField.append(vendorInput, vendorList);
  form.appendChild(vendorField);

  const revId = 'bom-order-revision';
  const revField = el('div', { class: 'field' });
  revField.appendChild(el('label', { for: revId }, 'BOM revision'));
  const revSelect = el('select', { id: revId }) as HTMLSelectElement;
  for (const version of versions) {
    const opt = el('option', { value: version.revision }, version.revision) as HTMLOptionElement;
    if (version.revision === (defaultRevision ?? versions[0]?.revision)) opt.selected = true;
    revSelect.appendChild(opt);
  }
  if (!versions.length) {
    revSelect.appendChild(el('option', { value: '' }, 'No revisions yet'));
  }
  revField.appendChild(revSelect);
  form.appendChild(revField);

  const kindId = 'bom-order-kind';
  const kindField = el('div', { class: 'field' });
  kindField.appendChild(el('label', { for: kindId }, 'Kind'));
  const kindSelect = el('select', { id: kindId }) as HTMLSelectElement;
  for (const [value, label] of [
    ['parts', 'Parts'],
    ['pcb-fab', 'PCB fab'],
  ]) {
    kindSelect.appendChild(el('option', { value }, label));
  }
  kindField.appendChild(kindSelect);
  form.appendChild(kindField);

  const orderId = 'bom-order-id';
  const orderIdField = el('div', { class: 'field' });
  orderIdField.appendChild(el('label', { for: orderId }, 'Order id (optional)'));
  const orderIdInput = el('input', {
    id: orderId,
    type: 'text',
    placeholder: 'YYYY-MM-DD-vendor',
  }) as HTMLInputElement;
  orderIdField.appendChild(orderIdInput);
  form.appendChild(orderIdField);

  const noteId = 'bom-order-note';
  const noteField = el('div', { class: 'field' });
  noteField.appendChild(el('label', { for: noteId }, 'Note (optional)'));
  const noteInput = el('input', { id: noteId, type: 'text' }) as HTMLInputElement;
  noteField.appendChild(noteInput);
  form.appendChild(noteField);

  const errorEl = el('p', { class: 'form-error', role: 'alert', hidden: true });
  form.appendChild(errorEl);
  const submitBtn = el(
    'button',
    { type: 'submit', class: 'btn primary', 'data-testid': 'bom-order-submit' },
    'Attach order',
  ) as HTMLButtonElement;
  const cancelBtn = el('button', { type: 'button', class: 'btn' }, 'Cancel') as HTMLButtonElement;
  form.appendChild(el('div', { class: 'ws-modal-actions' }, cancelBtn, submitBtn));

  const showError = (message: string): void => {
    errorEl.textContent = message;
    errorEl.hidden = !message;
  };

  cancelBtn.addEventListener('click', () => close());
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  let submitting = false;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submitting) return;
    const files = Array.from(fileInput.files ?? []);
    if (!files.length) {
      showError('Choose at least one order file to upload.');
      fileInput.focus();
      return;
    }
    const vendor = vendorInput.value.trim().toLowerCase();
    if (!vendor) {
      showError('Enter a vendor.');
      vendorInput.focus();
      return;
    }
    const bomRevision = revSelect.value.trim();
    if (!bomRevision) {
      showError('Choose a BOM revision.');
      revSelect.focus();
      return;
    }
    showError('');
    submitting = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Attaching…';
    void (async () => {
      try {
        const payload: WorkspaceUploadFile[] = await Promise.all(
          files.map(async (file) => ({ name: file.name, dataUrl: await fileToDataUrl(file) })),
        );
        const result = await ctx.api.attachOrder(projectId, {
          files: payload,
          vendor,
          bomRevision,
          ...(variant ? { variant } : {}),
          kind: kindSelect.value === 'pcb-fab' ? 'pcb-fab' : 'parts',
          ...(orderIdInput.value.trim() ? { orderId: orderIdInput.value.trim() } : {}),
          ...(noteInput.value.trim() ? { note: noteInput.value.trim() } : {}),
        });
        await onDone(result, { bomRevision, vendor });
        close();
      } catch (error) {
        submitting = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Attach order';
        showError(error instanceof Error ? error.message : String(error));
      }
    })();
  });

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);

  function close(): void {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (closeActiveModal === close) closeActiveModal = null;
  }

  body.appendChild(form);
  modal.append(headEl, body);
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);
  closeActiveModal = close;
  vendorInput.focus();
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  dismissThumbPreview();
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      simpleHead(),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  const variant = ctx.variantId ?? null;
  root.replaceChildren(simpleHead(variant), loadingBlock('Loading BOM data…'));

  let overview: WorkspaceOverview;
  let view: BomWorkspaceView;
  try {
    [overview, view] = await Promise.all([
      ctx.api.overview(projectId, variant),
      ctx.api.bom(projectId, null, variant),
    ]);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      simpleHead(variant),
      errorBlock(`Could not load BOM data: ${message}`, {
        title: 'BOM unavailable',
        retry: () => void load(root, ctx),
      }),
    );
    return;
  }
  if (!alive || token !== mountSeq) return;

  const state: BomPageState = {
    overview,
    view,
    busyRevision: null,
    busyAction: null,
    activeTab: 'bom',
    itemsView: readItemsViewPreference(),
  };
  let tabsController: TabsController | null = null;

  const render = (): void => {
    if (!alive || token !== mountSeq) return;
    renderBom(
      root,
      ctx,
      projectId,
      state,
      {
        onSelectRevision: (revision) => {
          if (state.busyRevision || state.busyAction || revision === state.view.selected?.revision) return;
          state.busyRevision = revision;
          render();
          void ctx.api
            .bom(projectId, revision, variant)
            .then((next) => {
              if (!alive || token !== mountSeq) return;
              state.view = next;
              state.busyRevision = null;
              render();
              const focused = root.querySelector<HTMLButtonElement>(`[data-revision="${revision}"]`);
              focused?.focus({ preventScroll: true });
            })
            .catch((error: unknown) => {
              if (!alive || token !== mountSeq) return;
              state.busyRevision = null;
              render();
              const message = error instanceof Error ? error.message : String(error);
              ctx.toast(`Could not load revision ${revision}: ${message}`, 'bad');
            });
        },
        onNewRevision: () => {
          if (state.busyAction || state.busyRevision) return;
          openNewRevisionDialog({
            ctx,
            projectId,
            variant: state.view.variant ?? variant,
            versions: state.view.versions,
            defaultRevision: state.view.selected?.revision ?? state.view.currentRevision,
            busy: state.busyAction === 'new-revision',
            onDone: async (result) => {
              if (!alive || token !== mountSeq) return;
              const [nextOverview, nextView] = await Promise.all([
                ctx.api.overview(projectId, variant),
                ctx.api.bom(projectId, result.revision, variant),
              ]);
              if (!alive || token !== mountSeq) return;
              state.overview = nextOverview;
              state.view = nextView;
              state.activeTab = 'bom';
              render();
              ctx.toast(
                `Created BOM revision ${result.revision} (${result.variant})${
                  result.from ? ` from ${result.from}` : ''
                }`,
                'ok',
              );
              void ctx.refreshShell();
            },
          });
        },
        onExport: (vendor) => {
          if (state.busyAction || state.busyRevision) return;
          state.busyAction = vendor === 'digikey' ? 'export-digikey' : 'export-jlcpcb';
          render();
          void ctx.api
            .exportBom(projectId, {
              vendor,
              variant: variant ?? state.view.variant,
              revision: state.view.selected?.revision ?? state.view.currentRevision ?? null,
            })
            .then(async (result) => {
              if (!alive || token !== mountSeq) return;
              state.busyAction = null;
              try {
                const [nextOverview, nextView] = await Promise.all([
                  ctx.api.overview(projectId, variant),
                  ctx.api.bom(projectId, state.view.selected?.revision ?? null, variant),
                ]);
                if (!alive || token !== mountSeq) return;
                state.overview = nextOverview;
                state.view = nextView;
              } catch {
                // keep old data; export already succeeded
              }
              render();
              ctx.toast(`Exported ${result.artifact.split('/').pop() ?? result.artifact}`, 'ok');
            })
            .catch((error: unknown) => {
              if (!alive || token !== mountSeq) return;
              state.busyAction = null;
              render();
              ctx.toast(`Could not export BOM: ${error instanceof Error ? error.message : String(error)}`, 'bad');
            });
        },
        onImport: () => {
          if (state.busyAction || state.busyRevision) return;
          const input = el('input', {
            type: 'file',
            accept: '.csv,.tsv,.json',
            hidden: true,
          }) as HTMLInputElement;
          document.body.appendChild(input);
          const cleanup = (): void => input.remove();
          input.addEventListener('change', () => {
            const file = input.files?.[0];
            cleanup();
            if (!file) return;
            state.busyAction = 'import';
            render();
            void (async () => {
              try {
                const dataUrl = await fileToDataUrl(file);
                const result = await ctx.api.importBom(projectId, {
                  fileName: file.name,
                  dataUrl,
                  reason: `Imported ${file.name}`,
                  ...(variant ? { variant } : {}),
                });
                if (!alive || token !== mountSeq) return;
                state.busyAction = null;
                state.activeTab = 'bom';
                const [nextOverview, nextView] = await Promise.all([
                  ctx.api.overview(projectId, variant),
                  ctx.api.bom(projectId, null, variant),
                ]);
                if (!alive || token !== mountSeq) return;
                state.overview = nextOverview;
                state.view = nextView;
                render();
                const warningCount = result.warnings.length;
                ctx.toast(
                  `Imported ${file.name}${result.revision ? ` as ${result.revision}` : ''}${
                    warningCount ? ` (${warningCount} warning${warningCount === 1 ? '' : 's'})` : ''
                  }`,
                  warningCount ? 'warn' : 'ok',
                );
                void ctx.refreshShell();
              } catch (error) {
                if (!alive || token !== mountSeq) return;
                state.busyAction = null;
                render();
                ctx.toast(`Could not import BOM: ${error instanceof Error ? error.message : String(error)}`, 'bad');
              }
            })();
          });
          input.addEventListener('cancel', cleanup);
          input.click();
        },
        onUploadOrder: () => {
          if (state.busyAction || state.busyRevision) return;
          openOrderDialog({
            ctx,
            projectId,
            variant: state.view.variant ?? variant,
            versions: state.view.versions,
            defaultRevision: state.view.selected?.revision ?? state.view.currentRevision,
            onDone: async (result, submitted) => {
              if (!alive || token !== mountSeq) return;
              state.activeTab = 'exports';
              try {
                const [nextOverview, nextView] = await Promise.all([
                  ctx.api.overview(projectId, variant),
                  ctx.api.bom(projectId, submitted.bomRevision, variant),
                ]);
                if (!alive || token !== mountSeq) return;
                state.overview = nextOverview;
                state.view = nextView;
              } catch {
                // order already attached; keep old data
              }
              render();
              ctx.toast(
                `Attached order ${result.orderId} (mapping ${result.mappingStatus}${
                  result.warnings.length ? `, ${result.warnings.length} warning(s)` : ''
                })`,
                result.warnings.length ? 'warn' : 'ok',
              );
              void ctx.refreshShell();
            },
          });
        },
        onShowExports: () => {
          state.activeTab = 'exports';
          tabsController?.select('exports');
        },
        onItemsViewChange: (mode) => {
          if (state.itemsView === mode) return;
          state.itemsView = mode;
          saveItemsViewPreference(mode);
          render();
          root
            .querySelector<HTMLButtonElement>(
              `[data-testid="${mode === 'compact' ? 'bom-view-compact' : 'bom-view-expanded'}"]`,
            )
            ?.focus({ preventScroll: true });
        },
      },
      (controller) => {
        tabsController = controller;
      },
    );
  };
  render();
}

export const page: WorkspacePageModule = {
  mount(root, ctx) {
    return load(root, ctx);
  },
  unmount() {
    alive = false;
    mountSeq += 1;
    dismissThumbPreview();
    closeActiveModal?.();
    closeActiveModal = null;
  },
};
