import type { DeclaredNet } from '../layout/types.js';
import type { Netlist } from './netlist.js';

export const netOfPin = (nets: readonly DeclaredNet[]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const net of nets) {
    for (const pin of net.pins) map.set(pin, net.name);
  }
  return map;
};

export const pinsOnNet = (nets: readonly DeclaredNet[], name: string): readonly string[] =>
  nets.find((n) => n.name === name)?.pins ?? [];

export const partLeadPins = (netlist: Netlist, ref: string): string[] => {
  const flex = netlist.flexible.find((p) => p.ref === ref);
  if (flex === undefined) return [];
  return flex.def.leads.map((lead) => `${ref}.${lead}`);
};
