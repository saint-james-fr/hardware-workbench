// Spec & decisions: separate spec file editor + central decision items, inline comments,
// doc lock/freeze (distinct from physical-fact locks), open questions and agent handoff.
// All writes go through the token-protected workspace API; unsaved drafts survive reloads.

import type { DecisionEntry, DocLock, SpecDocView, SpecWorkspaceView } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  actorChip,
  buildSpecHandoffPrompt,
  copyWithToast,
  el,
  errorBlock,
  formatTimestamp,
  loadingBlock,
  openQuestionInfo,
  pageHead,
  sectionTitle,
  stageToken,
  statusChip,
} from '../ui';

let alive = false;
let mountSeq = 0;

type SpecState = {
  view: SpecWorkspaceView | null;
  loading: boolean;
  loadError: string | null;
  selectedPath: string | null;
  drafts: Map<string, string>;
  busy: 'save' | 'lock' | null;
  docError: string | null;
};

const PAGE_LEAD =
  'Spec files and decision items live separately. Both stay editable and commentable in place; locking freezes a document for agents while physical-fact locks remain a separate evidence gate.';

function decisionTopic(decision: DecisionEntry): string {
  if (typeof decision.topic === 'string' && decision.topic.trim()) return decision.topic.trim();
  if (typeof decision.id === 'string' && decision.id.trim()) return decision.id.trim();
  return 'decision';
}

function decisionStates(
  decision: DecisionEntry,
  locks: Record<string, DocLock>,
): { locked: boolean; edited: boolean } {
  const decisionLogLocked = locks['decisions/log.jsonl']?.locked === true;
  const locked =
    decision.locked === true ||
    decision.frozen === true ||
    decisionLogLocked ||
    decision.kind === 'decision.lock';
  const edited =
    decision.edited === true ||
    decision.seeded === false ||
    decision.kind === 'decision.edit';
  return { locked, edited };
}

