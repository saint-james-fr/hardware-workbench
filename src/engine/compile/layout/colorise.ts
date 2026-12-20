import type { Extraction } from '../lvs/extract.js';
import { boardIdsInCircuit, endpointLabel } from './board-endpoint.js';
import { roleForNet } from '../layout/net-colors.js';
import type { Circuit } from './types.js';

/**
 * Donne à chaque fil la couleur de son net — pas celle qu'on aurait choisie en
 * l'écrivant, celle du net que l'extracteur a effectivement trouvé au bout.
 * Un fil rouge l'est donc parce qu'il porte vraiment l'alimentation.
 */
export const withWireRoles = (
  circuit: Circuit,
  extraction: Extraction,
  names: ReadonlyMap<string, string>,
): Circuit => {
  const scoped = boardIdsInCircuit(circuit).size > 1;
  return {
    ...circuit,
    wires: circuit.wires.map((wire) => {
      const id = extraction.netOfNode.get(endpointLabel(wire.from, scoped));
      return { ...wire, role: roleForNet(id === undefined ? undefined : names.get(id)) };
    }),
  };
};
