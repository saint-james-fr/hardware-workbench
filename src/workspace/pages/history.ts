// History: single-column compact timeline with stage tokens, neutral actor chips and full
// timestamps; Copy resume prompt top-right; accessible tabs including Observability files.
// No right rail.

import type { ArtifactEntry, HistoryEvent, WorkspaceOverview } from '../../shared/workspace-types';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import {
  actorChip,
  buildResumePrompt,
  copyWithToast,
  createTabs,
  el,
  errorBlock,
  formatBytes,
  formatTimestamp,
  loadingBlock,
  opensInNewTab,
  pageHead,
  stageToken,
  type TabDef,
} from '../ui';

let alive = false;
let mountSeq = 0;

const PAGE_LEAD =
  'Compact timeline across every stage: stage token + actor + full date and time. Copy the resume prompt above; observability files live in their own tab.';

export type HistoryTabId = 'all' | 'decisions' | 'tools' | 'bench' | 'files';

export const HISTORY_TABS: ReadonlyArray<{ id: HistoryTabId; label: string }> = [
  { id: 'all', label: 'All events' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'tools', label: 'Tools & locks' },
  { id: 'bench', label: 'Bench & session' },
  { id: 'files', label: 'Observability files' },
];

const OBS_GROUPS = new Set(['events', 'decisions', 'locks', 'reports']);
const OBS_PREFIXES = ['events/', 'decisions/', 'locks/', 'reports/'];

