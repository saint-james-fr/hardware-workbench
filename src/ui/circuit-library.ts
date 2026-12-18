import type { CircuitDoc } from '../engine/circuit.js';
import { readDoc } from '../engine/document.js';
import { apiUrls, normalizeCircuitQueryPath } from '../shared/urls';

export { normalizeCircuitQueryPath };

export type CircuitLibraryItem = {
  path: string;
  name: string;
  kind: 'netlist' | 'desk';
};

export const listCircuitLibrary = async (): Promise<CircuitLibraryItem[]> => {
  try {
    const r = await fetch(apiUrls.circuits());
    if (!r.ok) return [];
    const data = (await r.json()) as { items?: CircuitLibraryItem[] };
    return data.items ?? [];
  } catch {
    return [];
  }
};

export const fetchCircuitLibraryNetlist = async (path: string): Promise<string> => {
  const r = await fetch(apiUrls.circuitContent(path));
  if (!r.ok) throw new Error(await r.text().catch(() => `Netlist not found (${path})`));
  return r.text();
};

export const fetchCircuitLibraryDesk = async (path: string): Promise<CircuitDoc> => {
  const r = await fetch(apiUrls.circuitContent(path));
  if (!r.ok) throw new Error(await r.text().catch(() => `Desk JSON not found (${path})`));
  const read = readDoc((await r.json()) as CircuitDoc);
  if ('error' in read) throw new Error(read.error);
  return read.doc;
};
