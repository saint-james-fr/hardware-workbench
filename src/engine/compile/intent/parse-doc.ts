import { parse as parseYaml } from 'yaml';
import type { DeclaredNet } from '../layout/types.js';
import { BB830_PROFILE, profileForKind, type CompileBoardProfile } from '../board/profile.js';
import type { BoardOptions } from '../board/layout.js';
import { parsePinRef } from './hole-ref.js';
import { NetlistError } from './errors.js';
import {
  FLEXIBLE_TYPES,
  OFFBOARD_TYPES,
  RIGID_TYPES,
  flexibleDef,
  offBoardFromSpec,
  rigidDef,
  type PartSpec,
} from './parts-from-spec.js';
import type { Netlist } from '../solve/netlist.js';

const fail: (message: string) => never = (message) => {
  throw new NetlistError(message);
};

export type NetlistDoc = {
  name?: string;
  source?: string;
  meta?: {
    project?: string;
    board?: string;
    desk?: 'auto' | 'skip' | { skip?: boolean; boards?: { id: string; type: string; x: number; z: number }[] };
    /** `desk`: human desk layout (reconcile on load). `netlist`: PCB/EDA-authoritative — skip bredbord desk + geometry LVS. */
    layout?: string;
    /** Optional per-variant build medium override (breadboard | perfboard | pcb). */
    build_medium?: string;
    /** Optional per-variant SMD assembly strategy (`smd`, `breakouts`). */
    assembly?: { smd?: string; breakouts?: string[] };
  };
  board?: { splitRails?: boolean; kind?: string };
  parts?: Record<string, PartSpec>;
  nets?: Record<string, string[]>;
  unconnected?: string[];
  placement?: Record<string, PlacementValue>;
  wires?: ([string, string] | [string, string, 'solder'])[];
};

export type PlacementAt = string | [string, string];

export type PlacementValue = PlacementAt | { board: string; at: PlacementAt };

export const deskBoardsOf = (doc: NetlistDoc): { id: string; type: string; x: number; z: number }[] | undefined => {
  const desk = doc.meta?.desk;
  if (desk === undefined || typeof desk === 'string') return undefined;
  return desk.boards;
};

export const defaultBoardIdFromDoc = (doc: NetlistDoc): string => deskBoardsOf(doc)?.[0]?.id ?? 'b1';

export const unpackPlacement = (
  where: PlacementValue,
  defaultBoardId: string,
): { boardId: string; at: PlacementAt } => {
  if (typeof where === 'object' && where !== null && !Array.isArray(where) && 'board' in where) {
    return { boardId: where.board, at: where.at };
  }
  return { boardId: defaultBoardId, at: where };
};

export const deskBoardCount = (doc: NetlistDoc): number => deskBoardsOf(doc)?.length ?? 0;

export const resolveProfileFromDoc = (doc: NetlistDoc): CompileBoardProfile => {
  const fromMeta = doc.meta?.board?.trim();
  if (fromMeta !== undefined && fromMeta !== '') return profileForKind(fromMeta);
  const fromBoard = doc.board?.kind?.trim();
  if (fromBoard !== undefined && fromBoard !== '') return profileForKind(fromBoard);
  return BB830_PROFILE;
};

/** Resolve compile profile for a specific board id in a mixed multi-board desk. */
export const profileForBoardId = (doc: NetlistDoc, boardId: string): CompileBoardProfile => {
  const deskBoard = deskBoardsOf(doc)?.find((b) => b.id === boardId);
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

/** `symbolic`: pins and nets only, for a variant with no breadboard; package geometry is not checked. */
export const docToNetlist = (doc: NetlistDoc, symbolic = false): Netlist => {
  const parts = doc.parts ?? fail('The "parts:" section is missing');
  const board = boardOptionsFromDoc(doc);

  const rigid: Netlist['rigid'][number][] = [];
  const flexible: Netlist['flexible'][number][] = [];
  const offBoard: Netlist['offBoard'][number][] = [];

  for (const [ref, spec] of Object.entries(parts)) {
    if (spec.offBoard !== undefined || OFFBOARD_TYPES.has(spec.type)) {
      offBoard.push(offBoardFromSpec(ref, spec, symbolic));
      continue;
    }
    if (RIGID_TYPES.has(spec.type)) {
      rigid.push({ ref, def: rigidDef(ref, spec, symbolic) });
      continue;
    }
    if (FLEXIBLE_TYPES.has(spec.type)) {
      const { def, render } = flexibleDef(ref, spec);
      flexible.push({ ref, def, render });
      continue;
    }
    fail(`${ref}: unknown part type "${spec.type}"`);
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
          ? `net ${net.name}: part ${part} has no pin "${pin.slice(part.length + 1)}"`
          : `net ${net.name}: no part named ${part}`,
      );
    }
  }

  const unconnected = (doc.unconnected ?? []).flatMap((entry) => {
    if (!entry.endsWith('.*')) return [entry];
    const ref = entry.slice(0, -2);
    const pins = pinsOfPart.get(ref) ?? fail(`"${entry}": no part named ${ref}`);
    return pins.filter((pin) => !declared.has(pin));
  });

  return {
    name: doc.name ?? 'untitled',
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
  const doc: NetlistDoc = parseYaml(text) ?? fail('The file is empty or unreadable');
  if (typeof doc !== 'object') fail('The file does not describe a circuit');
  return docToNetlist(doc);
};

/** The part refs a YAML text declares; none when it can't be read. */
export const netlistPartRefs = (text: string): string[] => {
  try {
    return Object.keys(((parseYaml(text) ?? {}) as NetlistDoc).parts ?? {});
  } catch {
    return [];
  }
};

/**
 * The netlist part of a YAML text, as a key to compare by: parts without their desk position, nets,
 * unconnected. Unreadable text is its own key, so it never passes for an unchanged netlist.
 */
export const netlistIntent = (text: string): string => {
  try {
    const doc = (parseYaml(text) ?? {}) as NetlistDoc;
    const parts = Object.fromEntries(
      Object.entries(doc.parts ?? {}).map(([ref, spec]) => {
        const { offBoard: _o, ...rest } = spec ?? {};
        return [ref, rest];
      }),
    );
    return JSON.stringify({ parts, nets: doc.nets ?? {}, unconnected: doc.unconnected ?? [] });
  } catch {
    return text;
  }
};
