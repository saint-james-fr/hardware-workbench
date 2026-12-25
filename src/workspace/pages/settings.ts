// Workspace Settings page: edit defaults used when scaffolding new projects
// (project roots with folder picker, adapters, EDA git policy, verification mode, variant name,
// author identity, gate strictness), local toolchain paths with install help, and desk history
// retention. Persisted via GET/PUT /api/workspace/settings.

import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  ADAPTER_OPTIONS,
  DEFAULT_PROJECT_ROOT,
  EDA_GIT_POLICY_OPTIONS,
  GATE_STRICTNESS_OPTIONS,
  RETENTION_LIMITS,
  TOOL_OPTIONS,
  VERIFICATION_MODE_OPTIONS,
  adapterOption,
  defaultWorkspaceSettings,
  gateStrictnessOption,
  gitPolicyOption,
  isValidVariantName,
  normalizeProjectRoots,
  normalizeWorkspaceSettings,
  type EdaGitPolicy,
  type GateStrictness,
  type ProjectAdapterId,
  type ToolKey,
  type VerificationMode,
  type WorkspaceSettings,
  type WorkspaceToolStatus,
} from '../../shared/workspace-settings';
import { el, errorBlock, icon, loadingBlock, pageHead, setFieldError, statusChip } from '../ui';
import { cardHead, choiceCards, closeFolderPicker, openFolderPicker, optionSelect } from '../settings-controls';
import {
  ASSEMBLY_SMD_LABELS,
  BUILD_MEDIUM_LABELS,
  DESK_MODE_LABELS,
  isAssemblySmd,
  isBuildMedium,
  isDeskMode,
  type AssemblySmd,
  type BuildMedium,
  type DeskMode,
} from '../../shared/build-config';
import { isRecord } from '../../shared/guards';

let alive = false;
let mountSeq = 0;
let flushPendingSave: (() => void) | null = null;

/** Split a textarea value into project root lines. */
export const projectRootLinesFromText = (value: unknown): string[] =>
  normalizeProjectRoots(typeof value === 'string' ? value.split(/\r?\n/) : Array.isArray(value) ? value : []);

const optionalTrim = (value: unknown): unknown => (typeof value === 'string' ? value.trim() : value);

const numberOrUndefined = (value: unknown): unknown => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
    return value;
  }
  return value;
};

/** Build a validated settings payload from raw form control values (invalid -> template defaults). */
export const settingsPayloadFromValues = (input: {
  schematic?: unknown;
  pcb?: unknown;
  edaGitPolicy?: unknown;
  projectRoots?: unknown;
  verificationMode?: unknown;
  buildMedium?: unknown;
  deskMode?: unknown;
  assembly?: unknown;
  defaultVariantName?: unknown;
  authorName?: unknown;
  gateStrictness?: unknown;
  tools?: unknown;
  retentionMaxVersions?: unknown;
  retentionMaxAgeDays?: unknown;
}): WorkspaceSettings =>
  normalizeWorkspaceSettings({
    adapters: { schematic: input.schematic, pcb: input.pcb },
    edaGitPolicy: input.edaGitPolicy,
    projectRoots: projectRootLinesFromText(input.projectRoots),
    verificationMode: input.verificationMode,
    buildMedium: input.buildMedium,
    deskMode: input.deskMode,
    assembly: input.assembly,
    defaultVariantName: optionalTrim(input.defaultVariantName),
    authorName: input.authorName,
    gateStrictness: input.gateStrictness,
    tools: isRecord(input.tools) ? input.tools : {},
    retention: {
      deskHistoryMaxVersions: numberOrUndefined(input.retentionMaxVersions),
      deskHistoryMaxAgeDays: numberOrUndefined(input.retentionMaxAgeDays),
    },
  });

function textInput(attrs: {
  id: string;
  name: string;
  testId: string;
  value?: string;
  placeholder?: string;
  type?: string;
  /** Whole number from 0 to `max`. */
  max?: number;
  maxLength?: number;
}): HTMLInputElement {
  const input = el('input', {
    id: attrs.id,
    name: attrs.name,
    type: attrs.type ?? 'text',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: attrs.placeholder ?? '',
    ...(attrs.max !== undefined ? { min: '0', max: String(attrs.max), step: '1', required: true } : {}),
    ...(attrs.maxLength !== undefined ? { maxlength: String(attrs.maxLength) } : {}),
    'data-testid': attrs.testId,
  }) as HTMLInputElement;
  input.value = attrs.value ?? '';
  return input;
}

