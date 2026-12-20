// Parts panel before the 3D desk finishes loading.

import { $ } from './dom';
import { Library } from './library';
import { WIRE_CSS, wireIcon } from './px';

let library: Library | null = null;

export function earlyLibrary(): Library {
  return (library ??= new Library());
}

export function paintEarly(): void {
  earlyLibrary();
  const ic = $('#wire-ic');
  if (!ic.dataset.color) {
    ic.dataset.color = 'red';
    ic.innerHTML = wireIcon(WIRE_CSS.red);
  }
}
