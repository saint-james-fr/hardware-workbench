// Bredbord page: the pure 3D desk. Full-bleed same-origin embed of the real visualizer (no
// explanatory cards, guides or fake overlays) with minimal floating controls: fullscreen on the
// desk surface wrapper and open-in-new-tab. Project/variant context comes from the workspace shell.

import '../debug.css';
import type { WorkspacePageContext, WorkspacePageModule } from '../types';
import { createFullscreenController, deskIframeTitle, type FullscreenController } from '../fullscreen';
import { isTrustedDeskEvent } from '../desk-message';
import { trackDeskControls } from '../desk-layout';
import { createDeskLvsControl } from '../lvs-status';
import { buildDeskUrl } from '../../shared/urls';
import type { WorkspaceToDeskMessage } from '../../shared/desk-bridge';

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

function mountBredbord(root: HTMLElement, ctx: WorkspacePageContext): void {
  cleanup?.();

  const projectId = ctx.projectId;
  const variantId = ctx.variantId;
  const wrapper = el('div', 'desk-page desk-page--bredbord');
  wrapper.dataset.page = 'bredbord';
  wrapper.dataset.project = projectId ?? '';
  wrapper.dataset.variant = variantId ?? '';

  if (!projectId) {
    const empty = el('div', 'desk-empty');
    empty.append(el('p', '', 'Select a project to open its 3D desk.'));
    const link = el('a', 'desk-link', 'Projects');
    link.href = ctx.hrefFor('projects');
    empty.append(link);
    wrapper.append(empty);
    root.replaceChildren(wrapper);
    cleanup = () => {
      wrapper.remove();
    };
    return;
  }

  const variantMeta = variantId
    ? ctx.project?.variants.find((entry) => entry.id === variantId)
    : ctx.project?.variants[0];
  if (variantMeta?.deskLayoutMode === 'skip') {
    const empty = el('div', 'desk-empty');
    empty.dataset.testid = 'bredbord-desk-skipped';
    const source = variantMeta.deskSource ?? 'project/build setting';
    const medium = variantMeta.buildMedium ?? null;
    empty.append(
      el('p', '', 'This variant is PCB-only — the bredbord 3D desk is not used.'),
      el(
        'p',
        'mut small',
        `The netlist is still authoritative for schematic, BOM and PCB${medium ? ` (${medium})` : ''}; desk skip comes from ${source}. Breadboard auto-place and geometry LVS are intentionally skipped.`,
      ),
    );
    const actions = el('div', 'desk-empty-actions');
    const schematic = el('a', 'desk-link', 'Open Schematic');
    schematic.href = ctx.hrefFor('schematic', { project: projectId, variant: variantId });
    const pcb = el('a', 'desk-link', 'Open PCB');
    pcb.href = ctx.hrefFor('pcb', { project: projectId, variant: variantId });
    const config = el('a', 'desk-link', 'Project configuration');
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
  const heading = el('h1', 'sr-only', `Bredbord — ${projectId}${variantId ? ` · ${variantId}` : ''}`);
  const surface = el('section', 'desk-surface desk-surface--bredbord');
  surface.setAttribute('aria-label', `Live 3D desk for ${projectId}${variantId ? ` (${variantId})` : ''}`);

  const frame = el('iframe', 'desk-frame');
  frame.title = deskIframeTitle(projectId, variantId);
  frame.setAttribute('allow', 'fullscreen; clipboard-read; clipboard-write');
  frame.setAttribute('allowfullscreen', '');

  const loading = el('p', 'desk-loading', 'Loading 3D desk…');
  loading.setAttribute('role', 'status');
  loading.setAttribute('aria-live', 'polite');

  const controls = el('div', 'desk-controls');
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'Desk view controls');

  const fsButton = el('button', 'desk-ctl desk-fs-btn');
  fsButton.type = 'button';
  fsButton.setAttribute('aria-pressed', 'false');
  const fsIcon = el('span', 'desk-ctl-icon', '⛶');
  fsIcon.setAttribute('aria-hidden', 'true');
  const fsLabel = el('span', 'desk-ctl-label', 'Fullscreen');
  fsLabel.dataset.fsLabel = '';
  fsButton.append(fsIcon, fsLabel);

  const openLink = el('a', 'desk-ctl desk-open-link');
  openLink.href = url;
  openLink.target = '_blank';
  openLink.rel = 'noopener';
  openLink.setAttribute('aria-label', 'Open live 3D desk in a new tab');
  openLink.title = 'Open in new tab';
  const openIcon = el('span', 'desk-ctl-icon', '↗');
  openIcon.setAttribute('aria-hidden', 'true');
  openLink.append(openIcon, el('span', 'desk-ctl-label', 'New tab'));

  const lvsControl = createDeskLvsControl();
  controls.append(fsButton, lvsControl.button, openLink);
  surface.append(frame, loading, controls);
  wrapper.append(heading, surface);
  root.replaceChildren(wrapper);

  const controlsLayout = trackDeskControls(frame, controls);

  const sendDesk = (msg: WorkspaceToDeskMessage): void => {
    const win = frame.contentWindow;
    if (!win) return;
    try {
      win.postMessage(msg, window.location.origin);
    } catch {
      /* ignore cross-frame races */
    }
  };

  const onMessage = (event: MessageEvent): void => {
    if (!isTrustedDeskEvent(event, window.location.origin, frame.contentWindow)) return;
    if (event.data.type === 'hwb:ready') controlsLayout.send();
    else if (event.data.type === 'hwb:lvs') lvsControl.setStatus(event.data.status);
  };
  window.addEventListener('message', onMessage);

  frame.addEventListener('load', () => {
    loading.hidden = true;
    sendDesk({ type: 'hwb:ping' });
  });
  frame.addEventListener('error', () => {
    loading.hidden = false;
    loading.textContent = 'Could not load the 3D desk.';
  });
  frame.src = url;

  const fullscreen: FullscreenController = createFullscreenController(surface, fsButton, {
    toast: ctx.toast,
  });

  cleanup = () => {
    window.removeEventListener('message', onMessage);
    controlsLayout.stop();
    fullscreen.destroy();
    lvsControl.destroy();
    wrapper.remove();
  };
}

export const page: WorkspacePageModule = {
  mount(root, ctx) {
    mountBredbord(root, ctx);
  },
  unmount() {
    cleanup?.();
    cleanup = null;
  },
};
