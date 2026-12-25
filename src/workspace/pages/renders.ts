// Renders: product-visualization gallery. Shows hashed manifest exports (synced, unverified,
// missing, hash-mismatch) plus unsynced working drafts under visualization.output_dir, with a
// keyboard-navigable lightbox. Pure read-only page over the overview read model.

import '../renders.css';
import type { RenderEntry, RenderGalleryView, WorkspaceOverview } from '../../shared/workspace-types';
import { PAGE_LABELS } from '../../shared/urls';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  copyWithToast,
  el,
  errorBlock,
  formatBytes,
  formatTimestamp,
  loadPageOverview,
  loadingBlock,
  openModal,
  pageHead,
  quoteCliArg,
} from '../ui';
import {
  defaultRenderScope,
  filterRenderEntries,
  humanizeRenderKind,
  renderEntryCounts,
  renderKindOptions,
  type RenderSourceFilter,
  type RenderVariantScope,
} from '../render-model';

let alive = false;
let mountSeq = 0;
let closeLightbox: (() => void) | null = null;

const rendersHead = (actions: HTMLElement[] = []): HTMLElement =>
  pageHead({
    eyebrow: 'PROJECT',
    title: PAGE_LABELS.renders,
    lead: 'Product renders recorded in visualization/manifest.yaml, and drafts that are not recorded yet.',
    actions,
  });

function statusLabel(entry: RenderEntry): { label: string; tone: string } {
  if (entry.status === 'synced') return { label: 'Synced', tone: 'ok' };
  if (entry.status === 'unverified') return { label: 'Unverified', tone: '' };
  if (entry.status === 'draft') return { label: 'Draft', tone: 'warn' };
  if (entry.status === 'hash-mismatch') return { label: 'File changed', tone: 'bad' };
  return { label: 'Missing file', tone: 'bad' };
}

export function buildSyncCommand(projectDir: string | null | undefined, variantId: string | null | undefined): string {
  const dir = projectDir?.trim() ? quoteCliArg(projectDir.trim()) : '<project-dir>';
  const lines = [`npm run hwb -- visualization sync --project ${dir}`];
  if (variantId?.trim()) lines.push(`  --variant ${variantId.trim()}`);
  lines.push('  --revision viz-YYYY-MM-DD');
  lines.push('  --file /absolute/path/hero.png:hero');
  return lines.join(' \\\n');
}

function renderMetaLine(entry: RenderEntry): string {
  const parts: string[] = [];
  if (entry.variant) parts.push(entry.variant);
  else parts.push('project-wide');
  if (entry.revision) parts.push(`rev ${entry.revision}`);
  if (entry.updatedAt) parts.push(`updated ${formatTimestamp(entry.updatedAt)}`);
  if (entry.bytes !== null) parts.push(formatBytes(entry.bytes));
  return parts.join(' · ');
}

function renderFallback(entry: RenderEntry, compact = false): HTMLElement {
  const wrap = el('div', { class: `render-fallback${compact ? ' compact' : ''}`, 'aria-hidden': 'true' });
  wrap.append(el('span', { class: 'render-fallback-icon' }, '▧'));
  if (!compact)
    wrap.append(el('span', {}, entry.status === 'missing' ? 'File missing on disk' : 'Preview unavailable'));
  return wrap;
}

function mediaNode(entry: RenderEntry, opts: { lightbox?: boolean } = {}): HTMLElement {
  if (!entry.url || entry.status === 'missing') return renderFallback(entry, opts.lightbox === true);
  if (entry.media === 'video') {
    const video = el('video', {
      class: 'render-media',
      src: entry.url,
      muted: !opts.lightbox,
      loop: !opts.lightbox,
      playsinline: true,
      controls: opts.lightbox === true,
      autoplay: opts.lightbox === true,
      preload: opts.lightbox ? 'auto' : 'metadata',
      'data-testid': opts.lightbox ? 'render-lightbox-media' : 'render-card-media',
    }) as HTMLVideoElement;
    video.muted = true;
    return video;
  }
  if (entry.media === 'image') {
    return el('img', {
      class: 'render-media',
      loading: opts.lightbox ? 'eager' : 'lazy', // before src, or the browser starts the full-size download
      src: entry.url,
      alt: `${humanizeRenderKind(entry.kind)} render${entry.variant ? ` — ${entry.variant}` : ''}`,
      decoding: 'async',
      'data-testid': opts.lightbox ? 'render-lightbox-media' : 'render-card-media',
    });
  }
  return renderFallback(entry, opts.lightbox === true);
}

