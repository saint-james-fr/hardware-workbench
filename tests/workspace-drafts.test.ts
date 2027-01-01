import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanupWorkspaceDomFixtures,
  createWorkspaceDomFixture,
  flushDom,
  installWorkspaceDom,
  type WorkspaceDomFixture,
} from './helpers/workspace-dom';

// What a person typed must survive, and a save must not remove text that an agent wrote meanwhile.

const teardownDom = installWorkspaceDom();
const { page: specPage } = await import('../src/workspace/pages/spec');
const { page: homePage } = await import('../src/workspace/pages/home');
const { page: historyPage } = await import('../src/workspace/pages/history');
const { NotesPanel } = await import('../src/workspace/notes-panel');
const { mountWorkspaceShell } = await import('../src/workspace/shell');

beforeEach(() => {
  document.body.innerHTML = '';
  window.matchMedia = () =>
    ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList;
});
afterEach(() => {
  vi.restoreAllMocks();
  cleanupWorkspaceDomFixtures();
});
afterAll(() => teardownDom());

const $ = <T extends HTMLElement>(root: ParentNode, selector: string): T => {
  const found = root.querySelector<T>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};
const type = (root: ParentNode, selector: string, value: string): void => {
  const input = $<HTMLInputElement>(root, selector);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
/** Tiptap listens to real key events, so a test writes through the editor behind the element. */
const write = (root: ParentNode, testId: string, text: string): void => {
  const host = $(root, `[data-testid="${testId}"]`);
  const pm = host.matches('.ProseMirror') ? host : $(host, '.ProseMirror');
  const { editor } = pm as unknown as { editor: { commands: { insertContent(text: string): void } } };
  editor.commands.insertContent(text);
};

describe('saving a document that an agent changed', () => {
  const goals = (fixture: WorkspaceDomFixture): string => join(fixture.dir, 'spec/goals.md');

  it('keeps the file and the draft on the first save, and replaces the file on the second', async () => {
    const fixture = createWorkspaceDomFixture('draft-spec', { page: 'spec' });
    await specPage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    try {
      $(fixture.rootEl, 'button[data-path="spec/goals.md"]').click();
      write(fixture.rootEl, 'spec-doc-editor', 'Mine. ');
      writeFileSync(goals(fixture), '# Goals\n\nWritten by an agent.\n');
      $(fixture.rootEl, '[data-testid="doc-save"]').click();
      await flushDom();

      expect(readFileSync(goals(fixture), 'utf8')).toContain('Written by an agent.');
      expect(fixture.rootEl.textContent).toContain('This file changed while you were editing it');
      expect(fixture.rootEl.textContent).toContain('Mine.');

      $(fixture.rootEl, '[data-testid="doc-save"]').click();
      await flushDom();
      expect(readFileSync(goals(fixture), 'utf8')).toContain('Mine.');
    } finally {
      specPage.unmount?.();
    }
  });

  it('offers the draft of a file that was removed', async () => {
    const fixture = createWorkspaceDomFixture('draft-orphan', { page: 'spec' });
    await specPage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    $(fixture.rootEl, 'button[data-path="spec/goals.md"]').click();
    write(fixture.rootEl, 'spec-doc-editor', 'Mine. ');
    specPage.unmount?.();
    rmSync(goals(fixture));
    await specPage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    try {
      expect(fixture.rootEl.querySelector('[data-orphan-draft="spec/goals.md"]')).toBeTruthy();
      [...fixture.rootEl.querySelectorAll('button')].find((button) => button.textContent === 'Discard')!.click();
      expect(fixture.rootEl.querySelector('[data-orphan-draft]')).toBeNull();
    } finally {
      specPage.unmount?.();
    }
  });
});

describe('comments and decisions that are not sent yet', () => {
  it('survive leaving the page, and block closing the tab', async () => {
    const fixture = createWorkspaceDomFixture('draft-forms', { page: 'spec' });
    await specPage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    type(fixture.rootEl, '#spec-comment-body', 'Is 9 V enough?');
    type(fixture.rootEl, '#spec-decision-topic', 'power.supply');
    specPage.unmount?.();
    await specPage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    try {
      expect($<HTMLTextAreaElement>(fixture.rootEl, '#spec-comment-body').value).toBe('Is 9 V enough?');
      expect($<HTMLInputElement>(fixture.rootEl, '#spec-decision-topic').value).toBe('power.supply');
      const leaving = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(leaving);
      expect(leaving.defaultPrevented).toBe(true);

      type(fixture.rootEl, '#spec-decision-topic', '');
      $(fixture.rootEl, '[data-testid="add-comment"]').closest('form')!.requestSubmit();
      await flushDom();
      expect(fixture.calls.addComment).toHaveLength(1);
      expect($<HTMLTextAreaElement>(fixture.rootEl, '#spec-comment-body').value).toBe('');
    } finally {
      specPage.unmount?.();
    }
  });

  it('report a comment that failed after the page was left, and keep its text', async () => {
    const fixture = createWorkspaceDomFixture('draft-failed', { page: 'spec' });
    let fail: (error: Error) => void = () => {};
    fixture.ctx.api.addComment = () => new Promise((_resolve, reject) => (fail = reject));
    await specPage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    type(fixture.rootEl, '#spec-comment-body', 'Is 9 V enough?');
    $(fixture.rootEl, '[data-testid="add-comment"]').closest('form')!.requestSubmit();
    specPage.unmount?.();
    fail(new Error('offline'));
    await flushDom();
    expect(fixture.toasts.some((toast) => toast.message.includes('offline'))).toBe(true);
    await specPage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    try {
      expect($<HTMLTextAreaElement>(fixture.rootEl, '#spec-comment-body').value).toBe('Is 9 V enough?');
      type(fixture.rootEl, '#spec-comment-body', '');
    } finally {
      specPage.unmount?.();
    }
  });
});

describe('the notebook that an agent also writes', () => {
  const openPanel = async (
    name: string,
  ): Promise<{ fixture: WorkspaceDomFixture; panel: InstanceType<typeof NotesPanel>; file: string }> => {
    const fixture = createWorkspaceDomFixture(name);
    mkdirSync(join(fixture.dir, 'notes'), { recursive: true });
    const panel = new NotesPanel(fixture.rootEl, fixture.ctx.api, fixture.ctx.toast);
    panel.setProject(fixture.id);
    panel.open();
    await flushDom();
    return { fixture, panel, file: join(fixture.dir, 'notes/notes.md') };
  };

  it('adds a note after the text that the file holds now', async () => {
    const { fixture, panel, file } = await openPanel('notes-append');
    writeFileSync(file, 'From an agent.\n');
    write(fixture.rootEl, 'notes-composer', 'My note');
    $(fixture.rootEl, '[data-testid="notes-add"]').click();
    await flushDom();
    expect(readFileSync(file, 'utf8')).toMatch(/^From an agent\.\n\n## .* · human\n\nMy note\n$/);
    panel.dispose();
  });

  it('refuses the first save of an edit that started from an older file', async () => {
    const { fixture, panel, file } = await openPanel('notes-conflict');
    $(fixture.rootEl, '[data-testid="notes-mode-edit"]').click();
    write(fixture.rootEl, 'notes-editor', 'Mine');
    writeFileSync(file, 'From an agent.\n');
    $(fixture.rootEl, '[data-testid="notes-save"]').click();
    await flushDom();
    expect(readFileSync(file, 'utf8')).toBe('From an agent.\n');
    expect(fixture.rootEl.textContent).toContain('changed while you were editing it');
    expect(fixture.rootEl.textContent).toContain('Mine');
    $(fixture.rootEl, '[data-testid="notes-save"]').click();
    await flushDom();
    expect(readFileSync(file, 'utf8')).toContain('Mine');
    panel.dispose();
  });

  it('shows what an agent wrote while the panel was closed', async () => {
    const { fixture, panel, file } = await openPanel('notes-reopen');
    panel.close();
    writeFileSync(file, 'From an agent.\n');
    panel.open();
    await flushDom();
    expect(fixture.rootEl.textContent).toContain('From an agent.');
    panel.dispose();
  });

  it('does not bring back a note that was added while the project was left', async () => {
    const { fixture, panel } = await openPanel('notes-left');
    write(fixture.rootEl, 'notes-composer', 'My note');
    $(fixture.rootEl, '[data-testid="notes-add"]').click();
    panel.setProject(null);
    await flushDom();
    panel.setProject(fixture.id);
    panel.open();
    await flushDom();
    expect($(fixture.rootEl, '[data-testid="notes-composer"]').textContent).not.toContain('My note');
    panel.dispose();
  });
});

describe('moving between pages', () => {
  it('does not redraw the project page over the page that was opened during a save', async () => {
    const fixture = createWorkspaceDomFixture('home-left', { page: 'home' });
    let saved: () => void = () => {};
    fixture.ctx.api.updateProjectConfig = () =>
      new Promise((resolve) => (saved = () => resolve({ project: {}, variant: null, changed: [] })));
    await homePage.mount(fixture.rootEl, fixture.ctx);
    await flushDom();
    const save = [...fixture.rootEl.querySelectorAll('button')].find((button) =>
      /^Save/.test(button.textContent ?? ''),
    );
    save!.click();
    homePage.unmount?.();
    fixture.rootEl.replaceChildren('Another page');
    saved();
    await flushDom();
    expect(fixture.rootEl.textContent).toBe('Another page');
  });

  /** The shell with a page module that the test controls, in place of the History page. */
  const openShell = async (name: string, mounts: Array<() => Promise<void>>) => {
    const fixture = createWorkspaceDomFixture(name);
    const calls = { mount: 0, unmount: 0 };
    vi.spyOn(historyPage, 'mount').mockImplementation(async (root) => {
      const turn = calls.mount++;
      await mounts[turn]?.();
      root.replaceChildren(`mounted ${turn}`);
    });
    vi.spyOn(historyPage, 'unmount').mockImplementation(() => void calls.unmount++);
    window.history.replaceState({}, '', `/app/?page=history&project=${fixture.id}`);
    mountWorkspaceShell(fixture.rootEl, fixture.ctx.api);
    await flushDom(12);
    const go = async (search: string): Promise<void> => {
      window.history.replaceState({}, '', `/app/?${search}&project=${fixture.id}`);
      window.dispatchEvent(new PopStateEvent('popstate'));
      await flushDom(12);
    };
    return { fixture, calls, go };
  };

  it('leaves the newer page alone when an older mount of the same page ends late', async () => {
    let finishFirst: () => void = () => {};
    const { calls, go } = await openShell('shell-late', [() => new Promise((resolve) => (finishFirst = resolve))]);
    await go('page=settings');
    await go('page=history');
    expect(calls).toEqual({ mount: 2, unmount: 1 });
    finishFirst();
    await flushDom();
    expect(calls.unmount).toBe(1);
  });

  it('mounts the page again on Retry', async () => {
    const { fixture, calls } = await openShell('shell-retry', [() => Promise.reject(new Error('offline'))]);
    expect(fixture.rootEl.textContent).toContain('offline');
    [...fixture.rootEl.querySelectorAll('button')].find((button) => button.textContent === 'Retry')!.click();
    await flushDom(12);
    expect(calls.mount).toBe(2);
    expect(fixture.rootEl.textContent).toContain('mounted 1');
  });
});
