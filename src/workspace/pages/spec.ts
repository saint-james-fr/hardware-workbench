// Spec & decisions: separate spec file editor + central decision items, inline comments,
// doc lock/freeze (distinct from physical-fact locks), open questions and agent handoff.
// All writes go through the token-protected workspace API; unsaved drafts survive reloads.

import type { SpecDocView, SpecWorkspaceView } from '../../shared/workspace-types';
import type { ProjectPageContext, WorkspacePageModule } from '../types';
import { canonicalMarkdown, createMarkdownEditor, type MarkdownEditorHandle } from '../markdown-editor';
import { bindImageAttach, pickImage } from '../attachments';
import { PAGE_LABELS } from '../../shared/urls';
import {
  clampText,
  copyWithToast,
  el,
  errorBlock,
  formatTimestamp,
  icon,
  loadingBlock,
  openQuestionInfo,
  pageHead,
  sectionTitle,
  statusChip,
} from '../ui';
import {
  SPEC_PAGE_LEAD,
  decisionStates,
  decisionTopic,
  lockSummaryText,
  sameDocPath,
  specHandoffPrompt,
  specQuestionsPrompt,
  splitCsv,
} from './spec-model';

type SpecDraft = {
  content: string;
  /** The saved text the edit started from. */
  base: string;
};
type CommentDraft = { quote: string; body: string; images: string[]; sending: boolean; error: string | null };
type DecisionDraft = { values: Record<string, string>; sending: boolean; error: string | null };
/** What a person typed and did not save yet, documents and comments by path. */
type ProjectDrafts = {
  docs: Map<string, SpecDraft>;
  comments: Map<string, CommentDraft>;
  decision: DecisionDraft;
};

/** By project: drafts survive page changes, and leaving the app asks first. */
const allDrafts = new Map<string, ProjectDrafts>();

const projectDrafts = (projectId: string): ProjectDrafts => {
  let drafts = allDrafts.get(projectId);
  if (!drafts) {
    drafts = { docs: new Map(), comments: new Map(), decision: { values: {}, sending: false, error: null } };
    allDrafts.set(projectId, drafts);
  }
  return drafts;
};

const hasText = (values: string[]): boolean => values.some((value) => value.trim() !== '');
const commentPending = (draft: CommentDraft): boolean => draft.images.length > 0 || hasText([draft.quote, draft.body]);
const decisionPending = (draft: DecisionDraft): boolean => hasText(Object.values(draft.values));

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', (event) => {
    const pending = [...allDrafts.values()].some(
      (drafts) =>
        drafts.docs.size > 0 || [...drafts.comments.values()].some(commentPending) || decisionPending(drafts.decision),
    );
    if (pending) event.preventDefault();
  });
}

/** Decisions that show before "Show older". */
const DECISIONS_SHOWN = 10;

let mountSeq = 0;
let unmountCleanup: (() => void) | null = null;

type SpecState = {
  view: SpecWorkspaceView | null;
  loading: boolean;
  loadError: string | null;
  selectedPath: string | null;
  busy: 'save' | 'lock' | null;
  addingDecision: boolean;
  docError: string | null;
};

