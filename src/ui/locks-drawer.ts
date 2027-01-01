// The Locks drawer: every physical-fact lock of the open project, those waiting for a person first.

import { el, setText } from './dom';
import { lockCard, type LockCardDeps } from './lock-card';
import type { ProjectDetail } from '../shared/project-types';

export class LocksDrawer {
  private detail: ProjectDetail | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly toast: (message: string) => void,
    private readonly toggleLock: LockCardDeps['toggle'],
  ) {
    host.querySelector('[data-locks-close]')?.addEventListener('click', () => this.close());
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  setProject(detail: ProjectDetail | null): void {
    this.detail = detail;
    if (!detail) this.close();
    else if (this.isOpen) this.render();
  }

  open(): void {
    if (!this.detail) return this.toast('Open a hardware project first (project ▸ variant in the top bar)');
    this.host.hidden = false;
    this.render();
  }

  close(): void {
    this.host.hidden = true;
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  private render(): void {
    const detail = this.detail!;
    const done = detail.locks.filter((lock) => lock.effectiveStatus === 'locked').length;
    setText(this.host.querySelector<HTMLElement>('[data-locks-title]')!, `${detail.id} locks`);
    setText(
      this.host.querySelector<HTMLElement>('[data-locks-count]')!,
      detail.locks.length ? `${done} of ${detail.locks.length} signed` : '',
    );
    const list = this.host.querySelector<HTMLElement>('[data-locks-list]')!;
    const at = list.scrollTop;
    const order = [...detail.locks].sort(
      (a, b) => Number(a.effectiveStatus === 'locked') - Number(b.effectiveStatus === 'locked'),
    );
    list.replaceChildren(
      ...(order.length
        ? order.map((lock) => lockCard(lock, { projectId: detail.id, docs: detail.docs, toggle: this.toggleLock }))
        : [el('p', 'drawer-empty', 'No locks yet. An agent drafts them in locks/; only a person signs them.')]),
    );
    list.scrollTop = at;
  }
}
