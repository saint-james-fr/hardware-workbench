import { parse as parseYaml } from "yaml";
import type { DeclaredNet } from "../layout/types.js";
import {
  BB830_PROFILE,
  profileForKind,
  type CompileBoardProfile,
} from "../board/profile.js";
import type { BoardOptions } from "../board/layout.js";
import { parsePinRef } from "./hole-ref.js";
import { NetlistError } from "./errors.js";
import {
  FLEXIBLE_TYPES,
  RIGID_TYPES,
  flexibleDef,
  offBoardFromSpec,
  rigidDef,
  type PartSpec,
} from "./parts-from-spec.js";
import type { Netlist } from "../solve/netlist.js";
import { solveNetlist } from "../solve/index.js";

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

export type NetlistDoc = {
  name?: string;
  source?: string;
  meta?: {
    project?: string;
    board?: string;
    desk?: { boards: { id: string; type: string; x: number; z: number }[] };
  };
  board?: { splitRails?: boolean; kind?: string };
  parts?: Record<string, PartSpec>;
  nets?: Record<string, string[]>;
  unconnected?: string[];
  /** Static MCU pin levels for simulation (Pico option a): `pins: { GP2: 1, GP6: 0 }`. */
  sim?: { pins?: Record<string, number | boolean | string> };
  placement?: Record<string, PlacementValue>;
  wires?: ([string, string] | [string, string, "solder"])[];
};

export type PlacementAt = string | [string, string];

export type PlacementValue = PlacementAt | { board: string; at: PlacementAt };

export const defaultBoardIdFromDoc = (doc: NetlistDoc): string =>
  doc.meta?.desk?.boards?.[0]?.id ?? "b1";

export const unpackPlacement = (
  where: PlacementValue,
  defaultBoardId: string,
): { boardId: string; at: PlacementAt } => {
  if (typeof where === "object" && where !== null && !Array.isArray(where) && "board" in where) {
    return { boardId: where.board, at: where.at };
  }
  return { boardId: defaultBoardId, at: where };
};

export const deskBoardCount = (doc: NetlistDoc): number => doc.meta?.desk?.boards?.length ?? 0;

export const resolveProfileFromDoc = (doc: NetlistDoc): CompileBoardProfile => {
  const fromMeta = doc.meta?.board?.trim();
  if (fromMeta !== undefined && fromMeta !== "") return profileForKind(fromMeta);
  const fromBoard = doc.board?.kind?.trim();
  if (fromBoard !== undefined && fromBoard !== "") return profileForKind(fromBoard);
  return BB830_PROFILE;
};

/** Resolve compile profile for a specific board id in a mixed multi-board desk. */
export const profileForBoardId = (doc: NetlistDoc, boardId: string): CompileBoardProfile => {
  const deskBoard = doc.meta?.desk?.boards?.find((b) => b.id === boardId);
  if (deskBoard !== undefined) {
    try {
      return profileForKind(deskBoard.type);
    } catch {
      /* fall back to document profile */
    }
  }
  return resolveProfileFromDoc(doc);
};

export const boardOptionsFromDoc = (doc: NetlistDoc): BoardOptions => ({
  profile: resolveProfileFromDoc(doc),
  ...(doc.board?.splitRails === true ? { splitRails: true } : {}),
});

/** Normalises a YAML GPIO level (`1`, `true`, `'high'`, `0`, `'low'`) to 0 | 1. */
const simLevel = (value: unknown): 0 | 1 | null => {
  if (value === 1 || value === true || value === '1' || value === 'high' || value === 'on') return 1;
  if (value === 0 || value === false || value === '0' || value === 'low' || value === 'off') return 0;
  return null;
};

