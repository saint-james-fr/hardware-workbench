// Kickoff (new project): agent-led scaffold. Path/folder input, optional name, "Will create"
// preview, copyable kickoff prompt, and Create project via POST /api/workspace/scaffold.

import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  ADAPTER_OPTIONS,
  EDA_GIT_POLICY_OPTIONS,
  VERIFICATION_MODE_OPTIONS,
  adapterOption,
  defaultWorkspaceSettings,
  gitPolicyOption,
  normalizeWorkspaceSettings,
  summarizeWorkspaceSettings,
  type EdaGitPolicy,
  type ProjectAdapterId,
  type VerificationMode,
  type WorkspaceSettings,
} from '../../shared/workspace-settings';
import type { ScaffoldRequest } from '../../shared/workspace-types';
import {
  BUILD_MEDIUM_LABELS,
  DESK_MODE_LABELS,
  isBuildMedium,
  isDeskMode,
  type BuildMedium,
  type DeskMode,
} from '../../shared/build-config';
import { buildKickoffPrompt, copyWithToast, el, errorBlock, icon, loadingBlock, pageHead, setFieldError } from '../ui';
import { cardHead, choiceCards, closeFolderPicker, openFolderPicker, optionSelect } from '../settings-controls';

let alive = false;
let mountSeq = 0;

export type KickoffOptionValues = {
  schematic: ProjectAdapterId;
  pcb: ProjectAdapterId;
  edaGitPolicy: EdaGitPolicy;
  verificationMode?: VerificationMode;
  buildMedium?: BuildMedium | null;
  deskMode?: DeskMode | null;
};

/** Normalize workspace settings into the kickoff form's initial control values. */
export const kickoffOptionsFromSettings = (settings: unknown): KickoffOptionValues => {
  const normalized = normalizeWorkspaceSettings(settings);
  return {
    schematic: normalized.adapters.schematic,
    pcb: normalized.adapters.pcb,
    edaGitPolicy: normalized.edaGitPolicy,
    verificationMode: normalized.verificationMode,
    buildMedium: normalized.buildMedium,
    deskMode: normalized.deskMode,
  };
};

/** Build the POST /api/workspace/scaffold request from kickoff form values. */
export const buildScaffoldRequestPayload = (input: {
  dir: string;
  name?: string;
  options: KickoffOptionValues;
}): ScaffoldRequest => {
  const dir = input.dir.trim();
  const name = input.name?.trim();
  return {
    dir,
    ...(name ? { name } : {}),
    adapters: { schematic: input.options.schematic, pcb: input.options.pcb },
    edaGitPolicy: input.options.edaGitPolicy,
    ...(input.options.verificationMode ? { verificationMode: input.options.verificationMode } : {}),
    ...(input.options.buildMedium ? { buildMedium: input.options.buildMedium } : {}),
    ...(input.options.deskMode ? { deskMode: input.options.deskMode } : {}),
  };
};

const WILL_CREATE: Array<{ badge: string; name: string; detail: string }> = [
  {
    badge: 'YML',
    name: 'hwb.yaml',
    detail: 'project manifest, adapters and conventions',
  },
  {
    badge: 'DIR',
    name: 'spec/',
    detail: 'goals.md · signal-chain.md · circuit-benchmark.md · open-questions.md',
  },
  {
    badge: 'DIR',
    name: 'bom/ · orders/ · datasheets/',
    detail: 'versioned BOM, exports, sidecars',
  },
  {
    badge: 'DIR',
    name: 'circuits/ · eda/ · pcb/',
    detail: 'netlist, EDA project, fab artifacts',
  },
  {
    badge: 'DIR',
    name: 'events/ · reports/ · locks/',
    detail: 'observability from day one',
  },
];

function head(
  title = 'New project',
  lead = 'Choose a folder and create the project files, then start the kickoff conversation with your agent.',
): HTMLElement {
  return pageHead({ eyebrow: 'WORKSPACE', title, lead });
}

