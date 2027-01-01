import { parse as parseYaml } from 'yaml';
import { isRecord } from '../../../shared/guards.js';
import type { DeclaredNet } from '../layout/types.js';
import { isBoardType, type BoardType } from '../../breadboard.js';
import { BB830_PROFILE, compileProfileOf, profileForKind, type CompileBoardProfile } from '../board/profile.js';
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
  if (desk === undefined || desk === null || typeof desk === 'string') return undefined;
  return desk.boards?.map((b, i) => ({ ...b, id: b.id ?? `b${i + 1}` }));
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

const resolveProfileFromDoc = (doc: NetlistDoc): CompileBoardProfile => {
  const fromMeta = doc.meta?.board?.trim();
  if (fromMeta !== undefined && fromMeta !== '') return profileForKind(fromMeta);
  const fromBoard = doc.board?.kind?.trim();
  if (fromBoard !== undefined && fromBoard !== '') return profileForKind(fromBoard);
  return BB830_PROFILE;
};

/** Resolve compile profile for a specific board id in a mixed multi-board desk. */
export const profileForBoardId = (doc: NetlistDoc, boardId: string): CompileBoardProfile => {
  const type = deskBoardsOf(doc)?.find((b) => b.id === boardId)?.type;
  return (type === undefined ? null : compileProfileOf(type)) ?? resolveProfileFromDoc(doc);
};

/** The boards a variant declares, or the single one it gets by default. */
const boardTypesOf = (doc: NetlistDoc): ReadonlyMap<string, BoardType> => {
  const declared = deskBoardsOf(doc) ?? [];
  if (declared.length === 0) return new Map([[defaultBoardIdFromDoc(doc), resolveProfileFromDoc(doc).kind]]);
  return new Map(
    declared.map(({ id, type }) => [
      id,
      isBoardType(type) ? type : fail(`meta.desk.boards: "${type}" (board ${id}) is not a board type`),
    ]),
  );
};

export const boardOptionsFromDoc = (doc: NetlistDoc): BoardOptions => ({
  profile: profileForBoardId(doc, defaultBoardIdFromDoc(doc)),
  boards: boardTypesOf(doc),
  ...(doc.board?.splitRails === true ? { splitRails: true } : {}),
});

const isText = (value: unknown): value is string => typeof value === 'string';

/** A section that is not written as the compiler reads it is named here, before anything trips over it. */
const checkShape = (doc: NetlistDoc): void => {
  for (const [ref, spec] of Object.entries(doc.parts ?? {})) {
    if (!isRecord(spec) || !isText(spec.type))
      fail(`${ref}: a part is written "${ref}: { type: resistor, value: 10k }"`);
  }
  const pinList = (where: string, pins: unknown): void => {
    if (!Array.isArray(pins)) fail(`${where}: write a list of pins, for example [U1.14, R1.1]`);
    const wrong = pins.find((pin) => !isText(pin) || !/^[^.]+\../.test(pin));
    if (wrong !== undefined) fail(`${where}: ${JSON.stringify(wrong)} is not a pin (use "U1.14")`);
  };
  for (const [name, pins] of Object.entries(doc.nets ?? {})) pinList(`net ${name}`, pins);
  if (doc.unconnected !== undefined && doc.unconnected !== null) pinList('unconnected', doc.unconnected);
};

/** `symbolic`: pins and nets only, for a variant with no breadboard; package geometry is not checked. */
export const docToNetlist = (doc: NetlistDoc, symbolic = false): Netlist => {
  const parts = doc.parts ?? fail('The "parts:" section is missing');
  checkShape(doc);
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
  Object.keys(doc.placement ?? {}).length === 0 && (doc.wires ?? []).length === 0;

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
