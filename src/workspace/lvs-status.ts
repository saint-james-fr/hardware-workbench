// Workspace Bredbord/Bench desk-controls LVS status button: shows the desk's latest hwb:lvs
// status (green check when clean, red error count otherwise) and opens the findings modal.

import type { LvsStatus } from '../shared/lvs';
import { openLvsModal, paintLvsStatusButton } from '../ui/lvs-ui';

export type DeskLvsControl = {
  button: HTMLButtonElement;
  setStatus(status: LvsStatus | null): void;
  destroy(): void;
};

export function createDeskLvsControl(): DeskLvsControl {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'desk-ctl lvs-ctl';
  button.hidden = true;
  let current: LvsStatus | null = null;
  let closeModal: (() => void) | null = null;

  paintLvsStatusButton(button, null);
  button.addEventListener('click', () => {
    if (!current) return;
    closeModal?.();
    closeModal = openLvsModal(current);
  });

  return {
    button,
    setStatus(status: LvsStatus | null): void {
      current = status;
      if (!status) {
        closeModal?.();
        closeModal = null;
      }
      paintLvsStatusButton(button, status);
    },
    destroy(): void {
      closeModal?.();
      closeModal = null;
    },
  };
}
