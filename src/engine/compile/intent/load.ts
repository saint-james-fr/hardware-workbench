import { parse as parseYaml } from 'yaml';
import { boardHole, endpointLabel } from '../layout/board-endpoint.js';
import {
  isBoardHole,
  type Circuit,
  type Endpoint,
  type FlexibleItem,
  type OffBoardPart,
  type WirePlacement,
} from '../layout/types.js';
import { terminalsOf } from '../lvs/extract.js';
import { solveIncremental, solveNetlist } from '../solve/index.js';
import { SOLVE_BOARD_ID, type Netlist } from '../solve/netlist.js';
import { nodeId, optionsForBoard } from '../board/layout.js';
import { NetlistError } from './errors.js';
import { parseBoardScopedHole } from './hole-ref.js';
import {
  defaultBoardIdFromDoc,
  deskBoardCount,
  docToNetlist,
  isNetlistOnly,
  profileForBoardId,
  unpackPlacement,
  type NetlistDoc,
  type PlacementValue,
} from './parse-doc.js';
import { isDeskPinned } from './desk-policy.js';
import { FLEXIBLE_TYPES, RIGID_TYPES, flexibleDef, rigidDef, type PartSpec } from './parts-from-spec.js';
import type { RigidPlacement } from '../layout/parts-types.js';

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

/** The solver works on `b1`: the main board is swapped onto it, and back with the same function. */
const solveIds =
  (doc: NetlistDoc): ((id: string) => string) =>
  (id) => {
    const main = defaultBoardIdFromDoc(doc);
    return id === main ? SOLVE_BOARD_ID : id === SOLVE_BOARD_ID ? main : id;
  };

const renameBoards = (circuit: Circuit, rename: (id: string) => string): Circuit => {
  const end = (endpoint: Endpoint): Endpoint =>
    isBoardHole(endpoint) ? boardHole(rename(endpoint.boardId), endpoint.hole) : endpoint;
  return {
    ...circuit,
    rigid: circuit.rigid.map((p) => ({ ...p, boardId: rename(p.boardId) })),
    flexible: circuit.flexible.map((f) => ({ ...f, boardId: rename(f.boardId) })),
    wires: circuit.wires.map((w) => ({ ...w, from: end(w.from), to: end(w.to) })),
  };
};

const forSolver = (netlist: Netlist, rename: (id: string) => string): Netlist => ({
  ...netlist,
  board: {
    ...netlist.board,
    boards: new Map([...(netlist.board.boards ?? [])].map(([id, type]) => [rename(id), type])),
  },
});

const circuitFromDoc = (doc: NetlistDoc): Circuit => {
  if (isNetlistOnly(doc)) {
    const rename = solveIds(doc);
    return renameBoards(solveNetlist(forSolver(docToNetlist(doc), rename)), rename);
  }
  return isDeskPinned(doc) ? reconcileDeskLayout(doc) : writtenLayout(doc, fail);
};

type PlacedPart = { rigid: RigidPlacement } | { flexible: FlexibleItem };

/** One part where the YAML puts it. */
const readPart = (doc: NetlistDoc, ref: string, spec: PartSpec, where: PlacementValue): PlacedPart => {
  const profileOf = (id: string) => profileForBoardId(doc, id);
  const defaultBoardId = defaultBoardIdFromDoc(doc);
  const { boardId, at } = unpackPlacement(where, defaultBoardId);
  if (RIGID_TYPES.has(spec.type)) {
    if (typeof at !== 'string') fail('place this package with one anchor hole, for example "30f"');
    const { boardId: on, hole } = parseBoardScopedHole(at, boardId, profileOf);
    if (hole.kind === 'rail') fail('the anchor must be in the main area, not on a rail');
    return { rigid: { ref, def: rigidDef(ref, spec), boardId: on, anchor: hole } };
  }
  if (!FLEXIBLE_TYPES.has(spec.type)) fail(`unknown part type "${spec.type}"`);
  const [first, second] = at;
  if (!Array.isArray(at) || at.length !== 2 || first === undefined || second === undefined) {
    fail('place this part with its two holes, for example "[31j, bottom-27]"');
  }
  const a = parseBoardScopedHole(first, boardId, profileOf);
  const b = parseBoardScopedHole(second, boardId, profileOf);
  if (a.boardId !== b.boardId) fail('both leads must be on the same board');
  const { def, render } = flexibleDef(ref, spec);
  return { flexible: { ref, def, boardId: a.boardId, at: [a.hole, b.hole], render } };
};

const readWire = (
  doc: NetlistDoc,
  [from, to, mode]: [string, string, 'solder'?],
  terminals: ReadonlySet<string>,
): WirePlacement => {
  if (from === undefined || to === undefined) fail('two ends are needed');
  const end = (text: string): Endpoint => {
    if (terminals.has(text)) return { kind: 'off-board', ref: text };
    if (/^[A-Za-z_][\w-]*\.[\w+-]+$/.test(text)) fail(`there is no terminal ${text}`);
    const { boardId, hole } = parseBoardScopedHole(text, defaultBoardIdFromDoc(doc), (id) =>
      profileForBoardId(doc, id),
    );
    return boardHole(boardId, hole);
  };
  return { from: end(from), to: end(to), role: 'signal', ...(mode === 'solder' ? { solder: true } : {}) };
};

