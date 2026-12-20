// In-app schematic PDF viewer: lists committed/exported schematic PDF artifacts for
// the project, detects page count through the workspace API and embeds a native
// browser PDF view with explicit multipage navigation.
import type { ArtifactEntry } from '../shared/workspace-types';
import type { WorkspacePageContext } from './types';
import { el, formatTimestamp } from './ui';

export const isSchematicPdfArtifact = (artifact: ArtifactEntry): boolean => {
  if (!/\.pdf($|[?#])/i.test(artifact.path)) return false;
  if (/(^|\/)pcb\//i.test(artifact.path)) return false;
  return (
    /schematic/i.test(artifact.path) ||
    /schematic/i.test(artifact.kind ?? '') ||
    /schematic/i.test(artifact.label ?? '') ||
    /(^|\/)reports\/hea\//i.test(artifact.path)
  );
};

const pdfScore = (artifact: ArtifactEntry, variantId: string | null): number => {
  let score = 0;
  if (variantId && artifact.path.includes(variantId)) score += 4;
  if (variantId && artifact.path.endsWith(`${variantId}.pdf`)) score += 2;
  if (/single-page|archive|backup|old/i.test(artifact.path)) score -= 1;
  if (/(^|\/)reports\/schematic\//i.test(artifact.path)) score += 2;
  if (!/hea/i.test(artifact.path)) score += 1;
  return score;
};

export const selectSchematicPdfs = (artifacts: ArtifactEntry[], variantId: string | null): ArtifactEntry[] =>
  artifacts
    .filter(isSchematicPdfArtifact)
    .slice()
    .sort((a, b) => pdfScore(b, variantId) - pdfScore(a, variantId) || a.path.localeCompare(b.path));

export const pdfPageUrl = (baseUrl: string, page: number): string => {
  const clean = baseUrl.split('#')[0]!;
  return `${clean}#page=${Math.max(1, page)}&view=FitH&toolbar=1&navpanes=0`;
};

const shortPdfLabel = (path: string): string => {
  const parts = path.split('/');
  return parts.at(-1) ?? path;
};

export const buildSchematicPdfCard = (
  ctx: WorkspacePageContext,
  projectId: string,
  artifacts: ArtifactEntry[],
  variantId: string | null,
): HTMLElement | null => {
  const entries = selectSchematicPdfs(artifacts, variantId);
  if (entries.length === 0) return null;

  let index = 0;
  let page = 1;
  let pages = 1;
  let requestSeq = 0;

  const title = el('h2', {}, 'Schematic PDF');
  const select = el('select', {
    class: 'ws-pdf-select',
    'aria-label': 'Schematic PDF',
    'data-testid': 'schematic-pdf-select',
  }) as HTMLSelectElement;
  for (const entry of entries) {
    select.appendChild(el('option', { value: entry.path }, `${shortPdfLabel(entry.path)} — ${entry.path}`));
  }
  const openLink = el(
    'a',
    {
      class: 'btn sm',
      target: '_blank',
      rel: 'noopener',
      'data-testid': 'schematic-pdf-open',
    },
    'Open PDF ↗',
  );
  const downloadLink = el(
    'a',
    {
      class: 'btn sm',
      'data-testid': 'schematic-pdf-download',
    },
    'Download',
  );

  const prevBtn = el(
    'button',
    {
      type: 'button',
      class: 'btn sm',
      'data-testid': 'schematic-pdf-prev',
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
      'data-testid': 'schematic-pdf-next',
      'aria-label': 'Next PDF page',
      title: 'Next page',
    },
    '→',
  ) as HTMLButtonElement;
  const pageLabel = el('span', { class: 'mut small mono', 'data-testid': 'schematic-pdf-page' }, 'Page 1 / 1');

  const frame = el('iframe', {
    class: 'ws-pdf-frame',
    title: 'Schematic PDF preview',
    'data-testid': 'schematic-pdf-frame',
  }) as HTMLIFrameElement;
  const meta = el('p', { class: 'meta-line', 'data-testid': 'schematic-pdf-meta' });

  const entry = (): ArtifactEntry => entries[index]!;
  const baseUrl = (): string => {
    const current = entry();
    return current.url || ctx.api.contentUrl(projectId, current.path);
  };

  const render = (): void => {
    const current = entry();
    const url = baseUrl();
    frame.src = pdfPageUrl(url, page);
    openLink.setAttribute('href', url);
    downloadLink.setAttribute('href', url);
    downloadLink.setAttribute('download', shortPdfLabel(current.path));
    const multi = pages > 1;
    prevBtn.disabled = !multi || page <= 1;
    nextBtn.disabled = !multi || page >= pages;
    prevBtn.hidden = !multi;
    nextBtn.hidden = !multi;
    pageLabel.hidden = !multi;
    pageLabel.textContent = `Page ${page} / ${pages}`;
    meta.textContent = `${current.path}${current.updatedAt ? ` · updated ${formatTimestamp(current.updatedAt)}` : ''} · ${pages} page${pages === 1 ? '' : 's'}${multi ? ' — use ← / → or the PDF toolbar' : ''}`;
  };

  const load = async (nextIndex: number): Promise<void> => {
    index = Math.max(0, Math.min(entries.length - 1, nextIndex));
    page = 1;
    const seq = ++requestSeq;
    const current = entry();
    meta.textContent = `Loading ${current.path}…`;
    let detected = 1;
    try {
      const info = await ctx.api.pdfInfo(projectId, current.path);
      detected = Math.max(1, info.pages || 1);
    } catch {
      detected = 1;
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
    { class: 'card pad stack-sm ws-pdf-card', 'data-testid': 'schematic-pdf' },
    head,
    actions,
    el('div', { class: 'ws-pdf-stage' }, frame),
    meta,
  );
  void load(0);
  return card;
};
