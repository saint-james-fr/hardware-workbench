import type { BoardOptions } from '../board/layout.js';
import { boardIdsInCircuit, endpointLabel } from '../layout/board-endpoint.js';
import { isBoardHole, type Circuit, type WirePlacement } from '../layout/types.js';
import { extractNets, isReal, nodeOf, terminalsOf, type Extraction } from './extract.js';
import { lintNets } from './netlist-lint.js';
import { checkPlacement, type Finding, type FindingCode, type FindingPlace } from './placement.js';

/**
 * Confronte les nets déclarés à ceux extraits de la géométrie. C'est le LVS de
 * la conception de circuits intégrés, appliqué à une breadboard : on ne
 * demande pas au placeur s'il a bien travaillé, on relit son ouvrage.
 */

const allPins = (circuit: Circuit): string[] => [
  ...circuit.rigid.flatMap((p) => p.def.pins.map((pin) => `${p.ref}.${pin.id}`)),
  ...circuit.flexible.flatMap((i) => i.def.leads.map((lead) => `${i.ref}.${lead}`)),
  ...circuit.offBoard.flatMap((p) => p.terminals.map((t) => `${p.ref}.${t}`)),
];

const list = (items: readonly string[]): string => items.join(', ');

export type LvsResult = { findings: Finding[]; extraction: Extraction };

/**
 * Nomme chaque nœud extrait d'après les nets déclarés qui y aboutissent. Un
 * nœud qui en porte plusieurs est un court-circuit : on les nomme tous, c'est
 * cette collision qu'il faut voir.
 */
export const nameExtractedNets = (circuit: Circuit, extraction: Extraction): Map<string, string> => {
  const declaredOf = new Map<string, string>();
  for (const net of circuit.nets) {
    for (const pin of net.pins) declaredOf.set(pin, net.name);
  }
  const names = new Map<string, string>();
  for (const net of extraction.nets) {
    const found = [
      ...new Set(net.pins.map((pin) => declaredOf.get(pin)).filter((n): n is string => n !== undefined)),
    ].sort();
    if (found.length > 0) names.set(net.id, found.join('/'));
  }
  return names;
};

/** At most four pins by name: a ground net can have forty. */
const fewPins = (pins: readonly string[]): string =>
  pins.length > 5 ? `${list(pins.slice(0, 4))} and ${pins.length - 4} more` : list(pins);

/** A wire between two rails hands out power on purpose: it is seldom the one in the wrong place. */
const linksRails = ({ from, to }: WirePlacement): boolean =>
  [from, to].every((end) => isBoardHole(end) && end.hole.kind === 'rail');

/** The circuit as conductors (rows of holes, rails, off-board terminals) and the wires between them. */
class Conductors {
  readonly #pinsAt = new Map<string, string[]>();
  readonly #nodeOfPin = new Map<string, string>();
  readonly #links = new Map<string, { to: string; wire: WirePlacement }[]>();

  constructor(circuit: Circuit, options: BoardOptions) {
    for (const { endpoint, pin } of terminalsOf(circuit, options).terminals) {
      const node = nodeOf(endpoint, options);
      this.#nodeOfPin.set(pin, node);
      this.#pinsAt.set(node, [...(this.#pinsAt.get(node) ?? []), pin]);
    }
    for (const wire of circuit.wires) {
      if (!isReal(wire.from, options) || !isReal(wire.to, options)) continue;
      const a = nodeOf(wire.from, options);
      const b = nodeOf(wire.to, options);
      if (a === b) continue;
      this.#links.set(a, [...(this.#links.get(a) ?? []), { to: b, wire }]);
      this.#links.set(b, [...(this.#links.get(b) ?? []), { to: a, wire }]);
    }
  }

  /** The pins that share a row of holes (or a rail) with this one, itself included. */
  sameRow(pin: string): string[] {
    return this.#pinsAt.get(this.#nodeOfPin.get(pin) ?? '') ?? [];
  }

