// Persistent project notebook side panel: one markdown file (notes/notes.md) with pasted images
// stored under assets/notes/. Docked on normal pages, overlays full-bleed desk pages (CSS).

import type { ProjectNotes } from '../shared/workspace-types';
import type { ToastTone, WorkspaceApi } from './types';
import { el, formatTimestamp, icon } from './ui';
import { renderProjectMarkdownHtml } from './markdown-preview';
import { canonicalMarkdown, createMarkdownEditor, type MarkdownEditorHandle } from './markdown-editor';
import { pickImage } from './attachments';

export type NotesPanelToast = (message: string, tone?: ToastTone) => void;

type NotesMode = 'preview' | 'edit';

/** Unsaved notes of the projects that are not open, so switching projects loses nothing. */
const unsaved = new Map<string, { base: string; draft: string; composer: string }>();

const appendNote = (content: string, block: string): string => {
  const base = content.trimEnd();
  return base ? `${base}\n\n${block}` : block;
};

export class NotesPanel {
  private projectId: string | null = null;
  private notes: ProjectNotes | null = null;
  private loading = false;
  private error: string | null = null;
  private mode: NotesMode = 'preview';
  private draft = '';
  private composer = '';
  private saving = false;
  /** Updates the "Saved" label in the header; set by render(). */
  private syncSaved: () => void = () => {};
  private loadSeq = 0;
  private cleanups: Array<() => void> = [];