/** Declared GPIO levels for a part, from top-level `sim.pins` (GP2 or REF.GP2) and part-level sim. */
const simPinsFor = (
  ref: string,
  spec: PartSpec,
  doc: NetlistDoc,
): Record<string, 0 | 1> | undefined => {
  const out: Record<string, 0 | 1> = {};
  for (const [key, raw] of Object.entries(doc.sim?.pins ?? {})) {
    const level = simLevel(raw);
    if (level === null) continue;
    if (key.includes('.')) {
      const [r, pin] = key.split('.');
      if (r === ref && pin) out[pin] = level;
    } else {
      out[key] = level;
    }
  }
  for (const [key, raw] of Object.entries(spec.sim?.pins ?? {})) {
    const level = simLevel(raw);
    if (level !== null) out[key] = level;
  }
  return Object.keys(out).length ? out : undefined;
};

export const docToNetlist = (doc: NetlistDoc): Netlist => {
  const parts = doc.parts ?? fail("Il manque la section « parts: »");
  const board = boardOptionsFromDoc(doc);

  const rigid: Netlist["rigid"][number][] = [];
  const flexible: Netlist["flexible"][number][] = [];
  const offBoard: Netlist["offBoard"][number][] = [];

  for (const [ref, spec] of Object.entries(parts)) {
    if (spec.offBoard !== undefined) {
      offBoard.push(offBoardFromSpec(ref, spec));
      continue;
    }
    if (RIGID_TYPES.has(spec.type)) {
      const simPins = simPinsFor(ref, spec, doc);
      rigid.push({ ref, def: rigidDef(ref, spec), ...(simPins ? { simPins } : {}) });
      continue;
    }
    if (FLEXIBLE_TYPES.has(spec.type)) {
      const { def, render } = flexibleDef(ref, spec);
      flexible.push({ ref, def, render });
      continue;
    }
    fail(`${ref} : type inconnu « ${spec.type} »`);
  }

  const nets: DeclaredNet[] = Object.entries(doc.nets ?? {}).map(([name, pins]) => ({
    name,
    pins,
  }));

  const pinsOfPart = new Map<string, string[]>([
    ...rigid.map((p) => [p.ref, p.def.pins.map((pin) => `${p.ref}.${pin.id}`)] as const),
    ...flexible.map((i) => [i.ref, i.def.leads.map((lead) => `${i.ref}.${lead}`)] as const),
    ...offBoard.map((p) => [p.ref, p.terminals.map((t) => `${p.ref}.${t}`)] as const),
  ]);

  const declared = new Set(nets.flatMap((net) => net.pins));
  const knownPins = new Set([...pinsOfPart.values()].flat());
  for (const net of nets) {
    for (const pin of net.pins) {
      if (knownPins.has(pin)) continue;
      const { part } = parsePinRef(pin);
      fail(
        pinsOfPart.has(part)
          ? `net ${net.name} : la pièce ${part} n'a pas de patte « ${pin.slice(part.length + 1)} »`
          : `net ${net.name} : aucune pièce nommée ${part}`,
      );
    }
  }

  const unconnected = (doc.unconnected ?? []).flatMap((entry) => {
    if (!entry.endsWith(".*")) return [entry];
    const ref = entry.slice(0, -2);
    const pins = pinsOfPart.get(ref) ?? fail(`« ${entry} » : aucune pièce nommée ${ref}`);
    return pins.filter((pin) => !declared.has(pin));
  });

  return {
    name: doc.name ?? "sans titre",
    ...(doc.source === undefined ? {} : { source: doc.source }),
    board,
    rigid,
    flexible,
    offBoard,
    nets,
    unconnected,
  };
};

export const isNetlistOnly = (doc: NetlistDoc): boolean =>
  (doc.placement === undefined || Object.keys(doc.placement).length === 0) &&
  (doc.wires === undefined || doc.wires.length === 0);

export const parseNetlistYaml = (text: string): Netlist => {
  const doc: NetlistDoc = parseYaml(text) ?? fail("Fichier vide ou illisible");
  if (typeof doc !== "object") fail("Le fichier ne décrit pas un montage");
  return docToNetlist(doc);
};

export const circuitFromNetlistYaml = (text: string) => solveNetlist(parseNetlistYaml(text));