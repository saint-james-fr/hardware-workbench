// Current flow on wires: per-net Laplacian distribution of solved pin currents across
// jumper wires and board strips/rails. KCL-exact on loops (unlike a spanning-tree push).

import { boardSpec } from '../breadboard';
import { holeKey, type CircuitDoc, type HoleRef, type Id, type WireDoc } from '../circuit';

/** A solved component current attached to a simulator part. */
export type FlowRef =
  | { kind: 'branch'; index: number; pins: readonly [number, number] }
  | { kind: 'diode'; index: number; pins: readonly [number, number] }
  | { kind: 'transistor'; index: number };

export type FlowEdge = {
  id: string;
  /** Node keys (`board:hole`). */
  a: string;
  b: string;
  kind: 'wire' | 'strip';
  conductance: number;
  wireId?: Id;
};

export type FlowGraph = {
  nodes: string[];
  edges: FlowEdge[];
};

export type FlowCurrents = {
  /** Signed current along each jumper wire, amps: positive flows from wire.a to wire.b. */
  wires: Map<Id, number>;
  /** Signed current along internal strip/rail segment edges (a to b). */
  strips: Map<string, number>;
  /** All edge currents by edge id. */
  edges: Map<string, number>;
  graph: FlowGraph;
};

/** A solved internal strip/rail segment with its hole endpoints, for overlay rendering. */
export interface FlowStripSegment {
  id: string;
  a: HoleRef;
  b: HoleRef;
  current: number;
}

/** Caches expensive Laplacian flow solves; a new key means something relevant changed. */
export class FlowCache {
  private key = '';
  private cached: FlowCurrents | null = null;
  /** Number of solves actually run (useful for tests and perf checks). */
  solves = 0;

  resolve(key: string, compute: () => FlowCurrents): { flow: FlowCurrents; recomputed: boolean } {
    if (this.cached && this.key === key) return { flow: this.cached, recomputed: false };
    const flow = compute();
    this.cached = flow;
    this.key = key;
    this.solves++;
    return { flow, recomputed: true };
  }

  clear(): void {
    this.key = '';
    this.cached = null;
  }
}

/**
 * Cache key for current-flow solves: recompute on any rebuild (`generation`), when the circuit
 * settles, and at most 5 Hz while it is actively changing (time bucket).
 */
export const flowCacheKey = (
  generation: number,
  active: boolean,
  settled: boolean,
  time: number,
): string => `${generation}:${active ? 1 : 0}:${settled ? 1 : 0}:${active ? Math.floor(time * 5) : 0}`;

/** Currents below this (1 µA) are hidden from the flow animation. */
export const FLOW_MIN_CURRENT = 1e-6;

/** Dots per second along a wire, log-scaled between µA and tens of mA. */
export const flowSpeed = (current: number, base = 8): number => {
  const amps = Math.abs(current);
  if (amps < FLOW_MIN_CURRENT) return 0;
  const speed = base * Math.log10(1 + amps / 1e-6);
  return Math.max(4, Math.min(90, speed));
};

/** Occupied holes of a document (part pins, wire ends, supply terminals). */
const occupiedHoles = (doc: CircuitDoc): Set<string> => {
  const out = new Set<string>();
  for (const part of doc.parts) for (const pin of part.pins) out.add(holeKey(pin));
  for (const wire of doc.wires) {
    out.add(holeKey(wire.a));
    out.add(holeKey(wire.b));
  }
  for (const supply of doc.supplies ?? []) {
    out.add(`${supply.id}:+`);
    out.add(`${supply.id}:-`);
  }
  return out;
};

/** Graph of occupied holes: jumper wires + board strips/rails between occupied holes. */
export const buildFlowGraph = (doc: CircuitDoc): FlowGraph => {
  const edges: FlowEdge[] = [];
  const nodes = new Set<string>();
  for (const wire of doc.wires) {
    const a = holeKey(wire.a);
    const b = holeKey(wire.b);
    nodes.add(a);
    nodes.add(b);
    if (a === b) continue;
    edges.push({ id: `wire:${wire.id}`, a, b, kind: 'wire', conductance: 1, wireId: wire.id });
  }
  const occupied = occupiedHoles(doc);
  for (const board of doc.boards) {
    let spec;
    try {
      spec = boardSpec(board.type);
    } catch {
      continue;
    }
    for (const group of spec.groups) {
      // Occupied holes of this physical strip/rail, in board order.
      const holes = group
        .map((i) => spec.holes[i]!)
        .filter((h) => occupied.has(`${board.id}:${h.name}`))
        .sort((x, y) => x.index - y.index);
      for (let i = 1; i < holes.length; i++) {
        const h1 = holes[i - 1]!;
        const h2 = holes[i]!;
        const a = `${board.id}:${h1.name}`;
        const b = `${board.id}:${h2.name}`;
        nodes.add(a);
        nodes.add(b);
        edges.push({
          id: `strip:${board.id}:${h1.name}->${h2.name}`,
          a,
          b,
          kind: 'strip',
          conductance: 1,
        });
      }
    }
  }
  return { nodes: [...nodes], edges };
};

