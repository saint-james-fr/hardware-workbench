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
  'Every circuit lives in a project. Pick up where you left off or start a new one.';

function head(ctx: WorkspacePageContext): HTMLElement {
  return pageHead({
    eyebrow: 'WORKSPACE',
    title: 'Projects',
    lead: PAGE_LEAD,
    actions: [
      el('a', { class: 'btn primary', href: ctx.hrefFor('kickoff'), 'data-testid': 'new-project-cta' }, 'New project'),
    ],
  });
}

function projectCard(
  project: ProjectSummary,
  ctx: WorkspacePageContext,
  reload: () => void,
): HTMLElement {
  const name = project.name || project.id;
  const defaultVariant = project.variants[0]?.id ?? null;
  const href = ctx.hrefFor('home', { project: project.id, variant: defaultVariant });
  const card = el('article', {
    class: 'project-card-lg',
    'data-testid': 'project-card',
    dataset: { projectId: project.id },
  });

  const top = el('div', { class: 'pcl-head' });
  const titleWrap = el('div');
  titleWrap.appendChild(
    el('a', { class: 'pcl-name-link', href }, el('span', { class: 'pcl-name' }, name)),
  );
  titleWrap.appendChild(el('div', { class: 'pcl-desc' }, project.dir || '—'));
  top.appendChild(titleWrap);

  const needsCount = project.needsYou?.length ?? 0;
  if (needsCount > 0) {
    const badges = el('div', { class: 'row wrap' });
    badges.appendChild(statusChip(`${needsCount} needs you`, 'warn', true));
    top.appendChild(badges);
  }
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

  const lockSummary = summarizeLocks(project.locks);
  const foot = el('div', { class: 'pcl-foot' });
  foot.append(
    el(
      'span',
      { class: 'mut small' },
      lockSummary === 'No locks' ? 'No hardware locks' : `Hardware locks: ${lockSummary}`,
    ),
  );

  const actions = el('div', { class: 'pcl-actions' });
  const openLink = el('a', { class: 'btn sm', href }, 'Open project');
  const deleteBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn sm danger',
      'data-testid': 'delete-project',
      'aria-label': `Delete project ${name}`,
    },
    'Delete project',
  ) as HTMLButtonElement;
  actions.append(openLink, deleteBtn);
  foot.appendChild(actions);
  card.appendChild(foot);

  const confirm = el('div', {
    class: 'pcl-confirm',
    hidden: true,
    role: 'group',
    'aria-label': `Confirm deleting ${name}`,
  });
  confirm.appendChild(
    el('span', { class: 'small' }, `Move "${name}" to .hwb-trash? Files stay recoverable on disk.`),
  );
  const confirmActions = el('div', { class: 'actions' });
  const cancelBtn = el('button', { type: 'button', class: 'btn sm' }, 'Cancel') as HTMLButtonElement;
  const confirmBtn = el(
    'button',
    { type: 'button', class: 'btn sm danger', 'data-testid': 'confirm-delete-project' },
    'Move to trash',
  ) as HTMLButtonElement;
  confirmActions.append(cancelBtn, confirmBtn);
  confirm.appendChild(confirmActions);
  card.appendChild(confirm);

  let busy = false;
  deleteBtn.addEventListener('click', () => {
    if (busy) return;
    confirm.hidden = false;
    deleteBtn.hidden = true;
    confirmBtn.focus();
  });
  cancelBtn.addEventListener('click', () => {
    if (busy) return;
    confirm.hidden = true;
    deleteBtn.hidden = false;
    deleteBtn.focus();
  });
  confirmBtn.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    deleteBtn.disabled = true;
    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    confirmBtn.textContent = 'Moving…';
    void ctx.api
      .deleteProject(project.id)
      .then(async () => {
        if (!alive) return;
        ctx.toast(`Moved "${name}" to .hwb-trash`, 'ok');
        try {
          await ctx.refreshShell();
        } catch {
          // refreshShell reports its own warning toast
        }
        if (alive) reload();
      })
      .catch((error: unknown) => {
        if (!alive) return;
        busy = false;
        deleteBtn.disabled = false;
        confirmBtn.disabled = false;
        cancelBtn.disabled = false;
        confirmBtn.textContent = 'Move to trash';
        const message = error instanceof Error ? error.message : String(error);
        ctx.toast(`Could not delete project: ${message}`, 'bad');
      });
  });

  return card;
}

function renderProjects(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  data: { items: ProjectSummary[]; roots: string[] },
  reload: () => void,
): void {
  const section = el('section', { class: 'stack' });
  const count = data.items.length;
  section.appendChild(
    sectionTitle(
      'All projects',
      el(
        'span',
        { class: 'mut small' },
        `${count} project${count === 1 ? '' : 's'}`,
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
    for (const project of data.items) list.appendChild(projectCard(project, ctx, reload));
    section.appendChild(list);
  }
  if (data.roots.length) {
    const rootsLine = el('p', { class: 'meta-line' }, `Project roots: ${data.roots.join(' · ')} · `);
    rootsLine.appendChild(
      el('a', { href: ctx.hrefFor('settings') }, 'Edit roots in Settings'),
    );
    section.appendChild(rootsLine);
  }
  root.replaceChildren(head(ctx), section);
}

async function mount(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx), loadingBlock('Loading projects…'));
  const reload = (): void => {
    void mount(root, ctx);
  };
  try {
    const data = await ctx.api.listProjects();
    if (!alive || token !== mountSeq) return;
    renderProjects(root, ctx, data, reload);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx),
      errorBlock(`Could not load projects: ${message}`, {
        title: 'Projects unavailable',
        retry: reload,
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