function renderKickoff(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  roots: string[],
  defaultDir: string,
  rootsError: string | null,
  settings: WorkspaceSettings,
  settingsError: string | null,
): void {
  let creating = false;
  const initialOptions = kickoffOptionsFromSettings(settings);
  const defaultVariantName = normalizeWorkspaceSettings(settings).defaultVariantName;

  const dirId = 'kickoff-dir';
  const nameId = 'kickoff-name';

  const dirInput = el('input', {
    id: dirId,
    name: 'dir',
    type: 'text',
    required: 'true',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: '/path/to/projects/new-project',
    value: defaultDir,
    'aria-describedby': 'kickoff-dir-hint',
  }) as HTMLInputElement;

  const browseDirButton = el(
    'button',
    {
      type: 'button',
      class: 'btn',
      'data-testid': 'kickoff-dir-browse',
    },
    icon('folder'),
    el('span', {}, 'Browse…'),
  ) as HTMLButtonElement;
  browseDirButton.addEventListener('click', () => {
    openFolderPicker({
      ctx,
      title: 'Choose an empty folder for the new project',
      onPick: (picked) => {
        dirInput.value = picked;
        updatePreview();
        setFieldError(dirInput, '');
        dirInput.focus();
      },
    });
  });

  const nameInput = el('input', {
    id: nameId,
    name: 'name',
    type: 'text',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'e.g. new-pedal',
    'aria-describedby': 'kickoff-name-hint',
  }) as HTMLInputElement;

  const previewTarget = el('div', { class: 'mono small mut', 'data-testid': 'kickoff-preview-dir' }, defaultDir);

  const updatePreview = (): void => {
    const dir = dirInput.value.trim();
    previewTarget.textContent = dir || 'No folder yet';
  };
  dirInput.addEventListener('input', () => {
    updatePreview();
    setFieldError(dirInput, '');
  });

  const schematicSelect = optionSelect<ProjectAdapterId>(ADAPTER_OPTIONS, initialOptions.schematic, {
    id: 'kickoff-schematic-adapter',
    name: 'schematicAdapter',
    testId: 'kickoff-schematic-adapter',
  });
  const pcbSelect = optionSelect<ProjectAdapterId>(ADAPTER_OPTIONS, initialOptions.pcb, {
    id: 'kickoff-pcb-adapter',
    name: 'pcbAdapter',
    testId: 'kickoff-pcb-adapter',
  });
  const gitSelect = optionSelect<EdaGitPolicy>(EDA_GIT_POLICY_OPTIONS, initialOptions.edaGitPolicy, {
    id: 'kickoff-eda-git-policy',
    name: 'edaGitPolicy',
    testId: 'kickoff-eda-git-policy',
  });
  const buildMediumSelect = optionSelect<'unset' | BuildMedium>(
    [
      { value: 'unset', label: 'Unset — let the agent ask during kickoff' },
      ...Object.entries(BUILD_MEDIUM_LABELS).map(([value, label]) => ({ value: value as BuildMedium, label })),
    ],
    initialOptions.buildMedium ?? 'unset',
    {
      id: 'kickoff-build-medium',
      name: 'buildMedium',
      testId: 'kickoff-build-medium',
    },
  );
  const deskModeSelect = optionSelect<'unset' | DeskMode>(
    [
      { value: 'unset', label: 'Auto (derive from build medium)' },
      { value: 'auto', label: DESK_MODE_LABELS.auto },
      { value: 'skip', label: DESK_MODE_LABELS.skip },
    ],
    initialOptions.deskMode ?? 'unset',
    {
      id: 'kickoff-desk-mode',
      name: 'deskMode',
      testId: 'kickoff-desk-mode',
    },
  );
  const verificationHint = el('p', {
    class: 'settings-hint',
    id: 'kickoff-verification-mode-hint',
    'data-testid': 'kickoff-verification-mode-hint',
  });
  const verificationChoice = choiceCards<VerificationMode>(
    VERIFICATION_MODE_OPTIONS,
    initialOptions.verificationMode ?? 'full-bench',
    {
      name: 'verificationMode',
      testId: 'kickoff-verification-mode',
      idPrefix: 'kickoff-verification-mode',
      labelledBy: 'kickoff-verification-mode-label',
      onChange: () => updateOptionHints(),
    },
  );

  const schematicHint = el('p', {
    class: 'settings-hint',
    id: 'kickoff-schematic-hint',
    'data-testid': 'kickoff-schematic-hint',
  });
  const pcbHint = el('p', {
    class: 'settings-hint',
    id: 'kickoff-pcb-hint',
    'data-testid': 'kickoff-pcb-hint',
  });
  const gitHint = el('p', {
    class: 'settings-hint',
    id: 'kickoff-eda-git-policy-hint',
    'data-testid': 'kickoff-eda-git-policy-hint',
  });
  const buildMediumHint = el('p', {
    class: 'settings-hint',
    id: 'kickoff-build-medium-hint',
    'data-testid': 'kickoff-build-medium-hint',
  });
  const deskModeHint = el('p', {
    class: 'settings-hint',
    id: 'kickoff-desk-mode-hint',
    'data-testid': 'kickoff-desk-mode-hint',
  });
  const previewOptions = el('span', {
    class: 'mono small',
    'data-testid': 'kickoff-preview-options',
  });

  const currentOptions = (): KickoffOptionValues =>
    kickoffOptionsFromSettings({
      adapters: {
        schematic: schematicSelect.value,
        pcb: pcbSelect.value,
      },
      edaGitPolicy: gitSelect.value,
      verificationMode: verificationChoice.getValue(),
      buildMedium: isBuildMedium(buildMediumSelect.value) ? buildMediumSelect.value : null,
      deskMode: isDeskMode(deskModeSelect.value) ? deskModeSelect.value : null,
    });

  const updateOptionHints = (): void => {
    const options = currentOptions();
    schematicHint.textContent = adapterOption(options.schematic).hint;
    pcbHint.textContent = adapterOption(options.pcb).hint;
    gitHint.textContent = gitPolicyOption(options.edaGitPolicy).hint;
    buildMediumHint.textContent =
      'What the circuit is built on. PCB hides the breadboard unless you choose otherwise. Left unset, the agent asks.';
    deskModeHint.textContent =
      'Whether the project gets a 3D breadboard. Auto follows the build medium: no breadboard for a PCB.';
    verificationHint.textContent = 'Which checks the project needs. Recorded as its first decision.';
    previewOptions.textContent = summarizeWorkspaceSettings({
      adapters: { schematic: options.schematic, pcb: options.pcb },
      edaGitPolicy: options.edaGitPolicy,
      ...(options.verificationMode ? { verificationMode: options.verificationMode } : {}),
      ...(options.buildMedium ? { buildMedium: options.buildMedium } : {}),
      ...(options.deskMode ? { deskMode: options.deskMode } : {}),
      defaultVariantName: defaultVariantName,
    });
  };
  schematicSelect.addEventListener('change', updateOptionHints);
  pcbSelect.addEventListener('change', updateOptionHints);
  gitSelect.addEventListener('change', updateOptionHints);
  buildMediumSelect.addEventListener('change', updateOptionHints);
  deskModeSelect.addEventListener('change', updateOptionHints);

  const requireDir = (): string => {
    const dir = dirInput.value.trim();
    setFieldError(nameInput, '');
    setFieldError(dirInput, dir ? '' : 'Enter the folder for the new project.');
    if (!dir) dirInput.focus();
    return dir;
  };

  const metaChips = el('div', { class: 'meta-line' });
  const metaParts = ['Git root = project folder'];
  if (roots.length) metaParts.push(`Root: ${roots[0]}`);
  metaChips.textContent = metaParts.join(' · ');

  const createButton = el(
    'button',
    {
      type: 'submit',
      class: 'btn primary',
      'data-testid': 'create-project',
    },
    'Create project',
  ) as HTMLButtonElement;

  // Copy prompt button is built after form elements so it can validate the same dir input.
  const copyPrompt = (dir: string, created = false): void => {
    const name = nameInput.value.trim();
    const options = currentOptions();
    void copyWithToast(
      ctx,
      buildKickoffPrompt(dir, name || undefined, {
        schematic: options.schematic,
        pcb: options.pcb,
        edaGitPolicy: options.edaGitPolicy,
        ...(options.verificationMode ? { verificationMode: options.verificationMode } : {}),
        ...(options.buildMedium ? { buildMedium: options.buildMedium } : {}),
        ...(options.deskMode ? { deskMode: options.deskMode } : {}),
        variantName: defaultVariantName,
        created,
      }),
      'Kickoff prompt copied',
    );
  };
  const copyPromptButton = el(
    'button',
    {
      type: 'button',
      class: 'btn sm',
      'data-testid': 'copy-kickoff-prompt',
      onclick: () => {
        const dir = requireDir();
        if (dir) copyPrompt(dir);
      },
    },
    'Copy kickoff prompt',
  );

  /** Creating is half of the kickoff: the prompt for the agent comes next, so keep it at hand. */
  const showCreated = (created: { id: string; name: string; dir: string }): void => {
    const heading = head(`${created.name} is ready`, `The project files are in ${created.dir}.`);
    const card = el('section', { class: 'card settings-card', 'data-testid': 'kickoff-created' });
    card.append(
      cardHead('check', 'Next: start the kickoff with your agent'),
      el(
        'div',
        { class: 'card-b stack-sm' },
        el(
          'p',
          { class: 'settings-desc' },
          'Copy the prompt and paste it into your agent. It interviews you, then writes the spec and the decisions into the project.',
        ),
        el(
          'div',
          { class: 'actions' },
          el(
            'button',
            { type: 'button', class: 'btn primary', onclick: () => copyPrompt(created.dir, true) },
            icon('copy'),
            'Copy kickoff prompt',
          ),
          el('a', { class: 'btn', href: ctx.hrefFor('home', { project: created.id, variant: null }) }, 'Open project'),
        ),
      ),
    );
    root.replaceChildren(el('div', { class: 'settings-page stack' }, heading, card));
    heading.querySelector('h1')?.focus();
  };

  const form = el('form', { class: 'card settings-card', novalidate: 'true' }) as HTMLFormElement;
  form.appendChild(cardHead('folder', 'Project folder'));

  const formBody = el('div', { class: 'card-b stack' });

  const dirField = el('div', { class: 'field' });
  dirField.appendChild(el('label', { for: dirId }, 'Project folder path'));
  dirField.appendChild(el('div', { class: 'kickoff-dir-row' }, dirInput, browseDirButton));
  const dirHint = el('p', { class: 'settings-hint', id: 'kickoff-dir-hint' });
  dirHint.textContent = roots.length
    ? `Allowed project roots: ${roots.join(', ')}. Use a new or empty folder inside a root.`
    : 'Use a new or empty folder inside an allowed project root.';
  dirField.appendChild(dirHint);
  formBody.appendChild(dirField);

  if (rootsError) {
    const warn = el('div', { class: 'callout warn', role: 'status' });
    warn.appendChild(
      el('div', {}, `Could not load project roots (${rootsError}). You can still enter an allowed path manually.`),
    );
    formBody.appendChild(warn);
  }

  const nameField = el('div', { class: 'field' });
  nameField.appendChild(el('label', { for: nameId }, 'Project name (optional)'));
  nameField.appendChild(nameInput);
  nameField.appendChild(
    el(
      'p',
      { class: 'settings-hint', id: 'kickoff-name-hint' },
      'Used for the project id; defaults to the folder name.',
    ),
  );
  formBody.appendChild(nameField);

  const schematicField = el('div', { class: 'field' });
  schematicField.appendChild(el('label', { for: 'kickoff-schematic-adapter' }, 'Schematic adapter'));
  schematicField.appendChild(schematicSelect);
  schematicField.appendChild(schematicHint);

  const pcbField = el('div', { class: 'field' });
  pcbField.appendChild(el('label', { for: 'kickoff-pcb-adapter' }, 'PCB adapter'));
  pcbField.appendChild(pcbSelect);
  pcbField.appendChild(pcbHint);

  const gitField = el('div', { class: 'field' });
  gitField.appendChild(el('label', { for: 'kickoff-eda-git-policy' }, 'EDA git policy'));
  gitField.appendChild(gitSelect);
  gitField.appendChild(gitHint);

  const buildMediumField = el('div', { class: 'field' });
  buildMediumField.appendChild(el('label', { for: 'kickoff-build-medium' }, 'Build medium'));
  buildMediumField.appendChild(buildMediumSelect);
  buildMediumField.appendChild(buildMediumHint);

  const deskModeField = el('div', { class: 'field' });
  deskModeField.appendChild(el('label', { for: 'kickoff-desk-mode' }, 'Breadboard'));
  deskModeField.appendChild(deskModeSelect);
  deskModeField.appendChild(deskModeHint);

  const verificationLabel = el(
    'span',
    { class: 'field-label', id: 'kickoff-verification-mode-label' },
    'Verification mode',
  );
  const verificationField = el('div', { class: 'field full settings-choice-field' });
  verificationField.append(verificationLabel, verificationHint, verificationChoice.node);

  formBody.appendChild(el('div', { class: 'form-grid' }, schematicField, pcbField, gitField));
  formBody.appendChild(el('div', { class: 'form-grid' }, buildMediumField, deskModeField));
  formBody.appendChild(verificationField);

  const settingsLine = el('p', { class: 'settings-hint' });
  settingsLine.append(
    'Defaults (adapters, EDA git policy, verification mode, starter variant ',
    el('code', {}, defaultVariantName),
    ') come from ',
    el('a', { href: ctx.hrefFor('settings'), 'data-testid': 'kickoff-settings-link' }, 'Workspace settings'),
    ' and can be overridden per project above. Gate strictness and local toolchain paths are workspace-wide.',
  );
  formBody.appendChild(settingsLine);

  if (settingsError) {
    const settingsWarn = el('div', {
      class: 'callout warn',
      role: 'status',
      'data-testid': 'kickoff-settings-warning',
    });
    settingsWarn.appendChild(
      el('div', {}, `Could not load workspace settings (${settingsError}). Using template defaults.`),
    );
    formBody.appendChild(settingsWarn);
  }

  formBody.append(metaChips, el('div', { class: 'actions' }, createButton));

  const submitHandler = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    if (creating) return;
    const dir = requireDir();
    if (!dir) return;
    creating = true;
    createButton.disabled = true;
    createButton.textContent = 'Creating…';
    const name = nameInput.value.trim();
    try {
      const options = currentOptions();
      const created = await ctx.api.scaffoldProject(buildScaffoldRequestPayload({ dir, name, options }));
      ctx.toast(`Project created: ${created.name}`, 'ok');
      if (!alive) return;
      try {
        await ctx.refreshShell();
      } catch {
        // refreshShell reports its own warnings
      }
      if (alive) showCreated(created);
    } catch (error) {
      creating = false;
      createButton.disabled = false;
      createButton.textContent = 'Create project';
      const message = error instanceof Error ? error.message : String(error);
      const target = message.startsWith('Project name') ? nameInput : dirInput;
      setFieldError(target, message);
      target.focus();
      ctx.toast(`Could not create project: ${message}`, 'bad');
    }
  };
  form.addEventListener('submit', (event) => {
    void submitHandler(event as SubmitEvent);
  });
  form.appendChild(formBody);

  // "Will create" preview card.
  const previewCard = el('section', { class: 'card settings-card' });
  previewCard.appendChild(
    cardHead('file', 'Will create', el('span', { class: 'mut small' }, 'from conventions template')),
  );
  const previewBody = el('div', { class: 'card-b stack-sm' });
  previewBody.appendChild(el('p', { class: 'settings-hint' }, 'Target: ', previewTarget));
  previewBody.appendChild(el('p', { class: 'settings-hint' }, 'Options: ', previewOptions));
  const tree = el('div', { class: 'file-tree' });
  for (const entry of WILL_CREATE) {
    const row = el('div', { class: 'file-row' });
    row.append(
      el('span', { class: 'fi', 'aria-hidden': 'true' }, entry.badge),
      el('span', {}, el('span', { class: 'name' }, entry.name), el('span', { class: 'fd' }, entry.detail)),
    );
    tree.appendChild(row);
  }
  previewBody.appendChild(tree);
  previewCard.appendChild(previewBody);

  // Right rail: agent-led kickoff explanation, copy prompt, next stages.
  const aside = el('aside', { class: 'stack settings-aside' });
  const agentCard = el('section', { class: 'card settings-card' });
  agentCard.appendChild(cardHead('kickoff', 'Kickoff happens with your agent'));
  const agentBody = el('div', { class: 'card-b stack-sm' });
  agentBody.appendChild(
    el(
      'p',
      { class: 'settings-desc' },
      'Talk through scope, architecture, I/O, power and open questions with your agent; HWB turns the outcomes into project files.',
    ),
  );
  const steps = el('div', { class: 'steps-list' });
  const stepTexts = [
    'Choose the project folder and create the project.',
    'Copy the kickoff prompt into your agent.',
    'The agent interviews you and writes spec, decisions and session events.',
    'HWB pages pick up the files automatically.',
  ];
  for (const text of stepTexts) steps.appendChild(el('div', { class: 'kstep' }, text));
  agentBody.appendChild(steps);
  agentBody.appendChild(el('div', { class: 'actions' }, copyPromptButton));
  agentCard.appendChild(agentBody);
  aside.appendChild(agentCard);

  const nextCard = el('section', { class: 'card settings-card' });
  nextCard.appendChild(cardHead('arrow', 'Next pages'));
  nextCard.appendChild(
    el(
      'div',
      { class: 'card-b' },
      el('p', { class: 'settings-desc' }, 'Each project page shows the files your agent writes as soon as they exist.'),
    ),
  );
  aside.appendChild(nextCard);

  updateOptionHints();

  const cols = el('div', { class: 'cols-2 settings-cols' });
  const left = el('div', { class: 'stack' });
  left.append(form, previewCard);
  cols.append(left, aside);
  const page = el('div', { class: 'settings-page stack' }, head(), cols);
  root.replaceChildren(page);
}

