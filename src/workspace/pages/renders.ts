// Renders: product-visualization gallery. Shows hashed manifest exports (synced, unverified,
// missing, hash-mismatch) plus unsynced working drafts under visualization.output_dir, with a
// keyboard-navigable lightbox. Pure read-only page over the overview read model.

import '../renders.css';
import type { RenderEntry, RenderGalleryView, WorkspaceOverview } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  copyWithToast,
  el,
  errorBlock,
  formatBytes,
  formatTimestamp,
  loadPageOverview,
  loadingBlock,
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
let activeLightbox: { close: () => void } | null = null;

const PAGE_LEAD =
  'Product renders and working previews — synced hashes from visualization/manifest.yaml plus unsynced drafts.';

function statusLabel(entry: RenderEntry): { label: string; tone: string } {
  if (entry.status === 'synced') return { label: 'Synced', tone: 'ok' };
  if (entry.status === 'unverified') return { label: 'Unverified', tone: '' };
  if (entry.status === 'draft') return { label: 'Draft · unsynced', tone: 'warn' };
  if (entry.status === 'hash-mismatch') return { label: 'Hash mismatch', tone: 'bad' };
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
      src: entry.url,
      alt: `${humanizeRenderKind(entry.kind)} render${entry.variant ? ` — ${entry.variant}` : ''}`,
      loading: opts.lightbox ? 'eager' : 'lazy',
      decoding: 'async',
      'data-testid': opts.lightbox ? 'render-lightbox-media' : 'render-card-media',
    });
  }
  return renderFallback(entry, opts.lightbox === true);
}

function buildCard(
  entry: RenderEntry,
  ctx: WorkspacePageContext,
  onOpen: (entry: RenderEntry, trigger: HTMLElement) => void,
): HTMLElement {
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
  thumb.addEventListener('click', () => onOpen(entry, thumb));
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
  viewBtn.addEventListener('click', () => onOpen(entry, viewBtn));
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

function openLightbox(
  ctx: WorkspacePageContext,
  entries: RenderEntry[],
  startIndex: number,
  trigger: HTMLElement | null,
): void {
  activeLightbox?.close();
  let index = startIndex;
  const backdrop = el('div', {
    class: 'render-lightbox-backdrop',
    role: 'presentation',
    'data-testid': 'render-lightbox-backdrop',
  });
  const panel = el('div', {
    class: 'render-lightbox',
    role: 'dialog',
    'aria-modal': 'true',
    'aria-label': 'Render preview',
    'data-testid': 'render-lightbox',
  });
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);

  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  let closed = false;

  const close = (): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    document.body.style.overflow = previousOverflow;
    if (activeLightbox?.close === close) activeLightbox = null;
    if (trigger && trigger.isConnected) trigger.focus();
  };
  activeLightbox = { close };

  const step = (delta: number): void => {
    if (entries.length <= 1) return;
    index = (index + delta + entries.length) % entries.length;
    render();
  };

  const onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    }
  };
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  const render = (): void => {
    const entry = entries[index];
    if (!entry) return;
    const meta = statusLabel(entry);
    const head = el('header', { class: 'render-lightbox-head' });
    const title = el('div', { class: 'render-lightbox-title' });
    title.append(
      el('div', { class: 'eyebrow' }, 'Render preview'),
      el('h2', {}, humanizeRenderKind(entry.kind)),
      el(
        'div',
        { class: 'mut small' },
        `${entry.variant ? `variant ${entry.variant}` : 'project-wide'} · ${entry.path}`,
      ),
    );
    head.appendChild(title);
    const actions = el('div', { class: 'actions' });
    if (entries.length > 1) {
      const prev = el(
        'button',
        { type: 'button', class: 'btn sm', 'aria-label': 'Previous render', 'data-testid': 'render-lightbox-prev' },
        '←',
      );
      prev.addEventListener('click', () => step(-1));
      const count = el('span', { class: 'mut small mono' }, `${index + 1}/${entries.length}`);
      const next = el(
        'button',
        { type: 'button', class: 'btn sm', 'aria-label': 'Next render', 'data-testid': 'render-lightbox-next' },
        '→',
      );
      next.addEventListener('click', () => step(1));
      actions.append(prev, count, next);
    }
    if (entry.url) {
      actions.appendChild(
        el(
          'a',
          {
            class: 'btn sm',
            href: entry.url,
            target: '_blank',
            rel: 'noopener',
            'data-testid': 'render-lightbox-open',
          },
          'Open file ↗',
        ),
      );
    }
    const closeBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn sm',
        'aria-label': 'Close render preview',
        'data-testid': 'render-lightbox-close',
      },
      'Close',
    ) as HTMLButtonElement;
    closeBtn.addEventListener('click', close);
    actions.appendChild(closeBtn);
    head.appendChild(actions);

    const stage = el('div', { class: 'render-lightbox-stage' });
    stage.appendChild(mediaNode(entry, { lightbox: true }));

    const foot = el('footer', { class: 'render-lightbox-foot' });
    const metaCol = el('div', { class: 'render-lightbox-meta' });
    metaCol.appendChild(metaRow('Status', meta.label));
    metaCol.appendChild(metaRow('Kind', entry.kind));
    metaCol.appendChild(metaRow('Variant', entry.variant ?? 'project-wide'));
    if (entry.revision) metaCol.appendChild(metaRow('Revision', entry.revision));
    if (entry.ts) metaCol.appendChild(metaRow('Synced', formatTimestamp(entry.ts)));
    if (entry.updatedAt) metaCol.appendChild(metaRow('Updated', formatTimestamp(entry.updatedAt)));
    if (entry.bytes !== null) metaCol.appendChild(metaRow('Size', formatBytes(entry.bytes)));
    metaCol.appendChild(metaRow('Path', entry.path, entry.path, ctx));
    if (entry.sha256) metaCol.appendChild(metaRow('SHA-256', entry.sha256, entry.sha256, ctx));
    foot.appendChild(metaCol);
    if (entry.status === 'missing') {
      foot.appendChild(
        el(
          'div',
          { class: 'callout bad', role: 'status' },
          'This file is listed in the visualization manifest but is missing on disk. Re-render or re-sync it.',
        ),
      );
    } else if (entry.status === 'hash-mismatch') {
      foot.appendChild(
        el(
          'div',
          { class: 'callout bad', role: 'status' },
          'The file on disk does not match its manifest sha256. Treat this render as stale until re-synced.',
        ),
      );
    }

    panel.replaceChildren(head, stage, foot);
    closeBtn.focus();
  };

  render();
}

