// BOM & orders: Spec-style revisions sidebar + main column (selected revision, diff,
// items table), separate Exports & orders tab, and direct header actions for
// export / import / order upload plus quick access to previous exports.

import '../bom.css';
import type {
  ArtifactEntry,
  BomDiffEntry,
  BomImportUploadResult,
  BomItem,
  BomVersionSummary,
  BomWorkspaceView,
  BomRevisionCreateResult,
  OrderAttachUploadResult,
  WorkspaceOverview,
  WorkspaceUploadFile,
} from '../../shared/workspace-types';
import { PAGE_LABELS, supplierUrls } from '../../shared/urls';
import { groupBomItems, type BomItemGroup, type BomViewMode } from '../bom-group';
import {
  readBomItemsViewPreference,
  resolveBomArtifactHref,
  saveBomItemsViewPreference,
  type BomPageState,
} from './bom-model';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  copyWithToast,
  createTabs,
  el,
  errorBlock,
  fileTypeLabel,
  formatTimestamp,
  icon,
  loadPageOverview,
  loadingBlock,
  metaCell,
  openModal,
  pageHead,
  safeHttpUrl,
  setFieldError,
  type TabDef,
  type TabsController,
} from '../ui';

let alive = false;
let mountSeq = 0;
let closeActiveModal: (() => void) | null = null;

const itemsViewStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

type BomHandlers = {
  onSelectRevision: (revision: string) => void;
  onNewRevision: () => void;
  onExport: (vendor: 'digikey' | 'jlcpcb') => void;
  onImport: () => void;
  onAttachOrder: () => void;
  onShowExports: () => void;
  onItemsViewChange: (mode: BomViewMode) => void;
};