  /** The wires that go to the row of holes of one of these pins. */
  wiresAt(pins: readonly string[]): WirePlacement[] {
    return [
      ...new Set(pins.flatMap((pin) => (this.#links.get(this.#nodeOfPin.get(pin) ?? '') ?? []).map((l) => l.wire))),
    ];
  }

  /** Everything `pin` is joined to, nearest first, each with the step that leads there. */
  #reach(pin: string, without?: WirePlacement): Map<string, { from: string; wire: WirePlacement } | null> {
    const start = this.#nodeOfPin.get(pin)!;
    const seen = new Map<string, { from: string; wire: WirePlacement } | null>([[start, null]]);
    for (const [node] of seen) {
      for (const { to, wire } of this.#links.get(node) ?? []) {
        if (wire !== without && !seen.has(to)) seen.set(to, { from: node, wire });
      }
    }
    return seen;
  }

  /**
   * The wires that join `pin` to the nearest pin it should not touch. `alone` when taking out any one
   * of them is enough (`wrong` is then true of neither half); otherwise they are one way among several.
   */
  joinedBy(
    pin: string,
    isOther: (pin: string) => boolean,
    wrong: (pins: readonly string[]) => boolean,
  ): { wires: WirePlacement[]; alone: boolean; near: string[]; far: string[] } {
    const pinsIn = (nodes: Iterable<string>): string[] => [...nodes].flatMap((n) => this.#pinsAt.get(n) ?? []);
    const all = this.#reach(pin);
    const path: WirePlacement[] = [];
    const goal = [...all.keys()].find((n) => this.#pinsAt.get(n)?.some(isOther));
    for (let step = goal && all.get(goal); step; step = all.get(step.from)) path.unshift(step.wire);
    const halves = (wire: WirePlacement) => {
      const kept = this.#reach(pin, wire);
      return { near: pinsIn(kept.keys()), far: pinsIn([...all.keys()].filter((n) => !kept.has(n))) };
    };
    const cuts = path.filter((wire) => {
      const { near, far } = halves(wire);
      return !wrong(near) && !wrong(far);
    });
    cuts.sort((a, b) => Number(linksRails(a)) - Number(linksRails(b)));
    if (cuts.length > 0) return { wires: cuts, alone: true, ...halves(cuts[0]!) };
    return { wires: path, alone: false, near: [pin], far: pinsIn(goal ? [goal] : []).filter(isOther) };
  }
}

/** Why several declared nets are one conductor: pins in one row of holes, or the wires that join them. */
const explainShort = (
  conductors: Conductors,
  pins: readonly string[],
  netOf: ReadonlyMap<string, string>,
  wireLabel: (wire: WirePlacement) => string,
): { message: string; place: FindingPlace } => {
  const netsIn = (some: readonly string[]): string[] => [
    ...new Set(some.map((p) => netOf.get(p)).filter((n): n is string => n !== undefined)),
  ];
  const declared = pins.filter((p) => netOf.has(p));
  for (const pin of declared) {
    const row = conductors.sameRow(pin).filter((p) => netOf.has(p));
    if (netsIn(row).length < 2) continue;
    return {
      message: `${row.map((p) => `${p} (${netOf.get(p)})`).join(' and ')} are in the same row of holes. Move one of them`,
      place: { pins: row, wires: [], others: [] },
    };
  }
  // Start from the net with the fewest pins here: it is most likely the one that strayed.
  const count = (net: string): number => declared.filter((p) => netOf.get(p) === net).length;
  const net = netsIn(declared).sort((a, b) => count(a) - count(b))[0]!;
  const start = declared.find((p) => netOf.get(p) === net)!;
  const { wires, alone, near, far } = conductors.joinedBy(
    start,
    (p) => netOf.has(p) && netOf.get(p) !== net,
    (some) => netsIn(some).length > 1,
  );
  const side = (some: readonly string[]): string => {
    const named = some.filter((p) => netOf.has(p));
    return `${netsIn(named).join(' and ')} (${fewPins(named)})`;
  };
  const place: FindingPlace = {
    pins: near.filter((p) => netOf.has(p)),
    wires,
    others: far.filter((p) => netOf.has(p)),
  };
  if (!alone) return { message: `joined in more than one place, for example by ${list(wires.map(wireLabel))}`, place };
  const [first, ...rest] = wires;
  const through = rest.length > 0 ? `, through ${list(rest.map(wireLabel))}` : '';
  const fix = rest.length > 0 ? 'Move the one that is in the wrong place' : 'Take it out or move one end';
  return {
    message: `the wire ${wireLabel(first!)} joins ${side(near)} to ${side(far)}${through}. ${fix}`,
    place,
  };
};

/**
 * What makes a layout impossible to build as drawn. The other placement checks are advice (a crowded hole, a
 * lead that has to be bent): they stay out of the verdict.
 */
const UNBUILDABLE: ReadonlySet<FindingCode> = new Set(['hole-conflict', 'row-spacing', 'center-gap']);

/** Two declared nets on legs that are one contact inside the part. */
const joinedInside = (circuit: Circuit, netOf: ReadonlyMap<string, string>): Finding[] =>
  circuit.rigid.flatMap((part) =>
    (part.def.joined ?? []).flatMap(([a, b]): Finding[] => {
      const pins = [`${part.ref}.${a}`, `${part.ref}.${b}`];
      const [first, second] = pins.map((pin) => netOf.get(pin));
      if (first === undefined || second === undefined || first === second) return [];
      return [
        {
          severity: 'warning',
          code: 'joined-inside',
          ref: part.ref,
          message: `${pins[0]} (${first}) and ${pins[1]} (${second}) are one contact inside the part, so it always joins these two nets`,
          place: { pins, wires: [], others: [] },
        },
      ];
    }),
  );

export const runLvs = (circuit: Circuit, options: BoardOptions = {}): LvsResult => {
  const extraction = extractNets(circuit, options);

  const conductors = new Conductors(circuit, options);
  const scoped = boardIdsInCircuit(circuit).size > 1;
  const wireLabel = ({ from, to }: WirePlacement): string =>
    scoped && isBoardHole(from) && isBoardHole(to) && from.boardId === to.boardId
      ? `${endpointLabel(from, false)} ↔ ${endpointLabel(to, false)} on ${from.boardId}`
      : `${endpointLabel(from, scoped)} ↔ ${endpointLabel(to, scoped)}`;

  const known = new Set(allPins(circuit));
  const { findings, declaredOf } = lintNets(circuit.nets, circuit.unconnected, known);

  for (const pin of extraction.unplaced) {
    findings.push({
      severity: 'error',
      code: 'pin-unplaced',
      ref: pin,
      message: 'this pin of the part is in no hole',
    });
  }
  circuit.wires.forEach((wire, i) => {
    for (const end of [wire.from, wire.to]) {
      if (isReal(end, options)) continue;
      findings.push({
        severity: 'error',
        code: 'off-board',
        ref: endpointLabel(end, true),
        message: `wire #${i + 1} goes to a hole that is not on this desk`,
        place: { pins: [], wires: [wire], others: [] },
      });
    }
  });
  findings.push(...checkPlacement(circuit, options).filter((f) => UNBUILDABLE.has(f.code)));
  findings.push(...joinedInside(circuit, declaredOf));

  // Shorts first: they are the ones that can damage something.
  for (const net of extraction.nets) {
    const names = new Set(
      net.pins.map((pin) => declaredOf.get(pin)).filter((name): name is string => name !== undefined),
    );
    if (names.size > 1) {
      findings.push({
        severity: 'error',
        code: 'short-circuit',
        ref: [...names].sort().join(' ↔ '),
        ...explainShort(conductors, net.pins, declaredOf, wireLabel),
      });
    }
  }

  for (const net of circuit.nets) {
    const placed = net.pins.filter((pin) => known.has(pin));
    const groups = new Map<string, string[]>();
    for (const pin of placed) {
      const id = extraction.netOfPin.get(pin);
      if (id === undefined) continue;
      groups.set(id, [...(groups.get(id) ?? []), pin]);
    }
    if (groups.size > 1) {
      const [main, ...loose] = [...groups.values()].sort((a, b) => b.length - a.length);
      findings.push({
        severity: 'error',
        code: 'open-net',
        ref: net.name,
        message: `${loose.map(list).join(' · ')} ${loose.flat().length === 1 ? 'is' : 'are'} not connected to the rest of ${net.name} (${fewPins(main!)})`,
        place: { pins: loose.flat(), wires: conductors.wiresAt(loose.flat()), others: main! },
      });
    }
  }

  /** A pin that should be alone, and how it is joined to its neighbours. */
  const strayPlace = (pin: string): FindingPlace => {
    const { wires, near, far } = conductors.joinedBy(
      pin,
      (p) => p !== pin,
      (pins) => pins.includes(pin) && pins.length > 1,
    );
    return { pins: near, wires, others: far };
  };

  const declaredNc = new Set(circuit.unconnected);
  for (const pin of known) {
    const id = extraction.netOfPin.get(pin);
    const neighbours =
      id === undefined ? [] : (extraction.nets.find((n) => n.id === id)?.pins ?? []).filter((p) => p !== pin);

    if (declaredNc.has(pin)) {
      if (neighbours.length > 0) {
        findings.push({
          severity: 'error',
          code: 'nc-connected',
          ref: pin,
          message: `declared unconnected but wired to ${list(neighbours)}`,
          place: strayPlace(pin),
        });
      }
      continue;
    }

    if (declaredOf.has(pin)) continue;

    findings.push({
      severity: neighbours.length > 0 ? 'error' : 'warning',
      code: neighbours.length > 0 ? 'undeclared-pin' : 'floating-pin',
      ref: pin,
      message:
        neighbours.length > 0
          ? `wired to ${list(neighbours)} but listed in no net`
          : 'listed in no net and not declared under "unconnected"',
      place: strayPlace(pin),
    });
  }

  return { findings, extraction };
};
