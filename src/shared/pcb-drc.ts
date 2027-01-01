export interface PcbDrcChip {
  ok: boolean;
  label: string;
}

/** Normalize a DRC summary into a status chip; null when no DRC result exists. Any count above 0 but warnings fails. */
export function pcbDrcStatus(drc: string | null | undefined): PcbDrcChip | null {
  const text = (drc ?? '').trim();
  if (!text) return null;
  const counts = [
    ...text.matchAll(
      /\b(\d+)\s+(?:fatalError\/|(?:drc|schematic|footprint)\s+)?(unconnected|parity|violations?|errors?)\b/gi,
    ),
  ].map((match) => ({ n: Number(match[1]), what: match[2]!.toLowerCase() }));
  const open = counts.find((count) => count.what === 'unconnected' && count.n > 0);
  if (open) return { ok: false, label: `DRC ${open.n} unconnected` };
  if (counts.length > 0) {
    const n = Math.max(...counts.map((count) => count.n));
    return { ok: n === 0, label: `DRC ${n} error${n === 1 ? '' : 's'}` };
  }
  return { ok: false, label: text.length > 48 ? `${text.slice(0, 47)}…` : text };
}
