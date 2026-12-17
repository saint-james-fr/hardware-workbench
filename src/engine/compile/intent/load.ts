import { parse as parseYaml } from "yaml";
import { boardHole } from "../layout/board-endpoint.js";
import type {
  Circuit,
  Endpoint,
  FlexibleItem,
  OffBoardPart,
  WirePlacement,
} from "../layout/types.js";
import { resolveClearance } from "../lvs/resolve-clearance.js";
import { solveNetlist } from "../solve/index.js";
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
  const profileOf = (id: string) => profileForBoardId(doc, id);
  const defaultBoardId = defaultBoardIdFromDoc(doc);
  const multiBoard = deskBoardCount(doc) > 1;

  if (isNetlistOnly(doc)) {
    return solveNetlist(docToNetlist(doc));
  }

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

export const loadNetlist = (text: string): Circuit => {
  const doc: NetlistDoc = parseYaml(text) ?? fail("Fichier vide ou illisible");
  if (typeof doc !== "object") fail("Le fichier ne décrit pas un montage");
  return circuitFromDoc(doc);
};