function emptyState(
  ctx: WorkspacePageContext,
  gallery: RenderGalleryView,
  overview: WorkspaceOverview,
  onRefresh: () => void,
): HTMLElement {
  const card = el('section', { class: 'card pad stack-sm render-empty', 'data-testid': 'renders-empty' });
  card.appendChild(
    el('h2', { class: 'ws-empty-title' }, gallery.configured ? 'No renders synced yet' : 'No product renders yet'),
  );
  card.appendChild(
    el(
      'p',
      { class: 'mut small' },
      gallery.configured
        ? `Adapter ${gallery.adapter} is configured, but ${gallery.manifestPath} has no render exports and ${gallery.outputDir} has no preview files.`
        : 'Visualization is not configured for this project. Add the optional Blender/Cycles adapter to hwb.yaml, render, then sync hashed outputs.',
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
  const counts = renderEntryCounts(entries);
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

  const pageHeader = pageHead({
    eyebrow: 'PROJECT',
    title: 'Renders',
    lead: PAGE_LEAD,
    actions: headActions,
  });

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
  summaryRow.append(
    el(
      'span',
      { class: 'render-summary-item' },
      el('span', { class: 'k' }, 'Adapter'),
      el('b', {}, gallery.configured ? gallery.adapter : 'not configured'),
    ),
    el(
      'span',
      { class: 'render-summary-item' },
      el('span', { class: 'k' }, 'Synced'),
      el('b', {}, String(counts.synced)),
    ),
    el(
      'span',
      { class: 'render-summary-item' },
      el('span', { class: 'k' }, 'Drafts'),
      el('b', {}, String(counts.drafts)),
    ),
  );
  if (counts.unverified > 0) {
    summaryRow.append(
      el(
        'span',
        { class: 'render-summary-item' },
        el('span', { class: 'k' }, 'Unverified'),
        el('b', {}, String(counts.unverified)),
      ),
    );
  }
  if (counts.missing > 0) {
    summaryRow.append(
      el(
        'span',
        { class: 'render-summary-item bad' },
        el('span', { class: 'k' }, 'Missing'),
        el('b', {}, String(counts.missing)),
      ),
    );
  }
  if (counts.mismatched > 0) {
    summaryRow.append(
      el(
        'span',
        { class: 'render-summary-item bad' },
        el('span', { class: 'k' }, 'Hash mismatch'),
        el('b', {}, String(counts.mismatched)),
      ),
    );
  }
  if (gallery.revision) {
    summaryRow.appendChild(
      el(
        'span',
        { class: 'render-summary-item' },
        el('span', { class: 'k' }, 'Revision'),
        el('b', { class: 'mono' }, gallery.revision),
      ),
    );
  }
  summaryRow.appendChild(
    el(
      'span',
      { class: 'render-summary-path mono small mut' },
      gallery.manifestExists ? gallery.manifestPath : `${gallery.manifestPath} (missing)`,
    ),
  );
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

  const variantValues = [...new Set(entries.map((entry) => entry.variant).filter((v): v is string => Boolean(v)))].sort(
    (a, b) => a.localeCompare(b),
  );
  if (activeVariant || variantValues.length > 1) {
    const scopeWrap = el('div', { class: 'render-seg', role: 'group', 'aria-label': 'Variant scope' });
    const scopeBtn = (scope: RenderVariantScope, label: string, testId: string): HTMLButtonElement => {
      const btn = el(
        'button',
        {
          type: 'button',
          class: `render-seg-btn${state.scope === scope ? ' on' : ''}`,
          'aria-pressed': state.scope === scope ? 'true' : 'false',
          'data-testid': testId,
        },
        label,
      ) as HTMLButtonElement;
      btn.addEventListener('click', () => {
        state.scope = scope;
        for (const other of Array.from(scopeWrap.querySelectorAll<HTMLButtonElement>('button'))) {
          const on = other === btn;
          other.classList.toggle('on', on);
          other.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        refresh();
      });
      return btn;
    };
    scopeWrap.append(
      scopeBtn('variant', activeVariant ? `This variant · ${activeVariant}` : 'This variant', 'renders-scope-variant'),
      scopeBtn('all', 'All variants', 'renders-scope-all'),
    );
    toolbar.appendChild(scopeWrap);
  }

  const kindChips = el('div', { class: 'render-chips', role: 'group', 'aria-label': 'Filter by render kind' });
  const kinds = renderKindOptions(entries);
  const kindBtn = (kind: string, label: string): HTMLButtonElement => {
    const btn = el(
      'button',
      {
        type: 'button',
        class: `render-chip${state.kind === kind ? ' on' : ''}`,
        'aria-pressed': state.kind === kind ? 'true' : 'false',
        dataset: { kind },
      },
      label,
    ) as HTMLButtonElement;
    btn.addEventListener('click', () => {
      state.kind = kind;
      for (const other of Array.from(kindChips.querySelectorAll<HTMLButtonElement>('button'))) {
        const on = other === btn;
        other.classList.toggle('on', on);
        other.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
      refresh();
    });
    return btn;
  };
  kindChips.appendChild(kindBtn('all', 'All kinds'));
  for (const kind of kinds) kindChips.appendChild(kindBtn(kind, humanizeRenderKind(kind)));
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

  const grid = el('div', { class: 'render-grid', 'data-testid': 'renders-grid' });
  galleryCard.appendChild(grid);

  const refresh = (): void => {
    visible = filterRenderEntries(entries, {
      variant: activeVariant,
      scope: state.scope,
      kind: state.kind,
      source: state.source,
      query: state.query,
    });
    grid.replaceChildren();
    if (!visible.length) {
      grid.appendChild(
        el(
          'div',
          { class: 'render-empty mut small', role: 'status', 'data-testid': 'renders-no-match' },
          kindChips.querySelector('.on') && state.kind !== 'all' && state.query.trim()
            ? 'No renders match this filter and search.'
            : 'No renders match — try another filter or search.',
        ),
      );
    } else {
      for (const entry of visible) {
        grid.appendChild(
          buildCard(entry, ctx, (target, trigger) => openLightbox(ctx, visible, visible.indexOf(target), trigger)),
        );
      }
    }
    count.textContent =
      visible.length === entries.length
        ? `${entries.length} render${entries.length === 1 ? '' : 's'}`
        : `${visible.length} of ${entries.length} renders`;
  };

  const scopeButtons = toolbar.querySelectorAll<HTMLButtonElement>('.render-seg-btn');
  for (const btn of Array.from(scopeButtons)) {
    const on = btn.dataset.testid === `renders-scope-${state.scope}`;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  refresh();
  root.replaceChildren(pageHeader, summary, galleryCard);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  const onRefresh = (): void => {
    void load(root, ctx);
  };
  if (!projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'PROJECT', title: 'Renders', lead: PAGE_LEAD }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(
    pageHead({ eyebrow: 'PROJECT', title: 'Renders', lead: PAGE_LEAD }),
    loadingBlock('Loading renders…'),
  );
  try {
    const overview = await loadPageOverview(ctx, projectId, ctx.variantId);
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
      pageHead({ eyebrow: 'PROJECT', title: 'Renders', lead: PAGE_LEAD }),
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
    activeLightbox?.close();
  },
};
