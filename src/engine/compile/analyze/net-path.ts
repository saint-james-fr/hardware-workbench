import { holeKey, sameHole, type CircuitDoc, type HoleRef, type Id } from '../../circuit.js';
import { PARTS } from '../../parts.js';
import type { BoardOptions } from '../board/layout.js';
import { formatHole, nodeId } from '../board/layout.js';
import { LOWER_ROWS, UPPER_ROWS } from '../board/spec.js';
import { boardHole, boardIdsInCircuit, endpointLabel } from '../layout/board-endpoint.js';
import { pinHole } from '../layout/parts-types.js';
import { isBoardHole, type Circuit, type Endpoint } from '../layout/types.js';
import { parseHole, parsePinRef } from '../intent/hole-ref.js';
import type { DeskTrace } from './desk-trace.js';
import { holeLabelForPinKey } from './pin-keys.js';
import { isOffBoardLabel, isUnplacedLabel, splitHoleLabel } from './hole-labels.js';
import { compileHoleToRef } from '../emit/holes.js';

const labelOfEndpoint = (circuit: Circuit, endpoint: Endpoint): string => {
  const scoped = boardIdsInCircuit(circuit).size > 1;
  return endpointLabel(endpoint, scoped);
};

const graphNodeForLabel = (label: string, boardOpts: BoardOptions): string | null => {
  if (isOffBoardLabel(label)) return null;
  if (isUnplacedLabel(label) || label === '—') return null;
  if (/^\w[\w-]*\.\w+$/.test(label)) return `off:${label}`;
  const { board, hole } = splitHoleLabel(label);
  try {
    const node = nodeId(parseHole(hole), boardOpts);
    return board === null ? node : `${board}:${node}`;
  } catch {
    return null;
  }
};

const graphNodeForEndpoint = (endpoint: Endpoint, boardOpts: BoardOptions): string => {
  if (!isBoardHole(endpoint)) return `off:${endpoint.ref}`;
  return `${endpoint.boardId}:${nodeId(endpoint.hole, boardOpts)}`;
};

const graphNodeForPin = (circuit: Circuit, desk: DeskTrace, pinKey: string): string | null => {
  const hole = holeLabelForPinKey(circuit, pinKey);
  if (isOffBoardLabel(hole)) return `off:${pinKey}`;
  if (isUnplacedLabel(hole)) return null;

  try {
    const { part, pin } = parsePinRef(pinKey);
    const rigid = circuit.rigid.find((p) => p.ref === part);
    if (rigid !== undefined) {
      return graphNodeForEndpoint(boardHole(rigid.boardId, pinHole(rigid, pin)), desk.boardOpts);
    }
    const flex = circuit.flexible.find((p) => p.ref === part);
    if (flex !== undefined) {
      const index = flex.def.leads.indexOf(pin as (typeof flex.def.leads)[number]);
      if (index >= 0) {
        return graphNodeForEndpoint(boardHole(flex.boardId, flex.at[index]!), desk.boardOpts);
      }
    }
  } catch {
    /* fallback */
  }
  return graphNodeForLabel(hole, desk.boardOpts);
};

type WireEdge = { from: string; to: string };
export type StripSegment = { from: string; to: string };

/** Breadboard strips on this net: adjacent hole pairs along each conducting row (no jumper YAML). */
export const stripSegmentsOnExtractedNet = (desk: DeskTrace, pinKey: string): StripSegment[] => {
  const netId = desk.extraction.netOfPin.get(pinKey);
  if (netId === undefined) return [];
  const extracted = desk.extraction.nets.find((n) => n.id === netId);
  if (!extracted) return [];

  const byNode = new Map<string, string[]>();
  for (const label of extracted.nodes) {
    if (label.includes('.')) continue;
    const nid = graphNodeForLabel(label, desk.boardOpts);
    if (nid === null || nid.startsWith('off:')) continue;
    byNode.set(nid, [...(byNode.get(nid) ?? []), label]);
  }

  const segments: StripSegment[] = [];
  for (const [nid, labels] of byNode) {
    // `board:12u` when the circuit uses several boards: the labels of the segments keep their board.
    const { board } = splitHoleLabel(labels[0]!);
    const scope = board === null ? '' : `${board}>`;
    const node = board === null ? nid : nid.slice(board.length + 1);
    const main = /^(\d+)(u|l)$/.exec(node);
    if (main !== null) {
      const col = main[1];
      const rows = main[2] === 'u' ? UPPER_ROWS : LOWER_ROWS;
      for (let i = 0; i < rows.length - 1; i++) {
        segments.push({ from: `${scope}${col}${rows[i]}`, to: `${scope}${col}${rows[i + 1]}` });
      }
      continue;
    }
    if (!node.startsWith('rail:')) continue;
    const holes = labels
      .map((label) => {
        try {
          return parseHole(splitHoleLabel(label).hole);
        } catch {
          return null;
        }
      })
      .filter((h): h is Extract<ReturnType<typeof parseHole>, { kind: 'rail' }> => h !== null && h.kind === 'rail')
      .sort((a, b) => a.index - b.index);
    for (let i = 0; i < holes.length - 1; i++) {
      segments.push({
        from: scope + formatHole(holes[i]!),
        to: scope + formatHole(holes[i + 1]!),
      });
    }
  }
  return segments;
};

