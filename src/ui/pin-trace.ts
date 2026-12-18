import type { CircuitDoc } from '../engine/circuit.js';
import { formatHole, mainHolesOfNode, nodeId } from '../engine/compile/board/layout.js';
import type { BoardOptions } from '../engine/compile/board/layout.js';
import {
  displayHoleLabel,
  HOLE_UNPLACED,
  isOffBoardLabel,
  isUnplacedLabel,
} from '../engine/compile/analyze/hole-labels.js';
import { declaredNetForPin, holeLabelForPinKey } from '../engine/compile/analyze/pin-keys.js';
import type { DeskTrace } from '../engine/compile/analyze/desk-trace.js';
import { roleForNet } from '../engine/compile/layout/net-colors.js';
import { boardIdsInCircuit, endpointLabel } from '../engine/compile/layout/board-endpoint.js';
import type { Circuit } from '../engine/compile/layout/types.js';
import { parseHole } from '../engine/compile/intent/hole-ref.js';
import type { Extraction } from '../engine/compile/lvs/extract.js';
import { el, setText } from './dom';
import { WIRE_CSS } from './px';

const netHex = (netName: string): string => {
  const role = roleForNet(netName.split('/')[0]);
  const color =
    role === 'vcc'
      ? 'red'
      : role === 'gnd'
        ? 'black'
        : role === 'clock'
          ? 'orange'
          : role === 'data'
            ? 'blue'
            : role === 'signal'
              ? 'yellow'
              : 'green';
  return WIRE_CSS[color];
};

const labelOfEndpoint = (circuit: Circuit, endpoint: Circuit['wires'][0]['from']): string =>
  endpointLabel(endpoint, boardIdsInCircuit(circuit).size > 1);

const declaredNamesOnNet = (doc: CircuitDoc, desk: DeskTrace, netId: string): string[] => {
  const extracted = desk.extraction.nets.find((n) => n.id === netId);
  if (!extracted) return [];
  const names = new Set<string>();
  for (const pin of extracted.pins) {
    const name = declaredNetForPin(doc, pin);
    if (name) names.add(name);
  }
  return [...names].sort();
};

export type PinTraceStatus =
  | 'ok'
  | 'nc-wired'
  | 'nc'
  | 'floating'
  | 'undeclared'
  | 'unplaced'
  | 'off-board'
  | 'no-meta'
  | 'no-copper'
  | 'no-trace';

export type PinTraceView = {
  pinKey: string;
  hole: string;
  net: string;
  color: string;
  layoutShort: string | null;
  status: PinTraceStatus;
  /** Structured, LVS-aligned explanation when status != ok (or for off-board/no-meta hints). */
  message: string | null;
  declared: boolean;
  declaredNc: boolean;
};

