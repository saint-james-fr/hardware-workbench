// Projects page: project cards from /api/projects. No palette (shell disables it here),
// no desk experiments/library, no orphan links. New project is the primary CTA.

import type { ProjectSummary } from '../../ui/project-client';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  el,
  emptyBlock,
  errorBlock,
  loadingBlock,
  pageHead,
  sectionTitle,
  statusChip,
  summarizeLocks,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD =
  'Every circuit lives in a project. Pick up where you left off or start a new one — projects are the single spine across spec, BOM, schematic, bredbord/bench, PCB and release.';

function head(ctx: WorkspacePageContext): HTMLElement {
  return pageHead({
    eyebrow: 'PROJECTS',
    title: 'Projects',
    lead: PAGE_LEAD,
    actions: [
      el('a', { class: 'btn primary', href: ctx.hrefFor('kickoff'), 'data-testid': 'new-project-cta' }, 'New project'),
    ],
  });
}

function projectCard(project: ProjectSummary, ctx: WorkspacePageContext): HTMLElement {
  const defaultVariant = project.variants[0]?.id ?? null;
  const href = ctx.hrefFor('home', { project: project.id, variant: defaultVariant });
  const card = el('a', {
    class: 'project-card-lg',
    href,
    'data-testid': 'project-card',
    dataset: { projectId: project.id },
  });

  const top = el('div', { class: 'pcl-head' });
  const titleWrap = el('div');
  titleWrap.appendChild(el('div', { class: 'pcl-name' }, project.name || project.id));
  titleWrap.appendChild(el('div', { class: 'pcl-desc' }, project.dir || '—'));
  top.appendChild(titleWrap);

  const badges = el('div', { class: 'row wrap' });
  badges.appendChild(el('span', { class: 'badge outline' }, project.mode ?? 'project'));
  const needsCount = project.needsYou?.length ?? 0;
  if (needsCount > 0) {
    badges.appendChild(statusChip(`! ${needsCount} needs you`, 'needs', true));
  }
  const lockSummary = summarizeLocks(project.locks);
  badges.appendChild(
    el(
      'span',
      { class: `badge${lockSummary !== 'No locks' ? ' accent' : ''}` },
      lockSummary,
    ),
  );
  top.appendChild(badges);
  card.appendChild(top);

  const grid = el('div', { class: 'pcl-grid' });
  const variants = project.variants ?? [];
  const variantFirst = variants[0]?.name || variants[0]?.id || 'None';
  const variantExtra = variants.length > 1 ? `+ ${variants.length - 1} more` : '';

  const cell = (key: string, main: string, sub = '', mono = false): HTMLElement => {
    const wrap = el('div');
    wrap.appendChild(el('span', { class: 'k' }, key));
    wrap.appendChild(el(mono ? 'span' : 'strong', { class: mono ? 'mono' : '' }, main));
    if (sub) wrap.appendChild(el('span', { class: 'mut small' }, sub));
    return wrap;
  };

  const adapters = project.adapters ?? { schematic: null, pcb: null };
  const adapterText =
    adapters.schematic || adapters.pcb
      ? [`EDA: ${adapters.schematic ?? 'none'}`, `PCB: ${adapters.pcb ?? 'none'}`].join(' · ')
      : 'None configured';
  grid.append(
    cell('Variants', variantFirst, variantExtra),
    cell('BOM', project.bomRevision ?? '—', project.bomRevision ? 'current revision' : 'no revision yet', true),
    cell('Adapters', adapterText),
    cell('Folder', project.dir || '—', '', true),
  );
  card.appendChild(grid);

  const foot = el('div', { class: 'pcl-foot' });
  const lockSummaryText = project.locks?.length
    ? `Locks: ${lockSummary}`
    : 'No physical-fact locks';
  foot.append(
    el('span', { class: 'mut small' }, `${needsCount} needs you · ${lockSummaryText}`),
    el('span', { class: 'btn sm' }, 'Open project →'),
  );
  card.appendChild(foot);
  return card;
}

function renderProjects(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  data: { items: ProjectSummary[]; roots: string[] },
): void {
  const section = el('section', { class: 'stack' });
  const count = data.items.length;
  section.appendChild(
    sectionTitle(
      'All projects',
      el(
        'span',
        { class: 'mut small' },
        `${count} project${count === 1 ? '' : 's'} · files first · roots shown here only`,
      ),
    ),
  );

  if (!count) {
    section.appendChild(
      emptyBlock(
        'No projects found',
        data.roots.length
          ? `No hwb.yaml projects were discovered under ${data.roots.join(', ')}. Start a new project to scaffold one.`
          : 'No hwb.yaml projects were discovered in the configured project roots. Start a new project to scaffold one.',
        el('a', { class: 'btn primary sm', href: ctx.hrefFor('kickoff') }, 'New project'),
      ),
    );
  } else {
    const list = el('div', { class: 'project-list' });
    for (const project of data.items) list.appendChild(projectCard(project, ctx));
    section.appendChild(list);
  }
  if (data.roots.length) {
    section.appendChild(el('p', { class: 'meta-line' }, `Project roots: ${data.roots.join(' · ')}`));
  }
  root.replaceChildren(head(ctx), section);
}

async function mount(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx), loadingBlock('Loading projects…'));
  try {
    const data = await ctx.api.listProjects();
    if (!alive || token !== mountSeq) return;
    renderProjects(root, ctx, data);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx),
      errorBlock(`Could not load projects: ${message}`, {
        title: 'Projects unavailable',
        retry: () => void mount(root, ctx),
      }),
    );
  }
}

export const page: WorkspacePageModule = {
  mount,
  unmount() {
    alive = false;
    mountSeq += 1;
  },
};