function sameDocPath(a: string, b: string): boolean {
  const clean = (value: string): string => value.trim().replace(/^\.\//, '');
  const left = clean(a);
  const right = clean(b);
  return left === right || left.replace(/^spec\//, '') === right.replace(/^spec\//, '');
}

function splitCsv(value: string): string[] {
  return value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

function lockSummaryText(lock: DocLock | null): string {
  if (!lock) return '';
  const who = lock.by ? ` by ${lock.by}` : '';
  const when = lock.at ? ` at ${formatTimestamp(lock.at)}` : '';
  const note = lock.note ? ` — ${lock.note}` : '';
  return `${who}${when}${note}`;
}

function handoffPrompt(ctx: WorkspacePageContext, view: SpecWorkspaceView | null): string {
  return buildSpecHandoffPrompt({
    projectId: ctx.projectId,
    dir: ctx.project?.dir ?? '',
    docs: view?.docs ?? [],
    openQuestions: view?.openQuestions ?? [],
    decisions: view?.decisions ?? [],
  });
}

function questionsPrompt(ctx: WorkspacePageContext, view: SpecWorkspaceView): string {
  const lines: string[] = [
    `Open questions for project "${ctx.projectId ?? 'project'}" at ${ctx.project?.dir || '<project folder>'}.`,
    '',
  ];
  if (!view.openQuestions.length) {
    lines.push('No open questions are currently recorded in the workspace.');
  } else {
    view.openQuestions.forEach((question, index) => {
      const info = openQuestionInfo(question);
      const flags =
        info.needsYou === true ? ' [needs you]' : info.needsYou === false ? ' [resolved]' : '';
      lines.push(`${index + 1}. ${info.title}${flags}${info.detail ? ` — ${info.detail}` : ''}`);
    });
    lines.push(
      '',
      'Discuss and decide these with the human, then write outcomes to spec/*.md, decisions/log.jsonl and events/session.jsonl. Respect doc freezes and human-only physical-fact locks.',
    );
  }
  return lines.join('\n');
}

async function mount(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  if (!ctx.projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'WORKFLOW · SPEC & DECISIONS', title: 'Spec & decisions', lead: PAGE_LEAD }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const projectId: string = ctx.projectId;

  const token = ++mountSeq;
  alive = true;
  const state: SpecState = {
    view: null,
    loading: true,
    loadError: null,
    selectedPath: null,
    drafts: new Map(),
    busy: null,
    docError: null,
  };
  const isCurrent = (): boolean => alive && token === mountSeq;

  function reconcileSelection(view: SpecWorkspaceView): void {
    const docs = view.docs ?? [];
    if (!state.selectedPath || !docs.some((doc) => doc.path === state.selectedPath)) {
      const preferred =
        docs.find((doc) => doc.path === 'spec/goals.md') ?? docs[0] ?? null;
      state.selectedPath = preferred?.path ?? null;
    }
    for (const path of Array.from(state.drafts.keys())) {
      if (!docs.some((doc) => doc.path === path)) state.drafts.delete(path);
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
    try {
      const view = await ctx.api.spec(projectId);
      if (!isCurrent()) return;
      state.view = view;
      state.loadError = null;
      reconcileSelection(view);
    } catch (error) {
      if (!isCurrent()) return;
      ctx.toast(
        `Saved, but could not reload spec data: ${error instanceof Error ? error.message : String(error)}`,
        'warn',
      );
    }
    try {
      await ctx.refreshShell();
    } catch {
      // refreshShell surfaces its own warning toast
    }
    if (!isCurrent()) return;
    render();
  }

  function buildHead(): HTMLElement {
    return pageHead({
      eyebrow: 'WORKFLOW · SPEC & DECISIONS',
      title: 'Spec & decisions',
      lead: PAGE_LEAD,
    });
  }

  function render(): void {
    if (!isCurrent()) return;
    const head = buildHead();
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
    let selectedDoc: SpecDocView | null =
      docs.find((doc) => doc.path === state.selectedPath) ?? docs[0] ?? null;
    if (selectedDoc && state.selectedPath !== selectedDoc.path) {
      state.selectedPath = selectedDoc.path;
    }
    const handoff = handoffPrompt(ctx, view);

    // ---- Left navigation (spec files, decision items, open questions) ----
    const nav = el('nav', { class: 'doc-nav', 'aria-label': 'Spec files and decisions' });
    nav.appendChild(el('div', { class: 'dn-label' }, 'Spec files'));
    if (!docs.length) {
      nav.appendChild(el('p', { class: 'mut small' }, 'No spec files yet.'));
    }
    for (const doc of docs) {
      const selected = doc.path === selectedDoc?.path;
      const docLocked = doc.locked === true || lockedMap[doc.path]?.locked === true;
      const docEdited = !docLocked && (doc.edited === true || state.drafts.has(doc.path));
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
      if (docEdited) button.appendChild(el('span', { class: 'mut', title: 'edited' }, ' ✎'));
      if (docLocked) button.appendChild(el('span', { class: 'mut', title: 'locked' }, ' ⛔'));
      button.addEventListener('click', () => {
        state.selectedPath = doc.path;
        state.docError = null;
        render();
      });
      nav.appendChild(button);
    }
    nav.appendChild(el('div', { class: 'dn-label dn-label-gap' }, 'Decision items'));
    if (!view.decisions.length) {
      nav.appendChild(el('span', { class: 'mut small doc-nav-empty' }, 'None yet'));
    }
    for (const decision of view.decisions) {
      const topic = decisionTopic(decision);
      const states = decisionStates(decision, lockedMap);
      const link = el('a', { href: '#decisions', title: `Jump to decision ${topic}` });
      link.appendChild(el('span', {}, topic));
      if (states.locked) link.appendChild(statusChip('locked', 'locked', true));
      else if (states.edited) link.appendChild(statusChip('edited', 'edited', true));
      nav.appendChild(link);
    }
    nav.appendChild(el('div', { class: 'dn-label dn-label-gap' }, 'Other'));
    const questionsLink = el('a', { href: '#questions' });
    questionsLink.append('Open questions ', el('span', { class: 'mut' }, String(view.openQuestions.length)));
    nav.appendChild(questionsLink);

    // ---- Center column: selected spec doc ----
    const center = el('div', { class: 'stack' });
    const docCard = el('article', { class: 'card', id: 'spec-doc' });

    if (!selectedDoc) {
      const emptyHead = el('div', { class: 'card-h' });
      emptyHead.append(el('h2', {}, 'Spec documents'), el('span', { class: 'status-chip' }, 'no files'));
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
      const draftValue = state.drafts.has(doc.path) ? state.drafts.get(doc.path)! : doc.content;
      let dirty = draftValue !== doc.content;

      const docHead = el('div', { class: 'card-h' });
      const leftHead = el('div', { class: 'row wrap' });
      leftHead.appendChild(el('h2', { class: 'mono spec-doc-path' }, doc.path));
      const editedChip = statusChip('Edited', 'edited', true);
      editedChip.hidden = !(dirty || (doc.edited && !locked));
      leftHead.appendChild(editedChip);
      if (locked) leftHead.appendChild(statusChip('Locked', 'locked', true));
      leftHead.appendChild(el('span', { class: 'actor-chip' }, 'file · source of truth'));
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
            ? 'Unlocking…'
            : 'Locking…'
          : locked
            ? 'Unlock to edit'
            : 'Lock document',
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
            `This document is locked (frozen for agents)${lockSummaryText(docLock)}. Unlock to edit; comments are still available.`,
          ),
        );
        body.appendChild(lockMsg);
      }

      const textarea = el('textarea', {
        id: 'spec-doc-editor',
        class: 'doc-editor',
        rows: '18',
        spellcheck: 'false',
        'aria-label': `Edit ${doc.path}`,
        'aria-describedby': locked ? 'doc-locked-msg' : undefined,
        readonly: locked,
        'data-testid': 'spec-doc-textarea',
      }) as HTMLTextAreaElement;
      textarea.value = draftValue;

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

      const syncEditor = (): void => {
        dirty = textarea.value !== doc.content;
        if (dirty) state.drafts.set(doc.path, textarea.value);
        else state.drafts.delete(doc.path);
        editedChip.hidden = !(dirty || (doc.edited && !locked));
        saveBtn.disabled = locked || !dirty || state.busy !== null;
        cancelBtn.disabled = locked || !dirty || state.busy !== null;
      };

      textarea.addEventListener('input', () => {
        if (locked) return;
        state.docError = null;
        syncEditor();
      });
      textarea.addEventListener('keydown', (event: KeyboardEvent) => {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          if (!locked && textarea.value !== doc.content) void doSave();
        }
      });

      async function doSave(): Promise<void> {
        if (locked) {
          state.docError = 'This document is locked. Unlock it before editing.';
          render();
          return;
        }
        if (state.busy) return;
        const content = textarea.value;
        if (content === doc.content) return;
        state.busy = 'save';
        state.docError = null;
        saveBtn.disabled = true;
        cancelBtn.disabled = true;
        lockBtn.disabled = true;
        saveBtn.textContent = 'Saving…';
        try {
          await ctx.api.saveSpec(projectId, { path: doc.path, content });
          if (!isCurrent()) return;
          state.drafts.delete(doc.path);
          state.busy = null;
          ctx.toast('Document saved', 'ok');
          await reloadAfterMutation();
        } catch (error) {
          if (!isCurrent()) return;
          state.busy = null;
          state.docError = error instanceof Error ? error.message : String(error);
          ctx.toast(`Could not save document: ${state.docError}`, 'bad');
          render();
        }
      }

      saveBtn.addEventListener('click', () => void doSave());
      cancelBtn.addEventListener('click', () => {
        if (locked || state.busy) return;
        state.drafts.delete(doc.path);
        state.docError = null;
        render();
      });
      const doLock = async (): Promise<void> => {
        if (state.busy) return;
        if (locked) {
          const confirmed = window.confirm(
            'Unlock this document for editing? Agents will be able to edit it again until you lock it.',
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
            locked
              ? 'Document unlocked — edits mark it Edited'
              : 'Document locked — frozen for agents until unlocked',
            'ok',
          );
          await reloadAfterMutation();
        } catch (error) {
          if (!isCurrent()) return;
          state.busy = null;
          state.docError = error instanceof Error ? error.message : String(error);
          ctx.toast(`Could not update document lock: ${state.docError}`, 'bad');
          render();
        }
      };
      lockBtn.addEventListener('click', () => void doLock());

      syncEditor();
      body.appendChild(textarea);
      body.appendChild(el('div', { class: 'actions' }, saveBtn, cancelBtn));

      const commentsForDoc = (view.comments ?? []).filter((comment) =>
        sameDocPath(comment.doc, doc.path),
      );
      const meta = el('div', { class: 'doc-meta' });
      meta.append(
        el('span', {}, `Updated ${formatTimestamp(doc.updatedAt)}`),
        el('span', {}, '·'),
        el('span', {}, `${commentsForDoc.length} comment${commentsForDoc.length === 1 ? '' : 's'}`),
      );
      if (docLock) {
        meta.append(el('span', {}, '·'), el('span', {}, `Lock ${lockSummaryText(docLock)}`));
      } else {
        meta.append(el('span', {}, '·'), el('span', { class: 'mono' }, 'unlock to edit · lock freezes for agents'));
      }
      body.appendChild(meta);

      const thread = el('div', { class: 'comment-thread', 'data-testid': 'comment-thread' });
      if (!commentsForDoc.length) {
        thread.appendChild(el('p', { class: 'mut small' }, 'No comments on this document yet.'));
      }
      for (const comment of commentsForDoc) {
        const item = el('div', { class: 'comment' });
        item.appendChild(
          el('span', { class: 'c-avatar', 'aria-hidden': 'true' }, comment.by === 'agent' ? 'A' : 'H'),
        );
        const inner = el('div');
        const commentHead = el('div', { class: 'c-head' });
        commentHead.append(
          el('strong', {}, comment.by === 'agent' ? 'Agent' : 'Human'),
          el('span', {}, formatTimestamp(comment.ts)),
          el('span', { class: 'actor-chip' }, comment.parent ? 'reply' : 'comment'),
        );
        inner.appendChild(commentHead);
        if (comment.quote) inner.appendChild(el('blockquote', { class: 'c-quote' }, comment.quote));
        inner.appendChild(el('div', { class: 'c-body' }, comment.body));
        item.appendChild(inner);
        thread.appendChild(item);
      }
      body.appendChild(thread);

      // Inline comment composer.
      const commentForm = el('form', { class: 'comment-form stack-sm', novalidate: 'true' });
      const quoteId = 'spec-comment-quote';
      const quoteField = el('div', { class: 'field' });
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
      const commentError = el('p', { class: 'form-error', role: 'alert', hidden: true });
      const addCommentBtn = el(
        'button',
        { type: 'submit', class: 'btn sm', 'data-testid': 'add-comment' },
        'Add comment',
      ) as HTMLButtonElement;
      commentForm.append(
        quoteField,
        bodyField,
        commentError,
        el('div', { class: 'actions' }, addCommentBtn),
      );
      let commenting = false;
      commentForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (commenting) return;
        const bodyText = bodyInput.value.trim();
        if (!bodyText) {
          commentError.textContent = 'Write a comment before adding it.';
          commentError.hidden = false;
          bodyInput.focus();
          return;
        }
        const quote = quoteInput.value.trim();
        commenting = true;
        addCommentBtn.disabled = true;
        addCommentBtn.textContent = 'Adding…';
        commentError.hidden = true;
        void (async () => {
          try {
            await ctx.api.addComment(projectId, {
              doc: doc.path,
              body: bodyText,
              ...(quote ? { quote } : {}),
            });
            if (!isCurrent()) return;
            commenting = false;
            addCommentBtn.disabled = false;
            addCommentBtn.textContent = 'Add comment';
            ctx.toast('Comment added — visible to agents on next read', 'ok');
            await reloadAfterMutation();
          } catch (error) {
            if (!isCurrent()) return;
            commenting = false;
            addCommentBtn.disabled = false;
            addCommentBtn.textContent = 'Add comment';
            const message = error instanceof Error ? error.message : String(error);
            commentError.textContent = message;
            commentError.hidden = false;
            ctx.toast(`Could not add comment: ${message}`, 'bad');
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
    const decisionsLeft = el('div', { class: 'row wrap' });
    decisionsLeft.append(
      el('h2', {}, 'Decisions'),
      el('span', { class: 'mut small mono' }, 'decisions/log.jsonl'),
    );
    decisionsHead.append(
      decisionsLeft,
      el('span', { class: 'mut small' }, 'separate items · linked to stage + state'),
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
            'No decisions recorded yet. Add one below or let your agent append to decisions/log.jsonl.',
          ),
        ),
      );
    }
    for (const decision of view.decisions) {
      const item = el('div', { class: 'decision-item' });
      const dHead = el('div', { class: 'decision-head' });
      dHead.appendChild(stageToken('spec', { compact: true }));
      dHead.appendChild(el('span', { class: 'decision-id' }, decisionTopic(decision)));
      const states = decisionStates(decision, lockedMap);
      if (states.locked) dHead.appendChild(statusChip('locked', 'locked', true));
      if (states.edited) dHead.appendChild(statusChip('edited', 'edited', true));
      if (decision.seeded === true) dHead.appendChild(el('span', { class: 'badge outline' }, 'seeded'));
      dHead.appendChild(el('span', { class: 'decision-when' }, formatTimestamp(decision.ts)));
      item.appendChild(dHead);

      const dBody = el('div', { class: 'decision-body' });
      if (typeof decision.decision === 'string' && decision.decision.trim()) {
        dBody.appendChild(el('strong', {}, decision.decision.trim()));
      } else {
        dBody.textContent = JSON.stringify(decision);
      }
      item.appendChild(dBody);

      const dLinks = el('div', { class: 'decision-links' });
      if (Array.isArray(decision.rejected) && decision.rejected.length) {
        dLinks.appendChild(
          el('span', { class: 'chip' }, `Rejected: ${decision.rejected.map(String).join(', ')}`),
        );
      }
      if (Array.isArray(decision.refs)) {
        for (const ref of decision.refs) {
          dLinks.appendChild(el('span', { class: 'chip' }, String(ref)));
        }
      }
      if (typeof decision.scene === 'number') {
        dLinks.appendChild(el('span', { class: 'chip' }, `scene ${decision.scene}`));
      }
      if (decision.by !== undefined) dLinks.appendChild(actorChip(String(decision.by)));
      if (typeof decision.supersedes === 'string' && decision.supersedes.trim()) {
        dLinks.appendChild(el('span', { class: 'chip' }, `supersedes ${decision.supersedes}`));
      }
      if (typeof decision.note === 'string' && decision.note.trim()) {
        dLinks.appendChild(el('span', { class: 'chip' }, decision.note.trim()));
      }
      item.appendChild(dLinks);
      decisionList.appendChild(item);
    }
    decisionsCard.appendChild(decisionList);
    const decisionsFoot = el('div', { class: 'card-b tight' });
    decisionsFoot.appendChild(
      el(
        'p',
        { class: 'meta-line', style: { padding: '4px 8px' } },
        'Decisions sit in the middle column as their own artifact type; spec files are on the left. Locking a doc freezes it for agents until a human unlocks it.',
      ),
    );
    decisionsCard.appendChild(decisionsFoot);
    center.appendChild(decisionsCard);

    // ---- Add decision form ----
    const formCard = el('section', { class: 'card' });
    const formHead = el('div', { class: 'card-h' });
    formHead.append(
      el('h2', {}, 'Add decision'),
      el('span', { class: 'mut small' }, 'appends to decisions/log.jsonl'),
    );
    formCard.appendChild(formHead);
    const decisionForm = el('form', { class: 'card-b stack', novalidate: 'true' });
    const grid = el('div', { class: 'form-grid' });

    const makeField = (
      id: string,
      label: string,
      control: HTMLElement,
      opts: { full?: boolean } = {},
    ): HTMLElement => {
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
    const decisionError = el('p', { class: 'form-error', role: 'alert', hidden: true });
    const addDecisionBtn = el(
      'button',
      { type: 'submit', class: 'btn sm primary', 'data-testid': 'add-decision' },
      'Add decision',
    ) as HTMLButtonElement;
    decisionForm.append(grid, decisionError, el('div', { class: 'actions' }, addDecisionBtn));
    let addingDecision = false;
    decisionForm.addEventListener('submit', (event) => {
      event.preventDefault();
      if (addingDecision) return;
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
      addingDecision = true;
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
          if (!isCurrent()) return;
          addingDecision = false;
          addDecisionBtn.disabled = false;
          addDecisionBtn.textContent = 'Add decision';
          topicInput.value = '';
          decisionInput.value = '';
          rejectedInput.value = '';
          refsInput.value = '';
          sceneInput.value = '';
          ctx.toast('Decision added — decisions/log.jsonl updated', 'ok');
          await reloadAfterMutation();
        } catch (error) {
          if (!isCurrent()) return;
          addingDecision = false;
          addDecisionBtn.disabled = false;
          addDecisionBtn.textContent = 'Add decision';
          const message = error instanceof Error ? error.message : String(error);
          decisionError.textContent = message;
          decisionError.hidden = false;
          ctx.toast(`Could not add decision: ${message}`, 'bad');
        }
      })();
    });
    formCard.appendChild(decisionForm);
    center.appendChild(formCard);

    // ---- Right rail ----
    const rail = el('aside', { class: 'rail stack' });

    const questionsCard = el('div', { class: 'card pad stack-sm', id: 'questions' });
    questionsCard.appendChild(
      sectionTitle(
        'Open — needs you',
        el(
          'span',
          { class: `badge${view.openQuestions.length ? ' warn' : ''}` },
          String(view.openQuestions.length),
        ),
      ),
    );
    if (!view.openQuestions.length) {
      questionsCard.appendChild(el('p', { class: 'small mut' }, 'No open questions recorded yet.'));
    } else {
      const questionList = el('div', { class: 'list' });
      for (const question of view.openQuestions) {
        const info = openQuestionInfo(question);
        const row = el('div', { class: 'list-row' });
        const grow = el('span', { class: 'grow' });
        grow.appendChild(el('span', { class: 'title' }, info.title));
        if (info.detail) grow.appendChild(el('span', { class: 'sub' }, info.detail));
        row.appendChild(grow);
        if (info.needsYou === true) row.appendChild(statusChip('needs you', 'needs', true));
        else if (info.needsYou === false) row.appendChild(statusChip('resolved', 'done', true));
        questionList.appendChild(row);
      }
      questionsCard.appendChild(questionList);
      const copyQuestions = el('button', { type: 'button', class: 'btn sm' }, 'Copy prompt for agent');
      copyQuestions.addEventListener('click', () => {
        void copyWithToast(ctx, questionsPrompt(ctx, view), 'Open-questions prompt copied');
      });
      questionsCard.appendChild(el('div', { class: 'actions' }, copyQuestions));
    }
    rail.appendChild(questionsCard);

    const collabCard = el('div', { class: 'card pad stack-sm' });
    collabCard.appendChild(sectionTitle('How collaboration works'));
    const collabList = el('div', { class: 'list' });
    const collabRow = (chip: HTMLElement, text: string): HTMLElement => {
      const row = el('div', { class: 'list-row' });
      row.append(chip, el('span', { class: 'grow' }, el('span', { class: 'sub' }, text)));
      return row;
    };
    collabList.append(
      collabRow(
        statusChip('Edited', 'edited', true),
        'Human/agent edit; agents see it and can look up how to implement or revise.',
      ),
      collabRow(
        statusChip('Locked', 'locked', true),
        'Frozen prose/decision; unlock to edit. Separate from hardware fact locks in Bredbord.',
      ),
      collabRow(
        el('span', { class: 'actor-chip' }, 'comment'),
        'Inline comments stay attached to the highlighted text and live in events/comments.jsonl.',
      ),
    );
    collabCard.appendChild(collabList);
    rail.appendChild(collabCard);

    const handoffCard = el('div', { class: 'card pad stack-sm' });
    handoffCard.appendChild(sectionTitle('Agent handoff'));
    handoffCard.appendChild(
      el(
        'p',
        { class: 'small' },
        'Copy a prompt that lists the spec files, locked docs, decisions and open questions so an agent can pick up immediately.',
      ),
    );
    const copyHandoff = el(
      'button',
      { type: 'button', class: 'btn sm primary', 'data-testid': 'copy-agent-handoff' },
      'Copy agent handoff',
    );
    copyHandoff.addEventListener('click', () => {
      void copyWithToast(ctx, handoff, 'Agent handoff copied');
    });
    handoffCard.appendChild(el('div', { class: 'actions' }, copyHandoff));
    rail.appendChild(handoffCard);

    const callout = el('div', { class: 'callout info' });
    const calloutBody = el('div');
    calloutBody.append(
      el('strong', {}, 'No in-app agent chat. '),
      'Files and comments are the handoff; copy the handoff prompt or let the agent read the files directly.',
    );
    callout.appendChild(calloutBody);
    rail.appendChild(callout);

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
    alive = false;
    mountSeq += 1;
  },
};