export const pinTraceView = (doc: CircuitDoc, pinKey: string, desk: DeskTrace): PinTraceView | null => {
  const { circuit, extraction, netNames } = desk;
  const netId = extraction.netOfPin.get(pinKey);
  const hole = holeLabelForPinKey(circuit, pinKey);
  const meta = doc.compileMeta;
  const refName = pinKey.split('.')[0] ?? '';
  const declaredNc =
    meta?.unconnected?.includes(pinKey) === true ||
    meta?.unconnected?.includes(`${refName}.*`) === true;
  const declaredName = declaredNetForPin(doc, pinKey);
  const declared = declaredName !== null;
  const unplaced = extraction.unplaced.includes(pinKey) || isUnplacedLabel(hole);
  const offBoard = isOffBoardLabel(hole);
  const hasDeclared = (meta?.declaredNets.length ?? 0) > 0;
  const peers =
    netId === undefined
      ? []
      : (extraction.nets.find((n) => n.id === netId)?.pins ?? []).filter((p) => p !== pinKey);

  if (netId === undefined) {
    if (unplaced) {
      return {
        pinKey,
        hole,
        net: '—',
        color: WIRE_CSS.white,
        layoutShort: null,
        status: 'unplaced',
        message: 'patte-non-posée : déclarée par le boîtier mais posée dans aucun trou',
        declared,
        declaredNc,
      };
    }
    if (meta === undefined) {
      return {
        pinKey,
        hole,
        net: '—',
        color: WIRE_CSS.white,
        layoutShort: null,
        status: 'no-trace',
        message: 'Trace réseau indisponible : montage sans compileMeta (co-pattes et trous uniquement).',
        declared,
        declaredNc,
      };
    }
    if (declaredNc) {
      return {
        pinKey,
        hole,
        net: 'NC',
        color: WIRE_CSS.white,
        layoutShort: null,
        status: 'nc',
        message: 'Déclarée non connectée (unconnected) — aucune autre patte sur cet îlot.',
        declared,
        declaredNc,
      };
    }
    return {
      pinKey,
      hole,
      net: '—',
      color: WIRE_CSS.white,
      layoutShort: null,
      status: 'no-copper',
      message: 'Aucun îlot extrait pour cette patte (trou manquant ou fil absent).',
      declared,
      declaredNc,
    };
  }

  let status: PinTraceStatus = 'ok';
  let message: string | null = null;
  if (declaredNc) {
    if (peers.length > 0) {
      status = 'nc-wired';
      message = `nc-relié : ${pinKey} déclarée non connectée mais reliée à ${peers.join(', ')}`;
    } else {
      status = 'nc';
      message = 'Déclarée non connectée (unconnected) — aucune autre patte sur cet îlot.';
    }
  } else if (!declaredName && hasDeclared) {
    if (peers.length > 0) {
      status = 'undeclared';
      message = `patte-non-déclarée : ${pinKey} reliée à ${peers.join(', ')} sans figurer dans aucun net`;
    } else {
      status = 'floating';
      message = 'patte-flottante : ne figure dans aucun net et n’est pas déclarée dans « unconnected »';
    }
  } else if (offBoard) {
    status = 'off-board';
    message = 'Patte hors planche (jack) — fils Dupont vers le connecteur uniquement, pas de bande de trous.';
  } else if (meta === undefined) {
    status = 'no-meta';
    message = 'Îlot sans nom déclaré (document sans compileMeta).';
  }

  const merged = netNames.get(netId);
  const net = declaredNc && !declaredName && peers.length === 0 ? 'NC' : (declaredName ?? merged ?? netId);
  const onNet = declaredNamesOnNet(doc, desk, netId);
  const layoutShort = onNet.length > 1 ? onNet.join(' ↔ ') : null;
  return { pinKey, hole, net, color: netHex(net), layoutShort, status, message, declared, declaredNc };
};

const holesOfStrip = (strip: string): string[] => {
  const main = /^(\d+)(u|l)$/.exec(strip);
  if (main !== null) return mainHolesOfNode(Number(main[1]), main[2] as 'u' | 'l').map(formatHole);
  return [];
};

const stripFromHole = (hole: string, boardOpts: BoardOptions): string | null => {
  if (hole === '—' || isOffBoardLabel(hole) || hole === HOLE_UNPLACED) return null;
  const scoped = /^([a-z][a-z0-9-]*)>(.+)$/i.exec(hole);
  const holeText = scoped?.[2] ?? hole;
  try {
    const strip = nodeId(parseHole(holeText), boardOpts);
    return scoped ? `${scoped[1]}:${strip}` : strip;
  } catch {
    return null;
  }
};

const peersOnNet = (
  pinKey: string,
  circuit: Circuit,
  extraction: Extraction,
): { pin: string; hole: string }[] => {
  const netId = extraction.netOfPin.get(pinKey);
  if (netId === undefined) return [];
  const net = extraction.nets.find((n) => n.id === netId);
  return (net?.pins ?? [])
    .filter((p) => p !== pinKey)
    .map((pin) => ({ pin, hole: holeLabelForPinKey(circuit, pin) }));
};

export const localWiresForPin = (
  circuit: Circuit,
  boardOpts: BoardOptions,
  pinKey: string,
  holeLabel: string,
): { from: string; to: string }[] => {
  if (isOffBoardLabel(holeLabel)) {
    return circuit.wires
      .filter((w) => {
        const from = labelOfEndpoint(circuit, w.from);
        const to = labelOfEndpoint(circuit, w.to);
        return from === pinKey || to === pinKey;
      })
      .map((w) => ({
        from: labelOfEndpoint(circuit, w.from),
        to: labelOfEndpoint(circuit, w.to),
      }));
  }
  const strip = stripFromHole(holeLabel, boardOpts);
  if (strip === null) return [];
  return circuit.wires
    .filter((w) => {
      const a = stripFromHole(labelOfEndpoint(circuit, w.from), boardOpts);
      const b = stripFromHole(labelOfEndpoint(circuit, w.to), boardOpts);
      return a === strip || b === strip;
    })
    .map((w) => ({
      from: labelOfEndpoint(circuit, w.from),
      to: labelOfEndpoint(circuit, w.to),
    }));
};

