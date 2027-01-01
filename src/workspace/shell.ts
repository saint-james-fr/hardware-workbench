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
} from '../shared/urls';
import {
  buildResumePrompt,
  copyWithToast,
  dropdown,
  el,
  errorBlock,
  icon,
  loadingBlock,
  modKeyLabel,
  needsYouLabel,
  navIcon,
  field,
  openFormDialog,
  openPalette,
  type PaletteCommand,
} from './ui';
import { BUILD_MEDIUM_LABELS, DESK_MODE_LABELS, type BuildMedium, type DeskMode } from '../shared/build-config';
import { isValidVariantName } from '../shared/workspace-settings';
import { copyToClipboard } from '../ui/clipboard';
import type { NotesPanel } from './notes-panel';
import { currentTheme, setTheme } from '../ui/theme';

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
  enclosure: () => import('./pages/enclosure'),
  renders: () => import('./pages/renders'),
  history: () => import('./pages/history'),
  artifacts: () => import('./pages/artifacts'),
};

/** Value of the last choice in the variant list. */
const NEW_VARIANT = '+new';

/** Project pages in sidebar and palette order; their names come from PAGE_LABELS. */
const PROJECT_NAV: ReadonlyArray<{ page: PageId; icon: string; stage?: StageId; sub: string }> = [
  { page: 'home', icon: 'home', sub: 'status · needs you · activity' },
  { page: 'spec', icon: 'spec', stage: 'spec', sub: 'spec files · decisions · comments' },
  { page: 'bom', icon: 'bom', stage: 'bom', sub: 'revisions · exports · orders' },
  { page: 'schematic', icon: 'eda', stage: 'eda', sub: 'schematic · PDF · KiCad / EasyEDA' },
  { page: 'bredbord', icon: 'bredbord', stage: 'bredbord', sub: 'live 3D desk' },
  { page: 'bench', icon: 'bench', stage: 'bredbord', sub: 'debug scenario · probe steps' },
  { page: 'pcb', icon: 'pcb', stage: 'pcb', sub: 'layout handoff · fab checklist' },
  { page: 'enclosure', icon: 'enclosure', sub: 'optional 3D-printed parts · fit check' },
  { page: 'renders', icon: 'render', sub: 'product renders gallery · hero shots' },
  { page: 'history', icon: 'history', sub: 'timeline · log files' },
  { page: 'artifacts', icon: 'artifacts', sub: 'all project files' },
];