function buildCard(entry: RenderEntry, ctx: WorkspacePageContext, onOpen: (entry: RenderEntry) => void): HTMLElement {
  const meta = statusLabel(entry);
  const card = el('article', {
    class: `render-card${entry.status === 'missing' || entry.status === 'hash-mismatch' ? ' render-card--warn' : ''}`,
    dataset: {
      renderPath: entry.path,
      renderKind: entry.kind,
      renderStatus: entry.status,
      renderVariant: entry.variant ?? '',
    },
  });
  const thumb = el('button', {
    type: 'button',
    class: 'render-thumb',
    'aria-label': `Open ${humanizeRenderKind(entry.kind)} render${entry.variant ? ` for ${entry.variant}` : ''}`,
    'data-testid': 'render-open',
  }) as HTMLButtonElement;
  const mediaWrap = el('span', { class: 'render-thumb-media' });
  mediaWrap.appendChild(mediaNode(entry));
  thumb.appendChild(mediaWrap);
  const badges = el('span', { class: 'render-badges' });
  badges.appendChild(
    el('span', { class: `status-chip ${meta.tone}`.trim(), 'data-testid': 'render-status' }, meta.label),
  );
  if (entry.variant) badges.appendChild(el('span', { class: 'render-tag' }, entry.variant));
  thumb.appendChild(badges);
  if (entry.media === 'video' && entry.url) {
    thumb.appendChild(el('span', { class: 'render-play', 'aria-hidden': 'true' }, '▶'));
  }
  thumb.addEventListener('click', () => onOpen(entry));
  card.appendChild(thumb);

  const body = el('div', { class: 'render-body' });
  const titleRow = el('div', { class: 'render-title-row' });
  titleRow.append(
    el('h3', { class: 'render-title' }, humanizeRenderKind(entry.kind)),
    el('span', { class: 'mut small mono render-kind-raw' }, entry.kind),
  );
  body.appendChild(titleRow);
  body.appendChild(el('div', { class: 'render-meta small mut' }, renderMetaLine(entry)));
  const pathLine = el('div', { class: 'render-path mono small', title: entry.path }, entry.path);
  body.appendChild(pathLine);

  const foot = el('div', { class: 'render-card-foot' });
  const viewBtn = el('button', { type: 'button', class: 'btn sm', 'data-testid': 'render-view' }, 'View');
  viewBtn.addEventListener('click', () => onOpen(entry));
  foot.appendChild(viewBtn);
  if (entry.url) {
    foot.appendChild(
      el(
        'a',
        {
          class: 'btn sm',
          href: entry.url,
          target: '_blank',
          rel: 'noopener',
          'data-testid': 'render-open-file',
          'aria-label': `Open ${entry.path} in a new tab`,
        },
        'Open ↗',
      ),
    );
  }
  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn sm ghost', 'data-testid': 'render-copy-path', title: 'Copy project-relative path' },
    'Copy path',
  );
  copyBtn.addEventListener('click', () => void copyWithToast(ctx, entry.path, 'Render path copied'));
  foot.appendChild(copyBtn);
  body.appendChild(foot);
  card.appendChild(body);
  return card;
}

