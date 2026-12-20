// What the human sees of project autosave: a small pill (saved / saving / offline / differences
// with the netlist), a popover listing those differences with "Update netlist from desk", a banner
// while a past version is shown, and the version history drawer (Google Docs style: every change,
// whoever made it, grouped by day; preview, restore, name).
// Lives outside the desk chrome so it also shows in the workspace's embedded Bredbord and Bench.

import './desk-sync.css';
import type { DeskSync, DeskSyncStatus } from '../app/desk-sync';
import type { DeskDrift } from '../engine/compile/emit/yaml-layout';
import { driftCount } from '../engine/compile/emit/yaml-layout';
import type { DeskAuthor, DeskVersion } from '../shared/desk-types';

const AUTHOR: Record<DeskAuthor, string> = {
  human: 'You',
  agent: 'Agent',
  external: 'Edited outside the desk',
  restore: 'Restored',
};

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const time = (iso: string): string =>
  new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const day = (iso: string): string =>
  new Date(iso).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

export class DeskSyncUI {
  private readonly root = h('div', 'dsync');
  private readonly pill = h('div', 'dsync-pill');
  private readonly dot = h('span', 'dsync-dot');
  private readonly label = h('span', 'dsync-label', 'Saved');
  private readonly driftBtn = h('button', 'dsync-drift');
  private readonly historyBtn = h('button', 'dsync-btn', 'History');
  private readonly pop = h('div', 'dsync-pop');
  private readonly banner = h('div', 'dsync-banner');
  private readonly drawer = h('aside', 'dsync-drawer');
  private readonly list = h('div', 'dsync-list');
  private sync: DeskSync | null = null;
  private drift: DeskDrift | null = null;
  private savedAt = 0;
  private tick = 0;

