// Workspace shell: sidebar, topbar, global variant scope, command palette, toasts, page mounting,
// error boundary, History API routing and shell-data refresh. Plain TS/DOM, no framework.

import type { PageId, ToastTone, WorkspaceApi, WorkspacePageContext, WorkspacePageModule } from './types';
import type { ProjectDetail, ProjectSummary } from '../shared/project-types';
import type { StageId, WorkspaceOverview } from '../shared/workspace-types';
import {
  PAGE_LABELS,
  buildWorkspaceHref,
  isDeskPage,
  isWorkspaceRoutePath,
  normalizeWorkspaceRoute,
  parseWorkspaceRoute,
  resolveVariant,
  routesEqual,
  workspaceRouteHref,
  type WorkspaceRoute,
} from './router';
import {
  buildResumePrompt,
  copyWithToast,
  el,
  errorBlock,
  icon,
  loadingBlock,
  navIcon,
  openPalette,
  projectTagline,
  summarizeLocks,
  type PaletteCommand,
  type PaletteController,
} from './ui';
import { copyToClipboard } from '../ui/clipboard';
import type { NotesPanel } from './notes-panel';

// Static dynamic-import map so Vite bundles every page module.
const pageLoaders: Record<PageId, () => Promise<{ page: WorkspacePageModule }>> = {
  projects: () => import('./pages/projects'),
  kickoff: () => import('./pages/kickoff'),
  settings: () => import('./pages/settings'),
  home: () => import('./pages/home'),
  spec: () => import('./pages/spec'),
  bom: () => import('./pages/bom'),
  schematic: () => import('./pages/schematic'),
  bredbord: () => import('./pages/bredbord'),
  bench: () => import('./pages/bench'),
  pcb: () => import('./pages/pcb'),
  renders: () => import('./pages/renders'),
  history: () => import('./pages/history'),
  artifacts: () => import('./pages/artifacts'),
};

