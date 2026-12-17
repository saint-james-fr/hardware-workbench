// Quiet save indicator after the circuit name: fades after local storage updates.

import { currentId, getCircuit, onCircuitsChange } from '../app/circuits';
import { icon } from './px';

type Shown = 'none' | 'saved';

export class SaveNote {
  private shown: Shown = 'none';
  private fadeTimer = 0;

  constructor(
    private readonly el: HTMLElement,
    /** Whether the desk has anything on it. */
    private readonly hasSomething: () => boolean,
  ) {
    onCircuitsChange(() => this.paint());
  }

  kept(): void {
    this.paint(true);
  }

  private paint(justKept = false): void {
    const c = getCircuit(currentId() ?? '');
    if (!c || !this.hasSomething()) {
      this.show('none');
      return;
    }
    if (justKept || c.dirty === false) this.show('saved');
  }

  private show(next: Shown): void {
    if (next === this.shown) return;
    this.shown = next;
    window.clearTimeout(this.fadeTimer);
    const el = this.el;
    el.classList.remove('gone');
    el.hidden = next === 'none';
    el.replaceChildren();
    if (next === 'saved') {
      el.append(icon('check', true), 'Saved');
      el.dataset.tip = 'Saved in this browser';
      this.fadeTimer = window.setTimeout(() => {
        el.classList.add('gone');
        this.shown = 'none';
      }, 2000);
    } else {
      el.dataset.tip = '';
    }
  }
}