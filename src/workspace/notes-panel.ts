// Persistent project notebook side panel: one markdown file (notes/notes.md) with pasted images
// stored under assets/notes/. Docked on normal pages, overlays full-bleed desk pages (CSS).

import type { ProjectNotes, WorkspaceAsset } from '../shared/workspace-types';
import type { ToastTone, WorkspaceApi } from './types';
import { el, formatTimestamp, icon } from './ui';
import { renderProjectMarkdownHtml } from './markdown-preview';
import {
  bindImageMarkdownTextarea,
  insertTextIntoTextarea,
  markdownImageRef,
  pickImage,
  relativeMarkdownAssetPath,
} from './attachments';

export type NotesPanelToast = (message: string, tone?: ToastTone) => void;

type NotesMode = 'preview' | 'edit';

export class NotesPanel {
  private projectId: string | null = null;
  private notes: ProjectNotes | null = null;
  private loading = false;
  private error: string | null = null;
  private mode: NotesMode = 'preview';
  private draft = '';
  private composer = '';
  private saving = false;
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
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  get currentProjectId(): string | null {
    return this.projectId;
  }

  get noteCount(): number {
    return this.notes?.content.trim() ? 1 : 0;
  }

  /** Point the panel at a project (or null on workspace-level pages). */
  setProject(projectId: string | null): void {
    if (projectId === this.projectId) return;
    this.projectId = projectId;
    this.notes = null;
    this.error = null;
    this.draft = '';
    this.composer = '';
    this.loading = false;
    this.mode = 'preview';
    this.loadSeq += 1;
    if (!projectId) {
      this.host.hidden = true;
      this.host.replaceChildren();
      this.onOpenChange?.(false);
      return;
    }
    if (this.isOpen) {
      void this.load();
      this.render();
    } else {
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
    if (!this.notes && !this.loading) void this.load();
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
    this.loading = true;
    this.error = null;
    if (this.isOpen) this.render();
    try {
      const notes = await this.api.notes(projectId);
      if (seq !== this.loadSeq || projectId !== this.projectId) return;
      this.notes = notes;
      this.draft = notes.content;
      this.loading = false;
      if (this.isOpen) this.render();
    } catch (error) {
      if (seq !== this.loadSeq || projectId !== this.projectId) return;
      this.loading = false;
      this.error = error instanceof Error ? error.message : String(error);
      if (this.isOpen) this.render();
    }
  }

  private async saveNotes(nextContent: string, summary: string, mode: NotesMode): Promise<boolean> {
    const projectId = this.projectId;
    if (!projectId || this.saving) return false;
    const seq = this.loadSeq;
    this.saving = true;
    this.error = null;
    if (this.isOpen) this.render();
    try {
      const saved = await this.api.saveNotes(projectId, { content: nextContent, summary });
      if (projectId !== this.projectId || seq !== this.loadSeq) return false;
      this.notes = saved;
      this.draft = saved.content;
      this.saving = false;
      if (mode === 'preview') this.composer = '';
      this.render();
      this.toast('Notes saved to notes/notes.md', 'ok');
      return true;
    } catch (error) {
      if (projectId !== this.projectId || seq !== this.loadSeq) return false;
      this.saving = false;
      const message = error instanceof Error ? error.message : String(error);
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

  private insertPickedAsset(textarea: HTMLTextAreaElement, asset: WorkspaceAsset, docPath: string): void {
    const rel = relativeMarkdownAssetPath(docPath, asset.path);
    insertTextIntoTextarea(textarea, markdownImageRef('pasted image', rel), { block: true });
    this.toast(`Image saved to ${asset.path}`, 'ok');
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
    title.append(icon('notes'), el('span', {}, 'Notes'), el('span', { class: 'chip soft' }, 'project notebook'));
    const closeBtn = el('button', {
      type: 'button',
      class: 'notes-panel-close',
      'aria-label': 'Close notes panel',
      title: 'Close notes',
    }, '✕');
    closeBtn.addEventListener('click', () => this.close());
    top.append(title, closeBtn);
    head.append(top);

    const sub = el('div', { class: 'notes-panel-sub' });
    sub.append(el('span', { class: 'mono' }, docPath));
    const saved = el('span', { class: `notes-panel-saved${this.saving ? ' is-saving' : ''}` });
    saved.append(el('i', { 'aria-hidden': 'true' }), el('span', {}, this.saving ? 'Saving…' : 'Saved'));
    sub.append(saved);
    const previewBtn = el('button', {
      type: 'button',
      class: `notes-mode-btn${this.mode === 'preview' ? ' on' : ''}`,
      'aria-pressed': String(this.mode === 'preview'),
      'data-testid': 'notes-mode-preview',
    }, 'Preview');
    const editBtn = el('button', {
      type: 'button',
      class: `notes-mode-btn${this.mode === 'edit' ? ' on' : ''}`,
      'aria-pressed': String(this.mode === 'edit'),
      'data-testid': 'notes-mode-edit',
    }, 'Markdown');
    previewBtn.addEventListener('click', () => this.setMode('preview'));
    editBtn.addEventListener('click', () => this.setMode('edit'));
    sub.append(el('span', { class: 'notes-panel-modes', role: 'group', 'aria-label': 'Notes view' }, previewBtn, editBtn));
    head.append(sub);
    this.host.append(head);

    const noteBar = el('div', { class: 'notes-panel-bar' },
      'One project notebook — files in notes/notes.md, images in assets/notes/.');
    this.host.append(noteBar);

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
    if (!notes) return;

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
          el('div', { class: 'notes-panel-empty' },
            el('p', {}, 'No notes yet. Write a note below — paste or drop a screenshot to store it under assets/notes/.'),
          ),
        );
      }
      this.host.append(body);

      // Composer
      const composerWrap = el('footer', { class: 'notes-composer' });
      const toolbar = el('div', { class: 'notes-composer-toolbar' });
      toolbar.append(el('span', {}, 'Write a note · markdown'));
      const attachBtn = el('button', { type: 'button', class: 'btn sm ghost', 'data-testid': 'notes-attach' }, 'Attach image');
      attachBtn.disabled = this.saving;
      toolbar.append(attachBtn);
      composerWrap.append(toolbar);

      const composerInput = el('textarea', {
        class: 'notes-composer-input',
        rows: '3',
        placeholder: 'Write a note… paste or drop a screenshot',
        'aria-label': 'Write a note',
        'data-testid': 'notes-composer',
      }) as HTMLTextAreaElement;
      composerInput.value = this.composer;
      composerInput.addEventListener('input', () => {
        this.composer = composerInput.value;
        addBtn.disabled = this.saving || !this.composer.trim();
      });
      composerWrap.append(composerInput);

      const footer = el('div', { class: 'notes-composer-foot' });
      footer.append(el('span', { class: 'mut small' }, 'Images go to assets/notes/ · visible to agents'));
      const addBtn = el('button', {
        type: 'button',
        class: 'btn sm primary',
        'data-testid': 'notes-add',
      }, 'Add note') as HTMLButtonElement;
      addBtn.disabled = this.saving || !this.composer.trim();
      addBtn.addEventListener('click', () => {
        const text = this.composer.trim();
        if (!text || this.saving) {
          this.toast('Write a note before adding it', 'info');
          composerInput.focus();
          return;
        }
        const base = (this.notes?.content ?? '').replace(/\s+$/, '');
        const stamp = formatTimestamp(new Date().toISOString());
        const block = `## ${stamp} · human\n\n${text}\n`;
        const next = base ? `${base}\n\n${block}` : block;
        void this.saveNotes(next, 'Added note', 'preview');
      });
      footer.append(addBtn);
      composerWrap.append(footer);
      this.host.append(composerWrap);

      const binding = bindImageMarkdownTextarea({
        textarea: composerInput,
        docPath,
        api: this.api,
        projectId,
        toast: this.toast,
        onUploaded: () => {
          this.composer = composerInput.value;
          addBtn.disabled = this.saving || !this.composer.trim();
        },
      });
      this.cleanups.push(binding.dispose);
      attachBtn.addEventListener('click', () => {
        void pickImage(this.api, projectId, this.toast).then((asset) => {
          if (!asset || projectId !== this.projectId) return;
          this.insertPickedAsset(composerInput, asset, docPath);
          this.composer = composerInput.value;
          addBtn.disabled = this.saving || !this.composer.trim();
        });
      });
      return;
    }

    // ---- Markdown edit mode ----
    const editBody = el('div', { class: 'notes-panel-body notes-panel-body--edit' });
    const editor = el('textarea', {
      class: 'notes-editor',
      spellcheck: 'false',
      'aria-label': 'Edit notes/notes.md',
      'data-testid': 'notes-editor',
    }) as HTMLTextAreaElement;
    editor.value = this.draft;
    const saveBtn = el('button', {
      type: 'button',
      class: 'btn sm primary',
      'data-testid': 'notes-save',
    }, 'Save') as HTMLButtonElement;
    const reloadBtn = el('button', { type: 'button', class: 'btn sm' }, 'Reload') as HTMLButtonElement;
    const attachBtn = el('button', { type: 'button', class: 'btn sm' }, 'Attach image') as HTMLButtonElement;
    const syncDirty = (): void => {
      const dirty = editor.value !== (this.notes?.content ?? '');
      saveBtn.disabled = this.saving || !dirty;
      reloadBtn.disabled = this.saving || !dirty;
    };
    editor.addEventListener('input', () => {
      this.draft = editor.value;
      syncDirty();
    });
    syncDirty();
    editBody.append(editor);
    const foot = el('div', { class: 'notes-editor-actions' });
    foot.append(attachBtn, reloadBtn, saveBtn);
    editBody.append(foot);
    this.host.append(editBody);

    const binding = bindImageMarkdownTextarea({
      textarea: editor,
      docPath,
      api: this.api,
      projectId,
      toast: this.toast,
      onUploaded: () => {
        this.draft = editor.value;
        syncDirty();
      },
    });
    this.cleanups.push(binding.dispose);
    attachBtn.addEventListener('click', () => {
      void pickImage(this.api, projectId, this.toast).then((asset) => {
        if (!asset || projectId !== this.projectId) return;
        this.insertPickedAsset(editor, asset, docPath);
        this.draft = editor.value;
        syncDirty();
      });
    });
    reloadBtn.addEventListener('click', () => {
      this.draft = this.notes?.content ?? '';
      editor.value = this.draft;
      this.error = null;
      syncDirty();
    });
    saveBtn.addEventListener('click', () => {
      const next = editor.value;
      if (next === (this.notes?.content ?? '')) return;
      void this.saveNotes(next, 'Edited notes', 'edit');
    });
    editor.addEventListener('keydown', (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!saveBtn.disabled) saveBtn.click();
      }
    });
  }
}