function metaRow(key: string, value: string, copyText?: string, ctx?: WorkspacePageContext): HTMLElement {
  const row = el('div', { class: 'render-lightbox-meta-row' });
  row.appendChild(el('span', { class: 'k' }, key));
  const val = el('span', { class: 'v mono' }, value);
  row.appendChild(val);
  if (copyText && ctx) {
    const btn = el('button', { type: 'button', class: 'btn sm ghost', 'aria-label': `Copy ${key}` }, 'Copy');
    btn.addEventListener('click', () => void copyWithToast(ctx, copyText, `${key} copied`));
    row.appendChild(btn);
  }
  return row;
}

function openLightbox(ctx: WorkspacePageContext, entries: RenderEntry[], startIndex: number): void {
  closeLightbox?.();
  let index = startIndex;
  const stepButton = (delta: number, label: string, text: string, testId: string): HTMLButtonElement => {
    const button = el('button', { type: 'button', class: 'btn sm', 'aria-label': label, 'data-testid': testId }, text);
    button.addEventListener('click', () => step(delta));
    return button;
  };
  const count = el('span', { class: 'mut small mono', 'aria-live': 'polite' });
  const fileLink = el(
    'a',
    { class: 'btn sm', target: '_blank', rel: 'noopener', 'data-testid': 'render-lightbox-open' },
    'Open file ↗',
  );
  const stage = el('div', { class: 'render-lightbox-stage' });
  const foot = el('div', { class: 'render-lightbox-foot' });
  const actions = el(
    'div',
    { class: 'actions' },
    entries.length > 1 && [
      stepButton(-1, 'Previous render', '←', 'render-lightbox-prev'),
      count,
      stepButton(1, 'Next render', '→', 'render-lightbox-next'),
    ],
    fileLink,
  );

  const show = (): void => {
    const entry = entries[index]!;
    dialog.querySelector('h2')!.textContent = `${humanizeRenderKind(entry.kind)} · ${entry.variant ?? 'whole project'}`;
    count.textContent = `${index + 1}/${entries.length}`;
    fileLink.hidden = !entry.url;
    if (entry.url) fileLink.href = entry.url;
    stage.replaceChildren(mediaNode(entry, { lightbox: true }));
    const problem =
      entry.status === 'missing'
        ? 'The manifest lists this file, but it is not on disk. Render it again or sync it again.'
        : entry.status === 'hash-mismatch'
          ? 'The file changed after it was synced. Sync it again before you rely on it.'
          : null;
    foot.replaceChildren();
    if (problem) foot.append(el('div', { class: 'callout bad', role: 'status' }, problem));
    foot.append(
      metaRow('Status', statusLabel(entry).label),
      metaRow('Kind', entry.kind),
      ...(entry.revision ? [metaRow('Revision', entry.revision)] : []),
      ...(entry.ts ? [metaRow('Synced', formatTimestamp(entry.ts))] : []),
      ...(entry.updatedAt ? [metaRow('Updated', formatTimestamp(entry.updatedAt))] : []),
      ...(entry.bytes !== null ? [metaRow('Size', formatBytes(entry.bytes))] : []),
      metaRow('Path', entry.path, entry.path, ctx),
      ...(entry.sha256 ? [metaRow('SHA-256', entry.sha256, entry.sha256, ctx)] : []),
    );
  };
  const step = (delta: number): void => {
    index = (index + delta + entries.length) % entries.length;
    show();
  };

  const { dialog, close } = openModal({
    title: 'Render preview',
    className: 'render-lightbox',
    body: [actions, stage, foot],
    onClose: () => {
      closeLightbox = null;
    },
  });
  closeLightbox = close;
  dialog.dataset.testid = 'render-lightbox';
  dialog.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLVideoElement) return; // the arrows move inside the video
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    step(event.key === 'ArrowLeft' ? -1 : 1);
  });
  show();
}