function field(
  label: string | HTMLElement,
  control: HTMLElement,
  hint?: HTMLElement,
  className = 'field',
): HTMLElement {
  const wrap = el('div', { class: className });
  if (typeof label === 'string') {
    const id = control.id;
    wrap.appendChild(el('label', { for: id }, label));
  } else {
    wrap.appendChild(label);
  }
  wrap.appendChild(control);
  if (hint) wrap.appendChild(hint);
  return wrap;
}

function head(ctx: WorkspacePageContext): HTMLElement {
  return pageHead({
    eyebrow: 'WORKSPACE',
    title: 'Workspace settings',
    lead: 'Defaults for new projects, where projects live, local toolchain paths and history retention.',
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

function statusForTool(status: WorkspaceToolStatus | undefined): {
  state: string;
  tone: string;
  chip: string;
  text: string;
} {
  if (!status) {
    return { state: 'unknown', tone: '', chip: 'Unchecked', text: 'Change a setting to check this tool.' };
  }
  if (!status.available) {
    return {
      state: 'missing',
      tone: 'warn',
      chip: status.resolved ? 'Setup needed' : 'Not found',
      text: status.detail ?? 'Not installed or not on PATH.',
    };
  }
  const meta: string[] = [];
  if (status.version) meta.push(status.version);
  if (!status.configured) meta.push(status.resolved ? `found at ${status.resolved}` : 'found automatically');
  if (status.detail) meta.push(status.detail);
  return {
    state: 'available',
    tone: 'ok',
    chip: 'Installed',
    text: meta.length ? meta.join(' · ') : 'Ready',
  };
}

function renderSettings(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  initial: WorkspaceSettings,
  envOverride = false,
  effectiveRoots: string[] = [],
  initialToolsStatus: WorkspaceToolStatus[] = [],
): void {
  /** What the server has: a field that is not valid keeps this value until it is fixed. */
  let savedSettings = initial;
  let saving = false;
  let dirty = false;
  let changeSeq = 0;
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let resetArmed = false;
  let resetArmTimer: ReturnType<typeof setTimeout> | null = null;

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

  // ---- Project roots ----
  let roots: string[] = [...(initial.projectRoots ?? [])];
  const rootsList = el('div', { class: 'roots-list', 'data-testid': 'settings-project-roots' });

  // ---- New project defaults ----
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
  const buildMediumSelect = optionSelect<'unset' | BuildMedium>(
    [
      { value: 'unset', label: 'Unset — ask / per project (default)' },
      ...Object.entries(BUILD_MEDIUM_LABELS).map(([value, label]) => ({ value: value as BuildMedium, label })),
    ],
    initial.buildMedium ?? 'unset',
    {
      id: 'settings-build-medium',
      name: 'buildMedium',
      testId: 'settings-build-medium',
    },
  );
  const deskModeSelect = optionSelect<'unset' | DeskMode>(
    [
      { value: 'unset', label: 'Auto (derive from build medium)' },
      { value: 'auto', label: DESK_MODE_LABELS.auto },
      { value: 'skip', label: DESK_MODE_LABELS.skip },
    ],
    initial.deskMode ?? 'unset',
    {
      id: 'settings-desk-mode',
      name: 'deskMode',
      testId: 'settings-desk-mode',
    },
  );
  const assemblySmdSelect = optionSelect<'unset' | AssemblySmd>(
    [
      { value: 'unset', label: 'Unset — ask / per variant' },
      ...Object.entries(ASSEMBLY_SMD_LABELS).map(([value, label]) => ({
        value: value as AssemblySmd,
        label,
      })),
    ],
    initial.assembly?.smd ?? 'unset',
    {
      id: 'settings-assembly-smd',
      name: 'assemblySmd',
      testId: 'settings-assembly-smd',
    },
  );
  const verificationHint = el('p', {
    class: 'settings-hint',
    id: 'settings-verification-mode-hint',
    'data-testid': 'settings-verification-mode-hint',
  });
  const verificationLabel = el(
    'span',
    { class: 'field-label', id: 'settings-verification-mode-label' },
    'Verification mode',
  );
  const verificationChoice = choiceCards<VerificationMode>(VERIFICATION_MODE_OPTIONS, initial.verificationMode, {
    name: 'verificationMode',
    testId: 'settings-verification-mode',
    idPrefix: 'settings-verification-mode',
    labelledBy: 'settings-verification-mode-label',
    onChange: () => handleChoiceChange(),
  });
  const variantInput = textInput({
    id: 'settings-default-variant-name',
    name: 'defaultVariantName',
    testId: 'settings-default-variant-name',
    value: initial.defaultVariantName,
    placeholder: 'prototype-v1',
  });
  const authorInput = textInput({
    id: 'settings-author-name',
    name: 'authorName',
    testId: 'settings-author-name',
    value: initial.authorName,
    placeholder: 'Your name (optional)',
    maxLength: 80,
  });

  // ---- Gate strictness ----
  const strictnessHint = el('p', {
    class: 'settings-hint',
    id: 'settings-gate-strictness-hint',
    'data-testid': 'settings-gate-strictness-hint',
  });
  const strictnessLabel = el('span', { class: 'field-label', id: 'settings-gate-strictness-label' }, 'Gate strictness');
  const strictnessChoice = choiceCards<GateStrictness>(GATE_STRICTNESS_OPTIONS, initial.gateStrictness, {
    name: 'gateStrictness',
    testId: 'settings-gate-strictness',
    idPrefix: 'settings-gate-strictness',
    labelledBy: 'settings-gate-strictness-label',
    onChange: () => handleChoiceChange(),
  });

  // ---- Local toolchain ----
  const toolInputs = {} as Record<ToolKey, HTMLInputElement>;
  const toolStatusEls = {} as Record<ToolKey, HTMLElement>;
  for (const option of TOOL_OPTIONS) {
    toolInputs[option.key] = textInput({
      id: `settings-tool-${option.key}`,
      name: `tool-${option.key}`,
      testId: `settings-tool-${option.key}`,
      value: initial.tools[option.key],
      placeholder: option.placeholder,
    });
    toolStatusEls[option.key] = el('p', {
      class: 'settings-tool-status',
      id: `settings-tool-status-${option.key}`,
      'data-testid': `settings-tool-status-${option.key}`,
      'data-status': 'unknown',
      'aria-live': 'polite',
    });
  }

  // ---- Retention ----
  const maxVersionsInput = textInput({
    id: 'settings-retention-max-versions',
    name: 'deskHistoryMaxVersions',
    testId: 'settings-retention-max-versions',
    type: 'number',
    max: RETENTION_LIMITS.deskHistoryMaxVersions,
    value: String(initial.retention.deskHistoryMaxVersions),
    placeholder: '100',
  });
  const maxAgeInput = textInput({
    id: 'settings-retention-max-age-days',
    name: 'deskHistoryMaxAgeDays',
    testId: 'settings-retention-max-age-days',
    type: 'number',
    max: RETENTION_LIMITS.deskHistoryMaxAgeDays,
    value: String(initial.retention.deskHistoryMaxAgeDays),
    placeholder: '90',
  });

  const schematicHint = el('p', {
    class: 'settings-hint',
    id: 'settings-schematic-hint',
    'data-testid': 'settings-schematic-hint',
  });
  const pcbHint = el('p', {
    class: 'settings-hint',
    id: 'settings-pcb-hint',
    'data-testid': 'settings-pcb-hint',
  });
  const gitHint = el('p', {
    class: 'settings-hint',
    id: 'settings-eda-git-policy-hint',
    'data-testid': 'settings-eda-git-policy-hint',
  });
  const buildMediumHint = el('p', {
    class: 'settings-hint',
    id: 'settings-build-medium-hint',
    'data-testid': 'settings-build-medium-hint',
  });
  const deskModeHint = el('p', {
    class: 'settings-hint',
    id: 'settings-desk-mode-hint',
    'data-testid': 'settings-desk-mode-hint',
  });
  const assemblySmdHint = el('p', {
    class: 'settings-hint',
    id: 'settings-assembly-smd-hint',
    'data-testid': 'settings-assembly-smd-hint',
  });

  const statusNote = el('p', {
    class: 'settings-status',
    'data-testid': 'settings-status',
    'data-state': 'idle',
    'aria-live': 'polite',
  });
  statusNote.textContent = 'Changes save automatically.';

  const currentTools = (): Record<ToolKey, string> => {
    const out = {} as Record<ToolKey, string>;
    for (const option of TOOL_OPTIONS) out[option.key] = toolInputs[option.key].value.trim();
    return out;
  };

  const checkedFields: ReadonlyArray<{ input: HTMLInputElement; label: string; error: () => string }> = [
    {
      input: variantInput,
      label: 'Default variant name',
      error: () =>
        isValidVariantName(variantInput.value.trim())
          ? ''
          : 'Start with a letter or digit, then use letters, digits, dots, hyphens or underscores (64 at most).',
    },
    ...[
      { input: maxVersionsInput, label: 'Max versions per variant', max: RETENTION_LIMITS.deskHistoryMaxVersions },
      { input: maxAgeInput, label: 'Max age', max: RETENTION_LIMITS.deskHistoryMaxAgeDays },
    ].map(({ input, label, max }) => ({
      input,
      label,
      error: () => (input.validity.valid ? '' : `Enter a whole number from 0 to ${max}.`),
    })),
  ];
  const invalidLabels = (): string[] => checkedFields.filter((item) => item.error()).map((item) => item.label);
  const showFieldErrors = (): void => {
    for (const item of checkedFields) setFieldError(item.input, item.error());
  };

  const currentPayload = (): WorkspaceSettings =>
    settingsPayloadFromValues({
      schematic: schematicSelect.value,
      pcb: pcbSelect.value,
      edaGitPolicy: gitSelect.value,
      projectRoots: roots,
      verificationMode: verificationChoice.getValue(),
      buildMedium: isBuildMedium(buildMediumSelect.value) ? buildMediumSelect.value : null,
      deskMode: isDeskMode(deskModeSelect.value) ? deskModeSelect.value : null,
      assembly: isAssemblySmd(assemblySmdSelect.value)
        ? {
            smd: assemblySmdSelect.value,
            ...(initial.assembly?.breakouts?.length ? { breakouts: initial.assembly.breakouts } : {}),
          }
        : initial.assembly?.breakouts?.length
          ? { breakouts: initial.assembly.breakouts }
          : {},
      defaultVariantName: isValidVariantName(variantInput.value.trim())
        ? variantInput.value
        : savedSettings.defaultVariantName,
      authorName: authorInput.value,
      gateStrictness: strictnessChoice.getValue(),
      tools: currentTools(),
      retentionMaxVersions: maxVersionsInput.validity.valid
        ? maxVersionsInput.value
        : savedSettings.retention.deskHistoryMaxVersions,
      retentionMaxAgeDays: maxAgeInput.validity.valid
        ? maxAgeInput.value
        : savedSettings.retention.deskHistoryMaxAgeDays,
    });

  const applyToolStatuses = (statuses: WorkspaceToolStatus[]): void => {
    const map = new Map(statuses.map((status) => [status.key, status]));
    for (const option of TOOL_OPTIONS) {
      const status = map.get(option.key);
      const line = statusForTool(status);
      toolInputs[option.key].placeholder = status?.resolved ?? option.placeholder;
      const node = toolStatusEls[option.key];
      node.replaceChildren(
        statusChip(line.chip, line.tone, true),
        el('span', { class: 'settings-tool-status-text' }, line.text),
      );
      node.setAttribute('data-status', line.state);
    }
  };

  const renderRoots = (): void => {
    rootsList.replaceChildren();
    if (roots.length === 0) {
      rootsList.appendChild(
        el(
          'div',
          { class: 'roots-empty' },
          icon('folder'),
          el('span', {}, `No custom roots — using the default ${DEFAULT_PROJECT_ROOT}.`),
        ),
      );
      return;
    }
    roots.forEach((rootPath, index) => {
      const input = el('input', {
        type: 'text',
        class: 'roots-input',
        value: rootPath,
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: DEFAULT_PROJECT_ROOT,
        'aria-label': `Project root ${index + 1}`,
        'data-testid': 'settings-root-input',
      }) as HTMLInputElement;
      input.addEventListener('input', () => {
        roots[index] = input.value;
        updateHints();
        queueSave();
      });
      const removeBtn = el(
        'button',
        {
          type: 'button',
          class: 'icon-btn roots-remove',
          title: 'Remove project root',
          'aria-label': `Remove project root ${rootPath || index + 1}`,
          'data-testid': 'settings-root-remove',
        },
        icon('trash'),
      ) as HTMLButtonElement;
      removeBtn.addEventListener('click', () => {
        roots.splice(index, 1);
        renderRoots();
        updateHints();
        queueSave(150);
      });
      rootsList.appendChild(
        el('div', { class: 'roots-row', 'data-testid': 'settings-root-row' }, icon('folder'), input, removeBtn),
      );
    });
  };

  const addRootBtn = el(
    'button',
    { type: 'button', class: 'btn sm', 'data-testid': 'settings-root-add' },
    icon('plus'),
    el('span', {}, 'Add folder'),
  ) as HTMLButtonElement;
  addRootBtn.addEventListener('click', () => {
    openFolderPicker({
      ctx,
      title: 'Add a folder to scan for projects',
      onPick: (picked) => {
        const clean = picked.trim();
        if (!clean) return;
        if (!roots.includes(clean)) roots.push(clean);
        renderRoots();
        updateHints();
        queueSave(150);
      },
    });
  });

  const updateHints = (): void => {
    const payload = currentPayload();
    schematicHint.textContent = adapterOption(payload.adapters.schematic).hint;
    pcbHint.textContent = adapterOption(payload.adapters.pcb).hint;
    gitHint.textContent = gitPolicyOption(payload.edaGitPolicy).hint;
    verificationHint.textContent = 'Which checks a new project needs. Recorded as its first decision.';
    buildMediumHint.textContent =
      'What new projects are built on. PCB hides the breadboard unless you choose otherwise. Unset lets the agent ask.';
    deskModeHint.textContent =
      'Whether new projects get a 3D breadboard. Auto follows the build medium: no breadboard for a PCB.';
    assemblySmdHint.textContent =
      'How new variants mount surface-mount parts: directly on the PCB, on breakout adapters, or both.';
    strictnessHint.textContent = gateStrictnessOption(payload.gateStrictness).hint;
  };

  const setStatus = (text: string, state: 'idle' | 'saving' | 'saved' | 'warn' | 'error'): void => {
    statusNote.textContent = text;
    statusNote.dataset.state = state;
  };

  const disarmReset = (): void => {
    if (!resetArmed) return;
    resetArmed = false;
    if (resetArmTimer) {
      clearTimeout(resetArmTimer);
      resetArmTimer = null;
    }
    resetButton.classList.remove('armed');
    resetButton.replaceChildren(icon('warn'), el('span', {}, 'Reset to template defaults'));
  };

  const resetButton = el(
    'button',
    {
      type: 'button',
      class: 'btn ghost settings-reset',
      'data-testid': 'reset-workspace-settings',
    },
    icon('warn'),
    el('span', {}, 'Reset to template defaults'),
  ) as HTMLButtonElement;

  const queueSave = (delay = 450): void => {
    dirty = true;
    changeSeq += 1;
    disarmReset();
    if (saveTimer) clearTimeout(saveTimer);
    if (!saving) setStatus('Unsaved changes…', 'saving');
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void saveNow();
    }, delay);
  };

  function handleChoiceChange(): void {
    updateHints();
    queueSave();
  }

  // Also runs once the page is left: the last change must still reach the server.
  async function saveNow(): Promise<void> {
    if (saving) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!dirty) return;
    saving = true;
    const savedSeq = changeSeq;
    setStatus('Saving…', 'saving');
    showError('');
    showFieldErrors();
    const payload = currentPayload();
    try {
      const saved = await ctx.api.saveSettings(payload);
      saving = false;
      savedSettings = saved?.settings ?? payload;
      if (changeSeq !== savedSeq) {
        dirty = true;
        void saveNow();
        return;
      }
      dirty = false;
      if (Array.isArray(saved?.toolsStatus)) applyToolStatuses(saved.toolsStatus);
      updateHints();
      const invalid = invalidLabels();
      if (invalid.length) setStatus(`Not saved: ${invalid.join(', ')}. Everything else is saved.`, 'error');
      else setStatus('All changes saved.', 'saved');
    } catch (error) {
      saving = false;
      dirty = true;
      const message = error instanceof Error ? error.message : String(error);
      showError(`Could not save workspace settings: ${message}`);
      setStatus('Not saved. Change a value to try again.', 'error');
      ctx.toast(`Could not save settings: ${message}`, 'bad');
    }
  }

  flushPendingSave = (): void => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (dirty) void saveNow();
    const invalid = invalidLabels();
    if (invalid.length) ctx.toast(`Not saved, the value is not valid: ${invalid.join(', ')}`, 'warn');
  };

  schematicSelect.addEventListener('change', () => {
    updateHints();
    queueSave();
  });
  pcbSelect.addEventListener('change', () => {
    updateHints();
    queueSave();
  });
  gitSelect.addEventListener('change', () => {
    updateHints();
    queueSave();
  });
  for (const select of [buildMediumSelect, deskModeSelect, assemblySmdSelect]) {
    select.addEventListener('change', () => {
      updateHints();
      queueSave();
    });
  }
  variantInput.addEventListener('input', () => queueSave());
  authorInput.addEventListener('input', () => queueSave());
  maxVersionsInput.addEventListener('input', () => queueSave());
  maxAgeInput.addEventListener('input', () => queueSave());
  for (const item of checkedFields) {
    // Clear an error as soon as it is fixed, report a new one when the field is left.
    item.input.addEventListener('input', () => {
      if (!item.error()) setFieldError(item.input, '');
    });
    item.input.addEventListener('blur', () => setFieldError(item.input, item.error()));
  }
  for (const option of TOOL_OPTIONS) {
    toolInputs[option.key].addEventListener('input', () => queueSave());
  }

  resetButton.addEventListener('click', () => {
    if (!resetArmed) {
      resetArmed = true;
      resetButton.classList.add('armed');
      resetButton.replaceChildren(icon('warn'), el('span', {}, 'Click again to reset every default'));
      setStatus('Warning: resetting replaces every workspace setting with the template defaults.', 'warn');
      resetArmTimer = setTimeout(() => disarmReset(), 5000);
      return;
    }
    disarmReset();
    const defaults = defaultWorkspaceSettings();
    schematicSelect.value = defaults.adapters.schematic;
    pcbSelect.value = defaults.adapters.pcb;
    gitSelect.value = defaults.edaGitPolicy;
    buildMediumSelect.value = defaults.buildMedium ?? 'unset';
    deskModeSelect.value = defaults.deskMode ?? 'unset';
    assemblySmdSelect.value = defaults.assembly?.smd ?? 'unset';
    roots = [...defaults.projectRoots];
    renderRoots();
    verificationChoice.setValue(defaults.verificationMode);
    variantInput.value = defaults.defaultVariantName;
    authorInput.value = defaults.authorName;
    strictnessChoice.setValue(defaults.gateStrictness);
    for (const option of TOOL_OPTIONS) {
      toolInputs[option.key].value = defaults.tools[option.key];
    }
    maxVersionsInput.value = String(defaults.retention.deskHistoryMaxVersions);
    maxAgeInput.value = String(defaults.retention.deskHistoryMaxAgeDays);
    updateHints();
    showError('');
    dirty = false;
    changeSeq += 1;
    queueSave(0);
  });

  // ---- Build cards ----
  const rootsCard = el('section', { class: 'card settings-card' });
  rootsCard.appendChild(cardHead('folder', 'Project roots'));
  const rootsBody = el('div', { class: 'card-b stack-sm' });
  rootsBody.appendChild(
    el(
      'p',
      { class: 'settings-desc' },
      'Folders scanned for hardware projects (a folder holding hwb.yaml projects, or a project folder itself). New projects are scaffolded inside one of these roots; leave empty to use the default.',
    ),
  );
  rootsBody.appendChild(rootsList);
  const rootsActions = el('div', { class: 'roots-actions' }, addRootBtn);
  rootsActions.appendChild(
    el(
      'span',
      { class: 'settings-hint' },
      `HWB_PROJECT_ROOTS overrides this list when set. Default: ${DEFAULT_PROJECT_ROOT}.`,
    ),
  );
  rootsBody.appendChild(rootsActions);
  if (envOverride) {
    const envWarn = el('div', {
      class: 'callout warn',
      role: 'status',
      id: 'settings-project-roots-env-warning',
      'data-testid': 'settings-project-roots-env-warning',
    });
    const effective = effectiveRoots.length ? effectiveRoots.join(', ') : '(none)';
    envWarn.textContent = `HWB_PROJECT_ROOTS is set in your environment, so this saved list is currently ignored. Effective project roots: ${effective}. Changes saved here take effect once the env override is unset.`;
    rootsBody.appendChild(envWarn);
  }
  rootsCard.appendChild(rootsBody);

  const defaultsCard = el('section', { class: 'card settings-card' });
  defaultsCard.appendChild(cardHead('kickoff', 'New project defaults'));
  const defaultsBody = el('div', { class: 'card-b stack' });
  defaultsBody.appendChild(
    el('p', { class: 'settings-desc' }, 'Applied when scaffolding a new project; existing projects are unchanged.'),
  );
  const schematicField = field('Schematic adapter', schematicSelect, schematicHint);
  const pcbField = field('PCB adapter', pcbSelect, pcbHint);
  const gitField = field('EDA git policy', gitSelect, gitHint, 'field full');
  defaultsBody.appendChild(el('div', { class: 'form-grid' }, schematicField, pcbField));
  defaultsBody.appendChild(gitField);
  const buildMediumField = field('Default build medium', buildMediumSelect, buildMediumHint);
  const deskModeField = field('Breadboard for new projects', deskModeSelect, deskModeHint);
  const assemblySmdField = field('Default SMD assembly', assemblySmdSelect, assemblySmdHint);
  defaultsBody.appendChild(el('div', { class: 'form-grid' }, buildMediumField, deskModeField, assemblySmdField));

  const verificationField = el('div', { class: 'field full settings-choice-field' });
  verificationField.append(verificationLabel, verificationHint, verificationChoice.node);
  defaultsBody.appendChild(verificationField);

  const variantField = field(
    'Default variant name',
    variantInput,
    el(
      'p',
      { class: 'settings-hint', id: 'settings-default-variant-name-hint' },
      'First circuit file scaffolded at circuits/<name>.yaml (default prototype-v1).',
    ),
  );
  const authorField = field(
    'Author name',
    authorInput,
    el(
      'p',
      { class: 'settings-hint', id: 'settings-author-name-hint' },
      'Shown next to the decisions, notes, comments, locks and bench results you record. Leave empty to record them as "human".',
    ),
  );
  defaultsBody.appendChild(el('div', { class: 'form-grid' }, variantField, authorField));
  defaultsCard.appendChild(defaultsBody);

  const gatesCard = el('section', { class: 'card settings-card' });
  gatesCard.appendChild(cardHead('lock', 'Validation gates'));
  const gatesBody = el('div', { class: 'card-b stack-sm' });
  gatesBody.appendChild(
    el(
      'p',
      { class: 'settings-desc' },
      'Gate strictness is separate from verification mode: verification mode chooses which gates apply to a project; strictness controls whether advisory warnings block a validation run.',
    ),
  );
  const strictnessField = el('div', { class: 'field full settings-choice-field' });
  strictnessField.append(strictnessLabel, strictnessHint, strictnessChoice.node);
  gatesBody.appendChild(strictnessField);
  gatesCard.appendChild(gatesBody);

  const toolsCard = el('section', { class: 'card settings-card' });
  toolsCard.appendChild(cardHead('terminal', 'Local toolchain'));
  const toolsBody = el('div', { class: 'card-b stack-sm' });
  toolsBody.appendChild(
    el(
      'p',
      { class: 'settings-desc' },
      'Paths to programs on this computer. Leave a field empty to find the program automatically; the path in grey is the one in use.',
    ),
  );
  for (const option of TOOL_OPTIONS) {
    const block = el('div', { class: 'settings-tool' });
    const label = el('label', { for: `settings-tool-${option.key}`, class: 'settings-tool-label' }, option.label);
    const installList = el('ul', { class: 'settings-install-list' });
    for (const step of option.install) installList.appendChild(el('li', {}, step));
    const links = el('p', { class: 'settings-tool-links' });
    links.append('Download / docs: ');
    option.links.forEach((link, index) => {
      if (index > 0) links.append(' · ');
      links.appendChild(el('a', { href: link.url, target: '_blank', rel: 'noopener noreferrer' }, link.label));
    });
    const help = el('details', { class: 'settings-help' });
    help.append(el('summary', {}, `How to install / locate ${option.label}`), installList, links);
    block.append(
      label,
      toolInputs[option.key],
      toolStatusEls[option.key],
      el('p', { class: 'settings-hint' }, option.hint),
      help,
    );
    toolsBody.appendChild(block);
  }
  toolsCard.appendChild(toolsBody);

  const retentionCard = el('section', { class: 'card settings-card' });
  retentionCard.appendChild(cardHead('history', 'History retention'));
  const retentionBody = el('div', { class: 'card-b stack-sm' });
  retentionBody.appendChild(
    el(
      'p',
      { class: 'settings-desc' },
      'Desk version history lives in .hwb/desk-history (gitignored). Older unlabeled versions are pruned when a new version is recorded; the newest and named versions are always kept. Set 0 to disable a limit.',
    ),
  );
  const retentionGrid = el('div', { class: 'form-grid' });
  retentionGrid.append(
    field(
      'Max versions per variant',
      maxVersionsInput,
      el('p', { class: 'settings-hint' }, 'Default 100. Oldest unlabeled versions are pruned beyond this count.'),
    ),
    field(
      'Max age (days)',
      maxAgeInput,
      el('p', { class: 'settings-hint' }, 'Default 90. Older unlabeled versions are pruned.'),
    ),
  );
  retentionBody.appendChild(retentionGrid);
  retentionCard.appendChild(retentionBody);

  const savebar = el('div', { class: 'card pad settings-savebar' });
  const saveInfo = el('div', { class: 'settings-savebar-info' }, statusNote, formError);
  savebar.append(saveInfo, el('div', { class: 'actions settings-savebar-actions' }, resetButton));

  const form = el('form', {
    class: 'stack settings-form',
    novalidate: 'true',
    'data-testid': 'workspace-settings-form',
  }) as HTMLFormElement;
  form.append(rootsCard, defaultsCard, gatesCard, toolsCard, retentionCard, savebar);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    dirty = true;
    void saveNow();
  });

  renderRoots();
  applyToolStatuses(initialToolsStatus);
  updateHints();

  const helpCard = el('section', { class: 'card settings-card settings-help-card' });
  helpCard.appendChild(cardHead('info', 'How these settings fit together'));
  const helpBody = el('div', { class: 'card-b stack' });
  const helpItems: Array<{ title: string; body: string }> = [
    {
      title: 'Project roots',
      body: 'Folders scanned for hardware projects (any folder with an hwb.yaml, or a project folder itself). New projects are scaffolded inside one of these roots. HWB_PROJECT_ROOTS overrides the saved list when set.',
    },
    {
      title: 'New project defaults',
      body: 'Adapters and EDA git policy are written to hwb.yaml. The verification mode is recorded as the initial verification.mode decision; the default variant name creates the starter circuit file; the author name is stored as actor on human events (by stays human, agent or tool).',
    },
    {
      title: 'Verification mode vs strictness',
      body: 'Verification mode chooses which gates a project needs — full bench or waived bench with datasheet-analysis locks. Gate strictness is independent: strict makes hwb validate fail on warnings and draft locks.',
    },
    {
      title: 'Local toolchain',
      body: 'Paths only affect this machine; CLI and MCP commands read the same .hwb/workspace-settings.json. EasyEDA Pro is also accepted through HWB_EASYEDA_CLI, and scripts/easyeda-cli.mjs reads tools.easyedaCli from here.',
    },
    {
      title: 'History retention',
      body: 'Prune limits for .hwb/desk-history: oldest unlabeled versions beyond max versions or max age are dropped and unreferenced objects cleaned up. Latest and named versions are never pruned.',
    },
  ];
  for (const item of helpItems) {
    helpBody.appendChild(
      el('div', { class: 'settings-help-item' }, el('strong', {}, item.title), el('p', {}, item.body)),
    );
  }
  helpCard.appendChild(helpBody);

  const cols = el('div', { class: 'cols-2 settings-cols' });
  cols.append(form, el('aside', { class: 'stack settings-aside' }, helpCard));
  const page = el('div', { class: 'settings-page stack' }, head(ctx), cols);
  root.replaceChildren(page);
}

async function mount(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx), loadingBlock('Loading workspace settings…'));
  let settings = defaultWorkspaceSettings();
  let envOverride = false;
  let effectiveRoots: string[] = [];
  let toolsStatus: WorkspaceToolStatus[] = [];
  try {
    const response = await ctx.api.getSettings();
    if (!alive || token !== mountSeq) return;
    settings = normalizeWorkspaceSettings(response?.settings);
    envOverride = response?.envOverride === true;
    effectiveRoots = Array.isArray(response?.effectiveRoots) ? response.effectiveRoots : [];
    toolsStatus = Array.isArray(response?.toolsStatus) ? response.toolsStatus : [];
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    // No form on a failed load: saving it would replace the stored settings with the defaults.
    root.replaceChildren(
      head(ctx),
      errorBlock(error instanceof Error ? error.message : String(error), {
        title: 'Could not load the settings',
        retry: () => void mount(root, ctx),
      }),
    );
    return;
  }
  if (!alive || token !== mountSeq) return;
  try {
    renderSettings(root, ctx, settings, envOverride, effectiveRoots, toolsStatus);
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
    flushPendingSave?.();
    flushPendingSave = null;
    alive = false;
    mountSeq += 1;
    closeFolderPicker();
  },
};
