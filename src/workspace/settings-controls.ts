// Shared controls for the Settings and New project pages: selectable option cards,
// the folder picker dialog (backed by GET /api/workspace/fs), and section card headers.

import type { DirectoryListing } from '../shared/workspace-types';
import { DEFAULT_PROJECT_ROOT } from '../shared/workspace-settings';
import type { WorkspacePageContext } from './types';
import { el, icon, openModal } from './ui';

let closeActivePicker: (() => void) | null = null;

export const closeFolderPicker = (): void => {
  closeActivePicker?.();
};

export type ChoiceOption<T extends string> = {
  value: T;
  label: string;
  hint: string;
  details?: readonly string[];
};

export type ChoiceCardsController<T extends string> = {
  node: HTMLElement;
  getValue: () => T;
  setValue: (value: T) => void;
};

export function choiceCards<T extends string>(
  options: readonly ChoiceOption<T>[],
  initialValue: T,
  attrs: { name: string; testId: string; idPrefix: string; labelledBy?: string; onChange?: () => void },
): ChoiceCardsController<T> {
  let current = initialValue;
  const entries = new Map<T, { card: HTMLLabelElement; input: HTMLInputElement }>();
  const node = el('div', {
    class: 'choice-cards',
    role: 'radiogroup',
    'data-testid': attrs.testId,
    ...(attrs.labelledBy ? { 'aria-labelledby': attrs.labelledBy } : {}),
  });
  const sync = (): void => {
    for (const [value, entry] of entries) {
      const on = value === current;
      entry.input.checked = on;
      entry.card.classList.toggle('on', on);
    }
  };
  for (const option of options) {
    const inputId = `${attrs.idPrefix}-${option.value}`;
    const input = el('input', {
      type: 'radio',
      id: inputId,
      name: attrs.name,
      value: option.value,
      class: 'choice-input',
      'data-testid': `${attrs.testId}-${option.value}`,
    }) as HTMLInputElement;
    const head = el('span', { class: 'choice-head' });
    head.append(
      el('span', { class: 'choice-dot', 'aria-hidden': 'true' }),
      el('span', { class: 'choice-title' }, option.label),
    );
    const card = el('label', { class: 'choice-card', for: inputId });
    card.append(input, head, el('span', { class: 'choice-hint' }, option.hint));
    if (option.details && option.details.length) {
      const list = el('ul', { class: 'choice-details' });
      for (const detail of option.details) list.appendChild(el('li', {}, detail));
      card.appendChild(list);
    }
    input.addEventListener('change', () => {
      if (!input.checked) return;
      current = option.value;
      sync();
      attrs.onChange?.();
    });
    entries.set(option.value, { card, input });
    node.appendChild(card);
  }
  sync();
  return {
    node,
    getValue: () => current,
    setValue: (value: T) => {
      current = value;
      sync();
    },
  };
}