async function mount(root: HTMLElement, ctx: ProjectPageContext): Promise<void> {
  const { projectId } = ctx;

  const token = ++mountSeq;
  const drafts = projectDrafts(projectId);
  const state: SpecState = {
    view: null,
    loading: true,
    loadError: null,
    selectedPath: null,
    busy: null,
    addingDecision: decisionPending(drafts.decision),
    docError: null,
  };
  const isCurrent = (): boolean => token === mountSeq;
  const toast = (message: string, tone?: 'info' | 'ok' | 'warn' | 'bad'): void => ctx.toast(message, tone);
  const cleanups: Array<() => void> = [];
  const clearCleanups = (): void => {
    for (const fn of cleanups.splice(0)) {
      try {
        fn();
      } catch {
        /* ignore */
      }
    }
  };
  unmountCleanup = clearCleanups;

  function reconcileSelection(view: SpecWorkspaceView): void {
    const docs = view.docs ?? [];
    if (!state.selectedPath || !docs.some((doc) => doc.path === state.selectedPath)) {
      const preferred =
        docs.find((doc) => drafts.docs.has(doc.path)) ??
        docs.find((doc) => doc.path === 'spec/goals.md') ??
        docs[0] ??
        null;
      state.selectedPath = preferred?.path ?? null;
    }
  }

  async function loadData(): Promise<void> {
    try {
      const view = await ctx.api.spec(projectId);
      if (!isCurrent()) return;
      state.view = view;
      state.loadError = null;
      state.loading = false;
      reconcileSelection(view);
      render();
    } catch (error) {
      if (!isCurrent()) return;
      state.loadError = error instanceof Error ? error.message : String(error);
      state.loading = false;
      render();
    }
  }

  async function reloadAfterMutation(): Promise<void> {
    if (!isCurrent()) return;
    try {
      const view = await ctx.api.spec(projectId);
      if (!isCurrent()) return;
      state.view = view;
      state.loadError = null;
      reconcileSelection(view);
    } catch (error) {
      if (!isCurrent()) return;
      ctx.toast(`Could not reload spec data: ${error instanceof Error ? error.message : String(error)}`, 'warn');
    }
    try {
      await ctx.refreshShell();
    } catch {
      // refreshShell surfaces its own warning toast
    }
    if (!isCurrent()) return;
    render();
  }

  function buildHead(view: SpecWorkspaceView | null): HTMLElement {
    const copyHandoff = el(
      'button',
      { type: 'button', class: 'btn', 'data-testid': 'copy-agent-handoff' },
      'Copy agent prompt',
    );
    copyHandoff.addEventListener('click', () => {
      if (view) void copyWithToast(ctx, specHandoffPrompt(ctx, view), 'Agent prompt copied');
    });
    return pageHead({
      actions: view ? [copyHandoff] : [],
      title: PAGE_LABELS.spec,
      lead: SPEC_PAGE_LEAD,
    });
  }

  function render(): void {
    if (!isCurrent()) return;
    clearCleanups();
    const head = buildHead(state.view);
    if (state.loading && !state.view) {
      root.replaceChildren(head, loadingBlock('Loading spec & decisions…'));
      return;
    }
    if (state.loadError && !state.view) {
      root.replaceChildren(
        head,
        errorBlock(`Could not load spec data: ${state.loadError}`, {
          title: 'Spec unavailable',
          retry: () => {
            state.loading = true;
            state.loadError = null;
            render();
            void loadData();
          },
        }),
      );
      return;
    }
    const view = state.view;
    if (!view) return;
    const docs = view.docs ?? [];
    const lockedMap = view.docLocks ?? {};
    let selectedDoc: SpecDocView | null = docs.find((doc) => doc.path === state.selectedPath) ?? docs[0] ?? null;
    if (selectedDoc && state.selectedPath !== selectedDoc.path) {
      state.selectedPath = selectedDoc.path;
    }
    const openQuestions = view.openQuestions ?? [];
    const unresolvedQuestions = openQuestions.filter((q) => openQuestionInfo(q).needsYou !== false).length;

    // ---- Left navigation (spec files, decision items, open questions) ----
    const nav = el('nav', { class: 'doc-nav', 'aria-label': 'Spec files and decisions' });
    nav.appendChild(el('div', { class: 'dn-label' }, 'Spec files'));
    if (!docs.length) {
      nav.appendChild(el('p', { class: 'mut small' }, 'No spec files yet.'));
    }
    for (const doc of docs) {
      const selected = doc.path === selectedDoc?.path;
      const docLocked = doc.locked === true || lockedMap[doc.path]?.locked === true;
      const docEdited = !docLocked && doc.edited === true;
      const button = el(
        'button',
        {
          type: 'button',
          class: selected ? 'on' : '',
          'aria-current': selected ? 'true' : undefined,
          title: doc.title ? `${doc.path} — ${doc.title}` : doc.path,
          dataset: { path: doc.path },
        },
        el('span', {}, doc.path.replace(/^spec\//, '') || doc.title || doc.path),
      );
      if (drafts.docs.has(doc.path)) button.appendChild(el('span', { class: 'doc-nav-state' }, 'unsaved'));
      else if (docEdited) button.appendChild(el('span', { class: 'doc-nav-state' }, 'edited'));
      if (docLocked) button.appendChild(el('span', { class: 'doc-nav-state' }, 'frozen'));
      button.addEventListener('click', () => {
        state.selectedPath = doc.path;
        state.docError = null;
        render();
      });
      nav.appendChild(button);
    }
    const orphans = [...drafts.docs].filter(([path]) => !docs.some((doc) => doc.path === path));
    if (orphans.length) nav.appendChild(el('div', { class: 'dn-label dn-label-gap' }, 'Unsaved, file removed'));
    for (const [path, draft] of orphans) {
      const copyText = el('button', { type: 'button', class: 'btn sm' }, 'Copy text');
      copyText.addEventListener('click', () => void copyWithToast(ctx, draft.content, 'Text copied'));
      const discard = el('button', { type: 'button', class: 'btn sm' }, 'Discard');
      discard.addEventListener('click', () => {
        drafts.docs.delete(path);
        render();
      });
      nav.append(
        el('p', { class: 'mut small', 'data-orphan-draft': path }, path),
        el('div', { class: 'actions' }, copyText, discard),
      );
    }
    // Newest first; `#decision-N` keeps the place in the log, so old links still work.
    const decisions = view.decisions.map((decision, index) => ({ decision, id: `decision-${index + 1}` })).reverse();
    const topics = el('div', { class: 'doc-nav-topics' });
    topics.appendChild(
      el(
        'div',
        { class: 'dn-label dn-label-gap' },
        decisions.length > DECISIONS_SHOWN ? 'Latest decisions' : 'Decisions',
      ),
    );
    if (!decisions.length) topics.appendChild(el('span', { class: 'mut small doc-nav-empty' }, 'None yet'));
    for (const { decision, id } of decisions.slice(0, DECISIONS_SHOWN)) {
      const topic = decisionTopic(decision);
      const states = decisionStates(decision, lockedMap);
      const link = el('a', { href: `#${id}`, title: `Jump to decision ${topic}` });
      link.appendChild(el('span', {}, topic));
      if (states.locked) link.appendChild(el('span', { class: 'doc-nav-state' }, 'frozen'));
      else if (states.edited) link.appendChild(el('span', { class: 'doc-nav-state' }, 'edited'));
      topics.appendChild(link);
    }
    if (decisions.length > DECISIONS_SHOWN) {
      topics.appendChild(el('a', { href: '#decisions' }, `All ${decisions.length} decisions`));
    }
    nav.appendChild(topics);

    // ---- Center column: selected spec doc ----
    const center = el('div', { class: 'stack' });
    const docCard = el('article', { class: 'card', id: 'spec-doc' });

    if (!selectedDoc) {
      const emptyHead = el('div', { class: 'card-h' });
      emptyHead.append(el('h2', {}, 'Spec documents'), el('span', { class: 'mut small' }, 'No files'));
      docCard.append(
        emptyHead,
        el(
          'div',
          { class: 'card-b stack-sm' },
          el(
            'p',
            { class: 'small mut' },
            'No spec markdown files were found under spec/. Add spec/goals.md or let your agent write the spec, then refresh this page.',
          ),
        ),
      );
    } else {
      const doc = selectedDoc;
      const docLock = doc.lock ?? lockedMap[doc.path] ?? null;
      const locked = doc.locked === true || lockedMap[doc.path]?.locked === true;
      const draft = drafts.docs.get(doc.path) ?? null;
      const draftValue = draft?.content ?? doc.content;

      const docHead = el('div', { class: 'card-h' });
      const leftHead = el('div', { class: 'row wrap' });
      leftHead.appendChild(el('h2', { class: 'mono spec-doc-path' }, doc.path));
      const editedChip = el('span', { class: 'doc-state edited' }, 'Edited');
      editedChip.hidden = !(drafts.docs.has(doc.path) || (doc.edited && !locked));
      leftHead.appendChild(editedChip);
      if (locked) leftHead.appendChild(el('span', { class: 'doc-state frozen' }, 'Frozen'));
      docHead.appendChild(leftHead);

      const docActions = el('div', { class: 'actions' });
      const lockBtn = el(
        'button',
        {
          type: 'button',
          class: 'btn sm',
          'aria-pressed': String(locked),
          'data-testid': 'doc-lock-toggle',
        },
        state.busy === 'lock'
          ? locked
            ? 'Unfreezing…'
            : 'Freezing…'
          : locked
            ? 'Unfreeze to edit'
            : 'Freeze for agents',
      ) as HTMLButtonElement;
      lockBtn.disabled = state.busy !== null;
      docActions.appendChild(lockBtn);
      docHead.appendChild(docActions);
      docCard.appendChild(docHead);

      const body = el('div', { class: 'card-b stack' });

      if (state.docError) {
        const errorBox = el('div', { class: 'callout bad', role: 'alert' });
        errorBox.appendChild(el('div', {}, state.docError));
        body.appendChild(errorBox);
      }

      if (locked) {
        const lockMsg = el('div', { class: 'callout info', role: 'status', id: 'doc-locked-msg' });
        lockMsg.appendChild(
          el(
            'div',
            {},
            `This document is frozen for agents${lockSummaryText(docLock)}. Unfreeze to edit; comments are still available.`,
          ),
        );
        body.appendChild(lockMsg);
      }
      if (draft && draft.base !== doc.content) {
        body.appendChild(
          el(
            'div',
            { class: 'callout warn', role: 'status' },
            'This file changed while you were editing it. Save replaces that version with yours; Cancel shows it.',
          ),
        );
      }

      const saveBtn = el(
        'button',
        { type: 'button', class: 'btn sm primary', 'data-testid': 'doc-save' },
        'Save',
      ) as HTMLButtonElement;
      const cancelBtn = el(
        'button',
        { type: 'button', class: 'btn sm', 'data-testid': 'doc-cancel' },
        'Cancel',
      ) as HTMLButtonElement;
      const docAttachBtn = el(
        'button',
        { type: 'button', class: 'btn sm', 'data-testid': 'doc-attach-image' },
        'Attach image',
      ) as HTMLButtonElement;
      docAttachBtn.title = 'Paste or drop an image into the editor; it is stored under assets/notes/';

      let dirty = false;
      const savedCanonical = canonicalMarkdown(doc.content);
      let editorHandle: MarkdownEditorHandle | null = null;

      const syncEditor = (): void => {
        if (!editorHandle) return;
        const current = editorHandle.getMarkdown();
        dirty = current !== savedCanonical;
        if (dirty) drafts.docs.set(doc.path, { content: current, base: draft?.base ?? doc.content });
        else drafts.docs.delete(doc.path);
        editedChip.hidden = !(dirty || (doc.edited && !locked));
        editedChip.textContent = dirty ? 'Unsaved changes' : 'Edited';
        saveBtn.disabled = locked || !dirty || state.busy !== null;
        cancelBtn.disabled = locked || !dirty || state.busy !== null;
        docAttachBtn.disabled = locked || state.busy !== null;
      };

      async function doSave(): Promise<void> {
        if (locked) {
          state.docError = 'This document is frozen. Unfreeze it before editing.';
          render();
          return;
        }
        if (state.busy || !editorHandle) return;
        const content = editorHandle.getMarkdown();
        if (content === savedCanonical) return;
        state.busy = 'save';
        state.docError = null;
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        lockBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        try {
          const saved = await ctx.api.saveSpec(projectId, { path: doc.path, content, baseContent: doc.content });
          // Keep what was typed while the save was running.
          const latest = drafts.docs.get(doc.path);
          if (latest && latest.content !== content) latest.base = saved.doc.content;
          else drafts.docs.delete(doc.path);
          state.busy = null;
          ctx.toast('Document saved', 'ok');
          await reloadAfterMutation();
        } catch (error) {
          state.busy = null;
          state.docError = error instanceof Error ? error.message : String(error);
          ctx.toast(`Could not save document: ${state.docError}`, 'bad');
          // The file holds newer text: show that the next save replaces it.
          if ((error as { status?: number }).status === 409) await reloadAfterMutation();
          else render();
        }
      }

      saveBtn.addEventListener('click', () => void doSave());
      cancelBtn.addEventListener('click', () => {
        if (locked || state.busy) return;
        drafts.docs.delete(doc.path);
        state.docError = null;
        render();
      });
      const doLock = async (): Promise<void> => {
        if (state.busy) return;
        if (locked) {
          const confirmed = window.confirm(
            'Unfreeze this document for editing? Agents will be able to edit it again until you freeze it.',
          );
          if (!confirmed) return;
        }
        state.busy = 'lock';
        state.docError = null;
        render();
        try {
          await ctx.api.setDocLock(projectId, doc.path, { locked: !locked });
          if (!isCurrent()) return;
          state.busy = null;
          ctx.toast(
            locked ? 'Document unfrozen — edits mark it Edited' : 'Document frozen for agents until unfrozen',
            'ok',
          );
          await reloadAfterMutation();
        } catch (error) {
          if (!isCurrent()) return;
          state.busy = null;
          state.docError = error instanceof Error ? error.message : String(error);
          ctx.toast(`Could not update document freeze: ${state.docError}`, 'bad');
          render();
        }
      };
      lockBtn.addEventListener('click', () => void doLock());

      editorHandle = createMarkdownEditor({
        initialMarkdown: draftValue,
        api: ctx.api,
        projectId,
        docPath: doc.path,
        toast,
        ariaLabel: locked ? `${doc.path} (frozen)` : `Edit ${doc.path}`,
        testId: 'spec-doc-editor',
        readonly: locked,
        placeholder: 'Write markdown…',
        onChange: () => {
          if (locked) return;
          state.docError = null;
          syncEditor();
        },
        onSaveShortcut: () => {
          if (!locked && !state.busy) void doSave();
        },
      });
      cleanups.push(editorHandle.dispose);
      syncEditor();
      body.appendChild(editorHandle.element);
      docAttachBtn.addEventListener('click', () => {
        if (locked || state.busy || !editorHandle) return;
        void pickImage(ctx.api, projectId, toast).then((asset) => {
          if (!asset || !isCurrent() || locked || !editorHandle) return;
          editorHandle.insertAsset(asset);
        });
      });
      body.appendChild(el('div', { class: 'actions' }, docAttachBtn, saveBtn, cancelBtn));

      const commentsForDoc = (view.comments ?? []).filter((comment) => sameDocPath(comment.doc, doc.path));
      const meta = el('div', { class: 'doc-meta' });
      meta.append(
        el('span', {}, `Updated ${formatTimestamp(doc.updatedAt)}`),
        el('span', {}, '·'),
        el('span', {}, `${commentsForDoc.length} comment${commentsForDoc.length === 1 ? '' : 's'}`),
      );
      if (docLock) {
        meta.append(el('span', {}, '·'), el('span', {}, `Frozen${lockSummaryText(docLock)}`));
      }
      body.appendChild(meta);

      const thread = el('div', { class: 'comment-thread', 'data-testid': 'comment-thread' });
      if (!commentsForDoc.length) {
        thread.appendChild(el('p', { class: 'mut small' }, 'No comments on this document yet.'));
      }
      for (const comment of commentsForDoc) {
        const item = el('div', { class: 'comment' });
        item.appendChild(el('span', { class: 'c-avatar', 'aria-hidden': 'true' }, comment.by === 'agent' ? 'A' : 'H'));
        const inner = el('div');
        const commentHead = el('div', { class: 'c-head' });
        commentHead.append(
          el('strong', {}, comment.by === 'agent' ? 'Agent' : 'Human'),
          el('span', {}, formatTimestamp(comment.ts)),
          el('span', { class: 'mut' }, comment.parent ? 'reply' : 'comment'),
        );
        inner.appendChild(commentHead);
        if (comment.quote) inner.appendChild(el('blockquote', { class: 'c-quote' }, comment.quote));
        inner.appendChild(el('div', { class: 'c-body' }, comment.body));
        if (comment.images?.length) {
          const gallery = el('div', { class: 'comment-images' });
          for (const imagePath of comment.images) {
            const link = el('a', {
              href: ctx.api.contentUrl(projectId, imagePath),
              target: '_blank',
              rel: 'noopener',
              title: imagePath,
            });
            link.appendChild(
              el('img', {
                src: ctx.api.contentUrl(projectId, imagePath),
                alt: 'Comment attachment',
                loading: 'lazy',
              }),
            );
            gallery.appendChild(link);
          }
          inner.appendChild(gallery);
        }
        item.appendChild(inner);
        thread.appendChild(item);
      }
      body.appendChild(thread);

      // Inline comment composer.
      const commentForm = el('form', {
        class: 'comment-form stack-sm',
        novalidate: 'true',
        dataset: { doc: doc.path },
      });
      const quoteId = 'spec-comment-quote';
      const quoteField = el('div', { class: 'field' });
      const comment: CommentDraft = drafts.comments.get(doc.path) ?? {
        quote: '',
        body: '',
        images: [],
        sending: false,
        error: null,
      };
      drafts.comments.set(doc.path, comment);
      const quoteInput = el('input', {
        id: quoteId,
        type: 'text',
        placeholder: 'Optional quote or highlighted context…',
        autocomplete: 'off',
      }) as HTMLInputElement;
      quoteField.append(el('label', { for: quoteId }, 'Quote (optional)'), quoteInput);
      const bodyId = 'spec-comment-body';
      const bodyField = el('div', { class: 'field' });
      const bodyInput = el('textarea', {
        id: bodyId,
        rows: '2',
        placeholder: 'Add a comment for the agent…',
      }) as HTMLTextAreaElement;
      bodyField.append(el('label', { for: bodyId }, 'Comment'), bodyInput);
      quoteInput.value = comment.quote;
      bodyInput.value = comment.body;
      commentForm.addEventListener('input', () => {
        comment.quote = quoteInput.value;
        comment.body = bodyInput.value;
      });
      const pendingImages = comment.images;
      const attachRow = el('div', { class: 'comment-attach-row' });
      const commentAttachBtn = el(
        'button',
        { type: 'button', class: 'btn sm', 'data-testid': 'comment-attach-image' },
        'Attach image',
      ) as HTMLButtonElement;
      const pendingHost = el('div', { class: 'attach-thumbs', 'data-testid': 'comment-pending-images' });
      const renderPendingImages = (): void => {
        pendingHost.replaceChildren();
        for (const imagePath of pendingImages) {
          const chip = el('span', { class: 'attach-thumb', title: imagePath });
          chip.appendChild(
            el('img', {
              src: ctx.api.contentUrl(projectId, imagePath),
              alt: 'Comment attachment',
              loading: 'lazy',
            }),
          );
          const remove = el(
            'button',
            {
              type: 'button',
              class: 'attach-remove',
              'aria-label': 'Remove attached image',
            },
            icon('close'),
          );
          remove.addEventListener('click', () => {
            const index = pendingImages.indexOf(imagePath);
            if (index >= 0) pendingImages.splice(index, 1);
            renderPendingImages();
          });
          chip.appendChild(remove);
          pendingHost.appendChild(chip);
        }
      };
      const addPendingImage = (assetPath: string): void => {
        if (!pendingImages.includes(assetPath)) pendingImages.push(assetPath);
        // The page may have been rebuilt while the image was uploading.
        if (pendingHost.isConnected) renderPendingImages();
        else render();
      };
      renderPendingImages();
      commentAttachBtn.addEventListener('click', () => {
        void pickImage(ctx.api, projectId, toast).then((asset) => {
          if (asset) addPendingImage(asset.path);
        });
      });
      bindImageAttach({
        target: bodyInput,
        api: ctx.api,
        projectId,
        toast,
        onAsset: (asset) => addPendingImage(asset.path),
      });
      attachRow.append(
        commentAttachBtn,
        el('span', { class: 'mut small' }, 'Paste or drop images into the comment'),
        pendingHost,
      );
      const commentError = el('p', { class: 'form-error', role: 'alert' }, comment.error ?? '');
      commentError.hidden = comment.error === null;
      const addCommentBtn = el(
        'button',
        { type: 'submit', class: 'btn sm', 'data-testid': 'add-comment' },
        comment.sending ? 'Adding…' : 'Add comment',
      ) as HTMLButtonElement;
      addCommentBtn.disabled = comment.sending;
      commentForm.append(
        quoteField,
        bodyField,
        attachRow,
        commentError,
        el('div', { class: 'actions' }, addCommentBtn),
      );
      commentForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (comment.sending) return;
        const bodyText = bodyInput.value.trim();
        if (!bodyText) {
          commentError.textContent = 'Write a comment before adding it.';
          commentError.hidden = false;
          bodyInput.focus();
          return;
        }
        const quote = quoteInput.value.trim();
        const sent = { quote: comment.quote, body: comment.body, images: [...comment.images] };
        comment.sending = true;
        comment.error = null;
        addCommentBtn.disabled = true;
        addCommentBtn.textContent = 'Adding…';
        commentError.hidden = true;
        void (async () => {
          try {
            await ctx.api.addComment(projectId, {
              doc: doc.path,
              body: bodyText,
              ...(quote ? { quote } : {}),
              ...(sent.images.length ? { images: sent.images } : {}),
            });
            comment.sending = false;
            // Keep what was typed while the comment was being sent.
            if (comment.quote === sent.quote) comment.quote = '';
            if (comment.body === sent.body) comment.body = '';
            for (const path of sent.images) {
              const index = comment.images.indexOf(path);
              if (index >= 0) comment.images.splice(index, 1);
            }
            ctx.toast('Comment added — visible to agents on next read', 'ok');
            await reloadAfterMutation();
          } catch (error) {
            comment.sending = false;
            comment.error = error instanceof Error ? error.message : String(error);
            ctx.toast(`Could not add comment: ${comment.error}`, 'bad');
            render();
          }
        })();
      });
      body.appendChild(commentForm);
      docCard.appendChild(body);
    }
    center.appendChild(docCard);

    // ---- Decisions (central items) ----
    const decisionsCard = el('section', { class: 'card', id: 'decisions' });
    const decisionsHead = el('div', { class: 'card-h' });
    const addToggle = el(
      'button',
      { type: 'button', class: 'btn sm', 'aria-controls': 'spec-decision-form', 'data-testid': 'open-decision-form' },
      icon('plus'),
      'Add decision',
    );
    decisionsHead.append(
      el(
        'div',
        { class: 'row wrap' },
        el('h2', {}, 'Decisions'),
        el('span', { class: 'mut small' }, String(decisions.length)),
      ),
      addToggle,
    );
    decisionsCard.appendChild(decisionsHead);
    const decisionList = el('div', { class: 'decision-list' });
    if (!view.decisions.length) {
      decisionList.appendChild(
        el(
          'div',
          { class: 'card-b' },
          el(
            'p',
            { class: 'small mut' },
            'No decisions yet. Add one, or let your agent write them to decisions/log.jsonl.',
          ),
        ),
      );
    }
    const decisionItem = ({ decision, id }: (typeof decisions)[number]): HTMLElement => {
      const item = el('div', { class: 'decision-item', id });
      const dHead = el('div', { class: 'decision-head' });
      dHead.appendChild(el('span', { class: 'decision-id' }, decisionTopic(decision)));
      const states = decisionStates(decision, lockedMap);
      const state = states.locked ? 'frozen' : states.edited ? 'edited' : '';
      if (state) dHead.appendChild(el('span', { class: `decision-state ${state}` }, state));
      dHead.appendChild(el('span', { class: 'decision-when' }, formatTimestamp(decision.ts)));
      item.appendChild(dHead);

      const dBody = el('div', { class: 'decision-body' });
      if (typeof decision.decision === 'string' && decision.decision.trim()) {
        dBody.textContent = decision.decision.trim();
      } else {
        dBody.classList.add('mut');
        dBody.textContent = 'No decision text';
      }
      item.appendChild(dBody);

      const meta: string[] = [];
      if (decision.by !== undefined && String(decision.by).trim()) {
        meta.push(`${String(decision.by).trim()}${decision.via === 'agent' ? ', written by an agent' : ''}`);
      }
      if (Array.isArray(decision.refs)) {
        for (const ref of decision.refs) {
          const clean = String(ref).trim();
          if (clean) meta.push(clean);
        }
      }
      if (typeof decision.scene === 'number') meta.push(`scene ${decision.scene}`);
      if (decision.seeded === true) meta.push('seeded');
      if (typeof decision.supersedes === 'string' && decision.supersedes.trim()) {
        meta.push(`supersedes ${decision.supersedes.trim()}`);
      }
      if (typeof decision.note === 'string' && decision.note.trim()) meta.push(decision.note.trim());
      if (meta.length) item.appendChild(el('div', { class: 'decision-meta' }, meta.join(' · ')));
      if (Array.isArray(decision.rejected) && decision.rejected.length) {
        item.appendChild(
          el('div', { class: 'decision-rejected' }, `Rejected: ${decision.rejected.map(String).join(', ')}`),
        );
      }
      return item;
    };
    decisionList.append(...decisions.slice(0, DECISIONS_SHOWN).map(decisionItem));
    const older = decisions.slice(DECISIONS_SHOWN);
    if (older.length) {
      decisionList.append(
        el(
          'details',
          { class: 'card-more' },
          el('summary', {}, `Show ${older.length} older decisions`),
          ...older.map(decisionItem),
        ),
      );
    }

    // ---- Add decision form ----
    const decisionForm = el('form', { id: 'spec-decision-form', class: 'card-b stack add-form', novalidate: 'true' });
    const grid = el('div', { class: 'form-grid' });

    const makeField = (id: string, label: string, control: HTMLElement, opts: { full?: boolean } = {}): HTMLElement => {
      const field = el('div', { class: `field${opts.full ? ' full' : ''}` });
      field.append(el('label', { for: id }, label), control);
      return field;
    };

    const topicInput = el('input', {
      id: 'spec-decision-topic',
      type: 'text',
      required: 'true',
      autocomplete: 'off',
      placeholder: 'e.g. architecture.delay',
    }) as HTMLInputElement;
    const decisionInput = el('textarea', {
      id: 'spec-decision-decision',
      rows: '2',
      required: 'true',
      placeholder: 'What was decided and why?',
    }) as HTMLTextAreaElement;
    const rejectedInput = el('input', {
      id: 'spec-decision-rejected',
      type: 'text',
      autocomplete: 'off',
      placeholder: 'Alternative A, Alternative B',
    }) as HTMLInputElement;
    const refsInput = el('input', {
      id: 'spec-decision-refs',
      type: 'text',
      autocomplete: 'off',
      placeholder: 'spec/goals.md, decisions/log.jsonl',
    }) as HTMLInputElement;
    const sceneInput = el('input', {
      id: 'spec-decision-scene',
      type: 'number',
      min: '1',
      max: '7',
      step: '1',
      inputmode: 'numeric',
      placeholder: '1–7',
    }) as HTMLInputElement;

    grid.append(
      makeField('spec-decision-topic', 'Topic', topicInput),
      makeField('spec-decision-scene', 'Scene (optional)', sceneInput),
      makeField('spec-decision-decision', 'Decision', decisionInput, { full: true }),
      makeField('spec-decision-rejected', 'Rejected alternatives (comma separated)', rejectedInput),
      makeField('spec-decision-refs', 'References (comma separated)', refsInput),
    );
    const decisionDraft = drafts.decision;
    const decisionInputs = [topicInput, decisionInput, rejectedInput, refsInput, sceneInput];
    for (const input of decisionInputs) input.value = decisionDraft.values[input.id] ?? '';
    decisionForm.addEventListener('input', () => {
      for (const input of decisionInputs) decisionDraft.values[input.id] = input.value;
    });
    const decisionError = el('p', { class: 'form-error', role: 'alert' }, decisionDraft.error ?? '');
    decisionError.hidden = decisionDraft.error === null;
    const addDecisionBtn = el(
      'button',
      { type: 'submit', class: 'btn sm primary', 'data-testid': 'add-decision' },
      decisionDraft.sending ? 'Adding…' : 'Add decision',
    ) as HTMLButtonElement;
    addDecisionBtn.disabled = decisionDraft.sending;
    decisionForm.append(grid, decisionError, el('div', { class: 'actions' }, addDecisionBtn));
    decisionForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (decisionDraft.sending) return;
      const topic = topicInput.value.trim();
      const decisionText = decisionInput.value.trim();
      decisionError.hidden = true;
      if (!topic) {
        decisionError.textContent = 'Topic is required.';
        decisionError.hidden = false;
        topicInput.focus();
        return;
      }
      if (!decisionText) {
        decisionError.textContent = 'Decision text is required.';
        decisionError.hidden = false;
        decisionInput.focus();
        return;
      }
      const sceneRaw = sceneInput.value.trim();
      let scene: number | undefined;
      if (sceneRaw) {
        const parsed = Number(sceneRaw);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 7) {
          decisionError.textContent = 'Scene must be an integer between 1 and 7.';
          decisionError.hidden = false;
          sceneInput.focus();
          return;
        }
        scene = parsed;
      }
      const rejected = splitCsv(rejectedInput.value);
      const refs = splitCsv(refsInput.value);
      const sent = { ...decisionDraft.values };
      decisionDraft.sending = true;
      decisionDraft.error = null;
      addDecisionBtn.disabled = true;
      addDecisionBtn.textContent = 'Adding…';
      void (async () => {
        try {
          await ctx.api.addDecision(projectId, {
            topic,
            decision: decisionText,
            ...(rejected.length ? { rejected } : {}),
            ...(refs.length ? { refs } : {}),
            ...(scene !== undefined ? { scene } : {}),
          });
          decisionDraft.sending = false;
          for (const [id, value] of Object.entries(sent)) {
            if (decisionDraft.values[id] === value) delete decisionDraft.values[id];
          }
          state.addingDecision = decisionPending(decisionDraft);
          ctx.toast('Decision added — decisions/log.jsonl updated', 'ok');
          await reloadAfterMutation();
        } catch (error) {
          decisionDraft.sending = false;
          decisionDraft.error = error instanceof Error ? error.message : String(error);
          ctx.toast(`Could not add decision: ${decisionDraft.error}`, 'bad');
          render();
        }
      })();
    });
    const showForm = (): void => {
      decisionForm.hidden = !state.addingDecision;
      addToggle.setAttribute('aria-expanded', String(state.addingDecision));
    };
    addToggle.addEventListener('click', () => {
      state.addingDecision = !state.addingDecision;
      showForm();
      if (state.addingDecision) topicInput.focus();
    });
    showForm();
    decisionsCard.append(decisionForm, decisionList);
    center.appendChild(decisionsCard);

    // ---- Right rail ----
    const rail = el('aside', { class: 'rail stack' });

    const questionsCard = el('div', { class: 'card pad stack-sm', id: 'questions' });
    questionsCard.appendChild(
      sectionTitle('Open questions', el('span', { class: 'mut small' }, `${unresolvedQuestions} open`)),
    );
    if (!openQuestions.length) {
      questionsCard.appendChild(el('p', { class: 'small mut' }, 'No open questions recorded yet.'));
    } else {
      const questionList = el('div', { class: 'list' });
      for (const question of openQuestions) {
        const info = openQuestionInfo(question);
        // The rail is narrow: the state goes above the text, never beside it.
        const grow = el('div', { class: 'grow' });
        if (info.needsYou === true) grow.appendChild(statusChip('Needs you', 'warn', true));
        else if (info.needsYou === false) grow.appendChild(statusChip('Resolved', 'ok', true));
        grow.appendChild(el('div', { class: 'title' }, clampText(info.title)));
        if (info.detail) grow.appendChild(el('div', { class: 'sub' }, clampText(info.detail)));
        questionList.appendChild(el('div', { class: 'list-row' }, grow));
      }
      questionsCard.appendChild(questionList);
      const copyQuestions = el('button', { type: 'button', class: 'btn sm' }, 'Copy agent prompt');
      copyQuestions.addEventListener('click', () => {
        void copyWithToast(ctx, specQuestionsPrompt(ctx, view), 'Questions prompt copied');
      });
      questionsCard.appendChild(el('div', { class: 'actions' }, copyQuestions));
    }
    rail.appendChild(questionsCard);

    const layout = el('div', { class: 'doc-shell' });
    layout.append(nav, center, rail);
    root.replaceChildren(head, layout);
  }

  render();
  await loadData();
}

export const page: WorkspacePageModule = {
  mount,
  unmount() {
    mountSeq += 1;
    unmountCleanup?.();
    unmountCleanup = null;
  },
};
