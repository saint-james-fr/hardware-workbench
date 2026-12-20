// Selection context for bench debug: selected refs, declared/extracted nets and holes.

import type { CircuitDoc } from '../engine/circuit';
import { deskTraceFor } from '../engine/compile/analyze/desk-trace';
import { compilePinKey, declaredNetForPin } from '../engine/compile/analyze/pin-keys';
import { PARTS } from '../engine/parts';
import { partRef, wireRef } from '../shared/refs';

export type Pick = { kind: 'part' | 'wire' | 'board'; id: string } | { kind: string; id: string };

export type BenchSelectionContext = {
  refs: string[];
  nets: string[];
  holes: string[];
  summary: string;
};

const holeLabel = (board: string, hole: string): string => (board === 'b1' ? hole : `${board}:${hole}`);

/** Builds the copyable bench selection context from the desk document and current picks. */
export const benchSelectionContext = (doc: CircuitDoc, picks: readonly Pick[]): BenchSelectionContext => {
  const refs = new Set<string>();
  const nets = new Set<string>();
  const holes = new Set<string>();
  const desk = deskTraceFor(doc);

  for (const pick of picks) {
    if (pick.kind === 'part') {
      const part = doc.parts.find((p) => p.id === pick.id);
      if (!part) continue;
      refs.add(partRef(doc, part.id));
      const def = PARTS[part.def];
      for (const pin of part.pins) {
        holes.add(holeLabel(pin.board, pin.hole));
        if (pin.board === 'b1' || pin.board.startsWith('b')) holes.add(pin.hole);
      }
      if (def) {
        for (let i = 0; i < part.pins.length; i++) {
          const key = compilePinKey(part, def, i);
          const declared = declaredNetForPin(doc, key);
          if (declared) {
            nets.add(declared);
            continue;
          }
          if (desk) {
            const netId = desk.extraction.netOfPin.get(key);
            if (netId !== undefined) {
              const name = desk.netNames.get(netId);
              if (name) nets.add(name);
            }
          }
        }
      }
    } else if (pick.kind === 'wire') {
      const wire = doc.wires.find((w) => w.id === pick.id);
      if (!wire) continue;
      refs.add(wireRef(doc, wire.id));
      holes.add(holeLabel(wire.a.board, wire.a.hole));
      holes.add(holeLabel(wire.b.board, wire.b.hole));
    } else if (pick.kind === 'board') {
      refs.add(pick.id);
    }
  }
  const refList = [...refs];
  const netList = [...nets].sort();
  const holeList = [...holes].slice(0, 12);
  const summary = [...refList, ...netList].join(', ') || '(nothing selected)';
  return { refs: refList, nets: netList, holes: holeList, summary };
};