/** Folder picker dialog backed by GET /api/workspace/fs (token-protected directory listing). */
export function openFolderPicker(options: {
  ctx: WorkspacePageContext;
  /** Says what the folder is for. */
  title: string;
  onPick: (path: string) => void;
}): void {
  closeFolderPicker();
  const { ctx, onPick } = options;
  let listing: DirectoryListing | null = null;
  let loading = false;
  let pickerError = '';

  const shortcutsRow = el('div', { class: 'folder-picker-shortcuts' });
  const shortcutButtons: HTMLButtonElement[] = [
    ['Home', '~'],
    ['Hardware projects', DEFAULT_PROJECT_ROOT],
    ['Code', '~/code'],
  ].map(([label, target]) => {
    const btn = el('button', { type: 'button', class: 'btn sm ghost' }, label) as HTMLButtonElement;
    btn.addEventListener('click', () => void load(target));
    shortcutsRow.appendChild(btn);
    return btn;
  });

  const pathRow = el('div', { class: 'folder-picker-pathrow' });
  const upBtn = el(
    'button',
    { type: 'button', class: 'btn sm', title: 'Parent folder', 'aria-label': 'Parent folder' },
    icon('up'),
  ) as HTMLButtonElement;
  const pathLabel = el('code', { class: 'folder-picker-path', 'data-testid': 'folder-picker-path' }, '~');
  pathRow.append(upBtn, pathLabel);
  const errLine = el('p', { class: 'form-error', role: 'alert', 'aria-live': 'assertive', hidden: true });
  const listEl = el('div', { class: 'folder-picker-list', 'data-testid': 'folder-picker-list' });
  const cancelBtn = el('button', { type: 'button', class: 'btn' }, 'Cancel') as HTMLButtonElement;
  const chooseBtn = el(
    'button',
    { type: 'button', class: 'btn primary', 'data-testid': 'folder-picker-choose' },
    icon('check'),
    el('span', {}, 'Use this folder'),
  ) as HTMLButtonElement;

  const render = (): void => {
    errLine.textContent = pickerError;
    errLine.hidden = !pickerError;
    pathLabel.textContent = listing?.path ?? 'Loading…';
    upBtn.disabled = loading || !listing?.parent;
    for (const btn of shortcutButtons) btn.disabled = loading;
    chooseBtn.disabled = loading || !listing;
    chooseBtn.textContent = '';
    chooseBtn.append(icon('check'), el('span', {}, loading ? 'Loading…' : 'Use this folder'));
    listEl.replaceChildren();
    if (loading) {
      listEl.appendChild(el('div', { class: 'folder-picker-empty' }, 'Loading folders…'));
      return;
    }
    if (!listing) return;
    if (listing.dirs.length === 0) {
      listEl.appendChild(
        el('div', { class: 'folder-picker-empty' }, 'No subfolders here — select this folder to use it.'),
      );
      return;
    }
    for (const dir of listing.dirs) {
      const row = el(
        'button',
        {
          type: 'button',
          class: 'folder-picker-dir',
          'data-testid': 'folder-picker-dir',
          title: dir.path,
        },
        icon('folder'),
        el('span', { class: 'folder-picker-dir-name' }, dir.name),
      ) as HTMLButtonElement;
      row.addEventListener('click', () => void load(dir.path));
      listEl.appendChild(row);
    }
  };

  const load = async (target?: string): Promise<void> => {
    loading = true;
    pickerError = '';
    render();
    try {
      const next = await ctx.api.listDirs(target);
      listing = next;
    } catch (error) {
      pickerError = error instanceof Error ? error.message : String(error);
      if (typeof target === 'string' && target.trim() && listing) {
        // Keep showing the previous folder when navigation fails.
        pickerError = `${pickerError} (showing ${listing.path})`;
      } else if (typeof target === 'string' && target.trim()) {
        listing = null;
      }
    } finally {
      loading = false;
      render();
      // The rows were rebuilt: keep the keyboard inside the list.
      if (dialog.open && !dialog.querySelector(':focus')) {
        (listEl.querySelector<HTMLElement>('button') ?? chooseBtn).focus();
      }
    }
  };

  cancelBtn.addEventListener('click', () => closeFolderPicker());
  upBtn.addEventListener('click', () => {
    if (listing?.parent) void load(listing.parent);
  });
  chooseBtn.addEventListener('click', () => {
    if (!listing) return;
    onPick(listing.path);
    closeFolderPicker();
  });
  const { dialog, close } = openModal({
    title: options.title,
    className: 'folder-picker-modal',
    body: [shortcutsRow, pathRow, errLine, listEl],
    actions: [cancelBtn, chooseBtn],
    onClose: () => {
      closeActivePicker = null;
    },
  });
  closeActivePicker = close;
  dialog.dataset.testid = 'folder-picker';
  void load();
}

export function optionSelect<T extends string>(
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

export function cardHead(iconName: string, title: string, extra?: HTMLElement): HTMLElement {
  const head = el('div', { class: 'card-h settings-card-h' });
  head.append(el('span', { class: 'settings-card-icon', 'aria-hidden': 'true' }, icon(iconName)), el('h2', {}, title));
  if (extra) head.appendChild(extra);
  return head;
}
