// Workspace Settings page: edit defaults used when scaffolding new projects
// (schematic adapter, PCB adapter, EDA git policy). Persisted via GET/PUT /api/workspace/settings.

import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  ADAPTER_OPTIONS,
  EDA_GIT_POLICY_OPTIONS,
  adapterOption,
  defaultWorkspaceSettings,
  gitPolicyOption,
  normalizeWorkspaceSettings,
  summarizeWorkspaceSettings,
  type EdaGitPolicy,
  type ProjectAdapterId,
  type WorkspaceSettings,
} from '../../shared/workspace-settings';
import { el, errorBlock, loadingBlock, pageHead, sectionTitle } from '../ui';

let alive = false;
let mountSeq = 0;

/** Build a validated settings payload from raw form control values (invalid -> template defaults). */
export const settingsPayloadFromValues = (input: {
  schematic?: unknown;
  pcb?: unknown;
  edaGitPolicy?: unknown;
}): WorkspaceSettings =>
  normalizeWorkspaceSettings({
    adapters: { schematic: input.schematic, pcb: input.pcb },
    edaGitPolicy: input.edaGitPolicy,
  });

function optionSelect<T extends string>(
  options: readonly { value: T; label: string }[],
  value: T,
  attrs: { id: string; name: string; testId: string },
): HTMLSelectElement {
  const select = el('select', {
    id: attrs.id,
    name: attrs.name,
    'data-testid': attrs.testId,
  }) as HTMLSelectElement;
  for (const option of options) {
    const node = el('option', { value: option.value }, option.label) as HTMLOptionElement;
    if (option.value === value) node.selected = true;
    select.appendChild(node);
  }
  select.value = value;
  return select;
}

function head(ctx: WorkspacePageContext): HTMLElement {
  return pageHead({
    eyebrow: 'WORKSPACE',
    title: 'Workspace settings',
    lead: 'Defaults for new projects: EDA adapters and how the EDA project folder is stored in git.',
    actions: [
      el(
        'a',
        {
          class: 'btn',
          href: ctx.hrefFor('kickoff'),
          'data-testid': 'settings-new-project-cta',
        },
        'New project',
      ),
    ],
  });
}

