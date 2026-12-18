// Artifacts & files: plain file index with working search, stage filter, sort and open links.
// Pure filter/sort helper is exported for focused tests.

import type { ArtifactEntry, StageId } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  STAGE_LABELS,
  STAGE_ORDER,
  copyWithToast,
  el,
  errorBlock,
  fileBadge,
  fileTypeLabel,
  formatBytes,
  formatTimestamp,
  loadingBlock,
  opensInNewTab,
  pageHead,
  stageToken,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD =
  'A plain file index for the project. Open files directly or jump to the page that renders them; no duplicated rich previews.';

export type ArtifactSortKey = 'updated' | 'name' | 'type';

export const ARTIFACT_SORT_OPTIONS: ReadonlyArray<{ value: ArtifactSortKey; label: string }> = [
  { value: 'updated', label: 'Updated ↓' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'type', label: 'Type' },
];

const numericTime = (value: string | null | undefined): number => {
  if (!value) return Number.NaN;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
};

/** Pure client-side filter + sort used by the artifacts toolbar (never mutates input). */
export function filterAndSortArtifacts(
  artifacts: ArtifactEntry[],
  opts: { query?: string; stage?: StageId | 'all'; sort?: ArtifactSortKey } = {},
): ArtifactEntry[] {
  const query = (opts.query ?? '').trim().toLowerCase();
  const stage = opts.stage ?? 'all';
  const sort = opts.sort ?? 'updated';
  const terms = query.split(/\s+/).filter(Boolean);
  const filtered = artifacts.filter((artifact) => {
    if (stage !== 'all' && artifact.stage !== stage) return false;
    if (!terms.length) return true;
    const hay = `${artifact.path} ${artifact.label ?? ''} ${artifact.group ?? ''} ${artifact.kind ?? ''} ${artifact.stage ?? ''}`.toLowerCase();
    return terms.every((term) => hay.includes(term));
  });
  const sorted = filtered.slice();
  sorted.sort((a, b) => {
    if (sort === 'name') {
      const an = (a.path || a.label || '').toLowerCase();
      const bn = (b.path || b.label || '').toLowerCase();
      return an.localeCompare(bn) || a.path.localeCompare(b.path);
    }
    if (sort === 'type') {
      const at = fileTypeLabel(a.path, a.kind).toLowerCase();
      const bt = fileTypeLabel(b.path, b.kind).toLowerCase();
      return at.localeCompare(bt) || a.path.localeCompare(b.path);
    }
    const at = numericTime(a.updatedAt);
    const bt = numericTime(b.updatedAt);
    const aValid = Number.isFinite(at);
    const bValid = Number.isFinite(bt);
    if (aValid && bValid && at !== bt) return bt - at;
    if (aValid && !bValid) return -1;
    if (!aValid && bValid) return 1;
    return a.path.localeCompare(b.path);
  });
  return sorted;
}

function head(ctx: WorkspacePageContext, overviewDir: string, paths: string[]): HTMLElement {
  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn', 'data-testid': 'artifacts-copy-list' },
    'Copy file list',
  );
  copyBtn.addEventListener('click', () => {
    const text = [overviewDir || ctx.project?.dir || '', ...paths].filter(Boolean).join('\n');
    void copyWithToast(ctx, text, 'File list copied');
  });
  return pageHead({
    eyebrow: 'CROSS-CUTTING · ARTIFACTS',
    title: 'Artifacts & files',
    lead: PAGE_LEAD,
    actions: [copyBtn],
  });
}

function artifactRow(artifact: ArtifactEntry, ctx: WorkspacePageContext): HTMLElement {
  const newTab = opensInNewTab(artifact);
  const href = artifact.url || ctx.api.contentUrl(ctx.projectId ?? '', artifact.path);
  const row = el('a', {
    class: 'file-item',
    href,
    ...(newTab ? { target: '_blank', rel: 'noopener' } : {}),
    'aria-label': `Open ${artifact.path}${newTab ? ' (opens in a new tab)' : ''}`,
    dataset: { path: artifact.path, stage: artifact.stage, kind: artifact.kind },
  });
  row.appendChild(fileBadge(artifact.path, artifact.kind));

  const info = el('span', { class: 'file-info' });
  info.appendChild(el('span', { class: 'name' }, artifact.path || artifact.label || 'file'));
  const metaParts: string[] = [];
  if (artifact.label && artifact.label !== artifact.path) metaParts.push(artifact.label);
  metaParts.push(
    `updated ${formatTimestamp(artifact.updatedAt)}`,
    formatBytes(artifact.bytes),
    artifact.group || artifact.kind || 'file',
  );
  info.appendChild(el('span', { class: 'meta' }, metaParts.join(' · ')));
  row.appendChild(info);

  const right = el('span', { class: 'file-right' });
  right.append(stageToken(artifact.stage, { compact: true }), el('span', { class: 'open' }, 'Open ↗'));
  row.appendChild(right);
  return row;
}

