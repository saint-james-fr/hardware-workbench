import {
  boardProfile,
  formatHole,
  nodeId,
  optionsForBoard,
  railNear,
  type BoardOptions,
  type MainHole,
  type RailHole,
} from '../board/layout.js';
import { extractNets } from '../lvs/extract.js';
import { boardHole, mainFrom } from '../layout/board-endpoint.js';
import type { Circuit, Endpoint, WirePlacement } from '../layout/types.js';
import { isBoardHole } from '../layout/types.js';
import { parseHole, parsePinRef } from '../intent/hole-ref.js';
import { pinHole } from '../layout/parts-types.js';
import { dupontLanding } from './landing.js';
import { SOLVE_BOARD_ID } from './netlist.js';
import { mainRailPolarity, takenHoles, type TakenHoles } from './rails.js';

const mergeAfterRoute = (name: string): boolean =>
  mainRailPolarity(name) !== null || /^(GND_ISO|\+5V_ISO|3V3)/i.test(name);

const strapRails = (options: BoardOptions): WirePlacement[] => {
  const profile = boardProfile(options);
  const { railHoles } = profile;
  const hi = railHoles;
  const lo = Math.max(1, railHoles - 4);
  return [
    wireBetween(
      boardHole(SOLVE_BOARD_ID, parseHole(`top+${hi}`, profile)),
      boardHole(SOLVE_BOARD_ID, parseHole(`bottom+${hi}`, profile)),
    ),
    wireBetween(
      boardHole(SOLVE_BOARD_ID, parseHole(`top-${lo}`, profile)),
      boardHole(SOLVE_BOARD_ID, parseHole(`bottom-${lo}`, profile)),
    ),
  ];
};

const pinEndpoint = (circuit: Circuit, pinRef: string): Endpoint | null => {
  const { part, pin } = parsePinRef(pinRef);
  const rigid = circuit.rigid.find((p) => p.ref === part);
  if (rigid !== undefined) {
    return boardHole(rigid.boardId, pinHole(rigid, pin));
  }
  const flex = circuit.flexible.find((p) => p.ref === part);
  if (flex !== undefined) {
    const index = flex.def.leads.indexOf(pin as (typeof flex.def.leads)[number]);
    if (index >= 0) return boardHole(flex.boardId, flex.at[index]!);
  }
  if (circuit.offBoard.some((p) => p.ref === part)) {
    return { kind: 'off-board', ref: pinRef };
  }
  return null;
};

const mainOf = (endpoint: Endpoint): MainHole | null => mainFrom(endpoint);

const wireBetween = (from: Endpoint, to: Endpoint): WirePlacement => ({
  from,
  to,
  role: 'signal',
});

/** A free hole for a wire that has to reach this pin: in the same row of holes, or along the same rail. */
const landingFor = (pin: Endpoint, options: BoardOptions, taken: TakenHoles): Endpoint => {
  if (!isBoardHole(pin) || pin.hole.kind === 'perf') return pin;
  const used = taken.get(pin.boardId) ?? new Set<string>();
  const board = optionsForBoard(options, pin.boardId);
  const { hole } = pin;
  if (hole.kind === 'main') return boardHole(pin.boardId, dupontLanding(hole, used, boardProfile(board).columns));
  const near = Math.round((hole.index / boardProfile(board).railHoles) * boardProfile(board).columns);
  const landing = railNear(
    hole.bank,
    hole.polarity,
    Math.max(1, near),
    board,
    (h) => used.has(formatHole(h)) || nodeId(h, board) !== nodeId(hole, board),
  );
  return boardHole(pin.boardId, landing);
};

const sameHole = (a: Endpoint, b: Endpoint): boolean =>
  isBoardHole(a) && isBoardHole(b) && a.boardId === b.boardId && formatHole(a.hole) === formatHole(b.hole);

const claim = (taken: TakenHoles, ...ends: Endpoint[]): void => {
  for (const end of ends) if (isBoardHole(end)) taken.get(end.boardId)?.add(formatHole(end.hole));
};

const dedupeWires = (wires: WirePlacement[]): WirePlacement[] => {
  const seen = new Set<string>();
  const out: WirePlacement[] = [];
  for (const wire of wires) {
    const a = isBoardHole(wire.from) ? JSON.stringify(wire.from) : wire.from.ref;
    const b = isBoardHole(wire.to) ? JSON.stringify(wire.to) : wire.to.ref;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(wire);
  }
  return out;
};

const groupsOfNet = (circuit: Circuit, options: BoardOptions, netName: string): Map<string, string[]> => {
  const declared = circuit.nets.find((n) => n.name === netName);
  if (declared === undefined) return new Map();
  const { netOfPin } = extractNets(circuit, options);
  const groups = new Map<string, string[]>();
  for (const pin of declared.pins) {
    const id = netOfPin.get(pin);
    if (id === undefined) continue;
    groups.set(id, [...(groups.get(id) ?? []), pin]);
  }
  return groups;
};

