import { parse as parseYaml } from "yaml";
import { boardHole, endpointLabel } from "../layout/board-endpoint.js";
import {
  isBoardHole,
  type Circuit,
  type Endpoint,
  type FlexibleItem,
  type OffBoardPart,
  type WirePlacement,
} from "../layout/types.js";
import { resolveClearance } from "../lvs/resolve-clearance.js";
import { SOLVE_BOARD_ID, solveIncremental, solveNetlist } from "../solve/index.js";
import { nodeId, type BoardOptions } from "../board/layout.js";

import { pinHole } from "../layout/parts-types.js";
import { NetlistError } from "./errors.js";
import { parseBoardScopedHole } from "./hole-ref.js";
import {
  defaultBoardIdFromDoc,
  deskBoardCount,
  docToNetlist,
  isNetlistOnly,
  profileForBoardId,
  unpackPlacement,
  type NetlistDoc,
} from "./parse-doc.js";
import {
  FLEXIBLE_TYPES,
  RIGID_TYPES,
  flexibleDef,
  rigidDef,
} from "./parts-from-spec.js";
import type { RigidPlacement } from "../layout/parts-types.js";
export { NetlistError } from "./errors.js";
export { parseFarads, parseOhms } from "./values.js";

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

const circuitFromDoc = (doc: NetlistDoc): Circuit => {
  if (isNetlistOnly(doc)) {
    return solveNetlist(docToNetlist(doc));
  }
  if (isDeskPinned(doc)) return reconcileDeskLayout(doc);

  const profileOf = (id: string) => profileForBoardId(doc, id);
  const defaultBoardId = defaultBoardIdFromDoc(doc);
  const multiBoard = deskBoardCount(doc) > 1;

  const parts = doc.parts ?? fail("Il manque la section « parts: »");
  const placement = doc.placement ?? {};

  const rigid: RigidPlacement[] = [];
  const flexible: FlexibleItem[] = [];
  const offBoard: OffBoardPart[] = [];

  for (const [ref, spec] of Object.entries(parts)) {
    if (spec.offBoard !== undefined) {
      offBoard.push({
        ref,
        type: spec.type,
        at: spec.offBoard,
        terminals: spec.terminals ?? fail(`${ref} : une pièce hors planche demande « terminals: »`),
      });
      continue;
    }

    const where = placement[ref];
    if (where === undefined) {
      fail(`${ref} : aucun placement — omettez « placement » entièrement pour le calcul automatique`);
    }

    const { boardId, at } = unpackPlacement(where, defaultBoardId);
    if (multiBoard && boardId === defaultBoardId && typeof where !== "object") {
      const scoped = /^[a-z][a-z0-9-]*>/i.test(typeof at === "string" ? at : at[0] ?? "");
      if (!scoped) {
        fail(
          `${ref} : plusieurs planches — indiquez « board: card-a » (ou « card-a>30e ») dans le placement`,
        );
      }
    }

    if (RIGID_TYPES.has(spec.type)) {
      if (typeof at !== "string") fail(`${ref} : un boîtier rigide se place par une ancre, ex. « 30f »`);
      const scoped = parseBoardScopedHole(at, boardId, profileOf);
      if (scoped.hole.kind === "rail") {
        fail(`${ref} : l'ancre doit être dans la zone principale, pas sur un rail`);
      }
      rigid.push({ ref, def: rigidDef(ref, spec), boardId: scoped.boardId, anchor: scoped.hole });
      continue;
    }

    if (FLEXIBLE_TYPES.has(spec.type)) {
      if (!Array.isArray(at) || at.length !== 2) {
        fail(`${ref} : un composant souple se place par ses deux trous, ex. « [31j, bottom-27] »`);
      }
      const [first, second] = at;
      if (first === undefined || second === undefined) fail(`${ref} : il faut exactement deux trous`);
      const a = parseBoardScopedHole(first, boardId, profileOf);
      const b = parseBoardScopedHole(second, boardId, profileOf);
      if (a.boardId !== b.boardId) {
        fail(`${ref} : les deux pattes doivent être sur la même planche`);
      }
      const { def, render } = flexibleDef(ref, spec);
      flexible.push({
        ref,
        def,
        boardId: a.boardId,
        at: [a.hole, b.hole],
        render,
      });
      continue;
    }

    fail(`${ref} : type inconnu « ${spec.type} »`);
  }

  const offBoardTerminals = new Set(
    offBoard.flatMap((part) => part.terminals.map((t) => `${part.ref}.${t}`)),
  );
  const endpointOf = (_label: string, text: string): Endpoint => {
    if (offBoardTerminals.has(text)) return { kind: "off-board", ref: text };
    const scoped = parseBoardScopedHole(text, defaultBoardId, profileOf);
    return boardHole(scoped.boardId, scoped.hole);
  };

  const wires: WirePlacement[] = (doc.wires ?? []).map(([from, to, mode], i) => {
    const label = `fil #${i + 1}`;
    if (from === undefined || to === undefined) fail(`${label} : il faut deux extrémités`);
    return {
      from: endpointOf(label, from),
      to: endpointOf(label, to),
      role: "signal",
      ...(mode === "solder" ? { solder: true } : {}),
    };
  });

  const netlist = docToNetlist(doc);
  const base: Circuit = {
    name: netlist.name,
    ...(netlist.source === undefined ? {} : { source: netlist.source }),
    rigid,
    flexible,
    offBoard,
    wires,
    nets: [...netlist.nets],
    unconnected: [...netlist.unconnected],
  };

  const { circuit, fixes } = resolveClearance(base);
  return fixes.length === 0 ? circuit : { ...circuit, autoFixes: fixes };
};

