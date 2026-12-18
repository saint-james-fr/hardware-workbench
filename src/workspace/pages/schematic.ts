// Schematic / EDA handoff: adapter + manifest summary, emitted artifacts, Data sources
// (datasheets/spec/reports), and the external EasyEDA handoff. Rendering stays in EasyEDA.

import type { ArtifactEntry, SchematicSummary, WorkspaceOverview } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  copyWithToast,
  el,
  errorBlock,
  fileBadge,
  fileTypeLabel,
  findArtifactByPath,
  formatBytes,
  formatTimestamp,
  kvRow,
  loadingBlock,
  manifestRows,
  metaCell,
  pageHead,
  quoteCliArg,
  safeHttpUrl,
  sectionTitle,
  stageToken,
  statusChip,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD =
  'The schematic and netlist artifacts are emitted and parity-checked here; editing and final schematic work happen in EasyEDA. The 3D desk lives on Bredbord.';

const EASYEDA_FALLBACK = 'https://easyeda.com';

function easyedaUrl(summary: SchematicSummary | null): string {
  return safeHttpUrl(summary?.easyedaUrl) ?? EASYEDA_FALLBACK;
}

function combinedArtifacts(
  summary: SchematicSummary | null,
  overview: WorkspaceOverview,
): string[] {
  const out: string[] = [];
  const push = (value: string): void => {
    const clean = value.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };
  for (const path of summary?.artifacts ?? []) push(path);
  for (const artifact of overview.artifacts ?? []) {
    if (artifact.stage === 'eda') push(artifact.path);
  }
  return out;
}

function statusChipFor(status: string | null | undefined): HTMLElement | null {
  if (typeof status !== 'string' || !status.trim()) return null;
  const label = status.trim();
  const tone = /done|pass|exact|clean|verified|ok/i.test(label) ? 'done' : '';
  const chip = statusChip(label, tone, true);
  chip.title = label;
  return chip;
}

function head(ctx: WorkspacePageContext, overview: WorkspaceOverview | null): HTMLElement {
  const summary = overview?.schematic ?? null;
  const dir = overview?.project.dir ?? ctx.project?.dir ?? '';
  const easyeda = easyedaUrl(summary);
  const emitCmd = `hwb schematic emit --project ${quoteCliArg(dir)}`;
  const openLink = el(
    'a',
    {
      class: 'btn primary',
      href: easyeda,
      target: '_blank',
      rel: 'noopener',
      'aria-label': 'Open in EasyEDA (opens in a new tab)',
      'data-testid': 'open-easyeda',
    },
    'Open in EasyEDA ↗',
  );
  const copyEmit = el(
    'button',
    { type: 'button', class: 'btn', 'data-testid': 'schematic-copy-emit-cmd' },
    'Copy emit command',
  );
  copyEmit.addEventListener('click', () => {
    void copyWithToast(ctx, emitCmd, 'Emit command copied');
  });
  return pageHead({
    eyebrow: 'WORKFLOW · SCHEMATIC / EDA',
    title: 'Schematic & EDA',
    lead: PAGE_LEAD,
    actions: [openLink, copyEmit],
  });
}