function emptyState(
  ctx: WorkspacePageContext,
  gallery: RenderGalleryView,
  overview: WorkspaceOverview,
  onRefresh: () => void,
): HTMLElement {
  const card = el('section', { class: 'card pad stack-sm render-empty', 'data-testid': 'renders-empty' });
  card.appendChild(
    el('h2', { class: 'ws-empty-title' }, gallery.configured ? 'No renders yet' : 'Renders are not set up'),
  );
  card.appendChild(
    el(
      'p',
      { class: 'mut small' },
      gallery.configured
        ? `There is no render in ${gallery.manifestPath} and no draft in ${gallery.outputDir}.`
        : 'Renders are optional. To add some, set up Blender in hwb.yaml, render, then sync the files.',
    ),
  );
  card.appendChild(
    el(
      'ol',
      { class: 'render-empty-steps small' },
      el('li', {}, 'Set visualization.adapter: blender in hwb.yaml (renderer cycles, device cpu recommended).'),
      el('li', {}, 'Render with Blender headless; keep working previews in visualization/renders/.'),
      el('li', {}, 'Sync immutable hashed outputs into visualization/versions/ and visualization/manifest.yaml.'),
    ),
  );
  const command = buildSyncCommand(overview.project.dir, ctx.variantId ?? overview.variantId);
  card.appendChild(el('pre', { class: 'render-cmd', 'data-testid': 'renders-sync-command' }, command));
  const actions = el('div', { class: 'actions' });
  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn primary', 'data-testid': 'renders-copy-command' },
    'Copy sync command',
  );
  copyBtn.addEventListener('click', () => void copyWithToast(ctx, command, 'Sync command copied'));
  actions.appendChild(copyBtn);
  const refreshBtn = el('button', { type: 'button', class: 'btn', 'data-testid': 'renders-empty-refresh' }, 'Refresh');
  refreshBtn.addEventListener('click', onRefresh);
  actions.appendChild(refreshBtn);
  card.appendChild(actions);
  return card;
}

