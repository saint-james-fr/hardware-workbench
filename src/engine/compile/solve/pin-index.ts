import type { DeclaredNet } from '../layout/types.js';

export const netOfPin = (nets: readonly DeclaredNet[]): Map<string, string> => {
  const map = new Map<string, string>();
  for (const net of nets) {
    for (const pin of net.pins) map.set(pin, net.name);
  }
  return map;
};