type ShellState = {
  route: WorkspaceRoute;
  projects: ProjectSummary[];
  projectsLoaded: boolean;
  project: ProjectDetail | null;
  overview: WorkspaceOverview | null;
  resolvedVariant: string | null;
  /** The URL names a project that does not exist: the chrome then shows no project. */
  projectMissing: boolean;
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
    id: 'ws-sidebar',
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

  /** Write a route to the address bar (push or replace), skipping no-op writes. */
  function writeWorkspaceUrl(route: WorkspaceRoute, mode: 'push' | 'replace' | 'none', hash = ''): void {
    if (mode === 'none') return;
    const target = workspaceRouteHref(route, { hash });
    if (target === currentUrl()) return;
    if (mode === 'push') history.pushState({}, '', target);
    else history.replaceState({}, '', target);
  }

  const initialRoute = parseWorkspaceRoute(location.search);
  writeWorkspaceUrl(initialRoute, 'replace', location.hash);

  const state: ShellState = {
    route: initialRoute,
    projects: [],
    projectsLoaded: false,
    project: null,
    overview: null,
    resolvedVariant: initialRoute.variant,
    projectMissing: false,
  };

  let navSeq = 0;
  let currentPage: WorkspacePageModule | null = null;
  let firstRouteApplied = false;
  let paletteController: { close: () => void } | null = null;
  let hashTimer: ReturnType<typeof setTimeout> | null = null;
  let overviewRequest: { key: string; promise: Promise<WorkspaceOverview> } | null = null;

  // Derived from state.
  const chromeProject = (): string | null => (state.projectMissing ? null : state.route.project);
  const projectName = (): string => state.project?.name ?? state.overview?.project.name ?? state.route.project ?? '';
  const projectDir = (): string => state.project?.dir ?? state.overview?.project.dir ?? '';
  const projectVariants = (): Array<{ id: string; name?: string }> =>
    (state.project?.variants ?? state.overview?.project.variants ?? []).map((v) => ({
      id: v.id,
      name: v.name,
    }));
  const projectNeedsYou = (): Array<{ id: string; kind: string; title: string; detail: string; target?: string }> =>
    state.overview?.needsYou ?? state.project?.needsYou ?? [];
  const projectDocs = () => state.project?.docs ?? state.overview?.project.docs ?? [];

  // ---- Toasts ----
  const toast = (message: string, tone: ToastTone = 'info'): void => {
    const region = toastRegion;
    if (!region) return;
    // A modal <dialog> covers and silences the rest of the page, so toasts show inside the open one.
    const host = Array.from(document.querySelectorAll('dialog[open]')).at(-1) ?? document.body;
    if (region.parentElement !== host) host.append(region);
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
  let navOpen = false;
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
    if (!chromeProject()) {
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
    const projectId = chromeProject();
    const desk = isDeskPage(state.route.page) && projectId !== null;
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
    pageRoot.classList.toggle('ws-main--desk', desk);
    pageRoot.classList.toggle('page-root--desk', desk);
    pageRoot.classList.toggle('content--desk', desk);
    if (notesPanel) notesPanel.setProject(projectId);
    const pageTitle = state.projectMissing ? 'Project not found' : PAGE_LABELS[state.route.page];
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
      el('span', { class: 'brand-name' }, 'Hardware Workbench'),
    );
    sidebar.classList.toggle('nav-open', navOpen);
    sidebar.append(brand);

    const projectId = chromeProject();
    if (projectId) {
      sidebar.appendChild(projectSwitcher(projectId));

      const nav = el('nav', { class: 'snav', 'aria-label': 'Project pages' });
      nav.appendChild(el('div', { class: 'snav-label' }, 'Project'));
      for (const item of projectPages()) {
        const active = state.route.page === item.page;
        const link = el('a', {
          class: `nav-item${active ? ' on' : ''}`,
          href: hrefFor(item.page),
          ...(active ? { 'aria-current': 'page' } : {}),
          dataset: { nav: item.page },
        });
        link.append(navIcon(item.icon, item.stage), el('span', {}, PAGE_LABELS[item.page]));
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
            link.appendChild(el('span', { class: 'nav-count', title: needsYouLabel(needs) }, String(needs)));
          }
          projectsNav.appendChild(link);
        }
      }
      sidebar.appendChild(projectsNav);
      sidebar.appendChild(workspaceNav());
    }
  }

  /** The open project's name; it opens the list of the other projects. */
  function projectSwitcher(projectId: string): HTMLElement {
    const summary = el(
      'summary',
      { class: 'project-switch', title: 'Switch project', 'data-testid': 'project-switch' },
      el('span', { class: 'grow' }, projectName() || projectId),
      icon('chevron'),
    );
    const others = state.projects.filter((project) => project.id !== projectId);
    const panel = el(
      'div',
      { class: 'menu-panel' },
      ...others.map((project) =>
        el(
          'a',
          {
            class: 'menu-item',
            href: hrefFor('home', { project: project.id, variant: project.variants[0]?.id ?? null }),
          },
          project.name || project.id,
        ),
      ),
      others.length ? el('div', { class: 'menu-sep' }) : null,
      el('a', { class: 'menu-item', href: hrefFor('projects') }, 'All projects'),
    );
    return dropdown(summary, panel);
  }

  /** Project pages that apply to the active variant: a PCB-only variant has no breadboard. */
  function projectPages(): typeof PROJECT_NAV {
    const activeVariantId = state.resolvedVariant ?? state.route.variant;
    const activeVariant =
      (state.project?.variants ?? []).find((variant) => variant.id === activeVariantId) ?? state.project?.variants[0];
    const deskSkipped =
      state.overview?.buildConfig?.effective.deskSkipped === true || activeVariant?.deskLayoutMode === 'skip';
    return PROJECT_NAV.filter((item) => !(deskSkipped && item.page === 'bredbord'));
  }

  /** Global workspace pages (all projects, new project, settings), available on every route. */
  function workspaceNav(): HTMLElement {
    const nav = el('nav', { class: 'snav snav--workspace', 'aria-label': 'Workspace pages' });
    nav.appendChild(el('div', { class: 'snav-label' }, 'Workspace'));
    const items: Array<{ page: PageId; icon: string }> = [
      { page: 'projects', icon: 'projects' },
      { page: 'kickoff', icon: 'kickoff' },
      { page: 'settings', icon: 'settings' },
    ];
    for (const item of items) {
      const active = state.route.page === item.page;
      const link = el('a', {
        class: `nav-item${active ? ' on' : ''}`,
        href: hrefFor(item.page),
        ...(active ? { 'aria-current': 'page' } : {}),
        dataset: { nav: item.page },
      });
      link.append(navIcon(item.icon), el('span', {}, PAGE_LABELS[item.page]));
      nav.appendChild(link);
    }
    return nav;
  }

  function openNewVariantDialog(projectId: string): void {
    const choice = (id: string, options: Array<[value: string, label: string]>): HTMLSelectElement =>
      el(
        'select',
        { id, 'data-testid': id },
        options.map(([value, label]) => el('option', { value }, label)),
      );
    const id = el('input', {
      id: 'variant-new-id',
      type: 'text',
      placeholder: 'rev-2',
      required: true,
      'data-testid': 'variant-new-id',
    });
    const name = el('input', { id: 'variant-new-name', type: 'text' });
    const from = choice('variant-new-from', [
      ['', 'Blank variant'],
      ...projectVariants().map((variant): [string, string] => [variant.id, `Copy ${variant.id}`]),
    ]);
    const copyLayout = el('input', { type: 'checkbox', id: 'variant-new-copy-layout', disabled: true });
    from.addEventListener('change', () => {
      copyLayout.disabled = from.value === '';
      if (from.value === '') copyLayout.checked = false;
    });
    const inherit: [string, string] = ['', 'Inherit project default'];
    const buildMedium = choice('variant-new-build-medium', [inherit, ...Object.entries(BUILD_MEDIUM_LABELS)]);
    const deskMode = choice('variant-new-desk-mode', [inherit, ...Object.entries(DESK_MODE_LABELS)]);
    openFormDialog({
      toast,
      title: 'New circuit variant',
      content: [
        field('Variant id', id, 'Creates circuits/<id>.yaml and its own BOM revisions under bom/variants/<id>/.'),
        field('Display name (optional)', name),
        field('Start from', from),
        el('label', { class: 'row' }, copyLayout, el('span', {}, ' Also copy desk layout (placement/wires)')),
        field('Build medium', buildMedium),
        field('Breadboard', deskMode),
      ],
      submitLabel: 'Create variant',
      busyLabel: 'Creating…',
      testId: 'variant-new-submit',
      check: () => {
        const value = id.value.trim();
        if (!value) return [id, 'Enter a variant id.'];
        return isValidVariantName(value)
          ? null
          : [id, 'Use letters, numbers, dots, dashes and underscores, and start with a letter or a number.'];
      },
      submit: async () => {
        const result = await api.createVariant(projectId, {
          id: id.value.trim(),
          ...(name.value.trim() ? { name: name.value.trim() } : {}),
          ...(from.value ? { from: from.value, copyLayout: copyLayout.checked } : {}),
          ...(buildMedium.value ? { buildMedium: buildMedium.value as BuildMedium } : {}),
          ...(deskMode.value ? { deskMode: deskMode.value as DeskMode } : {}),
        });
        toast(`Created variant ${result.id}`, 'ok');
        await refreshShell();
        // Another project may be open by now.
        if (state.route.project === projectId) setVariant(result.id);
      },
    });
  }

  function renderTopbar(): void {
    topbar.replaceChildren();
    // Narrow pages only: the sidebar is closed there until this button opens it.
    const navToggle = el(
      'button',
      {
        type: 'button',
        class: 'notes-toggle nav-toggle',
        'aria-expanded': String(navOpen),
        'aria-controls': 'ws-sidebar',
        'data-testid': 'nav-toggle',
        onclick: () => {
          navOpen = !navOpen;
          sidebar.classList.toggle('nav-open', navOpen);
          navToggle.setAttribute('aria-expanded', String(navOpen));
        },
      },
      icon('bom'),
      'Menu',
    );
    topbar.appendChild(navToggle);
    const projectId = chromeProject();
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
        crumbs.append(el('strong', { 'aria-current': 'page' }, PAGE_LABELS.projects));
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
      const label = el('label', {
        class: 'variant-picker',
        title: 'Active variant: the BOM, schematic, desk and bench pages show this one',
      });
      label.append(el('span', { class: 'variant-label' }, 'Variant'));
      const select = el('select', {
        'aria-label': 'Active circuit variant',
        'data-testid': 'variant-select',
      }) as HTMLSelectElement;
      const variants = projectVariants();
      if (!variants.length) select.appendChild(el('option', { value: '' }, 'No variants'));
      for (const variant of variants) {
        const option = el('option', { value: variant.id }, variant.id);
        if (variant.name) option.title = variant.name;
        if (variant.id === (state.resolvedVariant ?? state.route.variant)) option.selected = true;
        select.appendChild(option);
      }
      select.append(el('hr'), el('option', { value: NEW_VARIANT }, 'New variant…'));
      const shown = select.value;
      select.addEventListener('change', () => {
        if (select.value !== NEW_VARIANT) return setVariant(select.value || null);
        select.value = shown;
        openNewVariantDialog(projectId);
      });
      label.appendChild(select);
      topbar.appendChild(label);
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
    const searchBtn = el(
      'button',
      {
        type: 'button',
        class: 'notes-toggle',
        'aria-label': 'Search pages and projects',
        'aria-haspopup': 'dialog',
        'aria-keyshortcuts': 'Meta+K Control+K',
        'data-testid': 'palette-button',
      },
      icon('search'),
      el('span', {}, 'Search'),
      el('span', { class: 'kbd', 'aria-hidden': 'true' }, `${modKeyLabel()}K`),
    );
    searchBtn.addEventListener('click', () => togglePalette());
    actions.appendChild(searchBtn);
    const themeBtn = el(
      'button',
      {
        type: 'button',
        class: 'notes-toggle',
        'data-testid': 'theme-toggle',
        title: 'Switch between light and dark',
        'aria-label': 'Switch between light and dark',
      },
      icon('theme'),
    );
    themeBtn.addEventListener('click', () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark'));
    actions.appendChild(themeBtn);
    topbar.appendChild(actions);
  }

  /** Re-render a part of the chrome and put the keyboard focus back on the same control. */
  function keepFocus(host: HTMLElement, render: () => void): void {
    const focused = document.activeElement;
    const { testid, nav } = focused instanceof HTMLElement && host.contains(focused) ? focused.dataset : {};
    render();
    if (testid) host.querySelector<HTMLElement>(`[data-testid="${testid}"]`)?.focus();
    else if (nav) host.querySelector<HTMLElement>(`[data-nav="${nav}"]`)?.focus();
  }

  function updateChrome(): void {
    keepFocus(sidebar, renderSidebar);
    keepFocus(topbar, renderTopbar);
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
    const projectId = chromeProject();
    if (projectId) {
      for (const entry of projectPages()) {
        commands.push({
          label: PAGE_LABELS[entry.page],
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
        label: 'Project notes',
        sub: 'notes/notes.md · side panel',
        group: 'Project',
        run: () => toggleNotes(),
      });
      commands.push({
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
        label: PAGE_LABELS.projects,
        sub: 'all hardware projects',
        group: 'Navigate',
        run: () => navigate('projects'),
      },
      {
        label: PAGE_LABELS.kickoff,
        sub: 'folder + scaffold',
        group: 'Navigate',
        run: () => navigate('kickoff'),
      },
      {
        label: PAGE_LABELS.settings,
        sub: 'workspace defaults for new projects',
        group: 'Navigate',
        run: () => navigate('settings'),
      },
    );
    for (const project of state.projects) {
      if (project.id === projectId) continue;
      commands.push({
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
    if (paletteController) {
      closePalette();
      return;
    }
    paletteController = openPalette(buildPaletteCommands(), () => {
      paletteController = null;
    });
  }

  // ---- Data loading ----
  async function loadProjectsForShell(seq: number): Promise<void> {
    try {
      const data = await api.listProjects();
      if (seq !== navSeq) return;
      state.projects = data.items;
      state.projectsLoaded = true;
      keepFocus(sidebar, renderSidebar);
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
            const resolved = resolveVariant(state.route.variant, project.variants);
            if (resolved !== state.route.variant) {
              const canonical = normalizeWorkspaceRoute({
                page: state.route.page,
                project: projectId,
                variant: resolved,
              });
              state.route = canonical;
              writeWorkspaceUrl(canonical, 'replace', location.hash);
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
        target.closest('details')?.setAttribute('open', '');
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
      renderPageError(error, () => void showRoute(state.route, { urlMode: 'none', focus: true, force: true }));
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
      unmountCurrentPage();
      renderPageError(error, () => void showRoute(state.route, { urlMode: 'none', focus: true, force: true }));
      return;
    }
    // A newer route already unmounted this one; the same module may now be mounted for it.
    if (seq !== navSeq) return;
    if (focus) focusPageRoot();
    if (hash) scheduleHashScroll(hash);
  }

  // ---- Route application ----
  async function showRoute(
    input: WorkspaceRoute | { page: PageId; project?: string | null; variant?: string | null },
    options: { urlMode?: 'push' | 'replace' | 'none'; focus?: boolean; hash?: string | null; force?: boolean } = {},
  ): Promise<void> {
    const normalized = normalizeWorkspaceRoute(input);
    const mode = options.urlMode ?? 'none';
    const hashPart = options.hash ?? '';
    const routeChanged = !routesEqual(state.route, normalized);
    writeWorkspaceUrl(normalized, mode, hashPart);

    if (!routeChanged && firstRouteApplied && options.force !== true) {
      if (hashPart) scheduleHashScroll(hashPart);
      return;
    }

    const seq = ++navSeq;
    closePalette();
    for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog.ws-modal[open]')) dialog.close();
    unmountCurrentPage();
    state.route = normalized;
    state.projectMissing = false;
    navOpen = false;
    overviewRequest = null;

    if (!normalized.project) {
      state.project = null;
      state.overview = null;
      state.resolvedVariant = null;
      overviewRequest = null;
    } else if (state.project && state.project.id !== normalized.project) {
      state.project = null;
      state.overview = null;
      state.resolvedVariant = normalized.variant;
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
          state.projectMissing = (error as { status?: number }).status === 404;
          updateChrome();
          if (state.projectMissing) {
            pageRoot.replaceChildren(
              errorBlock(
                `There is no project "${projectId}" in your project folders. It may have been renamed or moved.`,
                {
                  title: 'Project not found',
                  links: [el('a', { class: 'btn sm', href: hrefFor('projects') }, 'Open Projects')],
                },
              ),
            );
            focusPageRoot();
            return;
          }
          renderProjectError(
            errorMessage(error),
            () => void showRoute(state.route, { urlMode: 'none', focus: true, force: true }),
          );
          return;
        }
        if (seq !== navSeq) return;
        state.project = project;
      }

      const resolved = resolveVariant(normalized.variant, project.variants);
      if (resolved !== normalized.variant) {
        const canonical = normalizeWorkspaceRoute({
          page: normalized.page,
          project: projectId,
          variant: resolved,
        });
        state.route = canonical;
        writeWorkspaceUrl(canonical, 'replace', location.hash);
        if (normalized.variant) {
          toast(`Variant "${normalized.variant}" not found${resolved ? `, showing "${resolved}"` : ''}`, 'warn');
        }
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
    // An open dialog owns the keyboard; the palette keeps its own open/close shortcut.
    if (!paletteController && document.querySelector('dialog[open]')) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      togglePalette();
    }
    if (
      (event.key === 'n' || event.key === 'N') &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.defaultPrevented &&
      !paletteController &&
      chromeProject()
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
