// Symbolic CircuitDoc for EDA/PCB-authoritative netlists (`meta.layout: netlist`).
// The netlist is still authoritative for schematic drawing, even without a successful breadboard
// auto-place solve. Parts carry synthetic pin refs; declared nets are preserved verbatim.

import { allocId, createDoc, type CircuitDoc, type PartDoc } from '../../circuit.js';
import { PARTS, ensureGenericDip, pinIds } from '../../parts.js';
import type { Circuit } from '../layout/types.js';
import { bredbordDefForYamlType } from '../catalog/registry.js';
import { specValue } from '../intent/values.js';
import type { PartSpec } from '../intent/parts-from-spec.js';
import type { NetlistDoc } from '../intent/parse-doc.js';
import { docToNetlist } from '../intent/parse-doc.js';

const defIdFor = (ref: string, spec: PartSpec): string => {
  let mapped: string;
  try {
    mapped = bredbordDefForYamlType(spec.type, spec.part, spec.color ? { color: spec.color } : undefined);
  } catch {
    mapped = '';
  }
  if (mapped && PARTS[mapped]) return mapped;
  if (spec.type === 'dip') {
    const known = spec.part ? PARTS[spec.part] : undefined;
    const pins = spec.pins ?? (known?.kind === 'dip' ? known.pins : undefined);
    if (!pins) throw new Error(`${ref}: generic DIP needs \`pins\` to draw its schematic symbol`);
    return ensureGenericDip(spec.part ?? `DIP-${pins}`, pins);
  }
  if (mapped) return mapped;
  throw new Error(`${ref}: YAML part type "${spec.type}" has no schematic part definition`);
};

/** Build a drawable CircuitDoc for a desk-skipped netlist without requiring breadboard placement. */
export const emitNetlistCircuitDoc = (doc: NetlistDoc): { doc: CircuitDoc; layout: Circuit } => {
  const netlist = docToNetlist(doc, true);
  const out = createDoc();
  out.name = netlist.name;
  out.boards = [];
  out.parts = [];
  out.wires = [];

  for (const [ref, spec] of Object.entries(doc.parts ?? {})) {
    const def = defIdFor(ref, spec);
    const boardId = allocId(out, 'p');
    const part: PartDoc = {
      id: ref,
      def,
      // Synthetic pin holes unique per part/pin: declared nets provide connectivity, not desk clips.
      pins: pinIds(PARTS[def]!).map((pinId) => ({ board: boardId, hole: pinId })),
    };
    const value = specValue(spec);
    if (value !== undefined) part.value = value;
    if (spec.offBoard !== undefined) {
      part.x = spec.offBoard.x;
      part.z = spec.offBoard.z;
    }
    out.parts.push(part);
  }

  const declaredNets = Object.entries(doc.nets ?? {}).map(([name, pins]) => ({ name, pins: [...pins] }));
  out.compileMeta = {
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    declaredNets,
    ...(doc.unconnected === undefined ? {} : { unconnected: [...doc.unconnected] }),
    deskSkipped: true,
  };
  out.nextId = out.parts.length + 2;

  const layout: Circuit = {
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid: [],
    flexible: [],
    offBoard: [...netlist.offBoard],
    wires: [],
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  };
  return { doc: out, layout };
};