  constructor(private readonly toast: (message: string, ms?: number) => void) {
    this.driftBtn.type = 'button';
    this.historyBtn.type = 'button';
    this.driftBtn.hidden = true;
    this.pill.append(this.dot, this.label, this.driftBtn, this.historyBtn);
    this.pop.hidden = true;
    this.banner.hidden = true;
    this.drawer.hidden = true;
    const head = h('div', 'dsync-drawer-head');
    const title = h('h2', '', 'Version history');
    const close = h('button', 'dsync-btn', 'Close');
    close.type = 'button';
    close.addEventListener('click', () => this.closeHistory());
    head.append(title, close);
    const lead = h(
      'p',
      'dsync-lead',
      'Every change to this variant, whoever made it: your desk edits, agents, edits to the YAML file, restores. Click one to look at it; restoring never deletes anything.',
    );
    this.drawer.append(head, lead, this.list);
    this.root.append(this.pill, this.pop, this.banner, this.drawer);
    this.root.hidden = true;
    document.body.append(this.root);
    this.driftBtn.addEventListener('click', () => this.togglePop());
    this.historyBtn.addEventListener('click', () =>
      this.drawer.hidden ? void this.openHistory() : this.closeHistory(),
    );
    this.tick = window.setInterval(() => this.renderSavedAgo(), 15_000);
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!this.pop.hidden) this.pop.hidden = true;
      else if (this.sync?.previewed) this.sync.endPreview();
      else if (!this.drawer.hidden) this.closeHistory();
    });
  }

  /** Shows the pill for a project desk (or hides everything for a scratch desk). */
  attach(sync: DeskSync | null): void {
    this.sync = sync;
    this.root.hidden = sync === null;
    this.pop.hidden = true;
    this.banner.hidden = true;
    if (!sync) this.closeHistory();
  }

  dispose(): void {
    window.clearInterval(this.tick);
    this.root.remove();
  }

  status(status: DeskSyncStatus): void {
    this.pill.dataset.state = status.kind;
    this.banner.hidden = status.kind !== 'preview';
    switch (status.kind) {
      case 'saved':
        this.savedAt = status.at;
        this.renderSavedAgo();
        break;
      case 'pending':
        this.label.textContent = 'Unsaved changes';
        break;
      case 'saving':
        this.label.textContent = 'Saving…';
        break;
      case 'conflict':
      case 'offline':
      case 'error':
        this.label.textContent =
          status.kind === 'offline' ? 'Offline' : status.kind === 'conflict' ? 'Conflict' : 'Not saved';
        this.pill.title = status.message;
        this.toast(status.message, 8000);
        break;
      case 'preview':
        this.label.textContent = `Viewing ${time(status.version.ts)}`;
        this.renderBanner(status.version);
        break;
    }
  }

  private renderSavedAgo(): void {
    if (this.pill.dataset.state !== 'saved' || !this.savedAt) return;
    const s = Math.round((Date.now() - this.savedAt) / 1000);
    const ago = s < 20 ? 'just now' : s < 90 ? `${Math.round(s / 10) * 10}s ago` : `${Math.round(s / 60)} min ago`;
    this.label.textContent = `Saved to project · ${ago}`;
    this.pill.title = 'Every change is saved to the variant YAML (layout) and its desk sidecar, and kept as a version';
  }

  setDrift(drift: DeskDrift | null): void {
    this.drift = drift;
    const n = drift ? driftCount(drift) : 0;
    this.driftBtn.hidden = n === 0;
    this.driftBtn.textContent = n === 1 ? '1 difference with netlist' : `${n} differences with netlist`;
    if (!this.pop.hidden) this.renderPop();
  }

  external(version: DeskVersion | null, notes: readonly string[]): void {
    const who = version ? AUTHOR[version.author] : 'Someone';
    const what = version?.message ?? version?.summary ?? 'the circuit changed';
    const extra = notes.length ? ` (${notes.slice(0, 2).join('; ')}${notes.length > 2 ? '…' : ''})` : '';
    this.toast(`${who} changed this circuit: ${what}${extra}. Ctrl+Z undoes it`, 9000);
  }

  versionsChanged(): void {
    if (!this.drawer.hidden) void this.renderHistory();
  }

  private togglePop(): void {
    this.pop.hidden = !this.pop.hidden;
    if (!this.pop.hidden) this.renderPop();
  }

  private renderPop(): void {
    const d = this.drift;
    this.pop.replaceChildren();
    if (!d) return;
    this.pop.append(
      h('h3', '', 'The desk and the netlist disagree'),
      h(
        'p',
        'dsync-lead',
        'Your wiring is saved either way. The netlist (what agents, schematic and PCB read) only changes when you say so.',
      ),
    );
    const ul = h('ul', 'dsync-items');
    const item = (text: string): void => void ul.append(h('li', '', text));
    for (const f of d.lvs) item(`${f.ref ? `${f.ref}: ` : ''}${f.message}`);
    for (const v of d.values) item(`${v.ref}: ${v.desk} on the desk, ${v.yaml} in the netlist`);
    for (const r of d.removedParts) item(`${r} removed on the desk`);
    for (const p of d.deskOnlyParts) item(`${p} is only on the desk (the netlist can't name its type yet)`);
    for (const u of d.unexpressed) item(`Desk only: ${u}`);
    this.pop.append(ul);
    const row = h('div', 'dsync-row');
    const apply = h('button', 'dsync-btn primary', 'Update netlist from desk');
    apply.type = 'button';
    apply.disabled = d.lvs.length + d.values.length + d.removedParts.length === 0;
    apply.addEventListener('click', () => {
      const sync = this.sync;
      if (!sync) return;
      apply.disabled = true;
      void sync
        .updateNetlistFromDesk()
        .then(() => {
          this.pop.hidden = true;
          this.toast('Netlist updated from the desk (a new version; undo it from History)');
        })
        .catch((error: unknown) => this.toast(error instanceof Error ? error.message : String(error), 8000))
        .finally(() => (apply.disabled = false));
    });
    const close = h('button', 'dsync-btn', 'Keep as is');
    close.type = 'button';
    close.addEventListener('click', () => (this.pop.hidden = true));
    row.append(apply, close);
    this.pop.append(row);
  }

  private renderBanner(version: DeskVersion): void {
    this.banner.replaceChildren();
    const text = h('span', 'dsync-banner-text');
    text.textContent = `${day(version.ts)}, ${time(version.ts)} · ${AUTHOR[version.author]} · ${version.label ?? version.message ?? version.summary}`;
    const restore = h('button', 'dsync-btn primary', 'Restore this version');
    restore.type = 'button';
    restore.addEventListener('click', () => {
      void this.sync
        ?.restore(version)
        .then(() => this.toast('Version restored. Ctrl+Z, or History, takes you back'))
        .catch((error: unknown) => this.toast(error instanceof Error ? error.message : String(error), 8000));
    });
    const back = h('button', 'dsync-btn', 'Back to current');
    back.type = 'button';
    back.addEventListener('click', () => this.sync?.endPreview());
    this.banner.append(text, restore, back);
  }

  private async openHistory(): Promise<void> {
    this.drawer.hidden = false;
    this.historyBtn.classList.add('on');
    await this.renderHistory();
  }

  private closeHistory(): void {
    this.drawer.hidden = true;
    this.historyBtn.classList.remove('on');
    this.sync?.endPreview();
  }

  private async renderHistory(): Promise<void> {
    const sync = this.sync;
    if (!sync) return;
    let versions: DeskVersion[];
    try {
      versions = (await sync.listVersions()).versions;
    } catch (error) {
      this.list.replaceChildren(h('p', 'dsync-lead', error instanceof Error ? error.message : String(error)));
      return;
    }
    this.list.replaceChildren();
    if (!versions.length) {
      this.list.append(h('p', 'dsync-lead', 'No versions yet: the first edit on the desk makes one.'));
      return;
    }
    let lastDay = '';
    versions.forEach((v, i) => {
      const d = day(v.ts);
      if (d !== lastDay) {
        this.list.append(h('h3', 'dsync-day', d));
        lastDay = d;
      }
      const row = h('div', 'dsync-version');
      row.tabIndex = 0;
      if (sync.previewed?.id === v.id) row.classList.add('on');
      const top = h('div', 'dsync-version-top');
      top.append(h('span', 'dsync-time', time(v.ts)), h('span', `dsync-author a-${v.author}`, AUTHOR[v.author]));
      if (i === 0) top.append(h('span', 'dsync-current', 'Current'));
      row.append(top);
      if (v.label) row.append(h('div', 'dsync-name', v.label));
      row.append(h('div', 'dsync-summary', v.message ?? v.summary));
      const actions = h('div', 'dsync-actions');
      const name = h('button', 'dsync-link', v.label ? 'Rename' : 'Name this version');
      name.type = 'button';
      name.addEventListener('click', (e) => {
        e.stopPropagation();
        const label = window.prompt('Name this version (empty to remove the name)', v.label ?? '');
        if (label === null) return;
        void sync.label(v, label).catch((error: unknown) => this.toast(String(error)));
      });
      actions.append(name);
      if (i > 0) {
        const restore = h('button', 'dsync-link', 'Restore');
        restore.type = 'button';
        restore.addEventListener('click', (e) => {
          e.stopPropagation();
          void sync
            .restore(v)
            .then(() => this.toast('Version restored. Ctrl+Z, or History, takes you back'))
            .catch((error: unknown) => this.toast(error instanceof Error ? error.message : String(error), 8000));
        });
        actions.append(restore);
      }
      row.append(actions);
      const open = (): void => {
        if (i === 0) {
          sync.endPreview();
          void this.renderHistory();
          return;
        }
        void sync
          .preview(v)
          .then(() => this.renderHistory())
          .catch((error: unknown) => this.toast(error instanceof Error ? error.message : String(error), 8000));
      };
      row.addEventListener('click', open);
      row.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') open();
      });
      this.list.append(row);
    });
  }
}
