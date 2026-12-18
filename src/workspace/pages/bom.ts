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
  safeHttpUrl,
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
    const table = el('table', { class: 'data bom-table', 'aria-label': 'BOM items' });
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
      ['Note', ''],
    ] as Array<[string, string]>) {
      const th = el('th', { class: cls }, label);
      if (!label) th.appendChild(el('span', { class: 'sr-only' }, 'Part image'));
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    for (const item of items) {
      const row = el('tr');
      const primaryHref =
        safeHttpUrl(item.datasheetUrl) ??
        safeHttpUrl(item.sourceUrl) ??
        safeHttpUrl(item.searchUrl) ??
        item.datasheetUrl ??
        null;
      const linkTarget = primaryHref
        ? { target: '_blank', rel: 'noopener' }
        : {};
      const thumbUrl = item.imageUrl ?? null;
      const thumbAnchor = el(
        'a',
        {
          class: 'bom-thumb-link',
          href: primaryHref ?? '#',
          'aria-label': `Open details for ${item.ref} ${item.mpn}`.trim(),
          ...linkTarget,
        },
      );
      if (thumbUrl) {
        const img = el('img', {
          class: 'bom-thumb',
          src: thumbUrl,
          alt: item.imageAlt ?? `${item.mpn || item.ref} part photo`,
          loading: 'lazy',
          decoding: 'async',
        });
        thumbAnchor.appendChild(img);
      } else {
        thumbAnchor.appendChild(bomFallbackThumb(item.ref));
      }
      if (!primaryHref) thumbAnchor.removeAttribute('href');
      row.appendChild(el('td', { class: 'bom-thumb-col' }, thumbAnchor));

      row.appendChild(el('td', { class: 'mono' }, el('strong', {}, item.ref || '—')));

      const mpnCell = el('td', {});
      if (item.mpn) {
        const mpnNode = primaryHref
          ? el(
              'a',
              {
                class: 'bom-mpn-link',
                href: primaryHref,
                ...linkTarget,
              },
              item.mpn,
            )
          : el('code', {}, item.mpn);
        mpnCell.appendChild(mpnNode);
      } else {
        mpnCell.appendChild(el('code', {}, '—'));
      }
      row.appendChild(mpnCell);

      row.appendChild(el('td', {}, item.description || '—'));
      row.appendChild(el('td', { class: 'num' }, String(item.qty ?? '')));
      row.appendChild(el('td', {}, item.footprint || '—'));

      const linksCell = el('td', { class: 'bom-links' });
      if (item.datasheetUrl) {
        const href = safeHttpUrl(item.datasheetUrl) ?? item.datasheetUrl;
        linksCell.appendChild(
          el(
            'a',
            {
              class: 'datasheet-link bom-link',
              href,
              ...linkTarget,
            },
            item.datasheetLabel ? `Datasheet · ${item.datasheetLabel}` : 'Datasheet',
          ),
        );
      }
      if (item.sourceUrl) {
        linksCell.appendChild(
          el(
            'a',
            { class: 'datasheet-link bom-link', href: item.sourceUrl, ...linkTarget },
            item.sourceLabel ?? 'Source',
          ),
        );
      }
      if (item.searchUrl) {
        linksCell.appendChild(
          el(
            'a',
            { class: 'datasheet-link bom-link', href: item.searchUrl, ...linkTarget },
            'Search MPN',
          ),
        );
      }
      if (!linksCell.childElementCount) linksCell.appendChild(el('span', { class: 'mut' }, '—'));
      row.appendChild(linksCell);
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
