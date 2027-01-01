// What the schematic and the PCB handoff prompts share.

export type HandoffLock = {
  ref: string;
  mpn?: string | null;
  status?: string | null;
  effectiveStatus?: string | null;
  staleReason?: string | null;
};
export type HandoffNeed = { title: string; detail?: string | null };

/** The EDA program behind an adapter id. */
export const adapterKind = (adapter: string | null | undefined): 'easyeda' | 'kicad' | 'other' =>
  adapter === 'easyeda-mcp' ? 'easyeda' : adapter === 'skidl' || /kicad/i.test(adapter ?? '') ? 'kicad' : 'other';

/** Absolute path with forward slashes; a path in an unknown folder (`<project folder>`) stays relative. */
export function joinForward(base: string, rel: string): string {
  const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!base || /^<.*>$/.test(base.trim())) return cleanRel;
  if (/^\//.test(rel)) return rel.replace(/\\/g, '/');
  return `${base.replace(/\\/g, '/').replace(/\/+$/, '')}/${cleanRel}`;
}

/** One line about the pinout locks (G2); `none` is the text for a project without any. */
export function summarizeLocks(
  locks: HandoffLock[] | null | undefined,
  none: string,
): { line: string; hasBlockers: boolean } {
  if (!locks?.length) return { line: none, hasBlockers: false };
  const locked: string[] = [];
  const attention: string[] = [];
  for (const lock of locks) {
    const state = (lock.effectiveStatus || lock.status || 'unknown').toLowerCase();
    if (state === 'locked') {
      locked.push(lock.ref);
      continue;
    }
    const detail = lock.staleReason ? `${state}: ${lock.staleReason}` : state;
    attention.push(`${lock.ref}${lock.mpn ? ` (${lock.mpn})` : ''} [${detail}]`);
  }
  if (!attention.length) {
    return { line: `${locked.length} human-locked (${locked.join(', ')})`, hasBlockers: false };
  }
  return {
    line: `${locked.length} locked; ${attention.length} need attention — ${attention.join(', ')}`,
    hasBlockers: true,
  };
}

/** The first items that wait for the human, as prompt lines. */
export const needsYouLines = (needsYou: HandoffNeed[] | null | undefined): string[] =>
  needsYou?.length
    ? [
        `- Open human items: ${needsYou
          .slice(0, 4)
          .map((item) => (item.detail ? `${item.title} (${item.detail})` : item.title))
          .join('; ')}`,
      ]
    : [];