/** Solves a dense linear system A x = b with partial pivoting (small graphs only). */
const solveLinearSystem = (A: number[][], b: number[]): number[] => {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[pivot]![col]!)) pivot = r;
    if (Math.abs(M[pivot]![col]!) < 1e-14) continue;
    if (pivot !== col) [M[col], M[pivot]] = [M[pivot]!, M[col]!];
    const p = M[col]![col]!;
    for (let c = col; c <= n; c++) M[col]![c] = M[col]![c]! / p;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]!;
      if (f === 0) continue;
      for (let c = col; c <= n; c++) M[r]![c] = M[r]![c]! - f * M[col]![c]!;
    }
  }
  return M.map((row) => row[n]!);
};

/**
 * Distributes injections (amps entering each hole from its components, positive = into the hole)
 * over the graph's edges by solving L·φ = I per connected component, grounding one node each.
 * Returns edge current = g·(φ_a − φ_b), positive a→b.
 */
export const solveFlowCurrents = (
  graph: FlowGraph,
  injections: ReadonlyMap<string, number>,
): Map<string, number> => {
  const out = new Map<string, number>();
  if (!graph.edges.length) return out;
  const index = new Map<string, number>();
  const nodeList: string[] = [];
  const addNode = (key: string): number => {
    let i = index.get(key);
    if (i === undefined) {
      i = nodeList.length;
      index.set(key, i);
      nodeList.push(key);
    }
    return i;
  };
  for (const key of graph.nodes) addNode(key);
  for (const key of injections.keys()) addNode(key);
  const edges = graph.edges.map((e) => ({ a: addNode(e.a), b: addNode(e.b), e }));
  const n = nodeList.length;
  if (!n) return out;

  // Connected components via BFS on the edge graph.
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const { a, b } of edges) {
    adj[a]!.push(b);
    adj[b]!.push(a);
  }
  const seen = new Uint8Array(n);
  for (let start = 0; start < n; start++) {
    if (seen[start]) continue;
    const comp: number[] = [];
    const queue = [start];
    seen[start] = 1;
    while (queue.length) {
      const v = queue.pop()!;
      comp.push(v);
      for (const w of adj[v]!) if (!seen[w]) (seen[w] = 1), queue.push(w);
    }
    if (comp.length < 2) continue;
    // Ground the last node of the component; solve over the rest.
    const local = new Map<number, number>();
    comp.forEach((v, i) => local.set(v, i));
    const m = comp.length - 1;
    const A: number[][] = Array.from({ length: m }, () => new Array<number>(m).fill(0));
    const rhs = new Array<number>(m).fill(0);
    for (let i = 0; i < m; i++) rhs[i] = injections.get(nodeList[comp[i]!]!) ?? 0;
    for (const { a, b, e } of edges) {
      if (!local.has(a)) continue;
      const ia = local.get(a)!;
      const ib = local.get(b)!;
      if (ia < m) {
        A[ia]![ia] = A[ia]![ia]! + e.conductance;
        if (ib < m) A[ia]![ib] = A[ia]![ib]! - e.conductance;
      }
      if (ib < m) {
        A[ib]![ib] = A[ib]![ib]! + e.conductance;
        if (ia < m) A[ib]![ia] = A[ib]![ia]! - e.conductance;
      }
    }
    const sol = solveLinearSystem(A, rhs);
    const phi = new Map<number, number>();
    for (let i = 0; i < m; i++) phi.set(comp[i]!, sol[i]!);
    for (const v of comp) if (!phi.has(v)) phi.set(v, 0);
    for (const { a, b, e } of edges) {
      if (!local.has(a)) continue;
      const diff = (phi.get(a) ?? 0) - (phi.get(b) ?? 0);
      out.set(e.id, e.conductance * diff);
    }
  }
  return out;
};

/** Build the graph and solve the named wire currents from per-hole injections. */
export const computeFlowCurrents = (
  doc: CircuitDoc,
  injections: ReadonlyMap<string, number>,
): FlowCurrents => {
  const graph = buildFlowGraph(doc);
  const edges = solveFlowCurrents(graph, injections);
  const wires = new Map<Id, number>();
  const strips = new Map<string, number>();
  for (const edge of graph.edges) {
    const value = edges.get(edge.id) ?? 0;
    if (edge.kind === 'wire' && edge.wireId) wires.set(edge.wireId, value);
    else if (edge.kind === 'strip') strips.set(edge.id, value);
  }
  return { wires, strips, edges, graph };
};

/** Internal strip/rail segments with solved current and hole endpoints, for flow overlay rendering. */
export const flowStripSegments = (flow: FlowCurrents): FlowStripSegment[] => {
  const out: FlowStripSegment[] = [];
  for (const edge of flow.graph.edges) {
    if (edge.kind !== 'strip') continue;
    const cut = edge.a.indexOf(':');
    const cutB = edge.b.indexOf(':');
    if (cut <= 0 || cutB <= 0) continue;
    const current = flow.edges.get(edge.id) ?? flow.strips.get(edge.id) ?? 0;
    out.push({
      id: edge.id,
      a: { board: edge.a.slice(0, cut), hole: edge.a.slice(cut + 1) },
      b: { board: edge.b.slice(0, cutB), hole: edge.b.slice(cutB + 1) },
      current,
    });
  }
  return out;
};

/** Build a plain wire list matching the current map (for tests). */
export const wireCurrents = (doc: CircuitDoc, currents: Map<Id, number>): Map<Id, number> => {
  const out = new Map<Id, number>();
  for (const wire of doc.wires) out.set(wire.id, currents.get(wire.id) ?? 0);
  return out;
};

export type { HoleRef, WireDoc };