/** Relie deux îlots d'un net par un fil Dupont (trous d'atterrissage, pas les pattes). */
const bridgeGroups = (
  circuit: Circuit,
  options: BoardOptions,
  netName: string,
  wires: WirePlacement[],
  taken: TakenHoles,
): WirePlacement[] => {
  const groups = [...groupsOfNet({ ...circuit, wires }, options, netName).values()];
  if (groups.length <= 1) return wires;
  /** Where the wire goes in this group: a hole that is still free if it has one, the pin's own otherwise. */
  const landingOf = (pins: readonly string[]): Endpoint | null => {
    const ends = pins.flatMap((pin) => pinEndpoint(circuit, pin) ?? []);
    const landings = ends.map((end) => ({ end, at: landingFor(end, options, taken) }));
    const onBoard = landings.filter(({ end }) => mainOf(end) !== null);
    return (onBoard.find(({ end, at }) => !sameHole(end, at)) ?? onBoard[0] ?? landings[0])?.at ?? null;
  };
  const from = landingOf(groups[0]!);
  if (from === null) return wires;
  claim(taken, from);
  const to = landingOf(groups[1]!);
  if (to === null || sameHole(from, to)) return wires;
  claim(taken, to);
  return [...wires, wireBetween(from, to)];
};

const mergeNet = (
  circuit: Circuit,
  options: BoardOptions,
  netName: string,
  wires: WirePlacement[],
  taken: TakenHoles,
): WirePlacement[] => {
  let current = wires;
  for (let guard = 0; guard < 24; guard++) {
    const groups = groupsOfNet({ ...circuit, wires: current }, options, netName);
    if (groups.size <= 1) return current;
    current = bridgeGroups(circuit, options, netName, current, taken);
  }
  return current;
};

/** A wire from each pin of the net to the rail that carries it, where there is one. */
const powerToRails = (
  circuit: Circuit,
  options: BoardOptions,
  netName: string,
  wires: WirePlacement[],
  taken: TakenHoles,
  polarity: '+' | '-',
  rails: ReadonlyMap<string, string>,
  onlyRefs?: ReadonlySet<string>,
): WirePlacement[] => {
  const declared = circuit.nets.find((n) => n.name === netName);
  if (declared === undefined) return wires;

  const current = [...wires];
  const banks = polarity === '+' ? (['top', 'bottom'] as const) : (['bottom', 'top'] as const);
  const isTaken = (hole: MainHole | RailHole): boolean => taken.get(SOLVE_BOARD_ID)?.has(formatHole(hole)) === true;
  for (const pin of declared.pins) {
    if (onlyRefs !== undefined && !onlyRefs.has(parsePinRef(pin).part)) continue;
    const endpoint = pinEndpoint(circuit, pin);
    const main = endpoint === null ? null : mainOf(endpoint);
    if (endpoint === null || main === null || !isBoardHole(endpoint) || endpoint.boardId !== SOLVE_BOARD_ID) continue;
    const rail = banks
      .map((bank) => railNear(bank, polarity, main.col, options, isTaken))
      .find((hole) => rails.get(nodeId(hole, options)) === netName);
    if (rail === undefined) continue;
    const wire = wireBetween(landingFor(endpoint, options, taken), boardHole(SOLVE_BOARD_ID, rail));
    claim(taken, wire.from, wire.to);
    current.push(wire);
  }
  return current;
};

/** Pattes hors planche : un fil depuis la masse / l'alim déjà posée sur les rails. */
const wireOffBoard = (
  circuit: Circuit,
  options: BoardOptions,
  wires: WirePlacement[],
  taken: TakenHoles,
): WirePlacement[] => {
  let current = wires;
  for (const net of circuit.nets) {
    const offPins = net.pins.filter((pin) => pinEndpoint(circuit, pin)?.kind === 'off-board');
    if (offPins.length === 0) continue;
    const { netOfPin } = extractNets({ ...circuit, wires: current }, options);
    for (const off of offPins) {
      if (netOfPin.get(off) === undefined) continue;
      const group = netOfPin.get(off)!;
      const anchor = net.pins.find((pin) => {
        if (pin === off) return false;
        const ep = pinEndpoint(circuit, pin);
        const main = ep === null ? null : mainOf(ep);
        if (main === null) return false;
        return netOfPin.get(pin) === group;
      });
      if (anchor !== undefined) continue;

      const onBoard = net.pins.find((pin) => {
        const ep = pinEndpoint(circuit, pin);
        return ep !== null && mainOf(ep) !== null && netOfPin.get(pin) !== group;
      });
      if (onBoard === undefined) continue;
      const from = landingFor(pinEndpoint(circuit, onBoard)!, options, taken);
      const to = pinEndpoint(circuit, off)!;
      claim(taken, from);
      current = [...current, wireBetween(from, to)];
    }
  }
  return current;
};

/**
 * Incremental mode (`existing` given): the wires already on the board stay, no rail straps are
 * added, only parts in `newRefs` get their own power leads, and nets that the existing wiring
 * already joins get nothing new.
 */
export const routeWires = (
  circuit: Circuit,
  options: BoardOptions = {},
  rails: ReadonlyMap<string, string> = new Map(),
  existing?: readonly WirePlacement[],
  newRefs?: ReadonlySet<string>,
): WirePlacement[] => {
  const incremental = existing !== undefined;
  let wires = incremental ? [...existing] : strapRails(options);
  const taken = takenHoles({ ...circuit, wires });

  const skipMainRails = boardProfile(options).kind === 'perma1609';

  for (const net of circuit.nets) {
    const rail = skipMainRails ? null : mainRailPolarity(net.name);
    if (rail !== null) {
      wires = powerToRails(
        circuit,
        options,
        net.name,
        wires,
        taken,
        rail,
        rails,
        incremental ? (newRefs ?? new Set()) : undefined,
      );
    } else {
      wires = mergeNet(circuit, options, net.name, wires, taken);
    }
  }

  wires = wireOffBoard(circuit, options, wires, taken);

  for (const net of circuit.nets) {
    if (!mergeAfterRoute(net.name)) continue;
    wires = mergeNet(circuit, options, net.name, wires, taken);
  }

  return dedupeWires(wires);
};
