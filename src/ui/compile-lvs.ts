// Compile / LVS state for the standalone desk: updates the bar1 status pill (green check when
// clean, red error count otherwise) and notifies the embed bridge so workspace pages can show the
// same status near their fullscreen control.

import type { Finding } from '../engine/compile/lvs/placement.js';
import { lvsStatusOf, type LvsStatus } from '../shared/lvs';
import { openLvsModal, paintLvsStatusButton } from './lvs-ui';

let current: LvsStatus | null = null;
let installed = false;
const listeners = new Set<(status: LvsStatus | null) => void>();

const panelButton = (): HTMLButtonElement | null =>
  document.querySelector<HTMLButtonElement>('#lvs-status');

const paint = (): void => {
  paintLvsStatusButton(panelButton(), current);
};

const notify = (): void => {
  for (const listener of [...listeners]) {
    try {
      listener(current);
    } catch (error: unknown) {
      console.error(error);
    }
  }
};

/** Wires the standalone #lvs-status pill once the app markup exists. */
export const installCompileLvs = (): void => {
  if (installed) return;
  installed = true;
  const button = panelButton();
  button?.addEventListener('click', () => {
    if (current) openLvsModal(current);
  });
  paint();
};

/** Shows the LVS outcome of the last compiled/loaded netlist. */
export const showCompileLvs = (findings: readonly Finding[]): void => {
  current = lvsStatusOf(findings);
  paint();
  notify();
};

/** Clears the LVS indicator (a scratch/desk circuit with no netlist check). */
export const clearCompileLvs = (): void => {
  if (current === null) return;
  current = null;
  paint();
  notify();
};

/** @deprecated kept as an alias of clearCompileLvs for older call sites. */
export const hideCompileLvs = (): void => clearCompileLvs();

export const getCompileLvsStatus = (): LvsStatus | null => current;

/** Subscribe to LVS status changes (used by the embed bridge). */
export const onCompileLvsChange = (
  listener: (status: LvsStatus | null) => void,
): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
