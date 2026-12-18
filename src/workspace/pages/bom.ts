// BOM & orders: current revision/reason/file, parsed items table (or clear empty state), and
// revisions/exports/orders lists with content links. Actions are copyable CLI commands in a
// single top-right action cluster (no duplicate action controls inside cards).

import type { ArtifactEntry, BomSummary, WorkspaceOverview } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  copyWithToast,
  el,
  errorBlock,
  fileTypeLabel,
  findArtifactByPath,
  formatTimestamp,
  loadingBlock,
  metaCell,
  pageHead,
  quoteCliArg,
  sectionTitle,
  stageToken,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD =
  'Versioned BOM revisions, immutable vendor exports and attached orders with a traceable mapping.';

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

function versionHref(
  ctx: WorkspacePageContext,
  projectId: string,
  artifacts: ArtifactEntry[],
  version: string,
  currentFile: string | null,
): string | null {
  const trimmed = version.trim();
  if (!trimmed) return null;
  const exact = findArtifactByPath(artifacts, trimmed);
  if (exact?.url) return exact.url;
  const matches = artifacts.filter((artifact) => {
    if (!/(^|\/)bom\//.test(artifact.path)) return false;
    return (
      artifact.path.endsWith(`${trimmed}.yaml`) ||
      artifact.path.endsWith(`${trimmed}.yml`) ||
      artifact.path.includes(`/${trimmed}.`) ||
      artifact.label === trimmed
    );
  });
  if (matches[0]?.url) return matches[0].url;
  if (looksLikeFile(trimmed)) return ctx.api.contentUrl(projectId, trimmed);
  if (currentFile && currentFile.includes(trimmed)) {
    return artifactHref(ctx, projectId, artifacts, currentFile);
  }
  return null;
}

function resolvedRange(values: string[] | null | undefined): Array<{ raw: string; label: string }> {
  if (!Array.isArray(values)) return [];
  return values.map((raw) => {
    const clean = String(raw).trim();
    const label = clean.split('/').pop() || clean;
    return { raw: clean, label };
  });
}

function head(
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview | null,
): HTMLElement {
  const dir = overview?.project.dir ?? ctx.project?.dir ?? '';
  const revision = overview?.bom?.revision ?? null;
  const exportCmd = `hwb bom export --vendor digikey --revision ${revision ?? '<revision>'} --project ${quoteCliArg(dir)}`;
  const importCmd = `hwb bom import --file <csv|json> --reason "imported BOM" --project ${quoteCliArg(dir)}`;

  const copyExport = el(
    'button',
    { type: 'button', class: 'btn primary', 'data-testid': 'bom-copy-export-cmd' },
    'Copy export command',
  );
  copyExport.addEventListener('click', () => {
    void copyWithToast(ctx, exportCmd, 'Export command copied');
  });
  const copyImport = el(
    'button',
    { type: 'button', class: 'btn', 'data-testid': 'bom-copy-import-cmd' },
    'Copy import command',
  );
  copyImport.addEventListener('click', () => {
    void copyWithToast(ctx, importCmd, 'Import command copied');
  });

  return pageHead({
    eyebrow: 'WORKFLOW · BOM & ORDERS',
    title: 'BOM & orders',
    lead: PAGE_LEAD,
    actions: [
      copyExport,
      copyImport,
      el('a', { class: 'btn', href: ctx.hrefFor('artifacts') }, 'Artifacts'),
    ],
  });
}

function listCard(
  title: string,
  count: number | null,
  rows: HTMLElement[],
  emptyText: string,
): HTMLElement {
  const card = el('div', { class: 'card pad stack-sm' });
  card.appendChild(
    sectionTitle(
      title,
      count === null ? undefined : el('span', { class: 'mut small' }, String(count)),
    ),
  );
  if (!rows.length) {
    card.appendChild(el('p', { class: 'small mut' }, emptyText));
  } else {
    const list = el('div', { class: 'list card' });
    for (const row of rows) list.appendChild(row);
    card.appendChild(list);
  }
  return card;
}

function linkRow(
  raw: string,
  label: string,
  href: string | null,
  badge: string,
  sub: string,
): HTMLElement {
  const row = el('div', { class: 'list-row' });
  row.appendChild(el('span', { class: 'fi', 'aria-hidden': 'true' }, badge));
  const grow = el('span', { class: 'grow' });
  grow.appendChild(el('span', { class: 'title mono' }, label));
  grow.appendChild(el('span', { class: 'sub' }, sub));
  row.appendChild(grow);
  if (href) {
    row.appendChild(
      el(
        'a',
        {
          class: 'datasheet-link',
          href,
          target: '_blank',
          rel: 'noopener',
          'aria-label': `Open ${raw} in a new tab`,
        },
        'Open ↗',
      ),
    );
  }
  return row;
}

function renderBom(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
): void {
  const projectId = overview.projectId || ctx.projectId || '';
  const artifacts = overview.artifacts ?? [];
  const bom = overview.bom;

  if (!bom) {
    const card = el('div', { class: 'card pad stack-sm' });
    card.append(
      el('h2', {}, 'No BOM revisions found'),
      el(
        'p',
        { class: 'small mut' },
        'No parseable BOM revision was found for this project yet. Create one from the spec with the hwb CLI; once a revision exists it appears here with its items, exports and orders.',
      ),
      el(
        'div',
        { class: 'actions' },
        el('a', { class: 'btn sm primary', href: ctx.hrefFor('artifacts') }, 'Open artifacts'),
        el('a', { class: 'btn sm', href: ctx.hrefFor('spec') }, 'Spec & decisions'),
      ),
    );
    root.replaceChildren(head(ctx, overview), card);
    return;
  }

  const summary: BomSummary = bom;
  const currentFile = summary.currentFile;
  const currentFileHref = currentFile
    ? artifactHref(ctx, projectId, artifacts, currentFile)
    : null;

  const metaCard = el('section', { class: 'card' });
  const metaHead = el('div', { class: 'card-h' });
  const metaLeft = el('div', { class: 'row wrap' });
  metaLeft.append(el('h2', {}, 'Current BOM'), stageToken('bom'));
  if (summary.revision) metaLeft.appendChild(el('span', { class: 'badge ok' }, 'current'));
  metaHead.append(
    metaLeft,
    el('span', { class: 'mut small' }, currentFile ?? 'no current file recorded'),
  );
  metaCard.appendChild(metaHead);

  const metaBody = el('div', { class: 'card-b stack' });
  const grid = el('div', { class: 'meta-grid' });
  grid.append(
    metaCell(
      'Current revision',
      summary.revision
        ? el('span', {}, el('strong', {}, summary.revision), ' ', el('span', { class: 'badge ok' }, 'current'))
        : el('span', { class: 'mut' }, '—'),
    ),
    metaCell('Reason', summary.reason || '—'),
    metaCell(
      'Current file',
      currentFile ? (
        currentFileHref ? (
          el(
            'a',
            {
              class: 'datasheet-link',
              href: currentFileHref,
              target: '_blank',
              rel: 'noopener',
              'aria-label': `Open ${currentFile} in a new tab`,
            },
            currentFile,
          )
        ) : (
          el('span', { class: 'mono' }, currentFile)
        )
      ) : (
        el('span', { class: 'mut' }, '—')
      ),
    ),
    metaCell('Versions', String(summary.versions?.length ?? 0)),
    metaCell('Exports', String(summary.exports?.length ?? 0)),
    metaCell('Orders', String(summary.orders?.length ?? 0)),
  );
  metaBody.appendChild(grid);
  const info = el('div', { class: 'callout info' });
  info.appendChild(
    el(
      'div',
      {},
      el('strong', {}, 'Versioned, never silent overwrite. '),
      'A new revision is created when spec/schematic changes; exports are immutable files of one revision.',
    ),
  );
  metaBody.appendChild(info);
  metaCard.appendChild(metaBody);

  // Items table or empty state.
  let itemsNode: HTMLElement;
  const items = summary.items ?? [];
  if (items.length) {
    const tableCard = el('section', { class: 'card' });
    const tableHead = el('div', { class: 'card-h' });
    tableHead.append(
      el('h2', {}, 'BOM items'),
      el('span', { class: 'mut small' }, `${items.length} line${items.length === 1 ? '' : 's'}`),
    );
    tableCard.appendChild(tableHead);
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data', 'aria-label': 'BOM items' });
    const thead = el('thead');
    const headerRow = el('tr');
    for (const [label, cls] of [
      ['Ref', ''],
      ['MPN', ''],
      ['Description', ''],
      ['Qty', 'num'],
      ['Footprint', ''],
      ['Note', ''],
    ] as Array<[string, string]>) {
      headerRow.appendChild(el('th', { class: cls }, label));
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    for (const item of items) {
      const row = el('tr');
      row.appendChild(el('td', { class: 'mono' }, el('strong', {}, item.ref || '—')));
      row.appendChild(el('td', {}, el('code', {}, item.mpn || '—')));
      row.appendChild(el('td', {}, item.description || '—'));
      row.appendChild(el('td', { class: 'num' }, String(item.qty ?? '')));
      row.appendChild(el('td', {}, item.footprint || '—'));
      row.appendChild(el('td', { class: 'mut' }, item.note || '—'));
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    tableCard.appendChild(wrap);
    tableCard.appendChild(
      el(
        'div',
        { class: 'card-b tight' },
        el(
          'p',
          { class: 'meta-line', style: { padding: '4px 8px' } },
          'BOM files stay plain YAML/CSV for agents; actions live once in the page header, and all files are indexed under Artifacts.',
        ),
      ),
    );
    itemsNode = tableCard;
  } else {
    const emptyCard = el('section', { class: 'card pad stack-sm' });
    emptyCard.append(
      el('h2', {}, 'No parsed BOM line items'),
      el(
        'p',
        { class: 'small mut' },
        'The current BOM revision exists but its items could not be parsed (or it has no lines). Open the current file or use the export command in the page header.',
      ),
    );
    const links = el('div', { class: 'actions' });
    links.appendChild(el('a', { class: 'btn sm', href: ctx.hrefFor('artifacts') }, 'Open artifacts'));
    if (currentFileHref) {
      links.appendChild(
        el(
          'a',
          {
            class: 'btn sm',
            href: currentFileHref,
            target: '_blank',
            rel: 'noopener',
          },
          'Open current BOM file ↗',
        ),
      );
    }
    emptyCard.appendChild(links);
    itemsNode = emptyCard;
  }

  // Revisions, exports, orders.
  const versionRows = resolvedRange(summary.versions).map(({ raw, label }) => {
    const isCurrent = !!summary.revision && (raw === summary.revision || raw.includes(summary.revision));
    const href = versionHref(ctx, projectId, artifacts, raw, currentFile);
    const row = el('div', { class: 'list-row' });
    row.appendChild(el('span', { class: `badge${isCurrent ? ' ok' : ''}` }, isCurrent ? 'current' : 'rev'));
    const grow = el('span', { class: 'grow' });
    grow.appendChild(el('span', { class: 'title mono' }, label));
    grow.appendChild(el('span', { class: 'sub' }, raw === label ? (isCurrent ? 'current revision' : 'BOM revision') : raw));
    row.appendChild(grow);
    if (href) {
      row.appendChild(
        el(
          'a',
          {
            class: 'datasheet-link',
            href,
            target: '_blank',
            rel: 'noopener',
            'aria-label': `Open ${raw} in a new tab`,
          },
          'Open ↗',
        ),
      );
    } else if (isCurrent && currentFile) {
      row.appendChild(el('span', { class: 'mut small' }, 'current file'));
    }
    return row;
  });
  const revisionsCard = listCard('Revisions', versionRows.length, versionRows, 'No revisions recorded.');

  const exportRows = resolvedRange(summary.exports).map(({ raw, label }) => {
    const href = artifactHref(ctx, projectId, artifacts, raw);
    return linkRow(
      raw,
      label,
      href,
      fileTypeLabel(raw, 'csv'),
      `${summary.revision ? `export of rev ${summary.revision} · ` : ''}immutable vendor file`,
    );
  });
  const exportsCard = listCard(
    'Immutable exports',
    exportRows.length,
    exportRows,
    'No immutable exports yet. Copy the export command in the page header to generate one.',
  );

  const orderRows = resolvedRange(summary.orders).map(({ raw, label }) => {
    const prefix = raw.replace(/\/+$/, '');
    const matched = artifacts.find(
      (artifact) => artifact.path === raw || artifact.path.startsWith(`${prefix}/`),
    );
    const href = matched?.url ?? artifactHref(ctx, projectId, artifacts, raw);
    const badge = /order/i.test(raw) ? 'ORD' : 'DIR';
    return linkRow(raw, label, href, badge, 'attached order · links back to a BOM revision');
  });
  const ordersCard = listCard(
    'Orders attached',
    orderRows.length,
    orderRows,
    'No orders attached yet. Attach one with the hwb order attach command once parts and revisions are frozen.',
  );

  const lists = el('div', { class: 'cols-3' });
  lists.append(revisionsCard, exportsCard, ordersCard);

  const foot = el('p', { class: 'meta-line' });
  foot.append(
    'All BOM revisions, exports and orders are indexed in ',
    el('a', { href: ctx.hrefFor('artifacts') }, 'Artifacts'),
    `. Generated ${formatTimestamp(overview.generatedAt)}.`,
  );

  root.replaceChildren(head(ctx, overview), metaCard, itemsNode, lists, foot);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'WORKFLOW · BOM & ORDERS', title: 'BOM & orders', lead: PAGE_LEAD }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx, null), loadingBlock('Loading BOM data…'));
  try {
    const overview = await ctx.api.overview(projectId);
    if (!alive || token !== mountSeq) return;
    renderBom(root, ctx, overview);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx, null),
      errorBlock(`Could not load BOM data: ${message}`, {
        title: 'BOM unavailable',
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
