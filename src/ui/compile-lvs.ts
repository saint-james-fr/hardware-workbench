import type { Finding } from '../engine/compile/lvs/placement.js';
import { $, el } from './dom';

const panel = () => $('#compile-lvs');
const list = () => $('#compile-lvs-list');

export const showCompileLvs = (findings: readonly Finding[]): void => {
  const root = panel();
  const ul = list();
  root.hidden = false;
  ul.replaceChildren();
  if (findings.length === 0) {
    ul.append(el('li', 'ok', 'LVS: layout matches YAML netlist'));
    return;
  }
  for (const f of findings) {
    const item = el('li', f.severity === 'error' ? 'err' : 'warn');
    item.textContent = `[${f.code}] ${f.ref} — ${f.message}`;
    ul.append(item);
  }
};

export const hideCompileLvs = (): void => {
  panel().hidden = true;
};