  constructor(
    private readonly host: HTMLElement,
    private readonly api: WorkspaceApi,
    private readonly toast: NotesPanelToast,
    private readonly onOpenChange?: (open: boolean) => void,
  ) {
    host.hidden = true;
    host.setAttribute('data-testid', 'notes-panel');
    window.addEventListener('beforeunload', (event) => {
      if (this.dirty || this.composer.trim() || unsaved.size) event.preventDefault();
    });
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  /** Point the panel at a project (or null on workspace-level pages). */
  setProject(projectId: string | null): void {
    if (projectId === this.projectId) return;
    if (this.projectId && this.notes && (this.dirty || this.composer.trim())) {
      unsaved.set(this.projectId, { base: this.notes.content, draft: this.draft, composer: this.composer });
    }
    this.projectId = projectId;
    this.notes = null;
    this.error = null;
    this.draft = '';
    this.composer = '';
    this.loading = false;
    this.saving = false;
    this.mode = 'preview';
    this.loadSeq += 1;
    if (!projectId) {
      this.clearCleanups();
      this.host.hidden = true;
      this.host.replaceChildren();
      this.onOpenChange?.(false);
      return;
    }
    if (this.isOpen) {
      void this.load();
      this.render();
    } else {
      this.clearCleanups();
      this.host.replaceChildren();
    }
  }

  open(): void {
    if (!this.projectId) {
      this.toast('Open a hardware project first to use project notes', 'info');
      return;
    }
    if (this.isOpen) return;
    this.host.hidden = false;
    this.onOpenChange?.(true);
    // Agents write the same file: show what it holds now.
    if (!this.loading && !this.saving && !this.dirty) void this.load();
    this.render();
  }

  close(): void {
    if (this.host.hidden) return;
    this.host.hidden = true;
    this.onOpenChange?.(false);
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  dispose(): void {
    this.clearCleanups();
    this.projectId = null;
    this.loadSeq += 1;
  }

  private clearCleanups(): void {
    for (const fn of this.cleanups.splice(0)) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  }

  private async load(): Promise<void> {
    const projectId = this.projectId;
    if (!projectId) return;
    const seq = ++this.loadSeq;
    const draftBefore = this.draft;
    this.loading = true;
    this.error = null;
    if (this.isOpen) this.render();
    try {
      const notes = await this.api.notes(projectId);
      if (seq !== this.loadSeq || projectId !== this.projectId) return;
      this.loading = false;
      // Text typed during the request stays, with the version it started from: saving it then checks the file.
      if (this.draft !== draftBefore) return;
      this.notes = notes;
      this.draft = notes.content;
      const kept = unsaved.get(projectId);
      if (kept) {
        unsaved.delete(projectId);
        this.composer = kept.composer;
        if (kept.draft !== kept.base) {
          this.draft = kept.draft;
          this.mode = 'edit';
          if (kept.base !== notes.content) {
            this.toast('notes/notes.md changed since your unsaved edit. Reload shows the new version.', 'warn');
          }
        }
      }
      if (this.isOpen) this.render();
    } catch (error) {
      if (seq !== this.loadSeq || projectId !== this.projectId) return;
      this.loading = false;
      this.error = error instanceof Error ? error.message : String(error);
      if (this.isOpen) this.render();
    }
  }

  /** True while the edited notebook differs from the file. */
  private get dirty(): boolean {
    return this.notes !== null && this.draft !== this.notes.content;
  }

  /** Save the edited notebook, or add one note: an unsaved edit of the notebook then stays in the editor. */
  private async saveNotes(edit: { content: string } | { append: string }): Promise<boolean> {
    const projectId = this.projectId;
    if (!projectId || this.saving) return false;
    // A read that is still running would bring back the text from before this save.
    const seq = ++this.loadSeq;
    this.loading = false;
    const draftSent = this.draft;
    const composerSent = this.composer;
    const added = 'append' in edit ? edit.append : undefined;
    const editPending = added !== undefined && this.dirty;
    const shown = this.notes?.content ?? '';
    this.saving = true;
    this.error = null;
    if (this.isOpen) this.render();
    try {
      const saved = await this.api.saveNotes(
        projectId,
        'append' in edit
          ? { ...edit, summary: 'Added note' }
          : { ...edit, baseContent: shown, summary: 'Edited notes' },
      );
      if (projectId !== this.projectId || seq !== this.loadSeq) {
        // The project was left meanwhile: a note that is in the file must not wait in the composer.
        const kept = unsaved.get(projectId);
        if (kept && added !== undefined && kept.composer === composerSent) {
          kept.composer = '';
          if (kept.draft === kept.base) unsaved.delete(projectId);
        }
        return false;
      }
      // An edit in progress keeps the version it started from: saving it then finds text that an agent wrote.
      this.notes = editPending ? { ...saved, content: appendNote(shown, added) } : saved;
      // Keep what was typed while the save was running.
      if (editPending) this.draft = appendNote(this.draft, added);
      else if (this.draft === draftSent) this.draft = saved.content;
      this.saving = false;
      if (added !== undefined && this.composer === composerSent) this.composer = '';
      this.render();
      this.toast('Notes saved to notes/notes.md', 'ok');
      return true;
    } catch (error) {
      if (projectId !== this.projectId || seq !== this.loadSeq) return false;
      let message = error instanceof Error ? error.message : String(error);
      if ((error as { status?: number }).status === 409) {
        // Show the newer file next to the draft, so that saving again is a decision.
        const latest = await this.api.notes(projectId).catch(() => null);
        if (projectId !== this.projectId || seq !== this.loadSeq) return false;
        if (latest) {
          this.notes = latest;
          message = 'notes/notes.md changed while you were editing it. Save replaces it with yours; Reload shows it.';
        }
      }
      this.saving = false;
      this.error = message;
      this.render();
      this.toast(`Could not save notes: ${message}`, 'bad');
      return false;
    }
  }

  private setMode(mode: NotesMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    this.render();
  }

  private render(): void {
    this.clearCleanups();
    const projectId = this.projectId;
    if (!projectId) return;
    this.host.replaceChildren();
    const docPath = this.notes?.path ?? 'notes/notes.md';

    // ---- Header ----
    const head = el('header', { class: 'notes-panel-head' });
    const top = el('div', { class: 'notes-panel-top' });
    const title = el('div', { class: 'notes-panel-title' });
    title.append(icon('notes'), el('span', {}, 'Notes'));
    const closeBtn = el(
      'button',
      {
        type: 'button',
        class: 'notes-panel-close',
        'aria-label': 'Close notes panel',
        title: 'Close notes',
      },
      icon('close'),
    );
    closeBtn.addEventListener('click', () => this.close());
    top.append(title, closeBtn);
    head.append(top);

    const sub = el('div', { class: 'notes-panel-sub' });
    sub.append(el('span', { class: 'mono' }, docPath));
    const savedText = el('span', {});
    const saved = el('span', { class: 'notes-panel-saved' }, el('i', { 'aria-hidden': 'true' }), savedText);
    this.syncSaved = (): void => {
      const pending = this.saving || this.dirty || this.composer.trim() !== '';
      saved.classList.toggle('is-saving', pending);
      savedText.textContent = this.saving ? 'Saving…' : pending ? 'Unsaved changes' : 'Saved';
    };
    this.syncSaved();
    sub.append(saved);
    const previewBtn = el(
      'button',
      {
        type: 'button',
        class: 'seg-btn',
        'aria-pressed': String(this.mode === 'preview'),
        'data-testid': 'notes-mode-preview',
      },
      'Preview',
    );
    const editBtn = el(
      'button',
      {
        type: 'button',
        class: 'seg-btn',
        'aria-pressed': String(this.mode === 'edit'),
        'data-testid': 'notes-mode-edit',
      },
      'Edit',
    );
    previewBtn.addEventListener('click', () => this.setMode('preview'));
    editBtn.addEventListener('click', () => this.setMode('edit'));
    sub.append(el('span', { class: 'seg', role: 'group', 'aria-label': 'Notes view' }, previewBtn, editBtn));
    head.append(sub);
    this.host.append(head);

    // ---- Error banner ----
    if (this.error) {
      const err = el('div', { class: 'notes-panel-error callout bad', role: 'alert' }, this.error);
      this.host.append(err);
    }

    // ---- Loading / error / content ----
    if (this.loading && !this.notes) {
      this.host.append(el('div', { class: 'notes-panel-empty' }, 'Loading notes…'));
      return;
    }
    if (this.error && !this.notes) {
      const retry = el('button', { type: 'button', class: 'btn sm' }, 'Retry');
      retry.addEventListener('click', () => void this.load());
      this.host.append(el('div', { class: 'notes-panel-empty' }, el('p', {}, 'Could not load notes.'), retry));
      return;
    }
    const notes = this.notes;
    if (!notes) {
      if (!this.loading && !this.error) void this.load();
      if (!this.error) {
        this.host.append(el('div', { class: 'notes-panel-empty' }, 'Loading notes…'));
      }
      return;
    }

    if (this.mode === 'preview') {
      const body = el('div', { class: 'notes-panel-body' });
      if (notes.content.trim()) {
        const preview = el('div', { class: 'notes-preview', 'data-testid': 'notes-preview' });
        preview.innerHTML = renderProjectMarkdownHtml(notes.content, {
          api: this.api,
          projectId,
          docPath: docPath,
        });
        body.append(preview);
      } else {
        body.append(
          el(
            'div',
            { class: 'notes-panel-empty' },
            el(
              'p',
              {},
              'No notes yet. Write a note below — paste or drop a screenshot to store it under assets/notes/.',
            ),
          ),
        );
      }
      this.host.append(body);

      // Composer (rendered markdown editing).
      const composerWrap = el('footer', { class: 'notes-composer' });
      const toolbar = el('div', { class: 'notes-composer-toolbar' });
      toolbar.append(el('span', {}, 'Write a note'));
      const attachBtn = el(
        'button',
        { type: 'button', class: 'btn sm ghost', 'data-testid': 'notes-attach' },
        'Attach image',
      ) as HTMLButtonElement;
      attachBtn.disabled = this.saving;
      toolbar.append(attachBtn);
      composerWrap.append(toolbar);

      const footer = el('div', { class: 'notes-composer-foot' });
      footer.append(el('span', { class: 'mut small' }, 'Images go to assets/notes/ · visible to agents'));
      const addBtn = el(
        'button',
        {
          type: 'button',
          class: 'btn sm primary',
          'data-testid': 'notes-add',
        },
        'Add note',
      ) as HTMLButtonElement;
      addBtn.disabled = this.saving || !this.composer.trim();
      footer.append(addBtn);

      let composerHandle: MarkdownEditorHandle | null = null;
      const composer = createMarkdownEditor({
        initialMarkdown: this.composer,
        api: this.api,
        projectId,
        docPath,
        toast: this.toast,
        placeholder: 'Write a note… paste or drop a screenshot',
        ariaLabel: 'Write a note',
        testId: 'notes-composer',
        compact: true,
        className: 'notes-composer-editor',
        onChange: (markdown) => {
          this.composer = markdown;
          this.syncSaved();
          addBtn.disabled = this.saving || !this.composer.trim();
        },
      });
      composerHandle = composer;
      this.cleanups.push(composer.dispose);
      composerWrap.append(composer.element, footer);
      this.host.append(composerWrap);

      addBtn.addEventListener('click', () => {
        const text = this.composer.trim();
        if (!text || this.saving) {
          this.toast('Write a note before adding it', 'info');
          composerHandle?.focus();
          return;
        }
        const stamp = formatTimestamp(new Date().toISOString());
        const block = `## ${stamp} · human\n\n${text}\n`;
        void this.saveNotes({ append: block });
      });
      attachBtn.addEventListener('click', () => {
        if (this.saving || !composerHandle) return;
        void pickImage(this.api, projectId, this.toast).then((asset) => {
          if (!asset || projectId !== this.projectId || !composerHandle) return;
          composerHandle.insertAsset(asset);
        });
      });
      return;
    }

    // ---- Rendered markdown edit mode ----
    const editBody = el('div', { class: 'notes-panel-body notes-panel-body--edit' });
    const saveBtn = el(
      'button',
      {
        type: 'button',
        class: 'btn sm primary',
        'data-testid': 'notes-save',
      },
      'Save',
    ) as HTMLButtonElement;
    const reloadBtn = el('button', { type: 'button', class: 'btn sm' }, 'Reload') as HTMLButtonElement;
    const attachBtn = el('button', { type: 'button', class: 'btn sm' }, 'Attach image') as HTMLButtonElement;
    const savedCanonical = canonicalMarkdown(this.notes?.content ?? '');
    let editorHandle: MarkdownEditorHandle | null = null;
    const syncDirty = (): void => {
      if (!editorHandle) return;
      const dirty = editorHandle.getMarkdown() !== savedCanonical;
      saveBtn.disabled = this.saving || !dirty;
      reloadBtn.disabled = this.saving || !dirty;
      attachBtn.disabled = this.saving;
    };
    const editor = createMarkdownEditor({
      initialMarkdown: this.draft,
      api: this.api,
      projectId,
      docPath,
      toast: this.toast,
      placeholder: 'Edit notes markdown…',
      ariaLabel: 'Edit notes/notes.md',
      testId: 'notes-editor',
      className: 'notes-editor',
      onChange: (markdown) => {
        // Rich-text round trips can reformat the file: only a real edit counts as a draft.
        this.draft = markdown === savedCanonical ? (this.notes?.content ?? '') : markdown;
        syncDirty();
        this.syncSaved();
      },
      onSaveShortcut: () => {
        if (!saveBtn.disabled) saveBtn.click();
      },
    });
    editorHandle = editor;
    this.cleanups.push(editor.dispose);
    syncDirty();
    editBody.append(editor.element);
    const foot = el('div', { class: 'notes-editor-actions' });
    foot.append(attachBtn, reloadBtn, saveBtn);
    editBody.append(foot);
    this.host.append(editBody);

    attachBtn.addEventListener('click', () => {
      if (this.saving || !editorHandle) return;
      void pickImage(this.api, projectId, this.toast).then((asset) => {
        if (!asset || projectId !== this.projectId || !editorHandle) return;
        editorHandle.insertAsset(asset);
      });
    });
    reloadBtn.addEventListener('click', () => {
      this.draft = this.notes?.content ?? '';
      editorHandle?.setMarkdown(this.draft);
      this.error = null;
      syncDirty();
      this.syncSaved();
    });
    saveBtn.addEventListener('click', () => {
      const next = editorHandle?.getMarkdown() ?? '';
      if (next === savedCanonical) return;
      void this.saveNotes({ content: next });
    });
  }
}
