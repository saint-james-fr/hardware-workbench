// In-app preview card for versioned PDFs and images (board previews, schematic PDFs): picks a
// file, reads the PDF page count through the workspace API and embeds the browser's own viewer.

import type { ArtifactEntry } from '../shared/workspace-types';
import type { WorkspacePageContext } from './types';
import { el, formatTimestamp } from './ui';

export const pdfPageUrl = (baseUrl: string, page: number): string => {
  const clean = baseUrl.split('#')[0]!;
  return `${clean}#page=${Math.max(1, page)}&view=FitH&toolbar=1&navpanes=0`;
};

const shortLabel = (path: string): string => path.split('/').pop() ?? path;

export const buildPreviewCard = (
  ctx: WorkspacePageContext,
  projectId: string,
  entries: readonly ArtifactEntry[],
  /** `testId` prefixes every control's `data-testid`. */
  options: { title: string; testId: string; openLabel: string },
): HTMLElement | null => {
  if (entries.length === 0) return null;
  const { title, testId, openLabel } = options;

  let index = 0;
  let page = 1;
  let pages = 1;
  let requestSeq = 0;

  const select = el('select', {
    class: 'ws-pdf-select',
    'aria-label': title,
    'data-testid': `${testId}-select`,
  }) as HTMLSelectElement;
  for (const entry of entries) {
    select.appendChild(el('option', { value: entry.path }, `${shortLabel(entry.path)} — ${entry.path}`));
  }
  const openLink = el(
    'a',
    { class: 'btn sm', target: '_blank', rel: 'noopener', 'data-testid': `${testId}-open` },
    openLabel,
  ) as HTMLAnchorElement;
  const downloadLink = el(
    'a',
    { class: 'btn sm', 'data-testid': `${testId}-download` },
    'Download',
  ) as HTMLAnchorElement;
  const prevBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn sm',
      'data-testid': `${testId}-prev`,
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
      'data-testid': `${testId}-next`,
      'aria-label': 'Next PDF page',
      title: 'Next page',
    },
    '→',
  ) as HTMLButtonElement;
  const pageLabel = el('span', { class: 'mut small mono', 'data-testid': `${testId}-page` }, 'Page 1 / 1');
  const frame = el('iframe', {
    class: 'ws-pdf-frame',
    title: `${title} preview`,
    'data-testid': `${testId}-frame`,
  }) as HTMLIFrameElement;
  const image = el('img', {
    class: 'ws-preview-img',
    alt: title,
    'data-testid': `${testId}-image`,
  }) as HTMLImageElement;
  const meta = el('p', { class: 'meta-line', 'data-testid': `${testId}-meta` });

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
      image.alt = `${title} ${current.path}`;
      prevBtn.hidden = true;
      nextBtn.hidden = true;
      pageLabel.hidden = true;
    }
    meta.textContent = `${current.path}${current.updatedAt ? ` · updated ${formatTimestamp(current.updatedAt)}` : ''}${
      pdf ? ` · ${pages} page${pages === 1 ? '' : 's'}${pages > 1 ? ' — use ← / → or the PDF toolbar' : ''}` : ''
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
  const head = el('div', { class: 'ws-pdf-head' }, el('h2', {}, title), el('div', { class: 'ws-pdf-picker' }, select));
  const card = el(
    'section',
    { class: 'card pad stack-sm ws-pdf-card', 'data-testid': testId },
    head,
    actions,
    el('div', { class: 'ws-pdf-stage' }, frame, image),
    meta,
  );
  void load(0);
  return card;
};
