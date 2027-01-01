// The live 3D desk inside a workspace page (Breadboard and Bench): the iframe, its floating controls, and the
// checked messages in both directions.

import type { DeskToWorkspaceMessage, WorkspaceToDeskMessage } from '../shared/desk-bridge';
import { deskHref } from '../shared/urls';
import { trackDeskControls } from './desk-layout';
import { isTrustedDeskEvent } from './desk-message';
import { createFullscreenController, deskIframeTitle } from './fullscreen';
import { createDeskLvsControl } from './lvs-status';
import type { ProjectPageContext } from './types';
import { el, icon } from './ui';

export type DeskFrame = {
  frame: HTMLIFrameElement;
  send: (message: WorkspaceToDeskMessage) => void;
  stop: () => void;
};

/** Fill `surface`, which is already in the page. The caller sets `frame.src` once its own listeners are ready. */
export function mountDeskFrame(
  surface: HTMLElement,
  ctx: ProjectPageContext,
  options: { frameClass: string; status: HTMLElement; onMessage?: (message: DeskToWorkspaceMessage) => void },
): DeskFrame {
  const { projectId, variantId } = ctx;
  const frame = el('iframe', {
    class: options.frameClass,
    title: deskIframeTitle(projectId, variantId),
    allow: 'fullscreen; clipboard-read; clipboard-write',
    allowfullscreen: '',
  });
  const fsButton = el(
    'button',
    { type: 'button', class: 'desk-ctl desk-fs-btn', 'aria-pressed': 'false' },
    icon('fullscreen'),
    el('span', { class: 'desk-ctl-label', dataset: { fsLabel: '' } }, 'Fullscreen'),
  );
  const openLink = el(
    'a',
    {
      class: 'desk-ctl desk-open-link',
      href: deskHref({ project: projectId, variant: variantId }),
      target: '_blank',
      rel: 'noopener',
      'aria-label': 'Open full desk in a new tab',
      title: 'Open full desk in a new tab',
    },
    icon('external'),
    el('span', { class: 'desk-ctl-label' }, 'Open full desk'),
  );
  const send = (message: WorkspaceToDeskMessage): void => {
    try {
      frame.contentWindow?.postMessage(message, window.location.origin);
    } catch {
      /* ignore cross-frame races */
    }
  };
  const lvsControl = createDeskLvsControl(() => send({ type: 'hwb:show-lvs' }));
  const controls = el(
    'div',
    { class: 'desk-controls', role: 'group', 'aria-label': 'Desk view controls' },
    fsButton,
    lvsControl.button,
    openLink,
  );
  surface.append(frame, options.status, controls);
  const layout = trackDeskControls(frame, controls);
  const fullscreen = createFullscreenController(surface, fsButton, { toast: ctx.toast });

  const onMessage = (event: MessageEvent): void => {
    if (!isTrustedDeskEvent(event, window.location.origin, frame.contentWindow)) return;
    if (event.data.type === 'hwb:ready') layout.send();
    else if (event.data.type === 'hwb:lvs') lvsControl.setStatus(event.data.status);
    options.onMessage?.(event.data);
  };
  window.addEventListener('message', onMessage);

  return {
    frame,
    send,
    stop() {
      window.removeEventListener('message', onMessage);
      layout.stop();
      fullscreen.destroy();
    },
  };
}