async function mount(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(), loadingBlock('Preparing kickoff…'));
  let roots: string[] = [];
  let rootsError: string | null = null;
  try {
    const data = await ctx.api.listProjects();
    if (!alive || token !== mountSeq) return;
    roots = data.roots;
  } catch (error) {
    rootsError = error instanceof Error ? error.message : String(error);
  }
  if (!alive || token !== mountSeq) return;
  let settings = defaultWorkspaceSettings();
  let settingsError: string | null = null;
  try {
    if (typeof ctx.api.getSettings === 'function') {
      const data = await ctx.api.getSettings();
      if (!alive || token !== mountSeq) return;
      settings = normalizeWorkspaceSettings(data?.settings);
    }
  } catch (error) {
    settingsError = error instanceof Error ? error.message : String(error);
    settings = defaultWorkspaceSettings();
  }
  if (!alive || token !== mountSeq) return;
  const baseRoot = roots[0]?.replace(/\/+$/, '');
  const defaultDir = baseRoot ? `${baseRoot}/new-project` : '~/hardware-projects/new-project';
  try {
    renderKickoff(root, ctx, roots, defaultDir, rootsError, settings, settingsError);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(),
      errorBlock(`Could not build the kickoff form: ${message}`, {
        title: 'Kickoff unavailable',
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
    closeFolderPicker();
  },
};
