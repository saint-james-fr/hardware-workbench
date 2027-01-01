import { holeExists, nodeId, optionsForBoard, type BoardOptions, type Hole } from '../board/layout.js';
import { boardHole, boardIdsInCircuit, endpointLabel } from '../layout/board-endpoint.js';
import { isBoardHole, type Circuit, type Endpoint } from '../layout/types.js';
import { pinHole } from '../layout/parts-types.js';

/**
 * Reconstruit les nets du montage à partir de la seule géométrie, comme on le
 * ferait au multimètre : quels trous une patte occupe, quels trous partagent une
 * strip, quels fils relient quoi. Ne sait rien des nets déclarés, ce qui lui
 * permet d'attraper aussi les erreurs du placeur.
 *
 * Seuls les **conducteurs** fusionnent : les strips de la planche et les fils.
 * Une résistance ou une LED relie deux nets sans les confondre.
 */

/** The conductor an endpoint sits on: a row of holes, a rail, or the terminal of a part off the board. */
export const nodeOf = (endpoint: Endpoint, options: BoardOptions): string => {
  if (!isBoardHole(endpoint)) return `off:${endpoint.ref}`;
  return `${endpoint.boardId}:${nodeId(endpoint.hole, optionsForBoard(options, endpoint.boardId))}`;
};

/** Is there such a hole on this desk? A wire to one that is not there joins nothing. */
export const isReal = (endpoint: Endpoint, options: BoardOptions): boolean =>
  !isBoardHole(endpoint) || holeExists(endpoint.boardId, endpoint.hole, options);

class UnionFind {
  readonly #parent = new Map<string, string>();

  find(node: string): string {
    const parent = this.#parent.get(node);
    if (parent === undefined) {
      this.#parent.set(node, node);
      return node;
    }
    if (parent === node) return node;
    const root = this.find(parent);
    this.#parent.set(node, root);
    return root;
  }

  union(a: string, b: string): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.#parent.set(rootA, rootB);
  }
}

export type ExtractedNet = {
  /** Nœud racine : un identifiant stable, pas un nom de net. */
  id: string;
  /** Trous et bornes qui composent le nœud, en notation planche. */
  nodes: string[];
  /** Pattes qui y aboutissent, en notation `U1.14`. */
  pins: string[];
};

export type Extraction = {
  nets: ExtractedNet[];
  /** `U1.14` → identifiant du nœud où la patte aboutit. */
  netOfPin: Map<string, string>;
  /** `30e`, `top+12`, `J1.tip` → identifiant du nœud. */
  netOfNode: Map<string, string>;
  /** Pattes déclarées par un boîtier mais posées dans aucun trou. */
  unplaced: string[];
};

/** Where every pin of the circuit is, and the pins that are in no hole of the desk. */
export const terminalsOf = (
  circuit: Circuit,
  options: BoardOptions = {},
): { terminals: { endpoint: Endpoint; pin: string }[]; unplaced: string[] } => {
  const unplaced: string[] = [];
  const terminals: { endpoint: Endpoint; pin: string }[] = [];
  const place = (boardId: string, hole: Hole, pin: string): void => {
    if (holeExists(boardId, hole, options)) terminals.push({ endpoint: boardHole(boardId, hole), pin });
    else unplaced.push(pin);
  };

  for (const placement of circuit.rigid) {
    for (const pin of placement.def.pins) {
      const ref = `${placement.ref}.${pin.id}`;
      try {
        place(placement.boardId, pinHole(placement, pin.id), ref);
      } catch {
        unplaced.push(ref);
      }
    }
  }
  for (const item of circuit.flexible) {
    item.at.forEach((hole, i) => place(item.boardId, hole, `${item.ref}.${item.def.leads[i]}`));
  }
  for (const part of circuit.offBoard) {
    for (const terminal of part.terminals) {
      terminals.push({
        endpoint: { kind: 'off-board', ref: `${part.ref}.${terminal}` },
        pin: `${part.ref}.${terminal}`,
      });
    }
  }
  return { terminals, unplaced };
};

export const extractNets = (circuit: Circuit, options: BoardOptions = {}): Extraction => {
  const scopedLabels = boardIdsInCircuit(circuit).size > 1;
  const sets = new UnionFind();
  const pinsAtNode = new Map<string, string[]>();
  const holesOfNode = new Map<string, Set<string>>();

  const record = (endpoint: Endpoint, pin: string | null) => {
    const node = sets.find(nodeOf(endpoint, options));
    if (pin !== null) pinsAtNode.set(node, [...(pinsAtNode.get(node) ?? []), pin]);
    const label = endpointLabel(endpoint, scopedLabels);
    holesOfNode.set(node, (holesOfNode.get(node) ?? new Set()).add(label));
  };

  const wires = circuit.wires.filter((wire) => isReal(wire.from, options) && isReal(wire.to, options));
  for (const wire of wires) {
    sets.union(nodeOf(wire.from, options), nodeOf(wire.to, options));
  }

  const { terminals, unplaced } = terminalsOf(circuit, options);
  for (const { endpoint, pin } of terminals) record(endpoint, pin);
  for (const wire of wires) {
    record(wire.from, null);
    record(wire.to, null);
  }

  const netOfPin = new Map<string, string>();
  const nets: ExtractedNet[] = [];
  for (const [node, pins] of pinsAtNode) {
    const id = sets.find(node);
    for (const pin of pins) netOfPin.set(pin, id);
  }
  const byRoot = new Map<string, ExtractedNet>();
  for (const [node, labels] of holesOfNode) {
    const id = sets.find(node);
    const net = byRoot.get(id) ?? { id, nodes: [], pins: [] };
    net.nodes.push(...labels);
    byRoot.set(id, net);
  }
  for (const [pin, id] of netOfPin) byRoot.get(id)?.pins.push(pin);
  const netOfNode = new Map<string, string>();
  for (const net of byRoot.values()) {
    net.nodes.sort();
    net.pins.sort();
    for (const node of net.nodes) netOfNode.set(node, net.id);
    nets.push(net);
  }

  return { nets, netOfPin, netOfNode, unplaced };
};
