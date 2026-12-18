// Project home: structured project card, seven-stage status table, Needs you queue, compact
// recent activity with stage tokens/actors/full timestamps. No variants card, no gate pips, no
// desk experiments/library links.

import type { HistoryEvent, StageRow, WorkspaceOverview } from '../../shared/workspace-types';
import type { PageId, WorkspacePageContext, WorkspacePageModule } from '../types';
import { PAGE_LABELS, isPageId, isProjectPage, routeFromHref, stagePage } from '../router';
import {
  STAGE_ORDER,
  actorChip,
  buildResumePrompt,
  copyWithToast,
  el,
  errorBlock,
  formatTimestamp,
  kvRow,
  loadingBlock,
  needsTarget,
  pageHead,
  projectTagline,
  sectionTitle,
  stageToken,
  stateChip,
  statusChip,
  summarizeLocks,
  svgIcon,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD_SUFFIX =
  'One project spine across spec, BOM, schematic, bredbord/bench, PCB and release.';

type NeedsItem = WorkspaceOverview['needsYou'][number];

function head(name: string, tagline: string | null, ctx: WorkspacePageContext): HTMLElement {
  return pageHead({
    eyebrow: 'PROJECT',
    title: name || ctx.projectId || 'Project',
    lead: `${tagline ? `${tagline}. ` : ''}${PAGE_LEAD_SUFFIX}`,
    actions: [
      el('a', { class: 'btn primary', href: ctx.hrefFor('bredbord'), 'data-testid': 'open-bredbord' }, 'Open Bredbord'),
    ],
  });
}

function orderedStages(rows: StageRow[]): StageRow[] {
  const map = new Map(rows.map((row) => [row.id, row] as const));
  return STAGE_ORDER.map(
    (id) =>
      map.get(id) ?? {
        id,
        state: 'blank' as const,
        latest: '',
        updated: null,
        href: '',
      },
  );
}

function resolveStageHref(ctx: WorkspacePageContext, row: StageRow): string {
  const raw = typeof row.href === 'string' ? row.href.trim() : '';
  if (raw) {
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/workspace')) {
      const parsed = routeFromHref(raw);
      if (parsed && isProjectPage(parsed.page) && parsed.project) {
        return ctx.hrefFor(parsed.page, {
          project: parsed.project,
          variant: parsed.variant ?? ctx.variantId,
        });
      }
      if (parsed && !isProjectPage(parsed.page)) {
        return ctx.hrefFor(stagePage(row.id));
      }
      return raw;
    }
    if (raw.startsWith('?')) return `/workspace/${raw}`;
    if (raw.startsWith('#')) return `${ctx.hrefFor(stagePage(row.id))}${raw}`;
    if (isPageId(raw)) return ctx.hrefFor(raw);
    if (raw.startsWith('/')) return raw;
  }
  return ctx.hrefFor(stagePage(row.id));
}

function queueItem(item: NeedsItem, ctx: WorkspacePageContext): HTMLElement {
  const kind = item.kind ?? '';
  const iconName =
    kind === 'lock'
      ? 'lock'
      : kind === 'open_question'
        ? 'question'
        : kind === 'order_mapping'
          ? 'order'
          : 'warn';
  const stage =
    kind === 'lock'
      ? 'bredbord'
      : kind === 'open_question'
        ? 'spec'
        : kind === 'order_mapping'
          ? 'bom'
          : 'bredbord';
  const row = el('div', { class: 'queue-item' });
  const iconWrap = el('span', {
    class: `q-ico${kind === 'finding' ? ' bad' : ''}`,
    'aria-hidden': 'true',
  });
  iconWrap.appendChild(svgIcon(iconName));
  row.appendChild(iconWrap);

  const body = el('div');
  body.appendChild(el('div', { class: 'title' }, item.title || 'Needs you'));
  if (item.detail) body.appendChild(el('div', { class: 'why' }, item.detail));
  const chips = el('div', { class: 'row wrap', style: { marginTop: '5px' } });
  chips.append(stageToken(stage, { compact: true }), statusChip('! needs you', 'needs', true));
  body.appendChild(chips);
  row.appendChild(body);

  const actions = el('div', { class: 'actions' });
  const target = needsTarget(item, ctx);
  const link = el('a', {
    class: `btn${kind === 'lock' ? ' primary' : ''}`,
    href: target.href,
    ...(target.external ? { target: '_blank', rel: 'noopener' } : {}),
    'data-testid': 'needs-you-action',
  }, target.label);
  actions.appendChild(link);
  row.appendChild(actions);
  return row;
}

function activityRow(event: HistoryEvent, ctx: WorkspacePageContext): HTMLElement {
  const page = stagePage(event.stage);
  const link = el('a', {
    class: 'list-row click activity-row',
    href: ctx.hrefFor(page),
  });
  const main = el('span', { class: 'grow activity-main' });
  main.appendChild(stageToken(event.stage, { compact: true }));
  const text = el('span', { class: 'activity-text' });
  text.appendChild(el('span', { class: 'title' }, event.title || 'Event'));
  if (event.detail) text.appendChild(el('span', { class: 'sub' }, event.detail));
  main.appendChild(text);
  const time = el('span', {
    class: 'mono small mut activity-time',
    title: event.ts ? `UTC · ${event.ts}` : undefined,
  }, formatTimestamp(event.ts));
  link.append(main, actorChip(event.actor), time);
  return link;
}

