// One physical-fact lock as a person reviews it: the pinout that gets signed, the datasheet pages it
// cites and the button that signs it. Shown in the Locks drawer and on the card of a selected part.

import type { ProjectDocLike } from '../shared/project-links';
import { lockEvidenceUrl } from '../shared/project-links';
import type { ProjectLock } from '../shared/project-types';
import { el } from './dom';

export interface LockCardDeps {
  projectId: string;
  docs: readonly ProjectDocLike[];
  /** Signs the lock as it is shown, or takes the signature off. */
  toggle(lock: ProjectLock): Promise<void>;
}

export function lockCard(lock: ProjectLock, deps: LockCardDeps): HTMLElement {
  const card = el('div', 'lock-card');
  const head = el('div', 'lock-head');
  head.append(
    el('strong', '', [lock.ref, lock.mpn, lock.package].filter(Boolean).join(' · ')),
    el('span', `state ${lock.effectiveStatus}`, lock.effectiveStatus),
  );
  card.append(head);
  if (lock.staleReason) card.append(el('p', 'drawer-notice', lock.staleReason));

  const pins = Object.entries(lock.pinout).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  if (pins.length) {
    const list = el('dl', 'lock-pins');
    list.setAttribute('aria-label', `Pinout of ${lock.ref}`);
    for (const [pin, name] of pins) {
      const row = el('div');
      row.append(el('dt', '', pin), el('dd', '', name));
      list.append(row);
    }
    card.append(list);
  } else card.append(el('p', 'drawer-notice', 'No pinout in this lock yet.'));

  for (const evidence of lock.evidence) {
    const page = evidence.page === undefined ? '' : ` p.${String(evidence.page)}`;
    const label = `${String(evidence.type ?? 'evidence')}${page}`;
    const url = lockEvidenceUrl(deps.projectId, deps.docs, lock.mpn, evidence);
    const line = el('p', 'lock-evidence');
    if (url) {
      const link = el('a', '', label);
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      line.append(link);
    } else line.append(el('span', '', `${label} (PDF not in the project)`));
    if (typeof evidence.section === 'string') line.append(` · ${evidence.section}`);
    if (typeof evidence.quote === 'string') line.append(el('q', '', evidence.quote));
    card.append(line);
  }

  const locked = lock.effectiveStatus === 'locked';
  if (locked) card.append(el('p', 'mut', `Locked by ${lock.locked_by ?? '?'} at ${lock.locked_at ?? '?'}`));
  else if (lock.effectiveStatus === 'draft')
    card.append(el('p', 'mut', 'Draft. Check it against the datasheet, then lock it.'));
  const button = el('button', `btn${locked ? '' : ' primary'}`, locked ? 'Unlock (human)' : 'Lock as human');
  button.type = 'button';
  button.addEventListener('click', () => {
    button.disabled = true;
    void deps.toggle(lock).finally(() => (button.disabled = false));
  });
  card.append(button);
  return card;
}