/**
 * A layout the desk wrote (`meta.layout: desk`): a human arranged it, an agent may since have
 * edited the netlist. Nothing the human placed moves; what no longer fits is dropped and said so;
 * what's new is placed and wired around the rest.
 */
export const isDeskPinned = (doc: NetlistDoc): boolean => doc.meta?.layout === "desk";

/**
 * `geometryOnly`: exactly what the layout says, nothing placed, routed or dropped (parts with no
 * placement are simply absent). That's what the desk's drift check runs LVS on.
 */
const reconcileDeskLayout = (doc: NetlistDoc, geometryOnly = false): Circuit => {
  const netlist = docToNetlist(doc);
  const profileOf = (id: string) => profileForBoardId(doc, id);
  const defaultBoardId = defaultBoardIdFromDoc(doc);
  const optionsOf = (boardId: string): BoardOptions => ({ ...netlist.board, profile: profileOf(boardId) });
  // The solver works on `b1`: the main board is swapped onto it and back (an involution).
  const swap = (id: string): string =>
    geometryOnly ? id : id === defaultBoardId ? SOLVE_BOARD_ID : id === SOLVE_BOARD_ID ? defaultBoardId : id;
  const notes: string[] = [];
  const placement = doc.placement ?? {};
  const parts = doc.parts ?? {};

  const rigid: RigidPlacement[] = [];
  const flexible: FlexibleItem[] = [];
  const offBoard: OffBoardPart[] = [];
  for (const [ref, spec] of Object.entries(parts)) {
    if (spec.offBoard !== undefined) {
      offBoard.push({ ref, type: spec.type, at: spec.offBoard, terminals: spec.terminals ?? [] });
      continue;
    }
    const where = placement[ref];
    if (where === undefined) {
      notes.push(`${ref} : nouvelle pièce, placée automatiquement`);
      continue;
    }
    try {
      const { boardId, at } = unpackPlacement(where, defaultBoardId);
      if (RIGID_TYPES.has(spec.type)) {
        if (typeof at !== "string") throw new Error("ancre attendue");
        const scoped = parseBoardScopedHole(at, boardId, profileOf);
        if (scoped.hole.kind === "rail") throw new Error("ancre sur un rail");
        rigid.push({ ref, def: rigidDef(ref, spec), boardId: swap(scoped.boardId), anchor: scoped.hole });
      } else if (FLEXIBLE_TYPES.has(spec.type)) {
        if (!Array.isArray(at) || at.length !== 2) throw new Error("deux trous attendus");
        const a = parseBoardScopedHole(at[0]!, boardId, profileOf);
        const b = parseBoardScopedHole(at[1]!, boardId, profileOf);
        if (a.boardId !== b.boardId) throw new Error("pattes sur deux planches");
        const { def, render } = flexibleDef(ref, spec);
        flexible.push({ ref, def, boardId: swap(a.boardId), at: [a.hole, b.hole], render });
      }
    } catch (error) {
      notes.push(`${ref} : placement illisible (${error instanceof Error ? error.message : String(error)}), replacée`);
    }
  }

  const terminals = new Set(netlist.offBoard.flatMap((p) => p.terminals.map((t) => `${p.ref}.${t}`)));
  const wires: WirePlacement[] = [];
  (doc.wires ?? []).forEach(([from, to, mode], i) => {
    try {
      const end = (text: string): Endpoint => {
        if (terminals.has(text)) return { kind: "off-board", ref: text };
        if (/^[A-Za-z_][\w-]*\.[\w+-]+$/.test(text) && !/>/.test(text)) throw new Error(`borne ${text} disparue`);
        const scoped = parseBoardScopedHole(text, defaultBoardId, profileOf);
        return boardHole(swap(scoped.boardId), scoped.hole);
      };
      wires.push({ from: end(from), to: end(to), role: "signal", ...(mode === "solder" ? { solder: true } : {}) });
    } catch (error) {
      notes.push(`fil #${i + 1} ${from}↔${to} retiré (${error instanceof Error ? error.message : String(error)})`);
    }
  });

  if (geometryOnly) {
    return {
      name: netlist.name,
      ...(netlist.source === undefined ? {} : { source: netlist.source }),
      rigid,
      flexible,
      offBoard,
      wires,
      nets: [...netlist.nets],
      unconnected: [...netlist.unconnected],
      ...(notes.length > 0 ? { reconciled: notes } : {}),
    };
  }

  // A wire that now joins two different declared nets (an agent split or renamed them) would short
  // them: it goes, and the router reconnects whatever still needs it.
  const netOfPin = new Map(netlist.nets.flatMap((n) => n.pins.map((p) => [p, n.name] as const)));
  const stripNets = new Map<string, Set<string>>();
  const stripOf = (end: Endpoint): string =>
    isBoardHole(end) ? `${end.boardId}:${nodeId(end.hole, optionsOf(swap(end.boardId)))}` : `off:${end.ref}`;
  const mark = (end: Endpoint, pin: string): void => {
    const net = netOfPin.get(pin);
    if (net === undefined) return;
    const key = stripOf(end);
    stripNets.set(key, (stripNets.get(key) ?? new Set()).add(net));
  };
  for (const p of rigid) {
    for (const pin of p.def.pins) {
      try {
        mark(boardHole(p.boardId, pinHole(p, pin.id)), `${p.ref}.${pin.id}`);
      } catch {
        /* off the board: LVS reports it */
      }
    }
  }
  for (const f of flexible) f.at.forEach((h, i) => mark(boardHole(f.boardId, h), `${f.ref}.${f.def.leads[i]}`));
  for (const o of offBoard) for (const t of o.terminals) mark({ kind: "off-board", ref: `${o.ref}.${t}` }, `${o.ref}.${t}`);
  const single = (end: Endpoint): string | null => {
    const nets = stripNets.get(stripOf(end));
    return nets !== undefined && nets.size === 1 ? [...nets][0]! : null;
  };
  const kept = wires.filter((w) => {
    const a = single(w.from);
    const b = single(w.to);
    if (a === null || b === null || a === b) return true;
    notes.push(`fil ${endpointLabel(w.from, true)}↔${endpointLabel(w.to, true)} retiré : il reliait ${a} à ${b}`);
    return false;
  });

  const solved = solveIncremental(netlist, { rigid, flexible, wires: kept, offBoard });
  const back = (end: Endpoint): Endpoint => (isBoardHole(end) ? boardHole(swap(end.boardId), end.hole) : end);
  return {
    ...solved,
    rigid: solved.rigid.map((p) => ({ ...p, boardId: swap(p.boardId) })),
    flexible: solved.flexible.map((f) => ({ ...f, boardId: swap(f.boardId) })),
    wires: solved.wires.map((w) => ({ ...w, from: back(w.from), to: back(w.to) })),
    ...(notes.length > 0 ? { reconciled: notes } : {}),
  };
};

export const loadNetlist = (text: string): Circuit => {
  const doc: NetlistDoc = parseYaml(text) ?? fail("Fichier vide ou illisible");
  if (typeof doc !== "object") fail("Le fichier ne décrit pas un montage");
  return circuitFromDoc(doc);
};

/** A desk-pinned YAML exactly as laid out: no placing, routing or dropping (desk drift check). */
export const loadPinnedGeometry = (text: string): Circuit => {
  const doc: NetlistDoc = parseYaml(text) ?? fail("Fichier vide ou illisible");
  if (typeof doc !== "object") fail("Le fichier ne décrit pas un montage");
  return isDeskPinned(doc) ? reconcileDeskLayout(doc, true) : circuitFromDoc(doc);
};