function artifactHref(
  ctx: WorkspacePageContext,
  projectId: string,
  artifacts: ArtifactEntry[],
  value: string,
): string | null {
  return resolveBomArtifactHref({
    artifacts,
    value,
    contentUrl: (path) => ctx.api.contentUrl(projectId, path),
  });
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

const bomHead = (variant?: string | null, actions?: Node[]): HTMLElement =>
  pageHead({
    eyebrow: 'PROJECT',
    title: PAGE_LABELS.bom,
    lead: `${variant ? `BOM revisions of variant ${variant}` : 'BOM revisions'}. Compare changes, export files for suppliers and attach orders.`,
    ...(actions ? { actions } : {}),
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

const JLC_SPEC_LABEL = 'JLCPCB board spec (no parts)';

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
  if (/^C\d+$/.test(mpn)) {
    // An LCSC / JLCPCB part number means nothing to the other suppliers.
    links.push({ label: 'LCSC', href: supplierUrls.lcsc(mpn), title: `Search ${mpn} on LCSC` });
  } else if (mpn) {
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
  const children: Array<Node | HTMLElement> = [el('span', { class: 'fi', 'aria-hidden': 'true' }, args.badge)];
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
  cardHead.append(el('h2', {}, title), count === null ? el('span') : el('span', { class: 'mut small' }, String(count)));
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

/** UTC stamp that `hwb bom export` puts in the file name. */
const exportStamp = (raw: string): RegExpExecArray | null => /(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z/.exec(raw);

/** Export and order paths with their file name, newest first. */
function newestFiles(values: string[]): Array<{ raw: string; label: string }> {
  const age = (raw: string): string => exportStamp(raw)?.[0] ?? raw;
  return [...values]
    .sort((a, b) => age(b).localeCompare(age(a)))
    .map((raw) => ({ raw, label: raw.split('/').pop() || raw }));
}

function exportSub(raw: string): string {
  const vendor = /digikey/i.test(raw) ? 'DigiKey parts list' : /jlc/i.test(raw) ? JLC_SPEC_LABEL : 'Export';
  const revision = /(20\d{2}-\d{2}-\d{2}-[a-z0-9]+)/i.exec(raw)?.[1];
  const [stamp, y, mo, d, h, mi, sec] = exportStamp(raw) ?? [];
  return [vendor, revision && `rev ${revision}`, stamp && formatTimestamp(`${y}-${mo}-${d}T${h}:${mi}:${sec}Z`)]
    .filter(Boolean)
    .join(' · ');
}

const FIELD_LABELS: Record<string, string> = {
  mpn: 'MPN',
  description: 'Description',
  qty: 'Qty',
  footprint: 'Footprint',
  grade: 'Grade',
  note: 'Note',
  kind: 'Type',
  needed_qty: 'Needed qty',
  order_qty: 'Order qty',
  pack_size: 'Pack size',
  used_by: 'Used by',
  for_ref: 'For',
  included_on: 'Included on',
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
  const variant = state.view.variant ?? ctx.variantId ?? null;
  const noRevision = busy || !selectedRevision ? { disabled: true } : {};

  const newRevisionBtn = el(
    'button',
    { type: 'button', class: 'btn primary', 'data-testid': 'bom-new-revision', disabled: Boolean(busy) },
    'New revision',
  );
  newRevisionBtn.addEventListener('click', () => handlers.onNewRevision());

  const importBtn = el(
    'button',
    { type: 'button', class: 'btn', 'data-testid': 'bom-import-btn', disabled: Boolean(busy) },
    'Import supplier BOM…',
  );
  importBtn.addEventListener('click', () => handlers.onImport());

  const orderBtn = el(
    'button',
    { type: 'button', class: 'btn', 'data-testid': 'bom-attach-order-btn', ...noRevision },
    'Attach order…',
  );
  orderBtn.addEventListener('click', () => handlers.onAttachOrder());

  const exportItem = (vendor: 'digikey' | 'jlcpcb', label: string, sub: string): HTMLButtonElement => {
    const button = el(
      'button',
      { type: 'button', class: 'bom-menu-item', 'data-testid': `bom-export-${vendor}`, ...noRevision },
      el('span', {}, label),
      el('span', { class: 'sub' }, sub),
    );
    button.addEventListener('click', () => handlers.onExport(vendor));
    return button;
  };
  const previous = newestFiles(state.view.exports)
    .slice(0, 5)
    .map(({ raw, label }) =>
      el(
        'a',
        {
          class: 'bom-menu-item',
          href: artifactHref(ctx, projectId, artifacts, raw) ?? ctx.api.contentUrl(projectId, raw),
          target: '_blank',
          rel: 'noopener',
        },
        el('span', {}, label),
        el('span', { class: 'sub' }, exportSub(raw)),
      ),
    );
  const allExportsBtn = el(
    'button',
    { type: 'button', class: 'bom-menu-item', 'data-testid': 'bom-view-exports' },
    'All exports & orders →',
  );
  allExportsBtn.addEventListener('click', () => handlers.onShowExports());
  const panel = el(
    'div',
    { class: 'bom-menu-panel' },
    exportItem('digikey', 'Export DigiKey CSV', `Parts of revision ${selectedRevision ?? '—'}`),
    exportItem(
      'jlcpcb',
      `Export ${JLC_SPEC_LABEL}`,
      'Bare board only: layers, thickness, finish. Not an assembly BOM.',
    ),
    el('div', { class: 'bom-menu-sep' }),
    el('div', { class: 'bom-menu-label' }, `Previous exports (${state.view.exports.length})`),
    previous.length ? previous : el('p', { class: 'bom-menu-empty small mut' }, 'No exports yet.'),
    el('div', { class: 'bom-menu-sep' }),
    allExportsBtn,
  );
  const summary = el(
    'summary',
    { class: 'btn', 'data-testid': 'bom-exports-menu' },
    busy ? 'Exporting…' : `Exports (${state.view.exports.length}) ▾`,
  );
  const menu = el('details', { class: 'bom-menu' }, summary, panel);
  // Close after a choice, on Escape and on a press outside.
  panel.addEventListener('click', (event) => {
    if ((event.target as Element).closest('a, button')) menu.open = false;
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !menu.open) return;
    menu.open = false;
    summary.focus();
  });
  const onPress = (event: Event): void => {
    if (!menu.contains(event.target as Node)) menu.open = false;
  };
  menu.addEventListener('toggle', () => {
    if (menu.open) {
      document.addEventListener('pointerdown', onPress);
      // On a narrow page the button wraps to the left: open the panel to the right instead.
      panel.classList.toggle('from-left', summary.getBoundingClientRect().right < panel.offsetWidth);
    } else {
      document.removeEventListener('pointerdown', onPress);
    }
  });

  return bomHead(variant, [newRevisionBtn, importBtn, orderBtn, menu]);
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
    card.appendChild(el('div', { class: 'card-b' }, el('p', { class: 'small mut' }, 'No BOM revision selected.')));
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
    body.appendChild(el('p', { class: 'small mut' }, 'This is the first revision, so there is nothing to compare.'));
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
};

const itemNote = (item: BomItem): string =>
  [item.grade, item.note].filter((v): v is string => typeof v === 'string' && !!v.trim()).join(' · ');

function itemTableRow(ctx: WorkspacePageContext, rowData: ItemRowData, withNotes: boolean): HTMLElement {
  const { item, refs, qty } = rowData;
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

  row.appendChild(el('td', { class: 'bom-refs mono' }, refs.join(', ') || '—'));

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
  // Break long footprint names after ":" and "_", not inside a number.
  const footprint = (item.footprint || '—').split(/(?<=[:_])/).flatMap((part) => [part, el('wbr')]);
  row.appendChild(el('td', { class: 'bom-footprint' }, footprint));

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

  if (withNotes) row.appendChild(el('td', { class: 'mut bom-note' }, itemNote(item) || '—'));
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
      el('h2', {}, 'No parts in this revision'),
      el('p', { class: 'small mut' }, 'Open the YAML file to add parts, or let your agent fill it.'),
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
      ? `${groups.length} part${groups.length === 1 ? '' : 's'} · ${items.length} line${items.length === 1 ? '' : 's'}`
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
    makeViewBtn('compact', 'Grouped', 'bom-view-compact'),
    makeViewBtn('expanded', 'One per line', 'bom-view-expanded'),
  );
  const headRight = el('div', { class: 'row wrap' });
  headRight.append(el('span', { class: 'mut small', 'data-testid': 'bom-items-count' }, countLabel), viewToggle);
  tableHead.append(el('h2', {}, 'Items'), headRight);
  tableCard.appendChild(tableHead);
  const wrap = el('div', { class: 'table-wrap' });
  const withNotes = items.some((item) => itemNote(item));
  const table = el('table', { class: 'data bom-table', 'aria-label': 'BOM items' });
  const columns: Array<[label: string, cls: string, width: number | null]> = [
    ['', 'bom-thumb-col', 48],
    ['Refs', '', 112],
    ['MPN', '', 158],
    ['Description', '', null],
    ['Qty', 'num', 44],
    ['Footprint', '', 128],
    ['Links', '', 112],
  ];
  if (withNotes) columns.push(['Grade / note', '', 150]);
  const colgroup = el('colgroup');
  const headerRow = el('tr');
  for (const [label, cls, width] of columns) {
    colgroup.appendChild(el('col', width === null ? {} : { style: { width: `${width}px` } }));
    headerRow.appendChild(el('th', { class: cls }, label || el('span', { class: 'sr-only' }, 'Part image')));
  }
  table.append(colgroup, el('thead', {}, headerRow));
  const tbody = el('tbody');
  const rows: ItemRowData[] =
    viewMode === 'compact' ? groups : items.map((item) => ({ item, refs: item.ref ? [item.ref] : [], qty: item.qty }));
  for (const row of rows) tbody.appendChild(itemTableRow(ctx, row, withNotes));
  table.appendChild(tbody);
  wrap.appendChild(table);
  tableCard.appendChild(wrap);
  return tableCard;
}

const newestFirst = (versions: BomVersionSummary[]): BomVersionSummary[] =>
  [...versions].sort((a, b) => b.revision.localeCompare(a.revision));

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
  for (const version of newestFirst(view.versions)) {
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
  const exportRows = newestFiles(view.exports).map(({ raw, label }) => {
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
      'No exports yet. Use Exports at the top of the page to create one.',
      'bom-exports',
    ),
  );

  const orderRows = newestFiles(view.orders).map(({ raw, label }) => {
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
      'No orders attached yet. Use Attach order… at the top of the page to add a PDF, CSV or invoice.',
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
      el('h2', {}, view.variant ? `No BOM revisions for ${view.variant}` : 'No BOM revisions yet'),
      el(
        'p',
        { class: 'small mut' },
        view.variant
          ? 'Create the first revision, or import a supplier BOM. Each variant keeps its own revisions.'
          : 'Import a supplier BOM, or let your agent create the first revision.',
      ),
      el(
        'div',
        { class: 'actions' },
        emptyNewBtn,
        emptyImportBtn,
        el('a', { class: 'btn sm', href: ctx.hrefFor('artifacts') }, PAGE_LABELS.artifacts),
        el('a', { class: 'btn sm', href: ctx.hrefFor('spec') }, PAGE_LABELS.spec),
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

const field = (label: string, control: HTMLElement, hint?: string): HTMLElement =>
  el(
    'div',
    { class: 'field' },
    el('label', { for: control.id }, label),
    control,
    hint && el('p', { class: 'meta-line' }, hint),
  );

const revisionOptions = (versions: BomVersionSummary[], selected: string | null): HTMLElement[] =>
  newestFirst(versions).map(({ revision }) =>
    el('option', { value: revision, selected: revision === selected }, revision),
  );

/** Modal form: `check` returns the first invalid control and its message; an error from `submit` stays in the form. */
function openFormDialog(options: {
  title: string;
  content: Node[];
  submitLabel: string;
  busyLabel: string;
  testId: string;
  check: () => [control: HTMLElement, message: string] | null;
  submit: () => Promise<void>;
}): void {
  closeActiveModal?.();
  const openerId = (document.activeElement as HTMLElement | null)?.dataset.testid;
  const errorEl = el('p', { class: 'form-error', role: 'alert', hidden: true });
  const cancelBtn = el('button', { type: 'button', class: 'btn' }, 'Cancel');
  const submitBtn = el(
    'button',
    { type: 'submit', class: 'btn primary', 'data-testid': options.testId },
    options.submitLabel,
  );
  const form = el(
    'form',
    { class: 'stack', novalidate: true },
    options.content,
    errorEl,
    el('div', { class: 'ws-modal-actions' }, cancelBtn, submitBtn),
  );
  let invalid: HTMLElement | null = null;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submitBtn.disabled) return;
    if (invalid) setFieldError(invalid, '');
    errorEl.hidden = true;
    const problem = options.check();
    invalid = problem?.[0] ?? null;
    if (problem) {
      setFieldError(...problem);
      problem[0].focus();
      return;
    }
    submitBtn.disabled = true;
    submitBtn.textContent = options.busyLabel;
    options
      .submit()
      .then(() => close())
      .catch((error: unknown) => {
        submitBtn.disabled = false;
        submitBtn.textContent = options.submitLabel;
        errorEl.textContent = error instanceof Error ? error.message : String(error);
        errorEl.hidden = false;
      });
  });
  const { close } = openModal({
    title: options.title,
    body: form,
    onClose: () => {
      closeActiveModal = null;
      // The page is drawn again after a submit: return focus to the new copy of the button.
      if (openerId && !document.activeElement?.closest('[data-testid]')) {
        document.querySelector<HTMLElement>(`[data-testid="${openerId}"]`)?.focus();
      }
    },
  });
  closeActiveModal = close;
  cancelBtn.addEventListener('click', close);
}

type DialogOptions<Result, Extra extends unknown[] = []> = {
  ctx: WorkspacePageContext;
  projectId: string;
  variant: string | null;
  versions: BomVersionSummary[];
  defaultRevision: string | null;
  onDone: (result: Result, ...extra: Extra) => Promise<void>;
};

const forVariant = (title: string, variant: string | null): string => (variant ? `${title} for ${variant}` : title);

function openNewRevisionDialog(options: DialogOptions<BomRevisionCreateResult>): void {
  const { ctx, projectId, variant, versions, defaultRevision, onDone } = options;
  const reason = el('input', {
    id: 'bom-new-reason',
    type: 'text',
    placeholder: 'swap op-amp for lower noise',
    required: true,
    'data-testid': 'bom-new-revision-reason',
  });
  const from = el(
    'select',
    { id: 'bom-new-from' },
    revisionOptions(versions, defaultRevision),
    el('option', { value: '' }, 'Start empty'),
  );
  const revision = el('input', { id: 'bom-new-id', type: 'text', placeholder: 'YYYY-MM-DD-a' });
  openFormDialog({
    title: forVariant('New BOM revision', variant),
    content: [
      field('Reason', reason),
      field('Copy items from', from, 'The revision you copy from does not change.'),
      field('Revision id (optional)', revision),
    ],
    submitLabel: 'Create revision',
    busyLabel: 'Creating…',
    testId: 'bom-new-revision-submit',
    check: () => (reason.value.trim() ? null : [reason, 'Enter a reason for this revision.']),
    submit: async () =>
      onDone(
        await ctx.api.newBomRevision(projectId, {
          reason: reason.value.trim(),
          ...(variant ? { variant } : {}),
          ...(from.value ? { from: from.value } : {}),
          ...(revision.value.trim() ? { revision: revision.value.trim() } : {}),
        }),
      ),
  });
}

function openImportDialog(options: DialogOptions<BomImportUploadResult, [fileName: string]>): void {
  const { ctx, projectId, variant, defaultRevision, onDone } = options;
  const input = el('input', { id: 'bom-import-file', type: 'file', accept: '.csv,.json' });
  openFormDialog({
    title: forVariant('Import supplier BOM', variant),
    content: [
      el(
        'p',
        { class: 'small' },
        `The file becomes a new BOM revision, and that revision becomes the current one. It contains only the parts in the file. ${
          defaultRevision ? `Nothing is merged from ${defaultRevision}, which stays in the list of revisions.` : ''
        }`,
      ),
      field(
        'File (CSV or JSON)',
        input,
        'Needs a reference column (ref, designator) and a part number column (MPN). Rows without both are left out. Quantity, description and package are read when present.',
      ),
    ],
    submitLabel: 'Import as new revision',
    busyLabel: 'Importing…',
    testId: 'bom-import-submit',
    check: () => (input.files?.length ? null : [input, 'Choose a file to import.']),
    submit: async () => {
      const file = input.files![0]!;
      const result = await ctx.api.importBom(projectId, {
        fileName: file.name,
        dataUrl: await fileToDataUrl(file),
        reason: `Imported ${file.name}`,
        ...(variant ? { variant } : {}),
      });
      await onDone(result, file.name);
    },
  });
}

function openOrderDialog(options: DialogOptions<OrderAttachUploadResult, [bomRevision: string]>): void {
  const { ctx, projectId, variant, versions, defaultRevision, onDone } = options;
  const files = el('input', {
    id: 'bom-order-files',
    type: 'file',
    multiple: true,
    accept: '.pdf,.csv,.tsv,.json,.png,.jpg,.jpeg,.webp',
  });
  const vendor = el('input', {
    id: 'bom-order-vendor',
    type: 'text',
    list: 'bom-order-vendor-list',
    value: 'digikey',
    placeholder: 'digikey, mouser, jlcpcb…',
    required: true,
  });
  const vendorList = el(
    'datalist',
    { id: 'bom-order-vendor-list' },
    ['digikey', 'mouser', 'lcsc', 'jlcpcb'].map((value) => el('option', { value })),
  );
  const revision = el('select', { id: 'bom-order-revision' }, revisionOptions(versions, defaultRevision));
  const kind = el(
    'select',
    { id: 'bom-order-kind' },
    el('option', { value: 'parts' }, 'Parts'),
    el('option', { value: 'pcb-fab' }, 'PCB fab'),
  );
  const orderId = el('input', { id: 'bom-order-id', type: 'text', placeholder: 'YYYY-MM-DD-vendor' });
  const note = el('input', { id: 'bom-order-note', type: 'text' });
  openFormDialog({
    title: forVariant('Attach order', variant),
    content: [
      field('Order files (PDF, CSV, image)', files, 'The files are copied to the orders/ folder of the project.'),
      field('Vendor', vendor),
      vendorList,
      field('BOM revision', revision),
      field('Kind', kind),
      field('Order id (optional)', orderId),
      field('Note (optional)', note),
    ],
    submitLabel: 'Attach order',
    busyLabel: 'Attaching…',
    testId: 'bom-order-submit',
    check: () => {
      if (!files.files?.length) return [files, 'Choose at least one order file.'];
      return vendor.value.trim() ? null : [vendor, 'Enter a vendor.'];
    },
    submit: async () => {
      const payload: WorkspaceUploadFile[] = await Promise.all(
        Array.from(files.files ?? [], async (file) => ({ name: file.name, dataUrl: await fileToDataUrl(file) })),
      );
      const result = await ctx.api.attachOrder(projectId, {
        files: payload,
        vendor: vendor.value.trim().toLowerCase(),
        bomRevision: revision.value,
        ...(variant ? { variant } : {}),
        kind: kind.value === 'pcb-fab' ? 'pcb-fab' : 'parts',
        ...(orderId.value.trim() ? { orderId: orderId.value.trim() } : {}),
        ...(note.value.trim() ? { note: note.value.trim() } : {}),
      });
      await onDone(result, revision.value);
    },
  });
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  dismissThumbPreview();
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      bomHead(),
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
  const overviewFor = (fresh = false) => loadPageOverview(ctx, projectId, variant, fresh);
  root.replaceChildren(bomHead(variant), loadingBlock('Loading BOM data…'));

  let overview: WorkspaceOverview;
  let view: BomWorkspaceView;
  try {
    [overview, view] = await Promise.all([overviewFor(), ctx.api.bom(projectId, null, variant)]);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      bomHead(variant),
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
    itemsView: readBomItemsViewPreference(itemsViewStorage()),
  };
  let tabsController: TabsController | null = null;

  /** Read the page data again after a write. The write already succeeded, so a failed read keeps the old data. */
  const refresh = async (revision: string | null): Promise<void> => {
    try {
      const [nextOverview, nextView] = await Promise.all([
        overviewFor(true),
        ctx.api.bom(projectId, revision, variant),
      ]);
      state.overview = nextOverview;
      state.view = nextView;
    } catch {
      ctx.toast('Saved, but the page could not be refreshed. Reload it to see the change.', 'warn');
    }
    render();
  };
  const dialogOptions = () => ({
    ctx,
    projectId,
    variant: state.view.variant ?? variant,
    versions: state.view.versions,
    defaultRevision: state.view.selected?.revision ?? state.view.currentRevision,
  });
  // Choosing an export closes the menu and draws the page again.
  const focusExports = (): void => {
    if (document.activeElement === document.body) {
      root.querySelector<HTMLElement>('[data-testid="bom-exports-menu"]')?.focus();
    }
  };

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
            ...dialogOptions(),
            onDone: async (result) => {
              state.activeTab = 'bom';
              await refresh(result.revision);
              ctx.toast(`Created BOM revision ${result.revision}${result.from ? ` from ${result.from}` : ''}`, 'ok');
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
              state.busyAction = null;
              await refresh(state.view.selected?.revision ?? null);
              focusExports();
              ctx.toast(`Exported ${result.artifact.split('/').pop() ?? result.artifact}`, 'ok');
            })
            .catch((error: unknown) => {
              if (!alive || token !== mountSeq) return;
              state.busyAction = null;
              render();
              focusExports();
              ctx.toast(`Could not export BOM: ${error instanceof Error ? error.message : String(error)}`, 'bad');
            });
        },
        onImport: () => {
          if (state.busyAction || state.busyRevision) return;
          openImportDialog({
            ...dialogOptions(),
            onDone: async (result, fileName) => {
              state.activeTab = 'bom';
              await refresh(null);
              const warnings = result.warnings.length;
              ctx.toast(
                `Imported ${fileName}${result.revision ? ` as ${result.revision}` : ''}${
                  warnings ? ` (${warnings} warning${warnings === 1 ? '' : 's'})` : ''
                }`,
                warnings ? 'warn' : 'ok',
              );
              void ctx.refreshShell();
            },
          });
        },
        onAttachOrder: () => {
          if (state.busyAction || state.busyRevision) return;
          openOrderDialog({
            ...dialogOptions(),
            onDone: async (result, bomRevision) => {
              state.activeTab = 'exports';
              await refresh(bomRevision);
              const matched = result.mappingStatus === 'matched';
              ctx.toast(
                `Attached order ${result.orderId}. ${
                  matched ? 'Its lines match the BOM.' : 'Check its lines against the BOM.'
                }`,
                matched && !result.warnings.length ? 'ok' : 'warn',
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
          saveBomItemsViewPreference(mode, itemsViewStorage());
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