export type PinTraceRenderOpts = {
  simLive?: boolean;
};

export const renderPinTrace = (
  host: HTMLElement,
  doc: CircuitDoc,
  desk: DeskTrace,
  pinKey: string,
  opts?: PinTraceRenderOpts,
): void => {
  host.replaceChildren();
  const view = pinTraceView(doc, pinKey, desk);
  if (view === null) return;

  const root = el('div', 'pin-trace');
  root.style.setProperty('--net', view.color);

  const netId = desk.extraction.netOfPin.get(pinKey);
  const peers = netId !== undefined ? peersOnNet(pinKey, desk.circuit, desk.extraction) : [];

  const header = el('header', 'pin-trace-hd');
  const badge = el('span', view.net === '—' ? 'pin-trace-net pin-trace-net-empty' : 'pin-trace-net');
  setText(badge, view.net);
  header.append(badge);
  root.append(header);

  if (view.layoutShort) {
    const short = el('p', 'pin-trace-short');
    setText(
      short,
      `Layout ties ${view.layoutShort} on the same copper (fix wiring or re-import YAML).`,
    );
    root.append(short);
  }

  if (view.message) {
    const msg = el('p', `pin-trace-msg pin-trace-${view.status}`);
    setText(msg, view.message);
    root.append(msg);
  }

  if (opts?.simLive) {
    const hint = el('p', 'pin-trace-hint');
    setText(hint, 'Squares beside pin names are simulator levels, not net trace.');
    root.append(hint);
  }

  const here = el('p', 'pin-trace-here');
  here.append(document.createTextNode('Hole '), el('code', '', displayHoleLabel(view.hole)));
  root.append(here);

  if (netId === undefined) {
    const empty = el('p', 'pin-trace-empty');
    setText(empty, view.message ?? 'Not on an extracted net (missing copper or wire).');
    root.append(empty);
    host.append(root);
    return;
  }

  const selectedStrip = stripFromHole(view.hole, desk.boardOpts);
  if (selectedStrip !== null) {
    const holes = holesOfStrip(selectedStrip);
    if (holes.length > 0) {
      const sec = el('section', 'pin-trace-sec');
      sec.append(el('h4', 'pin-trace-title', 'Strip'));
      const row = el('div', 'pin-trace-strip');
      for (const h of holes) {
        const on = h === view.hole;
        const dot = el('span', `pin-trace-hole${on ? ' here' : ''}`);
        dot.title = displayHoleLabel(h);
        const letter = /[a-j]$/.exec(h)?.[0] ?? h;
        setText(dot, letter);
        row.append(dot);
      }
      sec.append(row);
      root.append(sec);
    }
  }

  const wires = localWiresForPin(desk.circuit, desk.boardOpts, pinKey, view.hole);
  if (wires.length > 0) {
    const sec = el('section', 'pin-trace-sec');
    sec.append(el('h4', 'pin-trace-title', 'Jumpers on this strip'));
    const ul = el('ul', 'pin-trace-wires');
    for (const w of wires) {
      const li = el('li', 'pin-trace-wire');
      li.style.setProperty('--wire', view.color);
      li.append(
        el('code', '', displayHoleLabel(w.from)),
        document.createTextNode(' → '),
        el('code', '', displayHoleLabel(w.to)),
      );
      ul.append(li);
    }
    sec.append(ul);
    root.append(sec);
  }

  if (peers.length > 0) {
    const sec = el('section', 'pin-trace-sec');
    sec.append(el('h4', 'pin-trace-title', 'Other pins on net'));
    const ul = el('ul', 'pin-trace-peers');
    for (const p of peers.sort((a, b) => a.pin.localeCompare(b.pin, undefined, { numeric: true }))) {
      const li = el('li', 'pin-trace-peer');
      li.append(el('strong', '', p.pin));
      li.append(document.createTextNode(' · '), el('code', '', displayHoleLabel(p.hole)));
      ul.append(li);
    }
    sec.append(ul);
    root.append(sec);
  }

  host.append(root);
};