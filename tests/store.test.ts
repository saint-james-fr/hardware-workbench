import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyDoc } from '../src/engine/circuit';
import { Store } from '../src/app/store';

const rename = (store: Store, name: string): void =>
  store.update((doc) => {
    doc.name = name;
  });

describe('Store', () => {
  let touched: string[];
  beforeEach(() => {
    touched = [];
    // The circuit is never kept in the browser any more (project desks autosave to their files).
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => (touched.push(`get:${k}`), null),
      setItem: (k: string) => void touched.push(`set:${k}`),
      removeItem: (k: string) => void touched.push(`remove:${k}`),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('starts empty, or from the document it is given, and never touches browser storage', () => {
    expect(new Store().doc.parts).toEqual([]);
    const store = new Store({ ...emptyDoc(), name: 'demo' });
    rename(store, 'edited');
    store.replace(emptyDoc());
    expect(touched).toEqual([]);
  });

  it('undoes and redoes edits, and tells when it changed since the last save', () => {
    const store = new Store();
    expect(store.changed).toBe(false);
    rename(store, 'a');
    rename(store, 'b');
    expect(store.changed).toBe(true);
    store.markSaved();
    expect(store.changed).toBe(false);
    store.undo();
    expect(store.doc.name).toBe('a');
    store.redo();
    expect(store.doc.name).toBe('b');
  });

  it('takes in an outside change as one undoable step (an agent edit can be undone)', () => {
    const store = new Store({ ...emptyDoc(), name: 'mine' });
    store.adopt({ ...emptyDoc(), name: 'agent', nextId: 9 });
    expect(store.doc.name).toBe('agent');
    expect(store.canUndo).toBe(true);
    store.undo();
    expect(store.doc.name).toBe('mine');
  });

  it('replace starts a fresh history', () => {
    const store = new Store();
    rename(store, 'a');
    store.replace({ ...emptyDoc(), name: 'other' });
    expect(store.canUndo).toBe(false);
    expect(store.changed).toBe(false);
  });

  it('previews a past version read-only, without losing the circuit or its undo history', () => {
    const store = new Store();
    rename(store, 'current');
    store.peek({ ...emptyDoc(), name: 'old version' });
    expect(store.peeking).toBe(true);
    expect(store.doc.name).toBe('old version');
    rename(store, 'ignored');
    expect(store.doc.name).toBe('old version');
    expect(store.canUndo).toBe(false);
    store.unpeek();
    expect(store.doc.name).toBe('current');
    expect(store.canUndo).toBe(true);
  });
});
