// In-app PCB preview viewer: lists versioned board preview PDFs (top/bottom) and
// preview images, detecting PDF page counts through the workspace API.

import type { ArtifactEntry, WorkspaceOverview } from '../shared/workspace-types';
import type { WorkspacePageContext } from './types';
import { el, formatTimestamp } from './ui';
import { pdfPageUrl } from './schematic-pdf';
import { selectPcbPreviews } from './pcb-model';

const shortLabel = (path: string): string => path.split('/').pop() ?? path;

export const buildPcbPreviewCard = (
  ctx: WorkspacePageContext,
  projectId: string,
  overview: WorkspaceOverview,
  variantId: string | null,
): HTMLElement | null => {
  const revision = overview.pcb?.revision ?? overview.pcbReadiness?.revision ?? null;
  const entries = selectPcbPreviews(overview.artifacts ?? [], variantId, revision);
  if (entries.length === 0) return null;

  let index = 0;
  let page = 1;
  let pages = 1;
  let requestSeq = 0;

  const title = el('h2', {}, 'Board preview');
  const select = el('select', {
    class: 'ws-pdf-select',
    'aria-label': 'Board preview',
    'data-testid': 'pcb-preview-select',
  }) as HTMLSelectElement;
  for (const entry of entries) {
    select.appendChild(el('option', { value: entry.path }, `${shortLabel(entry.path)} — ${entry.path}`));
  }
  const openLink = el(
    'a',
    { class: 'btn sm', target: '_blank', rel: 'noopener', 'data-testid': 'pcb-preview-open' },
    'Open ↗',
  ) as HTMLAnchorElement;
  const downloadLink = el(
    'a',
    { class: 'btn sm', 'data-testid': 'pcb-preview-download' },
    'Download',
  ) as HTMLAnchorElement;
  const prevBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn sm',
      'data-testid': 'pcb-preview-prev',
      'aria-label': 'Previous PDF page',
      title: 'Previous page',
    },
    '←',
  ) as HTMLButtonElement;
  const nextBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn sm',
      'data-testid': 'pcb-preview-next',
      'aria-label': 'Next PDF page',
      title: 'Next page',
    },
    '→',
  ) as HTMLButtonElement;
  const pageLabel = el('span', { class: 'mut small mono', 'data-testid': 'pcb-preview-page' }, 'Page 1 / 1');
  const frame = el('iframe', {
    class: 'ws-pdf-frame',
    title: 'Board preview PDF',
    'data-testid': 'pcb-preview-frame',
  }) as HTMLIFrameElement;
  const image = el('img', {
    class: 'ws-preview-img',
    alt: 'Board preview',
    'data-testid': 'pcb-preview-image',
  }) as HTMLImageElement;
  const meta = el('p', { class: 'meta-line', 'data-testid': 'pcb-preview-meta' });

  const entry = (): ArtifactEntry => entries[index]!;
  const baseUrl = (): string => {
    const current = entry();
    return current.url || ctx.api.contentUrl(projectId, current.path);
  };
  const isPdf = (current: ArtifactEntry): boolean => /\.pdf($|[?#])/i.test(current.path);

  const render = (): void => {
    const current = entry();
    const url = baseUrl();
    const pdf = isPdf(current);
    openLink.setAttribute('href', url);
    downloadLink.setAttribute('href', url);
    downloadLink.setAttribute('download', shortLabel(current.path));
    frame.hidden = !pdf;
    image.hidden = pdf;
    if (pdf) {
      frame.src = pdfPageUrl(url, page);
      const multi = pages > 1;
      prevBtn.hidden = !multi;
      nextBtn.hidden = !multi;
      pageLabel.hidden = !multi;
      prevBtn.disabled = !multi || page <= 1;
      nextBtn.disabled = !multi || page >= pages;
      pageLabel.textContent = `Page ${page} / ${pages}`;
    } else {
      image.src = url;
      image.alt = `Board preview ${current.path}`;
      prevBtn.hidden = true;
      nextBtn.hidden = true;
      pageLabel.hidden = true;
    }
    meta.textContent = `${current.path}${current.updatedAt ? ` · updated ${formatTimestamp(current.updatedAt)}` : ''}${
      pdf ? ` · ${pages} page${pages === 1 ? '' : 's'}` : ''
    }`;
  };

  const load = async (nextIndex: number): Promise<void> => {
    index = Math.max(0, Math.min(entries.length - 1, nextIndex));
    page = 1;
    const seq = ++requestSeq;
    const current = entry();
    meta.textContent = `Loading ${current.path}…`;
    let detected = 1;
    if (isPdf(current)) {
      try {
        const info = await ctx.api.pdfInfo(projectId, current.path);
        detected = Math.max(1, info.pages || 1);
      } catch {
        detected = 1;
      }
    }
    if (seq !== requestSeq) return;
    pages = detected;
    render();
  };

  select.addEventListener('change', () => {
    const found = entries.findIndex((item) => item.path === select.value);
    void load(found >= 0 ? found : 0);
  });
  prevBtn.addEventListener('click', () => {
    if (page <= 1) return;
    page -= 1;
    render();
  });
  nextBtn.addEventListener('click', () => {
    if (page >= pages) return;
    page += 1;
    render();
  });

  const actions = el('div', { class: 'row wrap ws-pdf-actions' }, prevBtn, nextBtn, pageLabel, openLink, downloadLink);
  const head = el('div', { class: 'ws-pdf-head' }, title, el('div', { class: 'ws-pdf-picker' }, select));
  const card = el(
    'section',
    { class: 'card pad stack-sm ws-pdf-card', 'data-testid': 'pcb-preview' },
    head,
    actions,
    el('div', { class: 'ws-pdf-stage' }, frame, image),
    meta,
  );
  void load(0);
  return card;
};
