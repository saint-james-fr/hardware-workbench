// The LVS button among the page's desk controls: the desk's latest hwb:lvs status (green check when
// clean, red error count otherwise). The list itself opens in the desk, where it can point at things.

import type { LvsStatus } from '../shared/lvs';
import { paintLvsStatusButton } from '../ui/lvs-ui';

export type DeskLvsControl = {
  button: HTMLButtonElement;
  setStatus(status: LvsStatus | null): void;
};

export function createDeskLvsControl(show: () => void): DeskLvsControl {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'desk-ctl lvs-ctl';
  paintLvsStatusButton(button, null);
  button.addEventListener('click', show);
  return { button, setStatus: (status) => paintLvsStatusButton(button, status) };
}
