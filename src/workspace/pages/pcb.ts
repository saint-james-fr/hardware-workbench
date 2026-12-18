// PCB & fab: PCB revision/status/manifest summary, versioned artifacts, exports table and
// content/external links. Layout editing stays in the adapter-native EDA project.

import type { ArtifactEntry, PcbSummary, WorkspaceOverview } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import { resolveEdaProjectTarget } from '../eda-target';
import {
  el,
  errorBlock,
  fileTypeLabel,
  findArtifactByPath,
  formatTimestamp,
  kvRow,
  loadingBlock,
  manifestRows,
  metaCell,
  pageHead,
  sectionTitle,
  stageToken,
  statusChip,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD =
  'PCB artifacts are versioned in the project tree via the chosen adapter; fabrication exports and orders attach back to an explicit BOM revision.';

function combinedArtifacts(summary: PcbSummary | null, overview: WorkspaceOverview): string[] {
  const out: string[] = [];
  const push = (value: string): void => {
    const clean = value.trim();
    if (clean && !out.includes(clean)) out.push(clean);
  };
  for (const path of summary?.artifacts ?? []) push(path);
  for (const artifact of overview.artifacts ?? []) {
    if (artifact.stage === 'pcb') push(artifact.path);
  }
  return out;
}

function pcbStatusChip(status: string | null | undefined): HTMLElement {
  if (typeof status !== 'string' || !status.trim()) return statusChip('not started', '', true);
  const label = status.trim();
  const tone = /done|pass|exact|clean|verified|routed|ok/i.test(label)
    ? 'done'
    : /needs|draft|pending|wip/i.test(label)
      ? 'needs'
      : 'edited';
  const chip = statusChip(label, tone, true);
  chip.title = label;
  return chip;
}

function head(ctx: WorkspacePageContext): HTMLElement {
  return pageHead({
    eyebrow: 'WORKFLOW · PCB & FAB',
    title: 'PCB & fabrication',
    lead: PAGE_LEAD,
    actions: [
      el('a', { class: 'btn', href: ctx.hrefFor('schematic') }, 'Schematic / EDA'),
      el('a', { class: 'btn', href: ctx.hrefFor('artifacts') }, 'Artifacts'),
    ],
  });
}

function renderPcb(root: HTMLElement, ctx: WorkspacePageContext, overview: WorkspaceOverview): void {
  const projectId = overview.projectId || ctx.projectId || '';
  const summary = overview.pcb;
  const artifacts = overview.artifacts ?? [];
  const adapter =
    overview.project.adapters?.pcb ?? overview.project.adapters?.schematic ?? null;
  const target = resolveEdaProjectTarget(overview, overview.schematic, projectId, ctx);

  // ---- Left column ----
  const left = el('div', { class: 'stack' });

  const revisionCard = el('section', { class: 'card' });
  const revisionHead = el('div', { class: 'card-h' });
  const revisionLeft = el('div', { class: 'row wrap' });
  revisionLeft.append(
    el('h2', {}, `Revision path${summary?.revision ? ` — ${summary.revision}` : ''}`),
    stageToken('pcb'),
  );
  if (adapter) revisionLeft.appendChild(el('span', { class: 'badge outline' }, adapter));
  if (summary) revisionLeft.appendChild(pcbStatusChip(summary.status));
  revisionHead.append(revisionLeft, el('span', { class: 'mut small' }, 'adapter-native tree'));
  revisionCard.appendChild(revisionHead);

  const revisionBody = el('div', { class: 'card-b stack' });
  if (!summary) {
    revisionBody.appendChild(
      el(
        'p',
        { class: 'small mut' },
        'No PCB summary recorded yet. Versioned PCB artifacts live in pcb/versions/; schematic + PCB come from the same EDA project, and exports attach back to a BOM revision once generated.',
      ),
    );
  }
  const revisionGrid = el('div', { class: 'meta-grid' });
  revisionGrid.append(
    metaCell(
      'Revision',
      summary?.revision ? el('strong', {}, summary.revision) : el('span', { class: 'mut' }, '—'),
    ),
    metaCell(
      'Status',
      summary?.status ? pcbStatusChip(summary.status) : el('span', { class: 'mut' }, 'not started'),
    ),
    metaCell('Adapter', adapter ?? '—'),
    metaCell('BOM revision', overview.bom?.revision ?? overview.project.bomRevision ?? '—'),
    metaCell('Artifacts', String(summary?.artifacts?.length ?? 0)),
    metaCell('Exports', String(Object.keys(summary?.exports ?? {}).length)),
  );
  revisionBody.appendChild(revisionGrid);
  const direction = el('div', { class: 'callout info' });
  direction.appendChild(
    el(
      'div',
      {},
      el('strong', {}, 'Accepted direction: '),
      'PCB/Fab keeps the adapter-native revision path and attaches fabrication exports and orders back to an explicit BOM revision; layout edits stay in EasyEDA, not embedded here.',
    ),
  );
  revisionBody.appendChild(direction);
  revisionCard.appendChild(revisionBody);
  left.appendChild(revisionCard);

  // PCB artifacts table/list.
  const artifactPaths = combinedArtifacts(summary, overview);
  const artifactsCard = el('section', { class: 'card' });
  const artifactsHead = el('div', { class: 'card-h' });
  artifactsHead.append(
    el('h2', {}, 'PCB artifacts'),
    el('span', { class: 'mut small' }, `${artifactPaths.length} file${artifactPaths.length === 1 ? '' : 's'}`),
  );
  artifactsCard.appendChild(artifactsHead);
  if (!artifactPaths.length) {
    artifactsCard.appendChild(
      el(
        'div',
        { class: 'card-b' },
        el(
          'p',
          { class: 'small mut' },
          'No PCB artifacts indexed yet. Versioned PCB files and fab reports appear here once emitted.',
        ),
      ),
    );
  } else {
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data', 'aria-label': 'PCB artifacts' });
    const thead = el('thead');
    const headRow = el('tr');
    for (const label of ['Artifact', 'Kind', 'Updated', 'Open']) headRow.appendChild(el('th', {}, label));
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    for (const path of artifactPaths) {
      const artifact: ArtifactEntry | undefined = findArtifactByPath(artifacts, path);
      const href = artifact?.url ?? ctx.api.contentUrl(projectId, path);
      const row = el('tr');
      row.appendChild(el('td', { class: 'mono' }, path));
      row.appendChild(el('td', {}, artifact?.kind ?? fileTypeLabel(path)));
      row.appendChild(el('td', { class: 'mut small' }, formatTimestamp(artifact?.updatedAt)));
      const openCell = el('td');
      openCell.appendChild(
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
      row.appendChild(openCell);
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    artifactsCard.appendChild(wrap);
  }
  left.appendChild(artifactsCard);

  // Exports table/list.
  const exportsCard = el('section', { class: 'card' });
  const exportsHead = el('div', { class: 'card-h' });
  const exportEntries = Object.entries(summary?.exports ?? {});
  exportsHead.append(
    el('h2', {}, 'PCB & fab exports'),
    el('span', { class: 'mut small' }, `${exportEntries.length} export${exportEntries.length === 1 ? '' : 's'}`),
  );
  exportsCard.appendChild(exportsHead);
  if (!exportEntries.length) {
    exportsCard.appendChild(
      el(
        'div',
        { class: 'card-b' },
        el(
          'p',
          { class: 'small mut' },
          'No PCB exports recorded yet. Adapter/fab exports appear here once generated and stay linked to their files.',
        ),
      ),
    );
  } else {
    const wrap = el('div', { class: 'table-wrap' });
    const table = el('table', { class: 'data', 'aria-label': 'PCB exports' });
    const thead = el('thead');
    const headRow = el('tr');
    for (const label of ['Export', 'File', 'Open']) headRow.appendChild(el('th', {}, label));
    thead.appendChild(headRow);
    table.appendChild(thead);
    const tbody = el('tbody');
    for (const [label, rawValue] of exportEntries) {
      const value = String(rawValue ?? '').trim();
      const artifact = findArtifactByPath(artifacts, value);
      const href = /^https?:\/\//i.test(value)
        ? value
        : artifact?.url ?? (value ? ctx.api.contentUrl(projectId, value) : null);
      const row = el('tr');
      row.appendChild(el('td', {}, label));
      row.appendChild(el('td', { class: 'mono' }, value || '—'));
      const openCell = el('td');
      if (href) {
        openCell.appendChild(
          el(
            'a',
            {
              class: 'datasheet-link',
              href,
              target: '_blank',
              rel: 'noopener',
              'aria-label': `Open ${value || label} in a new tab`,
            },
            'Open ↗',
          ),
        );
      } else {
        openCell.appendChild(el('span', { class: 'mut small' }, '—'));
      }
      row.appendChild(openCell);
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    wrap.appendChild(table);
    exportsCard.appendChild(wrap);
  }
  left.appendChild(exportsCard);

  // ---- Right rail ----
  const rail = el('aside', { class: 'rail stack' });
  const manifestCard = el('div', { class: 'card pad stack-sm' });
  manifestCard.appendChild(sectionTitle('PCB manifest'));
  const kv = el('div', { class: 'kv' });
  kv.append(
    kvRow('Revision', summary?.revision || '—', { mono: true }),
    kvRow('Status', summary?.status || 'not started'),
    kvRow('Adapter', adapter || '—'),
    kvRow('Project', overview.schematic?.projectPath || '—', { mono: true }),
    kvRow('BOM revision', overview.bom?.revision ?? overview.project.bomRevision ?? '—', { mono: true }),
  );
  manifestCard.appendChild(kv);
  const manifest = manifestRows(summary?.manifest, 8);
  if (manifest.length) {
    manifestCard.appendChild(el('div', { class: 'field-label' }, 'Manifest summary'));
    const manifestKv = el('div', { class: 'kv' });
    for (const row of manifest) manifestKv.appendChild(kvRow(row.key, row.value, { mono: true }));
    manifestCard.appendChild(manifestKv);
  } else {
    manifestCard.appendChild(el('p', { class: 'meta-line' }, 'No manifest entries recorded yet.'));
  }
  const openKv = el('div', { class: 'kv' });
  if (target.primaryUrl) {
    openKv.appendChild(
      kvRow(
        'Open',
        el(
          'a',
          {
            class: 'datasheet-link',
            href: target.primaryUrl,
            target: '_blank',
            rel: 'noopener',
            'aria-label': `${target.primaryLabel}${target.primaryPath ? ` (${target.primaryPath})` : ''}`,
          },
          `${target.primaryLabel} ↗`,
        ),
      ),
    );
  } else {
    openKv.appendChild(kvRow('Open', el('span', { class: 'mut' }, 'No local project file found yet')));
  }
  manifestCard.appendChild(openKv);
  if (target.folder) {
    const folderRow = el('div', { class: 'kv' });
    const reveal = el(
      'button',
      {
        type: 'button',
        class: 'datasheet-link',
        style: 'background:none;border:0;padding:0;cursor:pointer;font:inherit;',
        'data-testid': 'pcb-reveal-eda-folder',
      },
      `${target.folder} · Reveal in Finder`,
    );
    reveal.addEventListener('click', () => {
      void ctx.api
        .revealPath(projectId, target.folder!)
        .then(() => ctx.toast(`Opened ${target.folder} in Finder`, 'ok'))
        .catch((error: unknown) =>
          ctx.toast(`Could not open folder: ${error instanceof Error ? error.message : String(error)}`, 'warn'),
        );
    });
    folderRow.appendChild(kvRow('Project folder', reveal));
    manifestCard.appendChild(folderRow);
  }
  manifestCard.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      'Schematic + PCB come from the same adapter-native project; HWB records the manifest and audit trail.',
    ),
  );
  rail.appendChild(manifestCard);

  const relatedCallout = el('div', { class: 'callout info' });
  const relatedInner = el('div');
  relatedInner.append(
    'Need the schematic handoff? See ',
    el('a', { href: ctx.hrefFor('schematic') }, 'Schematic / EDA'),
    '; the live board is on ',
    el('a', { href: ctx.hrefFor('bredbord') }, 'Bredbord'),
    '.',
  );
  relatedCallout.appendChild(relatedInner);
  rail.appendChild(relatedCallout);

  const cols = el('div', { class: 'cols-2' });
  cols.append(left, rail);
  root.replaceChildren(head(ctx), cols);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'WORKFLOW · PCB & FAB', title: 'PCB & fabrication', lead: PAGE_LEAD }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx), loadingBlock('Loading PCB data…'));
  try {
    const overview = await ctx.api.overview(projectId);
    if (!alive || token !== mountSeq) return;
    renderPcb(root, ctx, overview);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx),
      errorBlock(`Could not load PCB data: ${message}`, {
        title: 'PCB data unavailable',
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
