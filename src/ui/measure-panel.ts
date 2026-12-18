// Point multimeter panel: probe any two holes/pins from the desk (Measure tool).

import type { HoleRef } from '../engine/circuit';
import { measureBetween, VIRTUAL_METER_MODES, VIRTUAL_MODE_NAMES, type VirtualMeterMode } from '../engine/virtual-meter';
import type { SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import { el, setText } from './dom';

export class MeasurePanel {
  private mode: VirtualMeterMode = 'cont';
  private a: HoleRef | null = null;
  private b: HoleRef | null = null;
  private open = false;
  private readonly val: HTMLElement;
  private readonly note: HTMLElement;
  private readonly modes: HTMLElement;
  private readonly aLabel: HTMLElement;
  private readonly bLabel: HTMLElement;

  constructor(
    private readonly host: HTMLElement,
    private readonly deps: { store: Store; sync: SceneSync; sim: Simulation },
    private readonly onClose: () => void,
  ) {
    this.val = host.querySelector('[data-measure-val]')!;
    this.note = host.querySelector('[data-measure-note]')!;
    this.modes = host.querySelector('[data-measure-modes]')!;
    this.aLabel = host.querySelector('[data-measure-a]')!;
    this.bLabel = host.querySelector('[data-measure-b]')!;
    host.querySelector('[data-measure-close]')?.addEventListener('click', () => {
      this.close();
      this.onClose();
    });
    host.querySelector('[data-measure-clear]')?.addEventListener('click', () => {
      this.a = null;
      this.b = null;
      this.refresh();
    });
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(): void {
    this.open = true;
    this.host.hidden = false;
    this.refresh();
  }

  close(): void {
    this.open = false;
    this.host.hidden = true;
  }

  clear(): void {
    this.a = null;
    this.b = null;
    this.refresh();
  }

  /** A clicked hole becomes probe A (when empty or both set) or probe B. */
  point(ref: HoleRef): void {
    if (!this.a || this.b) {
      this.a = { ...ref };
      this.b = null;
    } else if (this.a.board === ref.board && this.a.hole === ref.hole) {
      this.a = null;
    } else {
      this.b = { ...ref };
    }
    this.show();
  }

  refresh(): void {
    if (!this.open) return;
    this.modes.replaceChildren();
    for (const m of VIRTUAL_METER_MODES) {
      const b = el('button', `measure-mode${m === this.mode ? ' on' : ''}`);
      b.type = 'button';
      setText(b, VIRTUAL_MODE_NAMES[m]);
      b.addEventListener('click', () => {
        this.mode = m;
        this.refresh();
      });
      this.modes.append(b);
    }
    const label = (r: HoleRef | null): string =>
      r ? `${r.board === 'b1' ? '' : `${r.board}:`}${r.hole}` : 'Click a hole';
    setText(this.aLabel, label(this.a));
    setText(this.bLabel, label(this.b));
    if (!this.a || !this.b) {
      setText(this.val, '—');
      setText(this.note, 'Pick two holes on the desk (or pin rows) with the Measure tool.');
      return;
    }
    const reading = measureBetween(this.deps.store.doc, this.deps.sync.connectivity, this.a, this.b, this.mode, {
      result: this.deps.sim.result,
    });
    const flags = reading.display.flags;
    const suffix = flags?.beep ? ' · BEEP' : flags?.cont ? ' · no beep' : '';
    setText(this.val, `${reading.display.text} ${reading.display.unit}${suffix}`);
    setText(this.note, reading.note ?? '');
  }
}