function renderSettings(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  initial: WorkspaceSettings,
  loadError: string | null,
): void {
  let saving = false;

  const formError = el('p', {
    class: 'form-error',
    role: 'alert',
    'aria-live': 'assertive',
    hidden: true,
  });
  const showError = (message: string): void => {
    formError.textContent = message;
    formError.hidden = !message;
  };

  const schematicSelect = optionSelect<ProjectAdapterId>(ADAPTER_OPTIONS, initial.adapters.schematic, {
    id: 'settings-schematic-adapter',
    name: 'schematicAdapter',
    testId: 'settings-schematic-adapter',
  });
  const pcbSelect = optionSelect<ProjectAdapterId>(ADAPTER_OPTIONS, initial.adapters.pcb, {
    id: 'settings-pcb-adapter',
    name: 'pcbAdapter',
    testId: 'settings-pcb-adapter',
  });
  const gitSelect = optionSelect<EdaGitPolicy>(EDA_GIT_POLICY_OPTIONS, initial.edaGitPolicy, {
    id: 'settings-eda-git-policy',
    name: 'edaGitPolicy',
    testId: 'settings-eda-git-policy',
  });

  const schematicHint = el('p', {
    class: 'meta-line',
    id: 'settings-schematic-hint',
    'data-testid': 'settings-schematic-hint',
  });
  const pcbHint = el('p', {
    class: 'meta-line',
    id: 'settings-pcb-hint',
    'data-testid': 'settings-pcb-hint',
  });
  const gitHint = el('p', {
    class: 'meta-line',
    id: 'settings-eda-git-policy-hint',
    'data-testid': 'settings-eda-git-policy-hint',
  });

  const preview = el('div', {
    class: 'mono small mut',
    'data-testid': 'settings-preview',
    'aria-live': 'polite',
  });
  const statusNote = el('p', {
    class: 'meta-line',
    'data-testid': 'settings-status',
    'aria-live': 'polite',
  });

  const currentPayload = (): WorkspaceSettings =>
    settingsPayloadFromValues({
      schematic: schematicSelect.value,
      pcb: pcbSelect.value,
      edaGitPolicy: gitSelect.value,
    });

  const updatePreview = (): void => {
    const payload = currentPayload();
    schematicHint.textContent = adapterOption(payload.adapters.schematic).hint;
    pcbHint.textContent = adapterOption(payload.adapters.pcb).hint;
    gitHint.textContent = gitPolicyOption(payload.edaGitPolicy).hint;
    preview.textContent = `New projects will use: ${summarizeWorkspaceSettings(payload)}`;
  };
  schematicSelect.addEventListener('change', updatePreview);
  pcbSelect.addEventListener('change', updatePreview);
  gitSelect.addEventListener('change', updatePreview);

  const saveButton = el(
    'button',
    {
      type: 'submit',
      class: 'btn primary',
      'data-testid': 'save-workspace-settings',
    },
    'Save defaults',
  ) as HTMLButtonElement;
  const resetButton = el(
    'button',
    {
      type: 'button',
      class: 'btn',
      'data-testid': 'reset-workspace-settings',
    },
    'Reset to template defaults',
  ) as HTMLButtonElement;
  resetButton.addEventListener('click', () => {
    const defaults = defaultWorkspaceSettings();
    schematicSelect.value = defaults.adapters.schematic;
    pcbSelect.value = defaults.adapters.pcb;
    gitSelect.value = defaults.edaGitPolicy;
    updatePreview();
    showError('');
    statusNote.textContent = 'Template defaults selected — save to persist.';
  });

  const form = el('form', {
    class: 'card',
    novalidate: 'true',
    'data-testid': 'workspace-settings-form',
  }) as HTMLFormElement;
  const formHead = el('div', { class: 'card-h' });
  formHead.append(el('h2', {}, 'New project defaults'));
  form.appendChild(formHead);

  const formBody = el('div', { class: 'card-b stack' });
  formBody.appendChild(
    el(
      'p',
      { class: 'meta-line' },
      'Applied to new projects; existing projects are unchanged.',
    ),
  );

  if (loadError) {
    const warn = el('div', { class: 'callout warn', role: 'status', 'data-testid': 'settings-load-warning' });
    warn.appendChild(
      el('div', {}, `Could not load saved workspace settings (${loadError}). Showing template defaults.`),
    );
    formBody.appendChild(warn);
  }

  const schematicField = el('div', { class: 'field' });
  schematicField.appendChild(el('label', { for: 'settings-schematic-adapter' }, 'Schematic adapter'));
  schematicField.appendChild(schematicSelect);
  schematicField.appendChild(schematicHint);

  const pcbField = el('div', { class: 'field' });
  pcbField.appendChild(el('label', { for: 'settings-pcb-adapter' }, 'PCB adapter'));
  pcbField.appendChild(pcbSelect);
  pcbField.appendChild(pcbHint);

  const gitField = el('div', { class: 'field full' });
  gitField.appendChild(el('label', { for: 'settings-eda-git-policy' }, 'EDA git policy'));
  gitField.appendChild(gitSelect);
  gitField.appendChild(gitHint);

  formBody.appendChild(el('div', { class: 'form-grid' }, schematicField, pcbField, gitField));
  formBody.appendChild(preview);
  formBody.appendChild(statusNote);
  formBody.appendChild(formError);
  formBody.appendChild(el('div', { class: 'actions' }, saveButton, resetButton));

  form.appendChild(formBody);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (saving) return;
    void (async () => {
      saving = true;
      saveButton.disabled = true;
      saveButton.textContent = 'Saving…';
      showError('');
      const payload = currentPayload();
      try {
        const saved = await ctx.api.saveSettings(payload);
        if (!alive) return;
        const normalized = normalizeWorkspaceSettings(saved?.settings ?? payload);
        schematicSelect.value = normalized.adapters.schematic;
        pcbSelect.value = normalized.adapters.pcb;
        gitSelect.value = normalized.edaGitPolicy;
        updatePreview();
        statusNote.textContent = 'Saved workspace defaults.';
        ctx.toast('Workspace settings saved', 'ok');
      } catch (error) {
        if (!alive) return;
        const message = error instanceof Error ? error.message : String(error);
        showError(`Could not save workspace settings: ${message}`);
        ctx.toast(`Could not save settings: ${message}`, 'bad');
      } finally {
        saving = false;
        saveButton.disabled = false;
        saveButton.textContent = 'Save defaults';
      }
    })();
  });

  updatePreview();

  const aside = el('aside', { class: 'stack' });
  const helpCard = el('div', { class: 'card pad stack-sm' });
  helpCard.appendChild(sectionTitle('What these defaults mean'));
  helpCard.appendChild(
    el(
      'p',
      { class: 'small' },
      'Adapters select the EDA toolchain recorded in hwb.yaml. The git policy controls whether the EDA project folder is ignored, tracked as a proof snapshot, or left local with exports recorded only in eda/manifest.yaml.',
    ),
  );
  const hintList = el('div', { class: 'steps-list' });
  for (const option of EDA_GIT_POLICY_OPTIONS) {
    hintList.appendChild(el('div', { class: 'kstep' }, `${option.label}: ${option.hint}`));
  }
  helpCard.appendChild(hintList);
  aside.appendChild(helpCard);

  const cols = el('div', { class: 'cols-2' });
  const left = el('div', { class: 'stack' }, form);
  cols.append(left, aside);
  root.replaceChildren(head(ctx), cols);
}

async function mount(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx), loadingBlock('Loading workspace settings…'));
  let settings = defaultWorkspaceSettings();
  let loadError: string | null = null;
  try {
    if (typeof ctx.api.getSettings === 'function') {
      const response = await ctx.api.getSettings();
      if (!alive || token !== mountSeq) return;
      settings = normalizeWorkspaceSettings(response?.settings);
    }
  } catch (error) {
    loadError = error instanceof Error ? error.message : String(error);
  }
  if (!alive || token !== mountSeq) return;
  try {
    renderSettings(root, ctx, settings, loadError);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx),
      errorBlock(`Could not build the settings form: ${message}`, {
        title: 'Settings unavailable',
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