/** The desk hole (or jack terminal) of a label of this circuit; null for what is in no hole. */
const refOfLabel = (circuit: Circuit, label: string): HoleRef | null => {
  if (isOffBoardLabel(label) || isUnplacedLabel(label) || label === '—') return null;
  const dot = label.indexOf('.');
  if (dot >= 0) return { board: label.slice(0, dot), hole: label.slice(dot + 1) };
  const { board, hole } = splitHoleLabel(label);
  // Without a board in the label, the circuit uses only one.
  const boardId = board ?? [...boardIdsInCircuit(circuit)][0];
  if (boardId === undefined) return null;
  try {
    return compileHoleToRef(parseHole(hole), boardId);
  } catch {
    return null;
  }
};

const stripSegmentsToRefs = (circuit: Circuit, segments: readonly StripSegment[]): { a: HoleRef; b: HoleRef }[] =>
  segments.flatMap(({ from, to }) => {
    const a = refOfLabel(circuit, from);
    const b = refOfLabel(circuit, to);
    return a && b ? [{ a, b }] : [];
  });

const buildWireGraph = (circuit: Circuit, boardOpts: BoardOptions): Map<string, { peer: string; wire: WireEdge }[]> => {
  const adj = new Map<string, { peer: string; wire: WireEdge }[]>();
  const link = (a: string, b: string, wire: WireEdge): void => {
    const la = adj.get(a) ?? [];
    la.push({ peer: b, wire });
    adj.set(a, la);
  };
  for (const w of circuit.wires) {
    const from = labelOfEndpoint(circuit, w.from);
    const to = labelOfEndpoint(circuit, w.to);
    const na = graphNodeForEndpoint(w.from, boardOpts);
    const nb = graphNodeForEndpoint(w.to, boardOpts);
    const edge = { from, to };
    if (na !== nb) {
      link(na, nb, edge);
      link(nb, na, edge);
    }
  }
  return adj;
};

export type NetPath = {
  wires: WireEdge[];
  /** Hole / terminal labels along the path (compile notation). */
  nodes: string[];
};

export const pathBetweenPins = (desk: DeskTrace, fromPinKey: string, toPinKey: string): NetPath | null => {
  const start = graphNodeForPin(desk.circuit, desk, fromPinKey);
  const goal = graphNodeForPin(desk.circuit, desk, toPinKey);
  if (start === null || goal === null) return null;
  if (start === goal) {
    return {
      wires: [],
      nodes: [holeLabelForPinKey(desk.circuit, fromPinKey), holeLabelForPinKey(desk.circuit, toPinKey)],
    };
  }
  const adj = buildWireGraph(desk.circuit, desk.boardOpts);
  const prev = new Map<string, { node: string; wire: WireEdge }>();
  const q = [start];
  const seen = new Set([start]);
  while (q.length > 0) {
    const cur = q.shift()!;
    if (cur === goal) break;
    for (const { peer, wire } of adj.get(cur) ?? []) {
      if (seen.has(peer)) continue;
      seen.add(peer);
      prev.set(peer, { node: cur, wire });
      q.push(peer);
    }
  }
  if (!seen.has(goal)) return null;
  const wires: WireEdge[] = [];
  let n = goal;
  while (n !== start) {
    const p = prev.get(n);
    if (!p) return null;
    wires.unshift(p.wire);
    n = p.node;
  }
  const nodes = new Set<string>([
    holeLabelForPinKey(desk.circuit, fromPinKey),
    holeLabelForPinKey(desk.circuit, toPinKey),
  ]);
  for (const w of wires) {
    nodes.add(w.from);
    nodes.add(w.to);
  }
  return { wires, nodes: [...nodes] };
};

