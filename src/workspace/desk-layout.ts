// Tells the embedded desk where the workspace desk controls end (right/top in the iframe's
// viewport) so in-iframe chrome such as the saved/History pill can sit beside them at the top.

import type { WorkspaceToDeskMessage } from '../shared/desk-bridge';

export type ControlsRect = { left: number; right: number; top: number };
export type FrameRect = { left: number; top: number };

/** Pure geometry: controls' right/top expressed in the iframe's own viewport coordinates. */
export function controlsOffsetInFrame(
  controls: ControlsRect,
  frame: FrameRect,
): { right: number; top: number } {
  return {
    right: Math.max(0, Math.round(controls.right - frame.left)),
    top: Math.max(0, Math.round(controls.top - frame.top)),
  };
}

export type DeskControlsTracker = { send(): void; stop(): void };

export function trackDeskControls(frame: HTMLIFrameElement, controls: HTMLElement): DeskControlsTracker {
  const send = (): void => {
    const win = frame.contentWindow;
    if (!win) return;
    const offset = controlsOffsetInFrame(
      controls.getBoundingClientRect(),
      frame.getBoundingClientRect(),
    );
    const msg: WorkspaceToDeskMessage = { type: 'hwb:controls', right: offset.right, top: offset.top };
    try {
      win.postMessage(msg, window.location.origin);
    } catch {
      /* ignore cross-frame races */
    }
  };
  const onResize = (): void => send();
  const onFullscreen = (): void => {
    send();
    // The fullscreen layout settles after the fullscreenchange event.
    queueMicrotask(send);
  };

  frame.addEventListener('load', onResize);
  window.addEventListener('resize', onResize);
  document.addEventListener('fullscreenchange', onFullscreen);
  document.addEventListener('webkitfullscreenchange', onFullscreen as EventListener);
  let observer: ResizeObserver | undefined;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(onResize);
    observer.observe(controls);
  }
  send();

  return {
    send,
    stop(): void {
      frame.removeEventListener('load', onResize);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFullscreen);
      document.removeEventListener('webkitfullscreenchange', onFullscreen as EventListener);
      observer?.disconnect();
    },
  };
}
