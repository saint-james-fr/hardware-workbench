// Project docs drawer (read-only): spec, BOM, locks, events, reports, datasheets PDF links,
// orders and Eda manifest, plus the project's "Needs you" queue. Files stay the source of truth.

import { el, setText } from './dom';
import { renderMarkdownHtml } from './markdown';
import { projectContentUrl, resolveProjectDocTarget } from '../shared/project-links';
import { fetchProject, fetchProjectFile, saveProjectLock } from './project-client';
import { apiUrls } from '../shared/urls';
import type { ProjectDetail, ProjectDocEntry, ProjectLock } from '../shared/project-types';

const GROUPS: { id: ProjectDocEntry['group']; label: string }[] = [
  { id: 'spec', label: 'Spec' },
  { id: 'notes', label: 'Notes' },
  { id: 'bom', label: 'BOM' },
  { id: 'locks', label: 'Locks' },
  { id: 'events', label: 'Events' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'reports', label: 'Reports' },
  { id: 'datasheets', label: 'Datasheets' },
  { id: 'orders', label: 'Orders' },
  { id: 'eda', label: 'EDA' },
  { id: 'circuits', label: 'Circuits' },
  { id: 'visualization', label: 'Renders' },
  { id: 'mechanical', label: 'Enclosure' },
];

const bytesLabel = (n: number): string => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);

export class DocsDrawer {
  private detail: ProjectDetail | null = null;
  private activeGroup: ProjectDocEntry['group'] | 'needs' = 'spec';
  private openedDoc: string | null = null;
  private notice: string | null = null;