const netIdOfLabel = (desk: DeskTrace, label: string): string | undefined => {
  const byNode = desk.extraction.netOfNode.get(label);
  if (byNode !== undefined) return byNode;
  if (/^\w[\w-]*\.\w+$/.test(label)) return desk.extraction.netOfPin.get(label);
  return undefined;
};

export const wiresOnExtractedNet = (desk: DeskTrace, pinKey: string): WireEdge[] => {
  const netId = desk.extraction.netOfPin.get(pinKey);
  if (netId === undefined) return [];
  const wires: WireEdge[] = [];
  for (const w of desk.circuit.wires) {
    const from = labelOfEndpoint(desk.circuit, w.from);
    const to = labelOfEndpoint(desk.circuit, w.to);
    if (netIdOfLabel(desk, from) === netId && netIdOfLabel(desk, to) === netId) {
      wires.push({ from, to });
    }
  }
  return wires;
};

export const netPathForExtractedNet = (desk: DeskTrace, pinKey: string): NetPath | null => {
  const netId = desk.extraction.netOfPin.get(pinKey);
  if (netId === undefined) return null;
  const extracted = desk.extraction.nets.find((n) => n.id === netId);
  if (!extracted) return null;
  return { wires: wiresOnExtractedNet(desk, pinKey), nodes: [...extracted.nodes] };
};

export const netFocusForPin = (
  desk: DeskTrace,
  doc: CircuitDoc,
  pinKey: string,
): {
  wireIds: Id[];
  holes: HoleRef[];
  strips: { a: HoleRef; b: HoleRef }[];
  pins: { id: Id; pin: number }[];
} | null => {
  const path = netPathForExtractedNet(desk, pinKey);
  if (!path) return null;
  const pins = partPinsFromCompileKeys(doc, [pinKey]);
  if (!pins.length) return null;
  const strips = stripSegmentsToRefs(desk.circuit, stripSegmentsOnExtractedNet(desk, pinKey));
  return {
    wireIds: deskWireIdsForPath(desk.circuit, doc, path),
    holes: holeRefsOnPath(desk.circuit, path),
    strips,
    pins,
  };
};

const deskWireIdsForPath = (circuit: Circuit, doc: CircuitDoc, path: NetPath): Id[] =>
  path.wires.flatMap((edge) => {
    const from = refOfLabel(circuit, edge.from);
    const to = refOfLabel(circuit, edge.to);
    if (!from || !to) return [];
    const wire = doc.wires.find(
      (w) => (sameHole(w.a, from) && sameHole(w.b, to)) || (sameHole(w.a, to) && sameHole(w.b, from)),
    );
    return wire ? [wire.id] : [];
  });

/** Holes of the boards only: jack terminals are not lit as holes. */
const holeRefsOnPath = (circuit: Circuit, path: NetPath): HoleRef[] => {
  const labels = [...path.nodes, ...path.wires.flatMap((w) => [w.from, w.to])].filter((l) => !l.includes('.'));
  const refs = labels.flatMap((l) => refOfLabel(circuit, l) ?? []);
  return [...new Map(refs.map((ref) => [holeKey(ref), ref])).values()];
};

export const partPinsFromCompileKeys = (doc: CircuitDoc, pinKeys: readonly string[]): { id: Id; pin: number }[] => {
  const out: { id: Id; pin: number }[] = [];
  for (const pinKey of pinKeys) {
    const dot = pinKey.indexOf('.');
    if (dot < 0) continue;
    const id = pinKey.slice(0, dot);
    const tail = pinKey.slice(dot + 1);
    const part = doc.parts.find((p) => p.id === id);
    if (!part) continue;
    const def = PARTS[part.def];
    if (!def) continue;
    let pin = 0;
    switch (def.kind) {
      case 'led':
      case 'diode':
        pin = tail === 'a' ? 0 : 1;
        break;
      case 'jack':
        pin = def.pinNames.indexOf(tail);
        if (pin < 0) continue;
        break;
      default:
        pin = Number(tail) - 1;
        if (!Number.isFinite(pin) || pin < 0) continue;
    }
    out.push({ id, pin });
  }
  return out;
};
