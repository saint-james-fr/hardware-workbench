// Small shared helpers for the Bredbord (pure desk) and Bench (debug desk + guide) pages:
// same-origin desk embed URLs, iframe labels, and browser Fullscreen API control for the desk
// surface wrapper (never the shell chrome). No DOM access happens at module import time.

import type { ToastTone } from './types';

export type DeskEmbed = 'breadboard' | 'bench';

/**
 * Build the same-origin embed URL for the 3D desk iframe. The variant is only included when
 * present (global variant scope can be null); URLSearchParams handles encoding.
 */
export function buildDeskUrl(projectId: string, variantId: string | null | undefined, embed: DeskEmbed): string {
  const params = new URLSearchParams();
  params.set('project', projectId);
  if (typeof variantId === 'string' && variantId.trim()) params.set('variant', variantId);
  params.set('embed', embed);
  return `/app/?${params.toString()}`;
}

/** Accessible iframe title naming the project (and variant when scoped). */
export function deskIframeTitle(projectId: string, variantId: string | null | undefined): string {
  const variant = typeof variantId === 'string' && variantId.trim() ? ` · ${variantId}` : '';
  return `Live Hardware Workbench 3D desk — ${projectId}${variant}`;
}

type FsDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenEnabled?: boolean;
};

type FsElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

export type FullscreenController = {
  toggle(): Promise<void>;
  sync(): void;
  isFullscreen(): boolean;
  destroy(): void;
};

/** Currently fullscreen element, handling the webkit-prefixed fallback. */
export function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FsDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

/** Whether the browser exposes Fullscreen API for this element. */
export function isFullscreenSupported(target: HTMLElement): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FsDocument;
  if (doc.fullscreenEnabled === false || doc.webkitFullscreenEnabled === false) return false;
  const el = target as FsElement;
  return typeof target.requestFullscreen === 'function' || typeof el.webkitRequestFullscreen === 'function';
}

/**
 * Wire a button to toggle browser fullscreen on `target` (the desk surface wrapper, not the
 * shell). Updates `aria-pressed`, `aria-label`, `title`, an optional `[data-fs-label]` label, and
 * the `is-fullscreen` class on the target. Esc exits natively and `fullscreenchange` keeps state
 * in sync. Unsupported browsers get a graceful toast instead of an exception.
 */
export function createFullscreenController(
  target: HTMLElement,
  button: HTMLButtonElement,
  opts: { toast: (message: string, tone?: ToastTone) => void },
): FullscreenController {
  const labelEl = button.querySelector<HTMLElement>('[data-fs-label]');

  const sync = (): void => {
    const active = getFullscreenElement() === target;
    target.classList.toggle('is-fullscreen', active);
    button.setAttribute('aria-pressed', String(active));
    const label = active ? 'Exit fullscreen' : 'Fullscreen';
    button.setAttribute('aria-label', active ? 'Exit fullscreen for the 3D desk' : 'Enter fullscreen for the 3D desk');
    button.setAttribute('title', label);
    if (labelEl) labelEl.textContent = label;
  };

  const onFsChange = (): void => sync();
  const onFsError = (): void => {
    sync();
    opts.toast('Could not switch fullscreen for the 3D desk.', 'warn');
  };

  const toggle = async (): Promise<void> => {
    const doc = document as FsDocument;
    try {
      if (getFullscreenElement() === target) {
        if (typeof document.exitFullscreen === 'function') await document.exitFullscreen();
        else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen();
      } else if (!isFullscreenSupported(target)) {
        opts.toast('Fullscreen is not supported in this browser.', 'warn');
        return;
      } else if (typeof target.requestFullscreen === 'function') {
        await target.requestFullscreen();
      } else {
        await (target as FsElement).webkitRequestFullscreen!();
      }
    } catch {
      opts.toast('Could not enter fullscreen for the 3D desk. Press Esc or try again.', 'warn');
    } finally {
      sync();
    }
  };

  const onClick = (): void => {
    void toggle();
  };

  document.addEventListener('fullscreenchange', onFsChange);
  document.addEventListener('fullscreenerror', onFsError);
  document.addEventListener('webkitfullscreenchange', onFsChange as EventListener);
  button.addEventListener('click', onClick);
  sync();

  return {
    toggle,
    sync,
    isFullscreen: () => getFullscreenElement() === target,
    destroy(): void {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('fullscreenerror', onFsError);
      document.removeEventListener('webkitfullscreenchange', onFsChange as EventListener);
      button.removeEventListener('click', onClick);
      const doc = document as FsDocument;
      if (getFullscreenElement() === target) {
        if (typeof document.exitFullscreen === 'function') void document.exitFullscreen().catch(() => {});
        else if (typeof doc.webkitExitFullscreen === 'function') {
          try {
            void doc.webkitExitFullscreen();
          } catch {
            /* ignore */
          }
        }
      }
    },
  };
}
