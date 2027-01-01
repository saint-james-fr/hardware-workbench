import type { CircuitDoc } from '../engine/circuit.js';
import { readDoc } from '../engine/document.js';
import type { CircuitLibraryItem } from '../shared/project-types';
import { apiUrls } from '../shared/urls';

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

const fetchCircuit = async (path: string): Promise<Response> => {
  const r = await fetch(apiUrls.circuitContent(path));
  if (!r.ok) throw new Error(`The circuit library has no “${path.replace(/^circuits\//, '')}”`);
  return r;
};

export const fetchCircuitLibraryNetlist = async (path: string): Promise<string> => (await fetchCircuit(path)).text();

export const fetchCircuitLibraryDesk = async (path: string): Promise<CircuitDoc> => {
  const read = readDoc((await (await fetchCircuit(path)).json()) as CircuitDoc);
  if ('error' in read) throw new Error(read.error);
  return read.doc;
};
