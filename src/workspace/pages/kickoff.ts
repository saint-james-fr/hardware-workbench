// Kickoff (new project): agent-led scaffold. Path/folder input, optional name, "Will create"
// preview, copyable kickoff prompt, and Create project via POST /api/workspace/scaffold.

import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  buildKickoffPrompt,
  copyWithToast,
  el,
  errorBlock,
  loadingBlock,
  pageHead,
  sectionTitle,
  stageToken,
} from '../ui';

let alive = false;
let mountSeq = 0;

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

function head(): HTMLElement {
  return pageHead({
    eyebrow: 'NEW PROJECT',
    title: 'Start a new project',
    lead: 'Choose a folder, scaffold the project structure, then run the kickoff conversation with your agent. HWB structures what the conversation decides into spec, decisions and events.',
  });
}

function renderKickoff(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  roots: string[],
  defaultDir: string,
  rootsError: string | null,
): void {
  let creating = false;

  const dirId = 'kickoff-dir';
  const nameId = 'kickoff-name';
  const errorId = 'kickoff-error';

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
    previewTarget.textContent = dir || '<project folder>';
  };
  dirInput.addEventListener('input', updatePreview);

  const formError = el('p', {
    id: errorId,
    class: 'form-error',
    role: 'alert',
    'aria-live': 'assertive',
    hidden: true,
  });

  const showError = (message: string): void => {
    formError.textContent = message;
    formError.hidden = !message;
  };

  const metaChips = el('div', { class: 'row wrap' });
  const chips: HTMLElement[] = [
    el('span', { class: 'chip' }, 'mode: project'),
    el('span', { class: 'chip' }, 'git root = project folder'),
  ];
  if (roots.length) {
    chips.push(el('span', { class: 'chip' }, `root: ${roots[0]}`));
  }
  for (const chip of chips) metaChips.appendChild(chip);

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
  const copyPromptButton = el(
    'button',
    {
      type: 'button',
      class: 'btn sm primary',
      'data-testid': 'copy-kickoff-prompt',
    },
    'Copy kickoff prompt',
  ) as HTMLButtonElement;
  copyPromptButton.addEventListener('click', () => {
    const dir = dirInput.value.trim();
    if (!dir) {
      showError('Enter a project folder path before copying the kickoff prompt.');
      dirInput.focus();
      return;
    }
    const name = nameInput.value.trim();
    void copyWithToast(ctx, buildKickoffPrompt(dir, name || undefined), 'Kickoff prompt copied');
  });

  const form = el('form', { class: 'card', novalidate: 'true' }) as HTMLFormElement;
  const formHead = el('div', { class: 'card-h' });
  formHead.append(el('h2', {}, 'Project folder'), el('span', { class: 'badge outline' }, 'project'));
  form.appendChild(formHead);

  const formBody = el('div', { class: 'card-b stack' });

  const dirField = el('div', { class: 'field' });
  dirField.appendChild(el('label', { for: dirId }, 'Project folder path'));
  dirField.appendChild(dirInput);
  const dirHint = el('p', { class: 'meta-line', id: 'kickoff-dir-hint' });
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
    el('p', { class: 'meta-line', id: 'kickoff-name-hint' }, 'Used for the project id; defaults to the folder name.'),
  );
  formBody.appendChild(nameField);

  formBody.append(metaChips, formError, el('div', { class: 'actions' }, createButton));

  const submitHandler = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    if (creating) return;
    const dir = dirInput.value.trim();
    if (!dir) {
      showError('Enter a folder path for the new project.');
      dirInput.focus();
      return;
    }
    showError('');
    creating = true;
    createButton.disabled = true;
    createButton.textContent = 'Creating…';
    const name = nameInput.value.trim();
    try {
      const created = await ctx.api.scaffoldProject({
        dir,
        ...(name ? { name } : {}),
      });
      if (!alive) return;
      ctx.toast(`Project created: ${created.name}`, 'ok');
      try {
        await ctx.refreshShell();
      } catch {
        // refreshShell reports its own warnings
      }
      ctx.navigate('home', { project: created.id, variant: null });
    } catch (error) {
      if (!alive) return;
      creating = false;
      createButton.disabled = false;
      createButton.textContent = 'Create project';
      const message = error instanceof Error ? error.message : String(error);
      showError(message);
      ctx.toast(`Could not create project: ${message}`, 'bad');
    }
  };
  form.addEventListener('submit', (event) => {
    void submitHandler(event as SubmitEvent);
  });
  form.appendChild(formBody);

  // "Will create" preview card.
  const previewCard = el('div', { class: 'card pad stack-sm' });
  const previewHead = sectionTitle(
    'Will create',
    el('span', { class: 'mut small' }, 'from conventions template'),
  );
  previewCard.appendChild(previewHead);
  previewCard.appendChild(
    el('p', { class: 'meta-line' }, 'Target: ', previewTarget),
  );
  const tree = el('div', { class: 'file-tree' });
  for (const entry of WILL_CREATE) {
    const row = el('div', { class: 'file-row' });
    row.append(
      el('span', { class: 'fi', 'aria-hidden': 'true' }, entry.badge),
      el(
        'span',
        {},
        el('span', { class: 'name' }, entry.name),
        el('span', { class: 'fd' }, entry.detail),
      ),
    );
    tree.appendChild(row);
  }
  previewCard.appendChild(tree);

  // Right rail: agent-led kickoff explanation, copy prompt, next stages.
  const aside = el('aside', { class: 'stack' });
  const agentCard = el('div', { class: 'card pad stack-sm' });
  agentCard.appendChild(sectionTitle('Kickoff happens with your agent'));
  agentCard.appendChild(
    el(
      'p',
      { class: 'small' },
      'Discuss scope, architecture, I/O, power and open questions in chat with your agent. HWB does not simulate that conversation as a form — it structures the outcomes into files.',
    ),
  );
  const steps = el('div', { class: 'steps-list' });
  const stepTexts = [
    'Choose the project folder and scaffold the template.',
    'Copy the kickoff prompt into your agent.',
    'The agent interviews you and writes spec, decisions and session events.',
    'HWB pages pick up the files automatically.',
  ];
  for (const text of stepTexts) steps.appendChild(el('div', { class: 'kstep' }, text));
  agentCard.appendChild(steps);
  agentCard.appendChild(el('div', { class: 'actions' }, copyPromptButton));
  aside.appendChild(agentCard);

  const info = el('div', { class: 'callout info' });
  info.appendChild(
    el(
      'div',
      {},
      el('strong', {}, 'Agent-led kickoff: '),
      'the scaffold preview shows what will be created. Discussion and decisions come from your agent conversation and stay in project files.',
    ),
  );
  aside.appendChild(info);

  const nextCard = el('div', { class: 'card pad stack-sm' });
  nextCard.appendChild(sectionTitle('Next after scaffold'));
  const tokens = el('div', { class: 'row wrap' });
  for (const stage of ['spec', 'bom', 'eda', 'bredbord', 'pcb', 'release'] as const) {
    tokens.appendChild(stageToken(stage));
  }
  nextCard.appendChild(tokens);
  nextCard.appendChild(
    el('p', { class: 'meta-line' }, 'Stage tokens label the project pages; they never force linear order.'),
  );
  aside.appendChild(nextCard);

  const cols = el('div', { class: 'cols-2' });
  const left = el('div', { class: 'stack' });
  left.append(form, previewCard);
  cols.append(left, aside);
  root.replaceChildren(head(), cols);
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
  const baseRoot = roots[0]?.replace(/\/+$/, '');
  const defaultDir = baseRoot ? `${baseRoot}/new-project` : '~/code/hw/new-project';
  try {
    renderKickoff(root, ctx, roots, defaultDir, rootsError);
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
  },
};
