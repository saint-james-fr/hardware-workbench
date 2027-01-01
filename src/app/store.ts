// Holds the document and keeps undo/redo history. Nothing is kept in the browser: a project desk is
// autosaved to the project's files by DeskSync (src/app/desk-sync.ts); anything else is a scratch
// desk that lives until it's saved to a file.

import { emptyDoc, type CircuitDoc } from '../engine/circuit';

const HISTORY_LIMIT = 200;

export class Store {
  doc: CircuitDoc;
  private past: CircuitDoc[] = [];
  private future: CircuitDoc[] = [];
  private readonly listeners = new Set<() => void>();
  /**
   * How many undo steps back the circuit matched what was opened or last saved to a file; -1 when
   * that state can't be got back to.
   */
  private cleanAt = 0;
  /** The document under a version being previewed (see {@link peek}); null when not previewing. */
  private peeked: CircuitDoc | null = null;

  constructor(initial?: CircuitDoc) {
    this.doc = initial ?? emptyDoc();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Applies a change. Edits are undoable; flipping switches and power (`history: false`) isn't,
   * and undo leaves switch positions as they are, the way a real bench works. While a version is
   * previewed, edits are ignored: the preview is read-only.
   */
  update(mutate: (doc: CircuitDoc) => void, options: { history?: boolean } = {}): void {
    if (options.history === false) {
      mutate(this.doc);
      this.emit();
      return;
    }
    if (this.peeked) return;
    const before = structuredClone(this.doc);
    mutate(this.doc);
    // Undone back past the clean point, then edited: that state is gone with the redo history.
    if (this.past.length < this.cleanAt) this.cleanAt = -1;
    this.past.push(before);
    if (this.past.length > HISTORY_LIMIT) {
      this.past.shift();
      this.cleanAt--;
    }
    this.future = [];
    this.emit();
  }

  /**
   * Swaps in a whole new document as a fresh start (opening another circuit): the undo history
   * starts over.
   */
  replace(doc: CircuitDoc): void {
    this.peeked = null;
    this.doc = structuredClone(doc);
    this.past = [];
    this.future = [];
    this.cleanAt = 0;
    this.emit();
  }

  /**
   * Takes in a whole new version of the same circuit as one undoable step: what an agent (or another
   * desk) changed in the project files arrives this way, so Ctrl+Z takes it back. Without `history`
   * it's what the circuit holds that changed (programs, knobs), which undo leaves alone anyway.
   */
  adopt(doc: CircuitDoc, options: { history?: boolean } = {}): void {
    if (this.peeked) this.unpeek();
    this.update((d) => {
      // Nothing of the old one stays behind, not even fields the new one leaves out (probes, a name).
      for (const key of Object.keys(d)) delete (d as unknown as Record<string, unknown>)[key];
      Object.assign(d, structuredClone(doc));
    }, options);
  }

  /** Shows another document (a past version) without touching the circuit or its undo history. */
  peek(doc: CircuitDoc): void {
    if (!this.peeked) this.peeked = this.doc;
    this.doc = structuredClone(doc);
    this.emit();
  }

  /** Back from a preview to the circuit as it was. */
  unpeek(): void {
    if (!this.peeked) return;
    this.doc = this.peeked;
    this.peeked = null;
    this.emit();
  }

  get peeking(): boolean {
    return this.peeked !== null;
  }

  /** Whether there are edits since the circuit was opened or last saved to a file. */
  get changed(): boolean {
    return this.past.length !== this.cleanAt;
  }

  /** The circuit as it is now has been saved (to a file, or to the project). */
  markSaved(): void {
    this.cleanAt = this.past.length;
  }

  undo(): boolean {
    if (this.peeked) return false;
    const prev = this.past.pop();
    if (!prev) return false;
    this.future.push(this.doc);
    this.doc = keepSwitches(this.doc, prev);
    this.emit();
    return true;
  }

  redo(): boolean {
    if (this.peeked) return false;
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(this.doc);
    this.doc = keepSwitches(this.doc, next);
    this.emit();
    return true;
  }

  get canUndo(): boolean {
    return !this.peeked && this.past.length > 0;
  }

  get canRedo(): boolean {
    return !this.peeked && this.future.length > 0;
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}

/**
 * Carries switch, knob and power positions, and what EEPROMs hold, over from the current document
 * into one from the history: undo takes back edits, not things the circuit or its user did with it.
 */
function keepSwitches(current: CircuitDoc, target: CircuitDoc): CircuitDoc {
  const parts = new Map(current.parts.map((p) => [p.id, p]));
  for (const p of target.parts) {
    const now = parts.get(p.id);
    if (!now) continue;
    p.state = now.state;
    if (now.data === undefined) delete p.data;
    else p.data = now.data;
  }
  return target;
}