type ShellState = {
  route: WorkspaceRoute;
  projects: ProjectSummary[];
  roots: string[];
  projectsLoaded: boolean;
  project: ProjectDetail | null;
  overview: WorkspaceOverview | null;
  resolvedVariant: string | null;
  projectError: string | null;
};

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function mountWorkspaceShell(root: HTMLElement, api: WorkspaceApi): void {
  // Toast live region: reuse the one in workspace/index.html, else create one.
  let toastRegion = document.getElementById('ws-toast-region');
  if (!toastRegion) {
    toastRegion = el('div', {
      id: 'ws-toast-region',
      class: 'toast-region',
      role: 'status',
      'aria-live': 'polite',
      'aria-atomic': 'true',
    });
    document.body.appendChild(toastRegion);
  }

  if (!document.querySelector('a.skip-link')) {
    document.body.prepend(el('a', { class: 'skip-link', href: '#page-root' }, 'Skip to main content'));
  }

  // Initial shell skeleton; the sidebar/topbar are re-rendered in place, pageRoot stays stable.
  const shellEl = el('div', { class: 'ws-shell', 'data-testid': 'workspace-shell' });
  const sidebar = el('aside', {
    class: 'sidebar ws-sidebar',
    'aria-label': 'Workspace navigation',
    'data-testid': 'workspace-sidebar',
  });
  const mainCol = el('div', { class: 'ws-main-col' });
  const topbar = el('header', {
    class: 'topbar ws-topbar',
    'data-testid': 'workspace-topbar',
  });
  const pageRoot = el('main', {
    id: 'page-root',
    class: 'content ws-main page-root',
    tabindex: '-1',
    'aria-label': 'Page content',
  });
  mainCol.append(topbar, pageRoot);
  const notesHost = el('aside', {
    class: 'ws-notes-panel',
    id: 'ws-notes-panel',
    'aria-label': 'Project notes',
  });
  // Start hidden: the notes panel is lazy-loaded, so until then nothing else hides this empty aside.
  notesHost.hidden = true;
  shellEl.append(sidebar, mainCol, notesHost);
  root.replaceChildren(shellEl);

  const currentUrl = (): string => `${location.pathname}${location.search}${location.hash}`;

  /** Replace the address with the canonical workspace URL for a route (no history entry). */
  function replaceWorkspaceUrl(route: WorkspaceRoute, hash = location.hash): void {
    const target = workspaceRouteHref(route, { hash });
    if (target !== currentUrl()) history.replaceState({}, '', target);
  }

  /** Write a route to the address bar (push or replace), skipping no-op writes. */
  function writeWorkspaceUrl(route: WorkspaceRoute, mode: 'push' | 'replace' | 'none', hash = ''): void {
    if (mode === 'none') return;
    const target = workspaceRouteHref(route, { hash });
    if (target === currentUrl()) return;
    if (mode === 'push') history.pushState({}, '', target);
    else history.replaceState({}, '', target);
  }

  const initialRoute = parseWorkspaceRoute(location.search);
  replaceWorkspaceUrl(initialRoute, location.hash);

  const state: ShellState = {
    route: initialRoute,
    projects: [],
    roots: [],
    projectsLoaded: false,
    project: null,
    overview: null,
    resolvedVariant: initialRoute.variant,
    projectError: null,
  };

  let navSeq = 0;
  let currentPage: WorkspacePageModule | null = null;
  let firstRouteApplied = false;
  let paletteController: PaletteController | null = null;
  let hashTimer: ReturnType<typeof setTimeout> | null = null;
  let overviewRequest: { key: string; promise: Promise<WorkspaceOverview> } | null = null;

  // Derived from state.
  const projectName = (): string => state.project?.name ?? state.overview?.project.name ?? state.route.project ?? '';
  const projectDir = (): string => state.project?.dir ?? state.overview?.project.dir ?? '';
  const displayDir = (): string => projectDir().replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
  const projectAdapters = (): { schematic: string | null; pcb: string | null } => {
    if (state.overview?.effectiveEda?.adapters) return state.overview.effectiveEda.adapters;
    if (state.project?.adapters) return state.project.adapters;
    if (state.overview?.project.adapters) return state.overview.project.adapters;
    return { schematic: null, pcb: null };
  };
  const projectVariants = (): Array<{ id: string; name?: string }> =>
    (state.project?.variants ?? state.overview?.project.variants ?? []).map((v) => ({
      id: v.id,
      name: v.name,
    }));
  const projectBomRevision = (): string | null => {
    if (state.overview) return state.overview.bom?.revision ?? null;
    return state.project?.bomRevision ?? null;
  };
  const projectNeedsYou = (): Array<{ id: string; kind: string; title: string; detail: string; target?: string }> =>
    state.overview?.needsYou ?? state.project?.needsYou ?? state.overview?.project.needsYou ?? [];
  const projectLocks = () => state.project?.locks ?? state.overview?.project.locks ?? [];
  const projectDocs = () => state.project?.docs ?? state.overview?.project.docs ?? [];
  const tagline = (): string | null => projectTagline(state.project) ?? projectTagline(state.overview?.project) ?? null;

  // ---- Toasts ----
  const toast = (message: string, tone: ToastTone = 'info'): void => {
    const region = toastRegion;
    if (!region) return;
    while (region.children.length >= 4) region.firstElementChild?.remove();
    const item = el('div', {
      class: `toast toast-${tone}`,
      role: tone === 'bad' ? 'alert' : 'status',
    });
    item.textContent = message;
    region.appendChild(item);
    const show = (): void => item.classList.add('show');
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(show);
    else show();
    setTimeout(
      () => {
        item.classList.remove('show');
        setTimeout(() => item.remove(), 220);
      },
      tone === 'bad' ? 5200 : 3200,
    );
  };

  // Notes (and the Tiptap markdown editor it carries) load on first use so every page boot stays light.
  let notesPanel: NotesPanel | null = null;
  let notesPanelLoading: Promise<NotesPanel> | null = null;
  let notesOpen = false;
  function ensureNotesPanel(): Promise<NotesPanel> {
    if (notesPanel) return Promise.resolve(notesPanel);
    if (!notesPanelLoading) {
      notesPanelLoading = import('./notes-panel').then(({ NotesPanel: Panel }) => {
        const panel = new Panel(notesHost, api, toast, (open) => {
          notesOpen = open;
          shellEl.classList.toggle('ws-notes-open', open);
          const button = topbar.querySelector<HTMLButtonElement>('[data-testid="notes-toggle"]');
          if (button) button.setAttribute('aria-pressed', String(open));
        });
        panel.setProject(state.route.project);
        notesPanel = panel;
        return panel;
      });
    }
    return notesPanelLoading;
  }
  function toggleNotes(): void {
    if (!state.route.project) {
      toast('Open a hardware project first to use project notes', 'info');
      return;
    }
    if (notesPanel) {
      notesPanel.toggle();
      return;
    }
    void ensureNotesPanel().then((panel) => panel.toggle());
  }

  // ---- Clipboard (throws on failure; callers toast via copyWithToast/ctx.copy) ----
  async function copy(text: string): Promise<void> {
    await copyToClipboard(text);
  }

  // ---- URL / route helpers ----
  function hrefFor(page: PageId, options?: { project?: string | null; variant?: string | null }): string {
    const project = options && 'project' in options ? (options.project ?? null) : state.route.project;
    const variant =
      options && 'variant' in options
        ? (options.variant ?? null)
        : project === state.route.project
          ? (state.resolvedVariant ?? state.route.variant)
          : null;
    return buildWorkspaceHref(page, { project, variant });
  }

  function navigate(page: PageId, options?: { project?: string | null; variant?: string | null }): void {
    const current = state.route;
    const nextProject = options && 'project' in options ? (options.project ?? null) : current.project;
    const projectChanged = nextProject !== current.project;
    let nextVariant: string | null;
    if (options && 'variant' in options) nextVariant = options.variant ?? null;
    else if (projectChanged) nextVariant = null;
    else nextVariant = state.resolvedVariant ?? current.variant;
    const next = normalizeWorkspaceRoute({
      page,
      project: nextProject,
      variant: nextVariant,
    });
    void showRoute(next, { urlMode: 'push', focus: true });
  }

  function setVariant(variantId: string | null): void {
    const current = state.route;
    if (!current.project) return;
    const next = normalizeWorkspaceRoute({
      page: current.page,
      project: current.project,
      variant: variantId,
    });
    void showRoute(next, { urlMode: 'push', focus: false });
  }

  // ---- Chrome rendering ----
  function applyDocumentState(): void {
    const desk = isDeskPage(state.route.page);
    const projectId = state.route.project;
    const variantId = state.resolvedVariant ?? state.route.variant;
    const apply = (node: HTMLElement): void => {
      node.dataset.page = state.route.page;
      if (projectId) node.dataset.project = projectId;
      else delete node.dataset.project;
      if (variantId) node.dataset.variant = variantId;
      else delete node.dataset.variant;
    };
    apply(document.body);
    apply(root);
    apply(pageRoot);
    root.classList.toggle('ws-root--desk', desk);
    shellEl.classList.toggle('ws-shell--desk', desk);
    mainCol.classList.toggle('ws-main-col--desk', desk);
    pageRoot.classList.toggle('ws-main--desk', desk);
    pageRoot.classList.toggle('page-root--desk', desk);
    pageRoot.classList.toggle('content--desk', desk);
    if (notesPanel) notesPanel.setProject(projectId);
    const pageTitle = PAGE_LABELS[state.route.page];
    const name = projectName();
    document.title =
      projectId && name ? `${pageTitle} — ${name} — Hardware Workbench` : `${pageTitle} — Hardware Workbench`;
  }

  function renderSidebar(): void {
    sidebar.replaceChildren();
    const brand = el('a', {
      class: 'brand',
      href: hrefFor('projects'),
      title: 'All projects',
      'aria-label': 'Hardware Workbench — Projects',
    });
    brand.append(
      el('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'HW'),
      el(
        'span',
        {},
        el('span', { class: 'brand-name' }, 'Hardware Workbench'),
        el('br'),
        el('span', { class: 'brand-sub' }, 'project workspace + visualizer'),
      ),
    );
    sidebar.appendChild(brand);

    if (state.route.project) {
      const projectId = state.route.project;
      const card = el('a', {
        class: 'project-card',
        href: hrefFor('projects'),
        title: 'Switch project',
        'data-testid': 'project-card',
      });
      const head = el('span', { class: 'pc-head' });
      head.append(el('span', { class: 'ps-name' }, projectName() || projectId));
      card.appendChild(head);
      const desc = tagline();
      if (desc) card.appendChild(el('span', { class: 'ps-desc' }, desc));
      const grid = el('span', { class: 'pc-grid' });
      const row = (key: string, value: string, mono = false): HTMLElement =>
        el('span', { class: 'pc-row' }, el('span', {}, key), el('b', { class: mono ? 'mono' : '' }, value || '—'));
      const adapters = projectAdapters();
      grid.append(
        row('BOM', projectBomRevision() ?? '—', true),
        row('Folder', displayDir() || '—', true),
        row('EDA', adapters.schematic ?? adapters.pcb ?? '—'),
        row('Locks', summarizeLocks(projectLocks())),
      );
      card.appendChild(grid);
      card.appendChild(el('span', { class: 'pc-more' }, 'Switch project ▾'));
      sidebar.appendChild(card);

      const nav = el('nav', { class: 'snav', 'aria-label': 'Project pages' });
      nav.appendChild(el('div', { class: 'snav-label' }, 'Project'));
      const activeVariantId = state.resolvedVariant ?? state.route.variant;
      const activeVariant =
        (state.project?.variants ?? []).find((variant) => variant.id === activeVariantId) ??
        state.project?.variants[0] ??
        null;
      const deskSkipped =
        state.overview?.buildConfig?.effective.deskSkipped === true || activeVariant?.deskLayoutMode === 'skip';
      const items: Array<{ page: PageId; label: string; icon: string; stage?: StageId }> = (
        [
          { page: 'home', label: 'Home', icon: 'home' },
          { page: 'spec', label: 'Spec & decisions', icon: 'spec', stage: 'spec' },
          { page: 'bom', label: 'BOM & orders', icon: 'bom', stage: 'bom' },
          { page: 'schematic', label: 'Schematic / EDA', icon: 'eda', stage: 'eda' },
          { page: 'bredbord', label: 'Bredbord', icon: 'bredbord', stage: 'bredbord' },
          { page: 'bench', label: 'Bench', icon: 'bench', stage: 'bredbord' },
          { page: 'pcb', label: 'PCB & fab', icon: 'pcb', stage: 'pcb' },
          { page: 'renders', label: 'Renders', icon: 'render' },
          { page: 'history', label: 'History', icon: 'history' },
          { page: 'artifacts', label: 'Artifacts', icon: 'artifacts' },
        ] as Array<{ page: PageId; label: string; icon: string; stage?: StageId }>
      ).filter((item) => !(deskSkipped && item.page === 'bredbord'));
      for (const item of items) {
        const active = state.route.page === item.page;
        const link = el('a', {
          class: `nav-item${active ? ' on' : ''}`,
          href: hrefFor(item.page),
          ...(active ? { 'aria-current': 'page' } : {}),
          dataset: { nav: item.page },
        });
        link.append(navIcon(item.icon, item.stage), el('span', {}, item.label));
        nav.appendChild(link);
      }
      sidebar.appendChild(nav);
      sidebar.appendChild(workspaceNav());
    } else {
      const projectsNav = el('nav', { class: 'snav', 'aria-label': 'Projects' });
      projectsNav.appendChild(el('div', { class: 'snav-label' }, 'Projects'));
      if (!state.projects.length) {
        projectsNav.appendChild(
          el(
            'span',
            { class: 'mut small doc-nav-empty' },
            state.projectsLoaded ? 'No projects yet' : 'Loading projects…',
          ),
        );
      } else {
        for (const project of state.projects) {
          const link = el('a', {
            class: 'nav-item',
            href: hrefFor('home', {
              project: project.id,
              variant: project.variants[0]?.id ?? null,
            }),
            dataset: { projectId: project.id },
            'data-testid': 'sidebar-project-link',
          });
          link.append(navIcon('projects'), el('span', { class: 'grow' }, project.name || project.id));
          const needs = project.needsYou?.length ?? 0;
          if (needs > 0) {
            link.appendChild(el('span', { class: 'nav-count', title: `${needs} needs you` }, String(needs)));
          }
          projectsNav.appendChild(link);
        }
      }
      sidebar.appendChild(projectsNav);
      sidebar.appendChild(workspaceNav());
    }
  }

  /** Global workspace pages (all projects, new project, settings), available on every route. */
  function workspaceNav(): HTMLElement {
    const nav = el('nav', { class: 'snav snav--workspace', 'aria-label': 'Workspace pages' });
    nav.appendChild(el('div', { class: 'snav-label' }, 'Workspace'));
    const items: Array<{ page: PageId; label: string; icon: string }> = [
      { page: 'projects', label: 'All projects', icon: 'projects' },
      { page: 'kickoff', label: 'New project', icon: 'kickoff' },
      { page: 'settings', label: 'Settings', icon: 'settings' },
    ];
    for (const item of items) {
      const active = state.route.page === item.page;
      const link = el('a', {
        class: `nav-item${active ? ' on' : ''}`,
        href: hrefFor(item.page),
        ...(active ? { 'aria-current': 'page' } : {}),
        dataset: { nav: item.page },
      });
      link.append(navIcon(item.icon), el('span', {}, item.label));
      nav.appendChild(link);
    }
    return nav;
  }

  function openNewVariantDialog(projectId: string): void {
    const variants = projectVariants();
    const backdrop = el('div', { class: 'ws-modal-backdrop', role: 'presentation' });
    const modal = el('div', {
      class: 'ws-modal',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'variant-new-dialog-title',
    });
    const headEl = el('div', { class: 'ws-modal-head' });
    const closeBtn = el(
      'button',
      { type: 'button', class: 'btn sm', 'aria-label': 'Close new variant dialog' },
      'Close',
    ) as HTMLButtonElement;
    closeBtn.addEventListener('click', () => close());
    headEl.append(el('h2', { id: 'variant-new-dialog-title' }, 'New circuit variant'), closeBtn);
    const body = el('div', { class: 'ws-modal-body' });
    const form = el('form', { class: 'stack', novalidate: 'true' }) as HTMLFormElement;

    const idField = el('div', { class: 'field' });
    idField.appendChild(el('label', { for: 'variant-new-id' }, 'Variant id'));
    const idInput = el('input', {
      id: 'variant-new-id',
      type: 'text',
      placeholder: 'rev-2',
      required: 'required',
      pattern: '[A-Za-z0-9][A-Za-z0-9._-]*',
      'data-testid': 'variant-new-id',
    }) as HTMLInputElement;
    idField.appendChild(idInput);
    idField.appendChild(
      el('p', { class: 'meta-line' }, 'Creates circuits/<id>.yaml and its own BOM revisions under bom/variants/<id>/.'),
    );
    form.appendChild(idField);

    const nameField = el('div', { class: 'field' });
    nameField.appendChild(el('label', { for: 'variant-new-name' }, 'Display name (optional)'));
    const nameInput = el('input', { id: 'variant-new-name', type: 'text' }) as HTMLInputElement;
    nameField.appendChild(nameInput);
    form.appendChild(nameField);

    const fromField = el('div', { class: 'field' });
    fromField.appendChild(el('label', { for: 'variant-new-from' }, 'Start from'));
    const fromSelect = el('select', { id: 'variant-new-from' }) as HTMLSelectElement;
    fromSelect.appendChild(el('option', { value: '' }, 'Blank variant'));
    for (const variant of variants) {
      fromSelect.appendChild(el('option', { value: variant.id }, `Copy ${variant.id}`));
    }
    fromField.appendChild(fromSelect);
    form.appendChild(fromField);

    const copyLayoutField = el('div', { class: 'field' });
    const copyLayoutLabel = el('label', { class: 'row' });
    const copyLayoutInput = el('input', { type: 'checkbox', id: 'variant-new-copy-layout' }) as HTMLInputElement;
    copyLayoutInput.disabled = true;
    copyLayoutLabel.append(copyLayoutInput, el('span', {}, ' Also copy desk layout (placement/wires)'));
    copyLayoutField.appendChild(copyLayoutLabel);
    fromField.appendChild(copyLayoutField);
    fromSelect.addEventListener('change', () => {
      copyLayoutInput.disabled = fromSelect.value === '';
      if (fromSelect.value === '') copyLayoutInput.checked = false;
    });

    const buildMediumField = el('div', { class: 'field' });
    buildMediumField.appendChild(el('label', { for: 'variant-new-build-medium' }, 'Build medium'));
    const buildMediumSelect = el('select', {
      id: 'variant-new-build-medium',
      'data-testid': 'variant-new-build-medium',
    }) as HTMLSelectElement;
    for (const [value, label] of [
      ['', 'Inherit project default'],
      ['breadboard', 'Breadboard'],
      ['perfboard', 'Perfboard'],
      ['pcb', 'PCB'],
    ] as const) {
      buildMediumSelect.appendChild(el('option', { value }, label));
    }
    buildMediumField.appendChild(buildMediumSelect);
    form.appendChild(buildMediumField);

    const deskModeField = el('div', { class: 'field' });
    deskModeField.appendChild(el('label', { for: 'variant-new-desk-mode' }, 'Bredbord desk'));
    const deskModeSelect = el('select', {
      id: 'variant-new-desk-mode',
      'data-testid': 'variant-new-desk-mode',
    }) as HTMLSelectElement;
    for (const [value, label] of [
      ['', 'Inherit project default'],
      ['auto', 'Desk on (auto)'],
      ['skip', 'PCB-only (desk skipped)'],
    ] as const) {
      deskModeSelect.appendChild(el('option', { value }, label));
    }
    deskModeField.appendChild(deskModeSelect);
    form.appendChild(deskModeField);

    const errorEl = el('p', { class: 'form-error', role: 'alert', hidden: true });
    form.appendChild(errorEl);
    const submitBtn = el(
      'button',
      { type: 'submit', class: 'btn primary', 'data-testid': 'variant-new-submit' },
      'Create variant',
    ) as HTMLButtonElement;
    const cancelBtn = el('button', { type: 'button', class: 'btn' }, 'Cancel') as HTMLButtonElement;
    form.appendChild(el('div', { class: 'ws-modal-actions' }, cancelBtn, submitBtn));

    const showError = (message: string): void => {
      errorEl.textContent = message;
      errorEl.hidden = !message;
    };
    cancelBtn.addEventListener('click', () => close());
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close();
    });

    let submitting = false;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (submitting) return;
      const id = idInput.value.trim();
      if (!id) {
        showError('Enter a variant id.');
        idInput.focus();
        return;
      }
      showError('');
      submitting = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating…';
      const from = fromSelect.value.trim();
      void api
        .createVariant(projectId, {
          id,
          ...(nameInput.value.trim() ? { name: nameInput.value.trim() } : {}),
          ...(from ? { from, copyLayout: copyLayoutInput.checked } : {}),
          ...(buildMediumSelect.value
            ? { buildMedium: buildMediumSelect.value as 'breadboard' | 'perfboard' | 'pcb' }
            : {}),
          ...(deskModeSelect.value ? { deskMode: deskModeSelect.value as 'auto' | 'skip' } : {}),
        })
        .then(async (result) => {
          close();
          toast(`Created variant ${result.id}`, 'ok');
          await refreshShell();
          setVariant(result.id);
        })
        .catch((error: unknown) => {
          submitting = false;
          submitBtn.disabled = false;
          submitBtn.textContent = 'Create variant';
          showError(errorMessage(error));
        });
    });

    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    function close(): void {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
    }
    body.appendChild(form);
    modal.append(headEl, body);
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
    idInput.focus();
  }

  function renderTopbar(): void {
    topbar.replaceChildren();
    const projectId = state.route.project;
    const sep = (): HTMLElement => el('span', { class: 'sep', 'aria-hidden': 'true' }, '/');

    const crumbs = el('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' });
    if (!projectId) {
      if (state.route.page === 'kickoff' || state.route.page === 'settings') {
        crumbs.append(
          el('a', { href: hrefFor('projects') }, 'Projects'),
          sep(),
          el('strong', { 'aria-current': 'page' }, PAGE_LABELS[state.route.page]),
        );
      } else {
        crumbs.append(el('strong', { 'aria-current': 'page' }, 'Projects'));
      }
    } else {
      crumbs.append(
        el('a', { href: hrefFor('projects') }, 'Projects'),
        sep(),
        el('a', { href: hrefFor('home') }, projectName() || projectId),
        sep(),
        el('strong', { 'aria-current': 'page' }, PAGE_LABELS[state.route.page]),
      );
    }
    topbar.appendChild(crumbs);

    if (projectId) {
      const picker = el('div', { class: 'variant-picker-group' });
      const label = el('label', {
        class: 'variant-picker',
        title: 'Active variant — scopes BOM, schematic, desk and bench',
      });
      label.append(el('span', { class: 'variant-label' }, 'Active variant'));
      const select = el('select', {
        'aria-label': 'Active circuit variant (scopes BOM, schematic, desk and bench)',
        'data-testid': 'variant-select',
      }) as HTMLSelectElement;
      const variants = projectVariants();
      if (variants.length) {
        for (const variant of variants) {
          const option = el('option', { value: variant.id }, variant.id);
          if (variant.name) option.title = variant.name;
          if (variant.id === (state.resolvedVariant ?? state.route.variant)) option.selected = true;
          select.appendChild(option);
        }
      } else {
        const option = el('option', { value: '' }, 'No variants');
        select.appendChild(option);
        select.disabled = true;
      }
      select.addEventListener('change', () => setVariant(select.value || null));
      label.appendChild(select);
      picker.appendChild(label);
      const addBtn = el(
        'button',
        {
          type: 'button',
          class: 'btn sm variant-new-btn',
          title: 'Create a new circuit variant with its own BOM revisions',
          'aria-label': 'New variant',
          'data-testid': 'variant-new',
        },
        '+ New variant',
      ) as HTMLButtonElement;
      addBtn.addEventListener('click', () => openNewVariantDialog(projectId));
      picker.appendChild(addBtn);
      topbar.appendChild(picker);
    }

    const actions = el('div', { class: 'top-actions' });
    if (projectId) {
      const count = projectNeedsYou().length;
      const pill = el('a', {
        class: 'needs-pill',
        href: `${hrefFor('home')}#needs`,
        'data-testid': 'needs-you-link',
        'aria-label': `Needs you: ${count}`,
      });
      if (count > 0) pill.appendChild(el('span', { class: 'needs-dot', 'aria-hidden': 'true' }));
      pill.append(el('span', {}, 'Needs you '), el('strong', {}, String(count)));
      actions.appendChild(pill);
      const notesBtn = el(
        'button',
        {
          type: 'button',
          class: 'notes-toggle',
          'aria-pressed': String(notesOpen),
          'aria-controls': 'ws-notes-panel',
          'data-testid': 'notes-toggle',
          title: 'Project notes (N)',
        },
        icon('notes'),
        el('span', {}, 'Notes'),
        el('span', { class: 'kbd', 'aria-hidden': 'true' }, 'N'),
      ) as HTMLButtonElement;
      notesBtn.addEventListener('click', () => toggleNotes());
      actions.appendChild(notesBtn);
    }
    if (state.route.page !== 'projects') {
      const button = el(
        'button',
        {
          type: 'button',
          class: 'cmdk',
          'aria-haspopup': 'dialog',
          'aria-keyshortcuts': 'Meta+K Control+K',
          'data-testid': 'palette-button',
        },
        el('span', { class: 'kbd', 'aria-hidden': 'true' }, '⌘K'),
        ' Jump',
      );
      button.addEventListener('click', () => togglePalette());
      actions.appendChild(button);
    }
    if (actions.childNodes.length) topbar.appendChild(actions);
  }

  function updateChrome(): void {
    renderSidebar();
    renderTopbar();
    applyDocumentState();
  }

  // ---- Palette ----
  function closePalette(): void {
    const controller = paletteController;
    paletteController = null;
    controller?.close();
  }

  function buildPaletteCommands(): PaletteCommand[] {
    const commands: PaletteCommand[] = [];
    const projectId = state.route.project;
    if (projectId) {
      const pages: Array<{ page: PageId; label: string; sub: string }> = [
        { page: 'home', label: 'Project home', sub: 'status · needs you · activity' },
        { page: 'spec', label: 'Spec & decisions', sub: 'spec files · decisions · comments' },
        { page: 'bom', label: 'BOM & orders', sub: 'revisions · exports · orders' },
        { page: 'schematic', label: 'Schematic / EDA', sub: 'schematic · PDF · EDA handoff' },
        { page: 'bredbord', label: 'Bredbord', sub: 'live 3D desk' },
        { page: 'bench', label: 'Bench', sub: 'debug scenario · probe steps' },
        { page: 'pcb', label: 'PCB & fab', sub: 'layout handoff · fab checklist' },
        { page: 'renders', label: 'Renders', sub: 'product renders gallery · hero shots' },
        { page: 'history', label: 'History', sub: 'timeline · observability files' },
        { page: 'artifacts', label: 'Artifacts', sub: 'all project files' },
      ];
      for (const entry of pages) {
        commands.push({
          id: `page-${entry.page}`,
          label: entry.label,
          sub: entry.sub,
          group: 'Project',
          run: () => navigate(entry.page),
        });
      }
      const resumePrompt = buildResumePrompt({
        projectId,
        name: projectName() || projectId,
        dir: projectDir(),
        variantId: state.resolvedVariant,
        docs: projectDocs(),
        needsYou: projectNeedsYou(),
      });
      commands.push({
        id: 'toggle-notes',
        label: 'Project notes',
        sub: 'notes/notes.md · side panel',
        group: 'Project',
        run: () => toggleNotes(),
      });
      commands.push({
        id: 'copy-resume',
        label: 'Copy resume prompt',
        sub: 'cold-start agent handoff',
        group: 'Actions',
        run: () => {
          void copyWithToast({ copy, toast }, resumePrompt, 'Resume prompt copied');
        },
      });
    }
    commands.push(
      {
        id: 'nav-projects',
        label: 'Projects',
        sub: 'all hardware projects',
        group: 'Navigate',
        run: () => navigate('projects'),
      },
      {
        id: 'nav-kickoff',
        label: 'New project',
        sub: 'folder + scaffold',
        group: 'Navigate',
        run: () => navigate('kickoff'),
      },
      {
        id: 'nav-settings',
        label: 'Settings',
        sub: 'workspace defaults for new projects',
        group: 'Navigate',
        run: () => navigate('settings'),
      },
    );
    for (const project of state.projects) {
      if (project.id === projectId) continue;
      commands.push({
        id: `switch-${project.id}`,
        label: `Switch project: ${project.name}`,
        sub: project.dir,
        group: 'Projects',
        run: () =>
          navigate('home', {
            project: project.id,
            variant: project.variants[0]?.id ?? null,
          }),
      });
    }
    return commands;
  }

  function togglePalette(): void {
    if (state.route.page === 'projects') return;
    if (paletteController) {
      closePalette();
      return;
    }
    paletteController = openPalette(buildPaletteCommands(), {
      onClose: () => {
        paletteController = null;
      },
    });
  }

  // ---- Data loading ----
  async function loadProjectsForShell(seq: number): Promise<void> {
    try {
      const data = await api.listProjects();
      if (seq !== navSeq) return;
      state.projects = data.items;
      state.roots = data.roots;
      state.projectsLoaded = true;
      // Workspace-level pages list all projects in the sidebar.
      if (!state.route.project) renderSidebar();
    } catch (error) {
      console.warn('Workspace shell: could not load projects list', error);
    }
  }

  /** One shared overview request per project+variant: shell chrome and the active page reuse it. */
  function fetchOverview(
    projectId: string,
    variant: string | null,
    fresh: boolean,
    seq: number,
  ): Promise<WorkspaceOverview> {
    const key = `${projectId}\0${variant ?? ''}`;
    if (!fresh && overviewRequest !== null && overviewRequest.key === key) return overviewRequest.promise;
    let promise: Promise<WorkspaceOverview>;
    promise = api.overview(projectId, variant).then(
      (overview) => {
        if (seq === navSeq && state.route.project === projectId) {
          state.overview = overview;
          updateChrome();
        }
        return overview;
      },
      (error: unknown) => {
        if (overviewRequest !== null && overviewRequest.promise === promise) overviewRequest = null;
        throw error;
      },
    );
    overviewRequest = { key, promise };
    return promise;
  }

  async function loadOverviewForShell(seq: number, projectId: string): Promise<void> {
    try {
      await fetchOverview(projectId, state.resolvedVariant ?? state.route.variant, false, seq);
    } catch (error) {
      console.warn('Workspace shell: could not load overview metadata', error);
    }
  }

  async function refreshShell(): Promise<void> {
    const seq = navSeq;
    const projectId = state.route.project;
    const errors: string[] = [];
    const tasks: Array<Promise<void>> = [];

    tasks.push(
      api
        .listProjects()
        .then((data) => {
          if (seq !== navSeq) return;
          state.projects = data.items;
          state.roots = data.roots;
          state.projectsLoaded = true;
        })
        .catch((error: unknown) => {
          errors.push(errorMessage(error));
        }),
    );
    if (projectId) {
      tasks.push(
        api
          .fetchProject(projectId)
          .then((project) => {
            if (seq !== navSeq) return;
            state.project = project;
            state.projectError = null;
            const resolved = resolveVariant(state.route.variant, project.variants);
            if (resolved !== state.route.variant) {
              const canonical = normalizeWorkspaceRoute({
                page: state.route.page,
                project: projectId,
                variant: resolved,
              });
              state.route = canonical;
              replaceWorkspaceUrl(canonical, location.hash);
            }
            state.resolvedVariant = resolved;
          })
          .catch((error: unknown) => {
            errors.push(errorMessage(error));
          }),
      );
      tasks.push(
        fetchOverview(projectId, state.resolvedVariant ?? state.route.variant, true, seq)
          .then(() => undefined)
          .catch((error: unknown) => {
            errors.push(errorMessage(error));
          }),
      );
    }
    await Promise.all(tasks);
    if (seq !== navSeq) return;
    updateChrome();
    if (errors.length) toast(`Could not refresh workspace data: ${errors[0]}`, 'warn');
  }

  // ---- Page mounting & error boundary ----
  function focusPageRoot(): void {
    try {
      pageRoot.focus({ preventScroll: true });
    } catch {
      pageRoot.focus();
    }
  }

  function renderProjectError(message: string, retry: () => void): void {
    const links: HTMLElement[] = [el('a', { class: 'btn sm', href: hrefFor('projects') }, 'Back to Projects')];
    if (state.route.project) {
      links.unshift(el('a', { class: 'btn sm', href: hrefFor('home') }, 'Try Project home'));
    }
    pageRoot.replaceChildren(
      errorBlock(`Could not load project data: ${message}`, {
        title: 'Project not available',
        retry,
        links,
      }),
    );
    focusPageRoot();
  }

  function renderPageError(error: unknown, retry: () => void): void {
    const message = errorMessage(error);
    const links: HTMLElement[] = [el('a', { class: 'btn sm', href: hrefFor('projects') }, 'Projects')];
    if (state.route.project) {
      links.unshift(el('a', { class: 'btn sm', href: hrefFor('home') }, 'Project home'));
    }
    pageRoot.replaceChildren(
      errorBlock(`Could not load this page: ${message}`, {
        title: 'Something went wrong',
        retry,
        links,
      }),
    );
    focusPageRoot();
  }

  function renderPageLoading(route: WorkspaceRoute): void {
    pageRoot.replaceChildren(loadingBlock(`Loading ${PAGE_LABELS[route.page]}…`));
  }

  function unmountCurrentPage(): void {
    const pageModule = currentPage;
    currentPage = null;
    if (pageModule?.unmount) {
      try {
        pageModule.unmount();
      } catch (error) {
        console.error('Workspace page unmount failed', error);
      }
    }
  }

  function createPageContext(route: WorkspaceRoute, seq: number): WorkspacePageContext {
    const projectId = route.project;
    const variantId = state.resolvedVariant ?? route.variant;
    return {
      page: route.page,
      projectId,
      variantId,
      get project() {
        return state.project;
      },
      get projects() {
        return state.projects;
      },
      api,
      ...(projectId
        ? {
            loadOverview: (fresh = false) =>
              fetchOverview(projectId, state.resolvedVariant ?? route.variant, fresh, seq),
          }
        : {}),
      navigate: (page, options) => navigate(page, options),
      setVariant: (variant) => setVariant(variant),
      refreshShell: () => refreshShell(),
      toast: (message, tone) => toast(message, tone),
      copy: (text) => copy(text),
      hrefFor: (page, options) => hrefFor(page, options),
    };
  }

  function scheduleHashScroll(hash: string | null): void {
    if (hashTimer) {
      clearTimeout(hashTimer);
      hashTimer = null;
    }
    if (!hash) return;
    let id = hash.replace(/^#/, '');
    try {
      id = decodeURIComponent(id);
    } catch {
      // keep raw id
    }
    if (!id) return;
    let attempts = 0;
    const attempt = (): void => {
      const target = document.getElementById(id);
      if (target) {
        hashTimer = null;
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
        return;
      }
      attempts += 1;
      if (attempts < 25) hashTimer = setTimeout(attempt, 100);
      else hashTimer = null;
    };
    hashTimer = setTimeout(attempt, 30);
  }

  async function mountPage(route: WorkspaceRoute, seq: number, focus: boolean, hash: string | null): Promise<void> {
    let loaded: { page: WorkspacePageModule };
    try {
      loaded = await pageLoaders[route.page]();
    } catch (error) {
      if (seq !== navSeq) return;
      renderPageError(error, () => void showRoute(state.route, { urlMode: 'none', focus: true }));
      return;
    }
    if (seq !== navSeq) return;
    const pageModule = loaded.page;
    currentPage = pageModule;
    const ctx = createPageContext(route, seq);
    try {
      await pageModule.mount(pageRoot, ctx);
    } catch (error) {
      if (seq !== navSeq) return;
      if (currentPage === pageModule) currentPage = null;
      try {
        pageModule.unmount?.();
      } catch {
        // ignore secondary cleanup failures
      }
      renderPageError(error, () => void showRoute(state.route, { urlMode: 'none', focus: true }));
      return;
    }
    if (seq !== navSeq) {
      if (currentPage === pageModule) {
        currentPage = null;
        try {
          pageModule.unmount?.();
        } catch {
          // ignore
        }
      }
      return;
    }
    if (focus) focusPageRoot();
    if (hash) scheduleHashScroll(hash);
  }

  // ---- Route application ----
  async function showRoute(
    input: WorkspaceRoute | { page: PageId; project?: string | null; variant?: string | null },
    options: { urlMode?: 'push' | 'replace' | 'none'; focus?: boolean; hash?: string | null } = {},
  ): Promise<void> {
    const normalized = normalizeWorkspaceRoute(input);
    const mode = options.urlMode ?? 'none';
    const hashPart = options.hash ?? '';
    const routeChanged = !routesEqual(state.route, normalized);
    writeWorkspaceUrl(normalized, mode, hashPart);

    if (!routeChanged && firstRouteApplied) {
      if (hashPart) scheduleHashScroll(hashPart);
      return;
    }

    const seq = ++navSeq;
    closePalette();
    unmountCurrentPage();
    state.route = normalized;
    overviewRequest = null;

    if (!normalized.project) {
      state.project = null;
      state.overview = null;
      state.resolvedVariant = null;
      state.projectError = null;
      overviewRequest = null;
    } else if (state.project && state.project.id !== normalized.project) {
      state.project = null;
      state.overview = null;
      state.resolvedVariant = normalized.variant;
      state.projectError = null;
      overviewRequest = null;
    } else if (!state.project) {
      state.resolvedVariant = normalized.variant;
    }

    updateChrome();
    renderPageLoading(normalized);
    if (options.focus !== false && !hashPart && mode !== 'none') {
      window.scrollTo({ top: 0 });
    }
    if (!state.projectsLoaded || !normalized.project) void loadProjectsForShell(seq);

    if (normalized.project) {
      const projectId = normalized.project;
      let project = state.project;
      if (!project || project.id !== projectId) {
        try {
          project = await api.fetchProject(projectId);
        } catch (error) {
          if (seq !== navSeq) return;
          state.project = null;
          state.overview = null;
          state.projectError = errorMessage(error);
          updateChrome();
          renderProjectError(state.projectError, () => void showRoute(state.route, { urlMode: 'none', focus: true }));
          return;
        }
        if (seq !== navSeq) return;
        state.project = project;
        state.projectError = null;
      }

      const resolved = resolveVariant(normalized.variant, project.variants);
      if (resolved !== normalized.variant) {
        const canonical = normalizeWorkspaceRoute({
          page: normalized.page,
          project: projectId,
          variant: resolved,
        });
        state.route = canonical;
        replaceWorkspaceUrl(canonical, location.hash);
      }
      state.resolvedVariant = resolved;
      updateChrome();
      void loadOverviewForShell(seq, projectId);
      await mountPage(state.route, seq, options.focus !== false, hashPart || null);
      firstRouteApplied = true;
      return;
    }

    state.resolvedVariant = null;
    updateChrome();
    await mountPage(normalized, seq, options.focus !== false, hashPart || null);
    firstRouteApplied = true;
  }

  // ---- Global listeners ----
  const onPopState = (): void => {
    const route = parseWorkspaceRoute(location.search);
    if (routesEqual(route, state.route) && state.resolvedVariant === route.variant) {
      if (location.hash) scheduleHashScroll(location.hash);
      return;
    }
    void showRoute(route, {
      urlMode: 'none',
      focus: true,
      hash: location.hash || null,
    });
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      if (state.route.page === 'projects') return;
      event.preventDefault();
      togglePalette();
    }
    if (
      (event.key === 'n' || event.key === 'N') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.defaultPrevented &&
      state.route.project
    ) {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      event.preventDefault();
      toggleNotes();
    }
  };

  const onDocumentClick = (event: MouseEvent): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target as Element | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;
    if (anchor.classList.contains('skip-link')) return;
    if (anchor.target && anchor.target !== '_self') return;
    if (anchor.hasAttribute('download')) return;
    let url: URL;
    try {
      url = new URL(anchor.href, location.href);
    } catch {
      return;
    }
    if (url.origin !== location.origin) return;
    if (!isWorkspaceRoutePath(url.pathname)) return;
    event.preventDefault();
    const next = parseWorkspaceRoute(url.search);
    const hash = url.hash || '';
    if (routesEqual(next, state.route)) {
      if (hash && hash !== location.hash) {
        history.pushState({}, '', workspaceRouteHref(state.route, { hash }));
      }
      if (hash) scheduleHashScroll(hash);
      return;
    }
    void showRoute(next, { urlMode: 'push', focus: true, hash: hash || null });
  };

  window.addEventListener('popstate', onPopState);
  document.addEventListener('keydown', onKeyDown);
  document.addEventListener('click', onDocumentClick);

  // Kick off the initial route.
  void showRoute(initialRoute, {
    urlMode: 'none',
    focus: false,
    hash: location.hash || null,
  });
}