function renderOverview(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
  gallery: RenderGalleryView,
  onRefresh: () => void,
): void {
  const projectId = overview.projectId || ctx.projectId || '';
  const entries = gallery.entries ?? [];
  const activeVariant = ctx.variantId ?? overview.variantId ?? gallery.activeVariant ?? null;

  const headActions: HTMLElement[] = [];
  const refreshBtn = el('button', { type: 'button', class: 'btn sm', 'data-testid': 'renders-refresh' }, 'Refresh');
  refreshBtn.addEventListener('click', onRefresh);
  headActions.push(refreshBtn);
  if (gallery.manifestExists) {
    headActions.push(
      el(
        'a',
        {
          class: 'btn sm',
          href: ctx.api.contentUrl(projectId, gallery.manifestPath),
          target: '_blank',
          rel: 'noopener',
          'data-testid': 'renders-manifest-link',
        },
        'Manifest ↗',
      ),
    );
  }

  const pageHeader = rendersHead(headActions);

  if (entries.length === 0) {
    root.replaceChildren(pageHeader, emptyState(ctx, gallery, overview, onRefresh));
    return;
  }

  const summary = el('section', {
    class: 'card pad render-summary',
    'data-testid': 'renders-summary',
    'aria-label': 'Render gallery summary',
  });
  const summaryRow = el('div', { class: 'render-summary-row' });
  const summaryItem = (key: string, value: string, tone = ''): HTMLElement =>
    el(
      'span',
      { class: `render-summary-item${tone}` },
      el('span', { class: 'k' }, key),
      el('b', { class: key === 'Revision' ? 'mono' : '' }, value),
    );
  const drawSummary = (shown: RenderEntry[]): void => {
    const counts = renderEntryCounts(shown);
    summaryRow.replaceChildren(
      summaryItem('Adapter', gallery.configured ? gallery.adapter : 'not configured'),
      summaryItem('Synced', String(counts.synced)),
      summaryItem('Drafts', String(counts.drafts)),
      ...(counts.unverified ? [summaryItem('Unverified', String(counts.unverified))] : []),
      ...(counts.missing ? [summaryItem('Missing', String(counts.missing), ' bad')] : []),
      ...(counts.mismatched ? [summaryItem('File changed', String(counts.mismatched), ' bad')] : []),
      ...(gallery.revision && state.scope === 'variant' ? [summaryItem('Revision', gallery.revision)] : []),
      el(
        'span',
        { class: 'render-summary-path mono small mut' },
        gallery.manifestExists ? gallery.manifestPath : `${gallery.manifestPath} (missing)`,
      ),
    );
  };
  summary.appendChild(summaryRow);
  if (gallery.warnings.length) {
    const details = el('details', { class: 'render-warnings small', 'data-testid': 'renders-warnings' });
    details.appendChild(
      el('summary', {}, `${gallery.warnings.length} manifest warning${gallery.warnings.length === 1 ? '' : 's'}`),
    );
    const list = el('ul', {});
    for (const warning of gallery.warnings) list.appendChild(el('li', {}, warning));
    details.appendChild(list);
    summary.appendChild(details);
  }

  const state = {
    scope: defaultRenderScope(entries, activeVariant) as RenderVariantScope,
    kind: 'all',
    source: 'all' as RenderSourceFilter,
    query: '',
  };
  let visible: RenderEntry[] = [];

  const galleryCard = el('section', { class: 'card render-gallery-card', 'data-testid': 'renders-gallery' });
  const toolbar = el('div', { class: 'render-toolbar' });

  /** Entries of the chosen variant scope: every count on the page is about these. */
  const inScope = (scope = state.scope): RenderEntry[] =>
    filterRenderEntries(entries, { variant: activeVariant, scope });
  const toggleButton = (on: boolean, cls: string, label: string, onPick: () => void): HTMLButtonElement => {
    const btn = el('button', { type: 'button', class: `${cls}${on ? ' on' : ''}`, 'aria-pressed': String(on) }, label);
    btn.addEventListener('click', onPick);
    return btn;
  };

  const scopeWrap = el('div', { class: 'doc-mode-toggle', role: 'group', 'aria-label': 'Variant' });
  const drawScope = (): void => {
    scopeWrap.replaceChildren(
      ...(['variant', 'all'] as const).map((scope) => {
        const label = scope === 'variant' ? activeVariant : 'All variants';
        const btn = toggleButton(state.scope === scope, 'doc-mode-btn', `${label} (${inScope(scope).length})`, () => {
          state.scope = scope;
          drawScope();
          drawKinds();
          refresh();
          scopeWrap.querySelector<HTMLElement>(`[data-testid="renders-scope-${scope}"]`)?.focus();
        });
        btn.dataset.testid = `renders-scope-${scope}`;
        return btn;
      }),
    );
  };
  if (activeVariant) toolbar.appendChild(scopeWrap);

  const kindChips = el('div', { class: 'render-chips', role: 'group', 'aria-label': 'Filter by render kind' });
  const drawKinds = (): void => {
    const shown = inScope();
    const kinds = renderKindOptions(shown);
    if (!kinds.includes(state.kind)) state.kind = 'all';
    kindChips.replaceChildren(
      ...['all', ...kinds].map((kind) => {
        const total = kind === 'all' ? shown.length : shown.filter((entry) => entry.kind === kind).length;
        const label = kind === 'all' ? 'All kinds' : humanizeRenderKind(kind);
        const btn = toggleButton(state.kind === kind, 'render-chip', `${label} (${total})`, () => {
          state.kind = kind;
          drawKinds();
          refresh();
          kindChips.querySelector<HTMLElement>(`[data-kind="${CSS.escape(kind)}"]`)?.focus();
        });
        btn.dataset.kind = kind;
        return btn;
      }),
    );
  };
  toolbar.appendChild(kindChips);

  const sourceSelect = el('select', {
    'aria-label': 'Filter by render source',
    'data-testid': 'renders-source',
  }) as HTMLSelectElement;
  for (const [value, label] of [
    ['all', 'All sources'],
    ['manifest', 'Manifest'],
    ['drafts', 'Drafts'],
  ] as const) {
    sourceSelect.appendChild(el('option', { value }, label));
  }
  sourceSelect.addEventListener('change', () => {
    state.source = sourceSelect.value as RenderSourceFilter;
    refresh();
  });
  const sourceBox = el('label', { class: 'select-box' }, el('span', {}, 'Source'), sourceSelect);
  toolbar.appendChild(sourceBox);

  const searchInput = el('input', {
    type: 'search',
    placeholder: 'Search renders…',
    'aria-label': 'Search renders',
    autocomplete: 'off',
    spellcheck: 'false',
    'data-testid': 'renders-search',
  }) as HTMLInputElement;
  searchInput.addEventListener('input', () => {
    state.query = searchInput.value;
    refresh();
  });
  const searchBox = el('label', { class: 'search-box' });
  searchBox.append(el('span', { 'aria-hidden': 'true' }, '⌕'), searchInput);
  toolbar.appendChild(searchBox);

  const count = el('span', {
    class: 'mut small render-count',
    'aria-live': 'polite',
    'data-testid': 'renders-count',
  });
  toolbar.appendChild(count);
  galleryCard.appendChild(toolbar);
  const noneForVariant = activeVariant !== null && inScope('variant').length === 0;
  const scopeNote = el('p', { class: 'render-note small', 'data-testid': 'renders-scope-note' });
  galleryCard.appendChild(scopeNote);

  const grid = el('div', { class: 'render-grid', 'data-testid': 'renders-grid' });
  galleryCard.appendChild(grid);

  const refresh = (): void => {
    const shown = inScope();
    drawSummary(shown);
    scopeNote.hidden = !noneForVariant;
    scopeNote.textContent = `No renders for ${activeVariant}.${state.scope === 'all' ? ' Showing all variants.' : ''}`;
    visible = filterRenderEntries(entries, {
      variant: activeVariant,
      scope: state.scope,
      kind: state.kind,
      source: state.source,
      query: state.query,
    });
    grid.replaceChildren();
    if (!visible.length && shown.length) {
      grid.appendChild(
        el(
          'div',
          { class: 'render-empty mut small', role: 'status', 'data-testid': 'renders-no-match' },
          'No renders match. Try another filter or search.',
        ),
      );
    } else {
      for (const entry of visible) {
        grid.appendChild(buildCard(entry, ctx, (target) => openLightbox(ctx, visible, visible.indexOf(target))));
      }
    }
    count.textContent =
      visible.length === shown.length
        ? `${shown.length} render${shown.length === 1 ? '' : 's'}`
        : `${visible.length} of ${shown.length} renders`;
  };

  drawScope();
  drawKinds();
  refresh();
  root.replaceChildren(pageHeader, summary, galleryCard);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext, fresh = false): Promise<void> {
  const projectId = ctx.projectId;
  const onRefresh = (): void => {
    void load(root, ctx, true);
  };
  if (!projectId) {
    root.replaceChildren(
      rendersHead(),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(rendersHead(), loadingBlock('Loading renders…'));
  try {
    const overview = await loadPageOverview(ctx, projectId, ctx.variantId, fresh);
    if (!alive || token !== mountSeq) return;
    const gallery: RenderGalleryView = overview.renders ?? {
      configured: false,
      adapter: 'none',
      projectDir: 'visualization',
      outputDir: 'visualization/renders',
      manifestPath: 'visualization/manifest.yaml',
      manifestExists: false,
      revision: null,
      activeVariant: ctx.variantId ?? overview.variantId ?? null,
      entries: [],
      warnings: [],
    };
    renderOverview(root, ctx, overview, gallery, onRefresh);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      rendersHead(),
      errorBlock(`Could not load renders: ${message}`, {
        title: 'Renders unavailable',
        retry: onRefresh,
      }),
    );
  }
}

export const page: WorkspacePageModule = {
  mount(root, ctx) {
    return load(root, ctx);
  },
  unmount() {
    alive = false;
    mountSeq += 1;
    closeLightbox?.();
  },
};