/** Pure filter: observability/docs files (events/decisions/locks/reports + doc-locks.json). */
export function isObservabilityArtifact(
  artifact: Pick<ArtifactEntry, 'path' | 'group' | 'kind'>,
): boolean {
  const group = (artifact.group ?? '').toLowerCase();
  const path = (artifact.path ?? '').replace(/^\.\//, '');
  if (OBS_GROUPS.has(group)) return true;
  if (path === 'doc-locks.json') return true;
  return OBS_PREFIXES.some((prefix) => path.startsWith(prefix));
}

export function filterObservabilityArtifacts(artifacts: ArtifactEntry[]): ArtifactEntry[] {
  return artifacts
    .filter((artifact) => isObservabilityArtifact(artifact))
    .slice()
    .sort((a, b) => {
      const at = a.updatedAt ? Date.parse(a.updatedAt) : Number.NaN;
      const bt = b.updatedAt ? Date.parse(b.updatedAt) : Number.NaN;
      const aValid = Number.isFinite(at);
      const bValid = Number.isFinite(bt);
      if (aValid && bValid && at !== bt) return bt - at;
      if (aValid && !bValid) return -1;
      if (!aValid && bValid) return 1;
      return a.path.localeCompare(b.path);
    });
}

function eventHaystack(event: HistoryEvent): string {
  return `${event.kind ?? ''} ${event.title ?? ''} ${event.detail ?? ''} ${event.source ?? ''}`.toLowerCase();
}

/** Pure filter for a history tab (events are returned newest-first). */
export function historyEventsForTab(events: HistoryEvent[], tab: HistoryTabId): HistoryEvent[] {
  const sorted = events
    .slice()
    .sort((a, b) => String(b.ts ?? '').localeCompare(String(a.ts ?? '')));
  if (tab === 'all' || tab === 'files') return tab === 'all' ? sorted : [];
  return sorted.filter((event) => {
    const text = eventHaystack(event);
    if (tab === 'decisions') {
      return (
        event.source === 'decisions' ||
        /decision|comment|selected/.test(text) ||
        (event.kind ?? '').startsWith('decision')
      );
    }
    if (tab === 'tools') {
      return (
        event.source === 'locks' ||
        event.source === 'docs' ||
        event.actor === 'tool' ||
        /\btool\b|\block\b|\bdoc\b|freeze|emit|audit|parity|revision|drc|lvs/.test(text)
      );
    }
    if (tab === 'bench') {
      if (event.source === 'bench') return true;
      if (event.source === 'events' || event.source === 'docs') {
        const title = event.title ?? '';
        return !/\btool\b/i.test(title) && !/\block\b/i.test(title);
      }
      return /\bbench\b|\bsession\b|\bstep\b|kickoff/.test(text);
    }
    return false;
  });
}

function head(ctx: WorkspacePageContext, overview: WorkspaceOverview | null): HTMLElement {
  const projectId = overview?.projectId ?? ctx.projectId ?? 'project';
  const name = overview?.project.name ?? ctx.project?.name ?? projectId;
  const dir = overview?.project.dir ?? ctx.project?.dir ?? '';
  const prompt = buildResumePrompt({
    projectId,
    name,
    dir,
    variantId: ctx.variantId,
    docs: overview?.project.docs ?? ctx.project?.docs,
    needsYou: overview?.needsYou ?? overview?.project.needsYou ?? ctx.project?.needsYou,
  });
  const copyBtn = el(
    'button',
    { type: 'button', class: 'btn primary', 'data-testid': 'copy-resume-prompt' },
    'Copy resume prompt',
  );
  copyBtn.addEventListener('click', () => {
    void copyWithToast(ctx, prompt, 'Resume prompt copied');
  });
  return pageHead({
    eyebrow: 'CROSS-CUTTING · HISTORY',
    title: 'History',
    lead: PAGE_LEAD,
    actions: [copyBtn],
  });
}

function emptyTimeline(message: string): HTMLElement {
  const timeline = el('div', { class: 'timeline history-list' });
  timeline.appendChild(el('div', { class: 'ev-empty mut small' }, message));
  return timeline;
}

function eventTimeline(events: HistoryEvent[]): HTMLElement {
  if (!events.length) return emptyTimeline('No events in this tab yet.');
  const timeline = el('div', { class: 'timeline history-list' });
  for (const event of events) {
    const row = el('div', { class: 'ev-row' });
    const time = el('div', { class: 'ev-time mono', title: event.ts ? `UTC · ${event.ts}` : undefined }, formatTimestamp(event.ts));
    const main = el('div', { class: 'ev-main' });
    main.append(
      el('div', { class: 'ev-title' }, event.title || 'Event'),
      el('div', { class: 'ev-detail' }, event.detail || ''),
    );
    const tag = el('div', { class: 'ev-tag' });
    tag.appendChild(actorChip(event.actor));
    if (event.kind) tag.appendChild(el('span', { class: 'status-chip sm' }, event.kind));
    row.append(time, stageToken(event.stage, { compact: true }), main, tag);
    timeline.appendChild(row);
  }
  return timeline;
}

function filesTimeline(artifacts: ArtifactEntry[], ctx: WorkspacePageContext): HTMLElement {
  if (!artifacts.length) return emptyTimeline('No observability files indexed yet.');
  const timeline = el('div', { class: 'timeline history-list' });
  for (const artifact of artifacts) {
    const row = el('div', { class: 'ev-row' });
    row.appendChild(
      el(
        'div',
        { class: 'ev-time mono', title: artifact.updatedAt ? `UTC · ${artifact.updatedAt}` : undefined },
        formatTimestamp(artifact.updatedAt),
      ),
    );
    row.appendChild(stageToken(artifact.stage, { compact: true }));
    const main = el('div', { class: 'ev-main' });
    main.appendChild(el('div', { class: 'ev-title mono' }, artifact.path));
    const metaParts = [];
    if (artifact.label && artifact.label !== artifact.path) metaParts.push(artifact.label);
    metaParts.push(artifact.group || artifact.kind || 'file');
    metaParts.push(formatBytes(artifact.bytes));
    main.appendChild(el('div', { class: 'ev-detail' }, metaParts.join(' · ')));
    row.appendChild(main);
    const tag = el('div', { class: 'ev-tag' });
    const newTab = opensInNewTab(artifact);
    const href = artifact.url || ctx.api.contentUrl(ctx.projectId ?? '', artifact.path);
    tag.appendChild(
      el(
        'a',
        {
          class: 'btn sm',
          href,
          ...(newTab ? { target: '_blank', rel: 'noopener' } : {}),
          'aria-label': `Open ${artifact.path}${newTab ? ' (opens in a new tab)' : ''}`,
        },
        'Open ↗',
      ),
    );
    row.appendChild(tag);
    timeline.appendChild(row);
  }
  return timeline;
}

function renderHistory(
  root: HTMLElement,
  ctx: WorkspacePageContext,
  overview: WorkspaceOverview,
): void {
  const events = overview.history ?? [];
  const observability = filterObservabilityArtifacts(overview.artifacts ?? []);
  const counts: Record<HistoryTabId, number> = {
    all: historyEventsForTab(events, 'all').length,
    decisions: historyEventsForTab(events, 'decisions').length,
    tools: historyEventsForTab(events, 'tools').length,
    bench: historyEventsForTab(events, 'bench').length,
    files: observability.length,
  };
  const tabs: TabDef[] = HISTORY_TABS.map((tab) => ({
    id: tab.id,
    label: tab.label,
    count: counts[tab.id],
    content: () => {
      if (tab.id === 'files') {
        const body = filesTimeline(observability, ctx);
        body.classList.add('tab-inner');
        return body;
      }
      const body = eventTimeline(historyEventsForTab(events, tab.id));
      body.classList.add('tab-inner');
      return body;
    },
  }));
  const controller = createTabs(tabs, {
    label: 'History views',
    idPrefix: 'history-tabs',
  });
  const card = el('section', { class: 'card' });
  card.appendChild(controller.element);
  const foot = el('div', { class: 'card-b tight' });
  foot.appendChild(
    el(
      'p',
      { class: 'meta-line', style: { padding: '4px 8px' } },
      'Compact rows: full date (YYYY-MM-DD HH:mm:ss UTC) on the left, stage token, one-line message, neutral actor label. Observability files reuse the same row layout.',
    ),
  );
  card.appendChild(foot);
  root.replaceChildren(head(ctx, overview), card);
}

async function load(root: HTMLElement, ctx: WorkspacePageContext): Promise<void> {
  const projectId = ctx.projectId;
  if (!projectId) {
    root.replaceChildren(
      pageHead({ eyebrow: 'CROSS-CUTTING · HISTORY', title: 'History', lead: PAGE_LEAD }),
      errorBlock('No project selected. Choose a project from Projects.', {
        title: 'No project',
        links: [el('a', { class: 'btn sm', href: ctx.hrefFor('projects') }, 'Projects')],
      }),
    );
    return;
  }
  const token = ++mountSeq;
  alive = true;
  root.replaceChildren(head(ctx, null), loadingBlock('Loading history…'));
  try {
    const overview = await ctx.api.overview(projectId);
    if (!alive || token !== mountSeq) return;
    renderHistory(root, ctx, overview);
  } catch (error) {
    if (!alive || token !== mountSeq) return;
    const message = error instanceof Error ? error.message : String(error);
    root.replaceChildren(
      head(ctx, null),
      errorBlock(`Could not load history: ${message}`, {
        title: 'History unavailable',
        retry: () => void load(root, ctx),
      }),
    );
  }
}

export const page: WorkspacePageModule = {
  mount(root, ctx) {
    return load(root, ctx);
  },
  unmount() {
    alive = false;
    mountSeq += 1;
  },
};