  constructor(
    private readonly host: HTMLElement,
    private readonly onProjectChanged: (detail: ProjectDetail) => void,
    private readonly toast: (message: string) => void,
    private readonly variantId: () => string | null,
  ) {
    this.host.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (t.closest('[data-docs-close]')) {
        this.close();
        return;
      }
      const docLink = t.closest<HTMLAnchorElement>('a[data-project-doc]');
      if (!docLink) return;
      const detail = this.detail;
      const targetPath = docLink.dataset.projectDoc;
      if (!detail || !targetPath) return;
      const entry = detail.docs.find((d) => d.path === targetPath);
      if (!entry) return;
      e.preventDefault();
      this.activeGroup = entry.group;
      this.openedDoc = entry.path;
      this.render();
    });
  }

  get isOpen(): boolean {
    return !this.host.hidden;
  }

  setProject(detail: ProjectDetail | null): void {
    this.detail = detail;
    if (this.isOpen) this.render();
  }

  open(detail: ProjectDetail | null): void {
    if (!detail) {
      this.toast('Open a hardware project first (project ▸ variant in the top bar)');
      return;
    }
    this.detail = detail;
    this.host.hidden = false;
    this.render();
  }

  close(): void {
    this.host.hidden = true;
  }

  toggle(detail: ProjectDetail | null): void {
    if (this.isOpen) this.close();
    else this.open(detail);
  }

  private render(): void {
    const detail = this.detail;
    if (!detail) return;
    const title = this.host.querySelector<HTMLElement>('[data-docs-title]');
    if (title) {
      setText(title, `${detail.id} · ${this.variantId() ?? 'no variant'}`);
      void this.showRevision(title, detail.id);
    }
    const tabs = this.host.querySelector<HTMLElement>('[data-docs-tabs]');
    const list = this.host.querySelector<HTMLElement>('[data-docs-list]');
    const preview = this.host.querySelector<HTMLElement>('[data-docs-preview]');
    const needs = this.host.querySelector<HTMLElement>('[data-docs-needs]');
    if (!tabs || !list || !preview || !needs) return;

    // Needs you queue
    needs.replaceChildren();
    needs.hidden = detail.needsYou.length === 0;
    if (detail.needsYou.length) {
      needs.append(el('h4', 'drawer-h', `Needs you (${detail.needsYou.length})`));
      for (const item of detail.needsYou) {
        const row = el('button', 'drawer-need');
        row.type = 'button';
        row.append(el('strong', '', item.title), el('span', 'mut', item.detail));
        row.addEventListener('click', () => {
          if (item.target?.startsWith('locks/')) {
            this.activeGroup = 'locks';
            this.openedDoc = item.target;
          } else if (item.target) {
            const entry = detail.docs.find((d) => d.path === item.target);
            if (entry) {
              this.activeGroup = entry.group;
              this.openedDoc = entry.path;
            }
          }
          this.render();
          if (this.openedDoc) void this.showDoc(this.openedDoc);
        });
        needs.append(row);
      }
    }

    // Tabs
    tabs.replaceChildren();
    const entriesByGroup = new Map<ProjectDocEntry['group'], ProjectDocEntry[]>();
    for (const doc of detail.docs) {
      const arr = entriesByGroup.get(doc.group) ?? [];
      arr.push(doc);
      entriesByGroup.set(doc.group, arr);
    }
    const tabDefs: { id: ProjectDocEntry['group'] | 'needs'; label: string; count: number }[] = [
      ...GROUPS.filter((g) => entriesByGroup.has(g.id)).map((g) => ({
        id: g.id,
        label: g.label,
        count: entriesByGroup.get(g.id)!.length,
      })),
    ];
    if (!tabDefs.some((t) => t.id === this.activeGroup)) {
      this.activeGroup = tabDefs[0]?.id ?? 'spec';
    }
    for (const tab of tabDefs) {
      const b = el('button', `drawer-tab${tab.id === this.activeGroup ? ' on' : ''}`);
      b.type = 'button';
      setText(b, `${tab.label} ${tab.count}`);
      b.addEventListener('click', () => {
        this.activeGroup = tab.id;
        this.openedDoc = null;
        this.render();
      });
      tabs.append(b);
    }

    // List
    list.replaceChildren();
    if (this.notice) {
      list.append(el('p', 'drawer-notice', this.notice));
      this.notice = null;
    }
    // This variant's own files first.
    const own = (doc: ProjectDocEntry): number => (doc.path.includes(`/${this.variantId()}/`) ? 0 : 1);
    const docs = [...(entriesByGroup.get(this.activeGroup as ProjectDocEntry['group']) ?? [])].sort(
      (a, b) => own(a) - own(b),
    );
    if (!docs.length) list.append(el('p', 'drawer-empty', 'No files in this group yet.'));
    for (const doc of docs) {
      const b = el('button', `drawer-doc${doc.path === this.openedDoc ? ' on' : ''}`);
      b.type = 'button';
      b.append(el('span', 'p', doc.path), el('span', 'm', `${doc.kind} · ${bytesLabel(doc.bytes)}`));
      b.addEventListener('click', () => {
        this.openedDoc = doc.path;
        list.querySelectorAll('.drawer-doc').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        void this.showDoc(doc.path);
      });
      list.append(b);
    }

    preview.replaceChildren();
    if (this.activeGroup === 'locks') {
      preview.append(this.lockPanel(detail.locks));
    } else if (this.openedDoc) {
      void this.showDoc(this.openedDoc);
    } else {
      preview.append(el('p', 'drawer-empty', 'Pick a file to preview it. PDFs open in a new tab.'));
    }
  }

  /** The variant's own current BOM revision: `detail.bomRevision` is the project's latest, of any variant. */
  private async showRevision(title: HTMLElement, projectId: string): Promise<void> {
    const variant = this.variantId();
    if (!variant) return;
    const bom = (await fetch(apiUrls.workspaceBom(projectId, null, variant))
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)) as { currentRevision?: string | null } | null;
    if (!bom || this.detail?.id !== projectId || this.variantId() !== variant) return;
    setText(title, `${projectId} · ${variant} · ${bom.currentRevision ? `BOM ${bom.currentRevision}` : 'no BOM yet'}`);
  }

  private lockPanel(locks: ProjectLock[]): HTMLElement {
    const wrap = el('div', 'drawer-locks');
    if (!locks.length) {
      wrap.append(el('p', 'drawer-empty', 'No locks yet — human gate G2 is open.'));
      return wrap;
    }
    for (const lock of locks) {
      const card = el('div', 'lock-card');
      const head = el('div', 'lock-head');
      head.append(
        el('strong', '', `${lock.ref} · ${lock.mpn}${lock.package ? ` · ${lock.package}` : ''}`),
        el('span', `state ${lock.effectiveStatus}`, lock.effectiveStatus),
      );
      card.append(head);
      if (lock.staleReason) card.append(el('p', 'drawer-notice', lock.staleReason));
      const evidence = lock.evidence
        .map((ev) => {
          const page = ev.page !== undefined ? ` p.${String(ev.page)}` : '';
          const section = typeof ev.section === 'string' ? ` · ${ev.section}` : '';
          const sha = typeof ev.sha256_file === 'string' ? ` · ${ev.sha256_file}` : '';
          return `${String(ev.type ?? 'evidence')}${page}${section}${sha}`;
        })
        .join('\n');
      if (evidence) {
        const pre = el('pre', 'drawer-evidence');
        setText(pre, evidence);
        card.append(pre);
      }
      if (lock.effectiveStatus === 'locked') {
        const meta = el('p', 'mut', `Locked by ${lock.locked_by ?? '?'} at ${lock.locked_at ?? '?'}`);
        card.append(meta);
      } else if (lock.effectiveStatus === 'draft') {
        const meta = el('p', 'mut', 'Draft only — human must lock this fact (G2).');
        card.append(meta);
      }
      const actions = el('div', 'lock-actions');
      const btn = el('button', `btn${lock.effectiveStatus === 'locked' ? '' : ' primary'}`);
      btn.type = 'button';
      setText(btn, lock.effectiveStatus === 'locked' ? 'Unlock (human)' : 'Lock as human');
      btn.addEventListener('click', () => void this.toggleLock(lock));
      actions.append(btn);
      card.append(actions);
      wrap.append(card);
    }
    return wrap;
  }

  private async toggleLock(lock: ProjectLock): Promise<void> {
    const detail = this.detail;
    if (!detail) return;
    try {
      const res = await saveProjectLock(detail.id, lock.path, lock.effectiveStatus !== 'locked');
      this.toast(
        res.lock.effectiveStatus === 'locked'
          ? `Locked ${res.lock.ref} ${res.lock.mpn} as human`
          : `Unlocked ${res.lock.ref} ${res.lock.mpn}`,
      );
      const refreshed = await fetchProject(detail.id);
      this.detail = refreshed;
      this.onProjectChanged(refreshed);
      this.render();
    } catch (err: unknown) {
      this.toast(err instanceof Error ? err.message : String(err));
    }
  }

  private async showDoc(path: string): Promise<void> {
    const detail = this.detail;
    const preview = this.host.querySelector<HTMLElement>('[data-docs-preview]');
    if (!detail || !preview) return;
    const entry = detail.docs.find((d) => d.path === path);
    if (!entry) {
      preview.replaceChildren(el('p', 'drawer-empty', `Missing file: ${path}`));
      return;
    }
    if (entry.kind === 'pdf') {
      const a = el('a', 'btn primary');
      a.href = projectContentUrl(detail.id, entry.path);
      a.target = '_blank';
      a.rel = 'noopener';
      setText(a, `Open ${entry.label} PDF ↗`);
      preview.replaceChildren(a, el('p', 'mut', 'PDF opens in a new tab served from the linked project folder.'));
      return;
    }
    preview.replaceChildren(el('p', 'drawer-empty', 'Loading…'));
    try {
      const r = await fetchProjectFile(detail.id, entry.path);
      const text = await r.text();
      // Only apply if the same doc is still selected.
      if (this.openedDoc !== path) return;
      if (entry.kind === 'markdown') {
        const docsByPath = new Map(detail.docs.map((d) => [d.path, d]));
        const body = el('div', 'md');
        body.innerHTML = renderMarkdownHtml(text, {
          resolveLink: (href) => {
            const target = resolveProjectDocTarget(entry.path, href);
            if (!target) return null;
            const found = docsByPath.get(target);
            if (!found) return null;
            return { href: projectContentUrl(detail.id, found.path), docPath: found.path };
          },
          resolveImage: (href) => {
            const target = resolveProjectDocTarget(entry.path, href);
            if (!target) return null;
            if (!/^assets\/.*\.(png|jpe?g|webp|gif)$/i.test(target)) return null;
            return projectContentUrl(detail.id, target);
          },
        });
        preview.replaceChildren(body);
      } else {
        const pre = el('pre', 'drawer-code');
        setText(pre, text.length > 60_000 ? `${text.slice(0, 60_000)}\n… (truncated)` : text);
        preview.replaceChildren(pre);
      }
    } catch (err: unknown) {
      preview.replaceChildren(el('p', 'drawer-notice', err instanceof Error ? err.message : String(err)));
    }
  }
}