function renderOverview(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
): void {
  const project = overview.project;
  const name = ctx.project?.name ?? project.name ?? ctx.projectId ?? 'Project';
  const tagline = projectTagline(ctx.project) ?? projectTagline(project);
  const stages = orderedStages(overview.stages ?? []);
  const needsYou: NeedsItem[] =
    overview.needsYou?.length
      ? overview.needsYou
      : overview.project.needsYou?.length
        ? overview.project.needsYou
        : (ctx.project?.needsYou ?? []);
  const recent = (overview.recent?.length ? overview.recent : (overview.history ?? [])).slice(0, 8);
  const variantLabel = ctx.variantId ?? overview.variantId ?? '—';
  const adapters = {
    schematic: project.adapters?.schematic ?? ctx.project?.adapters.schematic ?? null,
    pcb: project.adapters?.pcb ?? ctx.project?.adapters.pcb ?? null,
  };
  const locks = project.locks ?? ctx.project?.locks ?? [];
  const docs = project.docs ?? ctx.project?.docs ?? [];

  // Seven-stage status table.
  const statusCard = el('section', { class: 'card', id: 'status' });
  const statusHead = el('div', { class: 'card-h' });
  statusHead.appendChild(el('h2', {}, 'Project status'));
  const statusMeta = el('span', { class: 'mut small' });
  statusMeta.append(
    `Updated ${formatTimestamp(overview.generatedAt)} · `,
    el('a', { href: ctx.hrefFor('history') }, 'full history'),
  );
  statusHead.appendChild(statusMeta);
  statusCard.appendChild(statusHead);

  const tableWrap = el('div', { class: 'table-wrap' });
  const table = el('table', {
    class: 'data status-table',
    'aria-label': 'Project status by workflow stage',
  });
  const thead = el('thead');
  const headRow = el('tr');
  for (const label of ['Stage', 'State', 'Latest artifact', 'Updated', '']) {
    headRow.appendChild(el('th', {}, label));
  }
  thead.appendChild(headRow);
  table.appendChild(thead);
  const tbody = el('tbody');
  for (const row of stages) {
    const href = resolveStageHref(ctx, row);
    const tr = el('tr', { dataset: { stage: row.id } });
    const stageCell = el('td', { class: 'st-cell' });
    stageCell.appendChild(stageToken(row.id, { href }));
    tr.appendChild(stageCell);
    const stateCell = el('td');
    stateCell.appendChild(stateChip(row.state));
    tr.appendChild(stateCell);
    const latestCell = el('td', { class: 'mut small' });
    latestCell.textContent = row.latest || '—';
    tr.appendChild(latestCell);
    const updatedCell = el('td', { class: 'update' });
    updatedCell.textContent = formatTimestamp(row.updated);
    if (row.updated) updatedCell.title = `UTC · ${row.updated}`;
    tr.appendChild(updatedCell);
    const goCell = el('td');
    goCell.appendChild(
      el(
        'a',
        {
          class: 'go',
          href,
          'aria-label': `Open ${PAGE_LABELS[stagePage(row.id)]} page`,
        },
        '→',
      ),
    );
    tr.appendChild(goCell);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  statusCard.appendChild(tableWrap);
  const statusFoot = el('div', { class: 'card-b tight' });
  const statusFootP = el('p', { class: 'meta-line', style: { padding: '4px 8px' } });
  statusFootP.append(
    'Stage tokens are workflow labels, not gates: no forced order. Human actions live in ',
    el('a', { href: `${ctx.hrefFor('home')}#needs` }, 'Needs you'),
    '.',
  );
  statusFoot.appendChild(statusFootP);
  statusCard.appendChild(statusFoot);

  // Needs you + project card / links.
  const cols = el('div', { class: 'cols-2' });
  const needsSection = el('section', { class: 'stack', id: 'needs' });
  needsSection.appendChild(
    sectionTitle(
      `Needs you (${needsYou.length})`,
      el('span', { class: 'mut small' }, 'ranked queue · human actions only'),
    ),
  );
  if (!needsYou.length) {
    needsSection.appendChild(
      el(
        'div',
        { class: 'card pad' },
        el(
          'p',
          { class: 'small' },
          'Nothing needs you right now. Human-only guardrails appear here when a lock, question, order mapping or finding needs a decision.',
        ),
      ),
    );
  } else {
    const queue = el('div', { class: 'queue' });
    for (const item of needsYou) queue.appendChild(queueItem(item, ctx));
    needsSection.appendChild(queue);
    needsSection.appendChild(
      el('p', { class: 'meta-line' }, 'Only human actions appear here; completed checks drop off automatically.'),
    );
  }

  const rail = el('aside', { class: 'stack' });
  const card = el('div', { class: 'card pad stack-sm' });
  card.appendChild(sectionTitle('Project card'));
  const kv = el('div', { class: 'kv' });
  kv.append(
    kvRow('Mode', project.mode ?? ctx.project?.mode ?? 'project'),
    kvRow('Global variant', variantLabel),
    kvRow('Folder', project.dir ?? ctx.project?.dir ?? '—', { mono: true }),
    kvRow('EDA adapter', adapters.schematic ?? '—'),
    kvRow('PCB adapter', adapters.pcb ?? '—'),
    kvRow('BOM revision', overview.bom?.revision ?? project.bomRevision ?? ctx.project?.bomRevision ?? '—', { mono: true }),
    kvRow('Locks', summarizeLocks(locks)),
  );
  card.appendChild(kv);
  const resumePrompt = buildResumePrompt({
    projectId: overview.projectId || ctx.projectId,
    name,
    dir: project.dir ?? ctx.project?.dir ?? '',
    variantId: variantLabel === '—' ? null : variantLabel,
    docs,
    needsYou,
  });
  const cardActions = el('div', { class: 'actions' });
  cardActions.appendChild(el('a', { class: 'btn sm', href: ctx.hrefFor('artifacts') }, 'Project files'));
  const copyResume = el('button', { type: 'button', class: 'btn sm', 'data-testid': 'copy-resume' }, 'Copy agent resume');
  copyResume.addEventListener('click', () => {
    void copyWithToast(ctx, resumePrompt, 'Resume prompt copied');
  });
  cardActions.appendChild(copyResume);
  card.appendChild(cardActions);
  rail.appendChild(card);

  const linksCard = el('div', { class: 'card pad stack-sm' });
  linksCard.appendChild(sectionTitle('Project links', el('span', { class: 'mut small' }, 'files on disk')));
  const groupPage: Record<string, PageId> = {
    spec: 'spec',
    decisions: 'spec',
    bom: 'bom',
    orders: 'bom',
    eda: 'schematic',
    datasheets: 'schematic',
    locks: 'bredbord',
    reports: 'history',
    events: 'history',
    circuits: 'bredbord',
  };
  const picked: Array<{ doc: (typeof docs)[number]; page: PageId }> = [];
  const seenGroups = new Set<string>();
  for (const doc of docs) {
    const page = groupPage[doc.group];
    if (!page || seenGroups.has(doc.group)) continue;
    seenGroups.add(doc.group);
    picked.push({ doc, page });
    if (picked.length >= 4) break;
  }
  const linksList = el('div', { class: 'list' });
  if (picked.length) {
    for (const { doc, page } of picked) {
      const link = el('a', { class: 'list-row click', href: ctx.hrefFor(page) });
      const grow = el('span', { class: 'grow' });
      grow.appendChild(el('span', { class: 'title mono' }, doc.path));
      grow.appendChild(el('span', { class: 'sub' }, `${doc.group} · ${doc.kind}`));
      link.appendChild(grow);
      linksList.appendChild(link);
    }
  } else {
    const fallback: Array<[PageId, string, string]> = [
      ['spec', 'Spec & decisions', 'spec files, decisions, comments'],
      ['bom', 'BOM & orders', 'revisions, exports, orders'],
      ['schematic', 'Schematic / EDA', 'adapter manifest and artifacts'],
      ['artifacts', 'Artifacts', 'all indexed project files'],
    ];
    for (const [page, title, sub] of fallback) {
      const link = el('a', { class: 'list-row click', href: ctx.hrefFor(page) });
      const grow = el('span', { class: 'grow' });
      grow.appendChild(el('span', { class: 'title' }, title));
      grow.appendChild(el('span', { class: 'sub' }, sub));
      link.appendChild(grow);
      linksList.appendChild(link);
    }
  }
  linksCard.appendChild(linksList);
  rail.appendChild(linksCard);

  cols.append(needsSection, rail);

  // Recent activity.
  const activity = el('section', { class: 'stack' });
  activity.appendChild(sectionTitle('Recent activity', el('a', { href: ctx.hrefFor('history') }, 'Full history')));
  if (!recent.length) {
    activity.appendChild(
      el(
        'div',
        { class: 'card pad' },
        el(
          'p',
          { class: 'small mut' },
          'No recent activity recorded yet. Events appear here after decisions, tool runs, bench sessions and edits.',
        ),
      ),
    );
  } else {
    const list = el('div', { class: 'list' });
    for (const event of recent) list.appendChild(activityRow(event, ctx));
    activity.appendChild(el('div', { class: 'card' }, list));
  }

  root.replaceChildren(head(name, tagline, ctx), statusCard, cols, activity);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'PROJECT', title: 'Project', lead: PAGE_LEAD_SUFFIX }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  const title = ctx.project?.name ?? projectId;
  root.replaceChildren(
    head(title, projectTagline(ctx.project), ctx),
    loadingBlock('Loading project overview…'),
  );
  try {
    const overview = await ctx.api.overview(projectId);
    if (!alive || token !== mountSeq) return;
    renderOverview(root, ctx, overview);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(title, projectTagline(ctx.project), ctx),
      errorBlock(`Could not load project overview: ${message}`, {
        title: 'Overview unavailable',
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
