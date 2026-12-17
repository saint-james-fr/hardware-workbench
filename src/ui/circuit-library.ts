import type { CircuitDoc } from '../engine/circuit.js';
import { readDoc } from '../engine/document.js';

export type CircuitLibraryItem = {
  path: string;
  name: string;
  kind: 'netlist' | 'desk';
};

export const listCircuitLibrary = async (): Promise<CircuitLibraryItem[]> => {
  try {
    const r = await fetch('/api/circuits');
    if (!r.ok) return [];
    const data = (await r.json()) as { items?: CircuitLibraryItem[] };
    return data.items ?? [];
  } catch {
    return [];
  }
};

export const fetchCircuitLibraryNetlist = async (path: string): Promise<string> => {
  const r = await fetch(`/api/circuits/content?path=${encodeURIComponent(path)}`);
  if (!r.ok) throw new Error(await r.text().catch(() => `Netlist not found (${path})`));
  return r.text();
};

/** Map `?circuit=` to a repo-relative library path (browser-safe duplicate of scripts helper). */
export const normalizeCircuitQueryPath = (raw: string): string => {
  let p = raw.trim().replaceAll('\\', '/').replace(/^\//, '');
  if (!p) throw new Error('Empty circuit path');
  if (!p.startsWith('circuits/') && !p.startsWith('public/circuits/')) {
    p = `circuits/${p}`;
  }
  if (!/\.(ya?ml|breadboard\.json)$/i.test(p)) p = `${p}.yaml`;
  return p;
};

export const fetchCircuitLibraryDesk = async (path: string): Promise<CircuitDoc> => {
  const r = await fetch(`/api/circuits/content?path=${encodeURIComponent(path)}`);
  if (!r.ok) throw new Error(await r.text().catch(() => `Desk JSON not found (${path})`));
  const read = readDoc((await r.json()) as CircuitDoc);
  if ('error' in read) throw new Error(read.error);
  return read.doc;
};