function renderSchematic(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
): void {
  const projectId = overview.projectId || ctx.projectId || '';
  const summary = overview.schematic;
  const artifacts = overview.artifacts ?? [];
  const adapter = summary?.adapter ?? overview.project.adapters?.schematic ?? null;
  const easyeda = easyedaUrl(summary);
  const status = statusChipFor(summary?.status ?? null);

  // ---- Left column ----
  const left = el('div', { class: 'stack' });

  const handoffCard = el('section', { class: 'card' });
  const handoffHead = el('div', { class: 'card-h' });
  const handoffHeadLeft = el('div', { class: 'row wrap' });
  handoffHeadLeft.append(el('h2', {}, 'Schematic / netlist handoff'), stageToken('eda'));
  if (adapter) handoffHeadLeft.appendChild(el('span', { class: 'badge outline' }, adapter));
  if (status) handoffHeadLeft.appendChild(status);
  handoffHead.appendChild(handoffHeadLeft);
  handoffCard.appendChild(handoffHead);

  const handoffBody = el('div', { class: 'card-b stack' });
  if (!summary) {
    handoffBody.appendChild(
      el(
        'p',
        { class: 'small mut' },
        'No schematic/EDA handoff summary has been recorded for this project yet. Emit the schematic from the project with the command in the page header or open the EDA project in EasyEDA.',
      ),
    );
  } else {
    const metaGrid = el('div', { class: 'meta-grid' });
    metaGrid.append(
      metaCell('Adapter', summary.adapter || '—'),
      metaCell('Project artifact', el('span', { class: 'mono' }, summary.projectPath || '—')),
      metaCell(
        'Status',
        summary.status
          ? statusChipFor(summary.status) ?? el('span', {}, summary.status)
          : '—',
      ),
      metaCell('Artifacts', String((summary.artifacts ?? []).length)),
    );
    handoffBody.appendChild(metaGrid);
  }

  const info = el('div', { class: 'callout info' });
  info.appendChild(
    el(
      'div',
      {},
      el('strong', {}, 'Schematic rendering lives in EasyEDA. '),
      'This page owns the emitted artifact, netlist parity, DRC and adapter handoff. Opening in EasyEDA opens the real project for inspection or edits.',
    ),
  );
  handoffBody.appendChild(info);

  // Schematic artifact rows (from summary + eda-stage artifacts).
  const artifactPaths = combinedArtifacts(summary, overview);
  if (artifactPaths.length) {
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data', 'aria-label': 'Schematic artifacts' });
    const thead = el('thead');
    const headRow = el('tr');
    for (const label of ['Artifact', 'Kind', 'Updated', 'Open']) {
      headRow.appendChild(el('th', {}, label));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    for (const path of artifactPaths) {
      const artifact: ArtifactEntry | undefined = findArtifactByPath(artifacts, path);
      const href = artifact?.url ?? ctx.api.contentUrl(projectId, path);
      const kind = artifact?.kind ?? fileTypeLabel(path);
      const row = el('tr');
      row.appendChild(el('td', { class: 'mono' }, path));
      row.appendChild(el('td', {}, kind));
      row.appendChild(el('td', { class: 'mut small' }, formatTimestamp(artifact?.updatedAt)));
      const linkCell = el('td');
      linkCell.appendChild(
        el(
          'a',
          {
            class: 'datasheet-link',
            href,
            target: '_blank',
            rel: 'noopener',
            'aria-label': `Open ${path} in a new tab`,
          },
          'Open ↗',
        ),
      );
      row.appendChild(linkCell);
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    handoffBody.appendChild(wrap);
  } else {
    handoffBody.appendChild(
      el(
        'p',
        { class: 'small mut' },
        'No emitted schematic artifacts yet. Files appear here once the EDA project and reports/schematic outputs exist.',
      ),
    );
  }
  handoffBody.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      'Netlist diff and full manifest stay as files under reports/schematic/ and eda/; no embedded schematic drawing or explain-notes panel.',
    ),
  );
  handoffCard.appendChild(handoffBody);
  left.appendChild(handoffCard);

  // ---- Right rail ----
  const rail = el('aside', { class: 'rail stack' });

  const adapterCard = el('div', { class: 'card pad stack-sm' });
  adapterCard.appendChild(
    sectionTitle(
      'EDA adapter',
      adapter
        ? el('span', { class: 'badge outline' }, adapter)
        : el('span', { class: 'badge' }, 'none'),
    ),
  );
  const adapterKv = el('div', { class: 'kv' });
  adapterKv.append(
    kvRow('Adapter', summary?.adapter || overview.project.adapters?.schematic || '—'),
    kvRow('Project', summary?.projectPath || '—', { mono: true }),
    kvRow('Status', summary?.status || '—'),
  );
  adapterCard.appendChild(adapterKv);
  const manifest = manifestRows(summary?.manifest, 8);
  if (manifest.length) {
    adapterCard.appendChild(el('div', { class: 'field-label' }, 'Manifest summary'));
    const manifestKv = el('div', { class: 'kv' });
    for (const row of manifest) manifestKv.appendChild(kvRow(row.key, row.value, { mono: true }));
    adapterCard.appendChild(manifestKv);
  } else {
    adapterCard.appendChild(el('p', { class: 'meta-line' }, 'No manifest entries recorded yet.'));
  }
  const openRow = el('div', { class: 'kv' });
  openRow.appendChild(
    kvRow(
      'Open',
      el(
        'a',
        {
          class: 'datasheet-link',
          href: easyeda,
          target: '_blank',
          rel: 'noopener',
          'aria-label': 'Open EasyEDA in a new tab',
        },
        'Open EasyEDA ↗',
      ),
    ),
  );
  adapterCard.appendChild(openRow);
  adapterCard.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      'Adapter-native project owns layout and schematic edits; HWB owns emit, parity, manifest and audit trail.',
    ),
  );
  rail.appendChild(adapterCard);

  const docs = (overview.project.docs ?? ctx.project?.docs ?? []).filter((doc) =>
    ['datasheets', 'spec', 'reports'].includes(doc.group),
  );
  const sourcesCard = el('div', { class: 'card pad stack-sm' });
  sourcesCard.appendChild(
    sectionTitle(
      'Data sources',
      el('span', { class: `badge${docs.length ? ' ok' : ''}` }, String(docs.length)),
    ),
  );
  if (!docs.length) {
    sourcesCard.appendChild(
      el('p', { class: 'small mut' }, 'No datasheet, spec or report files indexed yet.'),
    );
  } else {
    const list = el('div', { class: 'list' });
    for (const doc of docs) {
      const row = el('div', { class: 'list-row' });
      row.appendChild(fileBadge(doc.path, doc.kind));
      const grow = el('span', { class: 'grow' });
      grow.appendChild(el('span', { class: 'title mono' }, doc.path));
      grow.appendChild(
        el('span', { class: 'sub' }, `${doc.group} · ${doc.kind} · ${formatBytes(doc.bytes)}`),
      );
      row.appendChild(grow);
      row.appendChild(
        el(
          'a',
          {
            class: 'datasheet-link',
            href: ctx.api.contentUrl(projectId, doc.path),
            target: '_blank',
            rel: 'noopener',
            'aria-label': `Open ${doc.path} in a new tab`,
          },
          'open ↗',
        ),
      );
      list.appendChild(row);
    }
    sourcesCard.appendChild(list);
  }
  sourcesCard.appendChild(
    el('div', { class: 'actions' }, el('a', { class: 'btn sm', href: ctx.hrefFor('artifacts') }, 'Open artifacts')),
  );
  rail.appendChild(sourcesCard);

  const deskCallout = el('div', { class: 'callout info' });
  const deskInner = el('div');
  deskInner.append(
    el('strong', {}, 'Need the board? '),
    'The real 3D visualizer and bench checklist are on ',
    el('a', { href: ctx.hrefFor('bredbord') }, 'Bredbord'),
    '.',
  );
  deskCallout.appendChild(deskInner);
  rail.appendChild(deskCallout);

  const cols = el('div', { class: 'cols-2' });
  cols.append(left, rail);
  root.replaceChildren(head(ctx, overview), cols);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'WORKFLOW · SCHEMATIC / EDA', title: 'Schematic & EDA', lead: PAGE_LEAD }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx, null), loadingBlock('Loading schematic / EDA data…'));
  try {
    const overview = await ctx.api.overview(projectId);
    if (!alive || token !== mountSeq) return;
    renderSchematic(root, ctx, overview);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx, null),
      errorBlock(`Could not load schematic / EDA data: ${message}`, {
        title: 'Schematic / EDA unavailable',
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
