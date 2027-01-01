// Reference names, as on a schematic: R1, U2, D3, W4, P1. Numbered by the order things were added to
// the circuit, per letter, so they stay put while the circuit is edited elsewhere.

import type { CircuitDoc } from '../engine/circuit';
import { PARTS, type PartDef } from '../engine/parts';

/** The letters a kind of part goes by. */
export function refPrefix(def: PartDef): string {
  switch (def.kind) {
    case 'dip':
    case 'nano':
    case 'pico':
    case 'sip':
    case 'lcd':
      return 'U';
    case 'resistor':
      return 'R';
    case 'network':
      return 'RN';
    case 'capacitor':
      return 'C';
    case 'led':
    case 'diode':
      return 'D';
    case 'transistor':
      return 'Q';
    case 'pot':
      return 'RV';
    case 'button':
    case 'slide':
    case 'pushswitch':
    case 'dipswitch':
      return 'S';
    case 'display':
    case 'bargraph':
      return 'DS';
    case 'power':
      return 'PS';
    case 'jack':
      return 'J';
  }
}

const numberIn = (ids: readonly string[], id: string): number => ids.indexOf(id) + 1;

/** Parts placed on the desk get ids like `p3` (`allocId`); every other id is a reference someone gave. */
const DESK_ID = /^[a-z]+\d+$/;
const IMPORTED_REF = /^[A-Z]+\d+$/;

/** A part that brought its own name from a netlist (`U10`, `PICO`, `Rpd`) keeps it. */
const hasOwnName = (doc: CircuitDoc, id: string): boolean =>
  IMPORTED_REF.test(id) || (doc.compileMeta !== undefined && !DESK_ID.test(id));

/** The names of the other parts with these letters, and the next free one: a number in use is skipped. */
function numbered(doc: CircuitDoc, prefix: string): { refs: Map<string, string>; next: string } {
  const taken = new Set(doc.parts.filter((p) => hasOwnName(doc, p.id)).map((p) => p.id));
  const refs = new Map<string, string>();
  let n = 0;
  const free = (): string => {
    do n++;
    while (taken.has(`${prefix}${n}`));
    return `${prefix}${n}`;
  };
  for (const part of doc.parts) {
    const def = PARTS[part.def];
    if (def && refPrefix(def) === prefix && !taken.has(part.id)) refs.set(part.id, free());
  }
  return { refs, next: free() };
}

/** A part's reference name, from its place among the parts with the same letters. */
export function partRef(doc: CircuitDoc, id: string): string {
  const part = doc.parts.find((p) => p.id === id);
  const def = part && PARTS[part.def];
  if (!def) return '';
  return hasOwnName(doc, id) ? id : numbered(doc, refPrefix(def)).refs.get(id)!;
}

/** The name the next part of this kind would get. */
export function nextRef(doc: CircuitDoc, def: PartDef): string {
  const prefix = refPrefix(def);
  // Power modules share PS with bench supplies; they count first.
  if (prefix === 'PS')
    return `PS${doc.parts.filter((p) => PARTS[p.def]?.kind === 'power').length + (doc.supplies?.length ?? 0) + 1}`;
  return numbered(doc, prefix).next;
}

export function wireRef(doc: CircuitDoc, id: string): string {
  return `W${numberIn(
    doc.wires.map((w) => w.id),
    id,
  )}`;
}

export function probeRef(doc: CircuitDoc, id: string): string {
  return `P${numberIn(
    (doc.probes ?? []).map((p) => p.id),
    id,
  )}`;
}

export function supplyRef(doc: CircuitDoc, id: string): string {
  const modules = doc.parts.filter((p) => PARTS[p.def]?.kind === 'power').length;
  return `PS${
    modules +
    numberIn(
      (doc.supplies ?? []).map((s) => s.id),
      id,
    )
  }`;
}

export const meterRef = (doc: CircuitDoc, id: string): string =>
  `M${numberIn(
    (doc.meters ?? []).map((m) => m.id),
    id,
  )}`;

export const scopeRef = (doc: CircuitDoc, id: string): string =>
  `OS${numberIn(
    (doc.scopes ?? []).map((m) => m.id),
    id,
  )}`;