function renderArtifacts(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  overview: { dir: string; artifacts: ArtifactEntry[] },
): void {
  const allArtifacts = overview.artifacts.slice();
  const pageHeader = head(ctx, overview.dir, allArtifacts.map((a) => a.path));

  const card = el('section', { class: 'card' });
  const cardHead = el('div', { class: 'card-h' });
  cardHead.append(
    el('h2', {}, 'Files'),
    el('span', { class: 'mut small mono' }, overview.dir || '—'),
  );
  card.appendChild(cardHead);

  const toolbar = el('div', { class: 'file-toolbar' });
  const searchInput = el('input', {
    type: 'search',
    id: 'artifact-search',
    placeholder: 'Search files, paths, descriptions…',
    'aria-label': 'Search artifacts',
    autocomplete: 'off',
    spellcheck: 'false',
  }) as HTMLInputElement;
  const searchBox = el('label', { class: 'search-box', for: 'artifact-search' });
  searchBox.append(el('span', { 'aria-hidden': 'true' }, '⌕'), searchInput);
  toolbar.appendChild(searchBox);

  const stageSelect = el('select', {
    id: 'artifact-filter',
    'aria-label': 'Filter by stage',
  }) as HTMLSelectElement;
  stageSelect.appendChild(el('option', { value: 'all' }, 'All stages'));
  for (const stage of STAGE_ORDER) {
    stageSelect.appendChild(el('option', { value: stage }, STAGE_LABELS[stage]));
  }
  const stageBox = el('label', { class: 'select-box', for: 'artifact-filter' });
  stageBox.append(el('span', {}, 'Stage'), stageSelect);
  toolbar.appendChild(stageBox);

  const sortSelect = el('select', {
    id: 'artifact-sort',
    'aria-label': 'Sort files',
  }) as HTMLSelectElement;
  for (const option of ARTIFACT_SORT_OPTIONS) {
    sortSelect.appendChild(el('option', { value: option.value }, option.label));
  }
  const sortBox = el('label', { class: 'select-box', for: 'artifact-sort' });
  sortBox.append(el('span', {}, 'Sort'), sortSelect);
  toolbar.appendChild(sortBox);

  const count = el('span', {
    class: 'mut small',
    'aria-live': 'polite',
    'data-testid': 'artifact-count',
  });
  toolbar.appendChild(count);
  card.appendChild(toolbar);

  const list = el('div', { class: 'file-list', 'data-testid': 'artifact-list' });

  const refresh = (): void => {
    const visible = filterAndSortArtifacts(allArtifacts, {
      query: searchInput.value,
      stage: stageSelect.value as StageId | 'all',
      sort: sortSelect.value as ArtifactSortKey,
    });
    list.replaceChildren();
    if (!visible.length) {
      list.appendChild(
        el(
          'div',
          { class: 'artifact-empty mut small', role: 'status' },
          allArtifacts.length
            ? 'No files match — try another search or filter.'
            : 'No artifacts indexed for this project yet.',
        ),
      );
    } else {
      for (const artifact of visible) list.appendChild(artifactRow(artifact, ctx));
    }
    count.textContent =
      visible.length === allArtifacts.length
        ? `${allArtifacts.length} file${allArtifacts.length === 1 ? '' : 's'}`
        : `${visible.length} of ${allArtifacts.length} files`;
  };

  searchInput.addEventListener('input', refresh);
  stageSelect.addEventListener('change', refresh);
  sortSelect.addEventListener('change', refresh);
  refresh();
  card.appendChild(list);

  const foot = el('div', { class: 'card-b tight' });
  foot.appendChild(
    el(
      'p',
      { class: 'meta-line', style: { padding: '4px 8px' } },
      'Search, filter by workflow stage, or sort by updated/name/type. Links open files directly or the external visualizer; no embedded document preview.',
    ),
  );
  card.appendChild(foot);

  root.replaceChildren(pageHeader, card);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'CROSS-CUTTING · ARTIFACTS', title: 'Artifacts & files', lead: PAGE_LEAD }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx, ctx.project?.dir ?? '', []), loadingBlock('Loading artifacts…'));
  try {
    const overview = await ctx.api.overview(projectId);
    if (!alive || token !== mountSeq) return;
    renderArtifacts(root, ctx, {
      dir: overview.project.dir ?? ctx.project?.dir ?? '',
      artifacts: overview.artifacts ?? [],
    });
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx, ctx.project?.dir ?? '', []),
      errorBlock(`Could not load artifacts: ${message}`, {
        title: 'Artifacts unavailable',
        retry: () => void load(root, ctx),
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
  },
};
