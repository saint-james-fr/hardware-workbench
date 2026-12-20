import { nodeId, type BoardOptions } from '../board/layout.js';
import { boardHole, boardIdsInCircuit, endpointLabel } from '../layout/board-endpoint.js';
import { pinHole } from '../layout/parts-types.js';
import { isBoardHole, type Circuit, type Endpoint } from '../layout/types.js';
import { extractNets, type Extraction } from './extract.js';
import type { Finding } from './placement.js';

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

const stripKeyOf = (endpoint: Endpoint, options: BoardOptions): string =>
  isBoardHole(endpoint) ? `${endpoint.boardId}:${nodeId(endpoint.hole, options)}` : `off:${endpoint.ref}`;

const shortCauses = (
  circuit: Circuit,
  options: BoardOptions,
  declaredOf: ReadonlyMap<string, string>,
  involvedNets: ReadonlySet<string>,
): string[] => {
  const scoped = boardIdsInCircuit(circuit).size > 1;
  const pinsByStrip = new Map<string, { pin: string; net: string }[]>();
  const addPin = (endpoint: Endpoint, pin: string) => {
    const net = declaredOf.get(pin);
    if (net === undefined || !involvedNets.has(net)) return;
    const key = stripKeyOf(endpoint, options);
    const entries = pinsByStrip.get(key) ?? [];
    entries.push({ pin, net });
    pinsByStrip.set(key, entries);
  };

  for (const p of circuit.rigid) {
    for (const pin of p.def.pins) {
      try {
        addPin(boardHole(p.boardId, pinHole(p, pin.id)), `${p.ref}.${pin.id}`);
      } catch {
        /* unplaced */
      }
    }
  }
  for (const item of circuit.flexible) {
    item.at.forEach((hole, i) => addPin(boardHole(item.boardId, hole), `${item.ref}.${item.def.leads[i]}`));
  }
  for (const off of circuit.offBoard) {
    for (const t of off.terminals) addPin({ kind: 'off-board', ref: `${off.ref}.${t}` }, `${off.ref}.${t}`);
  }

  const causes: string[] = [];
  for (const [strip, entries] of pinsByStrip) {
    const distinct = [...new Set(entries.map((e) => e.net))].sort();
    if (distinct.length > 1) {
      const sample = entries
        .slice(0, 4)
        .map((e) => `${e.pin}=${e.net}`)
        .join(', ');
      causes.push(`strip ${strip} (${sample})`);
    }
  }

  const singleNetOfStrip = (key: string): string | null => {
    const entries = pinsByStrip.get(key);
    if (!entries || entries.length === 0) return null;
    const nets = new Set(entries.map((e) => e.net));
    return nets.size === 1 ? entries[0]!.net : null;
  };

  for (const wire of circuit.wires) {
    const na = singleNetOfStrip(stripKeyOf(wire.from, options));
    const nb = singleNetOfStrip(stripKeyOf(wire.to, options));
    if (na !== null && nb !== null && na !== nb) {
      causes.push(`fil ${endpointLabel(wire.from, scoped)}↔${endpointLabel(wire.to, scoped)} (${na}↔${nb})`);
    }
  }
  return causes.slice(0, 4);
};

export const runLvs = (circuit: Circuit, options: BoardOptions = {}): LvsResult => {
  const extraction = extractNets(circuit, options);
  const findings: Finding[] = [];

  const known = new Set(allPins(circuit));
  const declaredOf = new Map<string, string>();

  for (const net of circuit.nets) {
    for (const pin of net.pins) {
      if (!known.has(pin)) {
        findings.push({
          severity: 'error',
          code: 'patte-inconnue',
          ref: pin,
          message: `net ${net.name} : aucun composant du montage n'a cette patte`,
        });
        continue;
      }
      const already = declaredOf.get(pin);
      if (already !== undefined && already !== net.name) {
        findings.push({
          severity: 'error',
          code: 'patte-en-double',
          ref: pin,
          message: `déclarée à la fois dans ${already} et dans ${net.name}`,
        });
      }
      declaredOf.set(pin, net.name);
    }
  }

  for (const pin of extraction.unplaced) {
    findings.push({
      severity: 'error',
      code: 'patte-non-posée',
      ref: pin,
      message: 'déclarée par le boîtier mais posée dans aucun trou',
    });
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
      const islands = [...groups.values()].map((pins) => `{${list(pins)}}`);
      findings.push({
        severity: 'error',
        code: 'net-coupé',
        ref: net.name,
        message: `${groups.size} îlots non reliés entre eux : ${islands.join(' · ')}`,
      });
    }
  }

  for (const net of extraction.nets) {
    const names = new Set(
      net.pins.map((pin) => declaredOf.get(pin)).filter((name): name is string => name !== undefined),
    );
    if (names.size > 1) {
      const causes = shortCauses(circuit, options, declaredOf, names);
      const causeSuffix = causes.length > 0 ? ` — cause : ${causes.join(' ; ')}` : '';
      findings.push({
        severity: 'error',
        code: 'court-circuit',
        ref: [...names].sort().join(' ↔ '),
        message: `ces nets partagent le même nœud (${list(net.nodes.slice(0, 6))}${net.nodes.length > 6 ? '…' : ''})${causeSuffix}`,
      });
    }
  }

  const declaredNc = new Set(circuit.unconnected);
  for (const pin of known) {
    const id = extraction.netOfPin.get(pin);
    const neighbours =
      id === undefined ? [] : (extraction.nets.find((n) => n.id === id)?.pins ?? []).filter((p) => p !== pin);

    if (declaredNc.has(pin)) {
      if (neighbours.length > 0) {
        findings.push({
          severity: 'error',
          code: 'nc-relié',
          ref: pin,
          message: `déclarée non connectée mais reliée à ${list(neighbours)}`,
        });
      }
      continue;
    }

    if (declaredOf.has(pin)) continue;

    findings.push({
      severity: neighbours.length > 0 ? 'error' : 'warning',
      code: neighbours.length > 0 ? 'patte-non-déclarée' : 'patte-flottante',
      ref: pin,
      message:
        neighbours.length > 0
          ? `reliée à ${list(neighbours)} sans figurer dans aucun net`
          : "ne figure dans aucun net et n'est pas déclarée dans « unconnected »",
    });
  }

  return { findings, extraction };
};