/**
 * Exactly what the layout says, nothing placed or routed. What cannot be read goes to `problem`: it throws,
 * or notes it and the part or wire is left out.
 */
const writtenLayout = (doc: NetlistDoc, problem: (message: string) => void): Circuit => {
  const netlist = docToNetlist(doc);
  const pinned = isDeskPinned(doc);
  const severalBoards = deskBoardCount(doc) > 1;
  const rigid: RigidPlacement[] = [];
  const flexible: FlexibleItem[] = [];
  const offBoard: OffBoardPart[] = [...netlist.offBoard];
  const reading = <T>(label: string, read: () => T): T | undefined => {
    try {
      return read();
    } catch (error) {
      problem(`${label}${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };
  for (const [ref, spec] of Object.entries(doc.parts ?? {})) {
    if (spec.offBoard !== undefined) continue;
    const where = doc.placement?.[ref];
    if (where === undefined || where === null) {
      problem(
        pinned
          ? `${ref}: new part, placed automatically`
          : `${ref}: no placement. Remove the whole "placement" section to place parts automatically`,
      );
      continue;
    }
    if (!pinned && severalBoards && !(typeof where === 'object' && 'board' in where)) {
      const first = typeof where === 'string' ? where : where[0];
      if (!/^[a-z][a-z0-9-]*>/i.test(first)) {
        problem(`${ref}: there are several boards. Add "board: card-a" (or "card-a>30e") to the placement`);
        continue;
      }
    }
    const placed = reading(`${ref}: ${pinned ? 'placed again, its placement was unreadable: ' : ''}`, () =>
      readPart(doc, ref, spec, where),
    );
    if (placed === undefined) continue;
    if ('rigid' in placed) rigid.push(placed.rigid);
    else flexible.push(placed.flexible);
  }

  const terminals = new Set(netlist.offBoard.flatMap((p) => p.terminals.map((t) => `${p.ref}.${t}`)));
  const wires = (doc.wires ?? []).flatMap((wire, i) => {
    const label = `wire #${i + 1}${pinned ? ` ${wire[0]}↔${wire[1]} removed` : ''}: `;
    return reading(label, () => readWire(doc, wire, terminals)) ?? [];
  });
  return {
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid,
    flexible,
    offBoard,
    wires,
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  };
};

/** A desk-pinned layout with the netlist's later edits: new parts are placed around it, missing wires routed. */
const reconcileDeskLayout = (doc: NetlistDoc): Circuit => {
  const notes: string[] = [];
  const written = writtenLayout(doc, (message) => notes.push(message));
  const netlist = docToNetlist(doc);

  // A wire that now joins two different declared nets (an agent split or renamed them) would short
  // them: it goes, and the router reconnects whatever still needs it.
  const netOfPin = new Map(netlist.nets.flatMap((n) => n.pins.map((p) => [p, n.name] as const)));
  const stripOf = (end: Endpoint): string =>
    isBoardHole(end)
      ? `${end.boardId}:${nodeId(end.hole, optionsForBoard(netlist.board, end.boardId))}`
      : `off:${end.ref}`;
  const stripNets = new Map<string, Set<string>>();
  for (const { endpoint, pin } of terminalsOf(written, netlist.board).terminals) {
    const net = netOfPin.get(pin);
    if (net === undefined) continue;
    const key = stripOf(endpoint);
    stripNets.set(key, (stripNets.get(key) ?? new Set()).add(net));
  }
  const single = (end: Endpoint): string | null => {
    const nets = stripNets.get(stripOf(end));
    return nets !== undefined && nets.size === 1 ? [...nets][0]! : null;
  };
  const wires = written.wires.filter((w) => {
    const a = single(w.from);
    const b = single(w.to);
    if (a === null || b === null || a === b) return true;
    notes.push(`wire ${endpointLabel(w.from, true)}↔${endpointLabel(w.to, true)} removed: it joined ${a} to ${b}`);
    return false;
  });

  const rename = solveIds(doc);
  const solved = solveIncremental(forSolver(netlist, rename), renameBoards({ ...written, wires }, rename));
  return { ...renameBoards(solved, rename), ...(notes.length > 0 ? { reconciled: notes } : {}) };
};

const readDoc = (text: string): NetlistDoc => {
  const doc: NetlistDoc = parseYaml(text) ?? fail('The file is empty or unreadable');
  if (typeof doc !== 'object') fail('The file does not describe a circuit');
  return doc;
};

export const loadNetlist = (text: string): Circuit => circuitFromDoc(readDoc(text));

/** A desk-pinned YAML exactly as laid out: no placing, routing or dropping (desk drift check). */
export const loadPinnedGeometry = (text: string): Circuit => {
  const doc = readDoc(text);
  if (!isDeskPinned(doc)) return circuitFromDoc(doc);
  const notes: string[] = [];
  const written = writtenLayout(doc, (message) => notes.push(message));
  return { ...written, ...(notes.length > 0 ? { reconciled: notes } : {}) };
};
