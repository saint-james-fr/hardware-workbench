// Breadboard page: the pure 3D desk. Full-bleed same-origin embed of the real visualizer (no
// explanatory cards, guides or fake overlays) with minimal floating controls: fullscreen on the
// desk surface wrapper and open-in-new-tab. Project/variant context comes from the workspace shell.

import '../debug.css';
import type { ProjectPageContext, WorkspacePageModule } from '../types';
import { mountDeskFrame } from '../desk-frame';
import { buildDeskUrl, PAGE_LABELS } from '../../shared/urls';

let cleanup: (() => void) | null = null;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function mountBredbord(root: HTMLElement, ctx: ProjectPageContext): void {
  cleanup?.();

  const projectId = ctx.projectId;
  const variantId = ctx.variantId;
  const wrapper = el('div', 'desk-page desk-page--bredbord');
  wrapper.dataset.page = 'bredbord';
  wrapper.dataset.project = projectId;
  wrapper.dataset.variant = variantId ?? '';

  const variantMeta = variantId
    ? ctx.project?.variants.find((entry) => entry.id === variantId)
    : ctx.project?.variants[0];
  if (variantMeta?.deskLayoutMode === 'skip') {
    const empty = el('div', 'desk-empty');
    empty.dataset.testid = 'bredbord-desk-skipped';
    empty.append(
      el('h1', 'desk-empty-title', 'No breadboard for this variant'),
      el(
        'p',
        '',
        'This variant is built on a PCB, so it has no breadboard layout and no 3D desk. The same netlist drives its schematic, BOM and PCB.',
      ),
    );
    const actions = el('div', 'desk-empty-actions');
    const schematic = el('a', 'btn primary', PAGE_LABELS.schematic);
    schematic.href = ctx.hrefFor('schematic', { project: projectId, variant: variantId });
    const pcb = el('a', 'btn', PAGE_LABELS.pcb);
    pcb.href = ctx.hrefFor('pcb', { project: projectId, variant: variantId });
    const config = el('a', 'btn', 'Project configuration');
    config.href = `${ctx.hrefFor('home', { project: projectId, variant: variantId })}#project-config`;
    actions.append(schematic, pcb, config);
    empty.append(actions);
    wrapper.append(empty);
    root.replaceChildren(wrapper);
    cleanup = () => {
      wrapper.remove();
    };
    return;
  }

  const url = buildDeskUrl(projectId, variantId, 'breadboard');
  // Accessible page heading without adding visible text/cards around the pure 3D desk.
  const heading = el('h1', 'sr-only', `${PAGE_LABELS.bredbord} — ${projectId}${variantId ? ` · ${variantId}` : ''}`);
  const surface = el('section', 'desk-surface desk-surface--bredbord');
  surface.setAttribute('aria-label', `Live 3D desk for ${projectId}${variantId ? ` (${variantId})` : ''}`);

  const loading = el('p', 'desk-loading', 'Loading 3D desk…');
  loading.setAttribute('role', 'status');
  loading.setAttribute('aria-live', 'polite');

  wrapper.append(heading, surface);
  root.replaceChildren(wrapper);
  const { frame, send, stop } = mountDeskFrame(surface, ctx, { frameClass: 'desk-frame', status: loading });

  frame.addEventListener('load', () => {
    loading.hidden = true;
    send({ type: 'hwb:ping' });
  });
  frame.addEventListener('error', () => {
    loading.hidden = false;
    loading.textContent = 'Could not load the 3D desk.';
  });
  frame.src = url;

  cleanup = () => {
    stop();
    wrapper.remove();
  };
}

export const page: WorkspacePageModule = {
  mount: mountBredbord,
  unmount() {
    cleanup?.();
    cleanup = null;
  },
};
