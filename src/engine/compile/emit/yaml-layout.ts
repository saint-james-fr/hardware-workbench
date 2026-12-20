import { parse as parseYaml, parseDocument, isMap, isSeq, YAMLMap, YAMLSeq, type Document } from 'yaml';
import type { CircuitDoc, HoleRef, PartDoc } from '../../circuit.js';
import { formatHole, nodeId, type Hole } from '../board/layout.js';
import { extractNets } from '../lvs/extract.js';
import { loadPinnedGeometry } from '../intent/load.js';
import { runLvs } from '../lvs/lvs.js';
import {
  boardOptionsFromDoc,
  defaultBoardIdFromDoc,
  profileForBoardId,
  type NetlistDoc,
  type PlacementValue,
} from '../intent/parse-doc.js';
import { FLEXIBLE_TYPES, RIGID_TYPES, rigidDef, type PartSpec } from '../intent/parts-from-spec.js';
import { parseFarads, parseOhms } from '../intent/values.js';
import { pinHole, type RigidPlacement } from '../layout/parts-types.js';
import { allMainHoles } from '../board/layout.js';
import { bredbordNameToCompileHole } from './holes.js';

/**
 * The desk's physical arrangement, in the netlist YAML's own words: where each part sits
 * (`placement`), the wires (`wires`), where the boards stand (`meta.desk.boards`) and where
 * off-board parts are (`parts.<ref>.offBoard`). Only layout: the netlist (`parts`, `nets`,
 * `unconnected`) is never touched by this.
 */
export type YamlLayout = {
  placement: Record<string, PlacementValue>;
  wires: ([string, string] | [string, string, 'solder'])[];
  /** Written as `meta.desk.boards` when the desk isn't a single default board at the origin. */
  boards: { id: string; type: string; x: number; z: number }[] | null;
  offBoard: Record<string, { x: number; y: number; z: number }>;
  /** What the YAML can't say (kept only in the desk sidecar), for the drift report. */
  unexpressed: string[];
};

/** How the desk and the netlist disagree: shown to the human, fixed only on request. */
export type DeskDrift = {
  /** Parts on the desk that the netlist doesn't have. */
  deskOnlyParts: string[];
  /** Netlist parts no longer on the desk. */
  removedParts: string[];
  /** Parts whose value was changed on the desk. */
  values: { ref: string; desk: string; yaml: string }[];
  /** LVS errors of the saved layout against the declared nets (a wire moved to another net…). */
  lvs: { code: string; ref: string; message: string }[];
  /** Layout the YAML can't express. */
  unexpressed: string[];
};

export const driftCount = (d: DeskDrift): number =>
  d.deskOnlyParts.length + d.removedParts.length + d.values.length + d.lvs.length;

const deskHole = (ref: HoleRef): Hole => bredbordNameToCompileHole(ref.hole);

const anchorFor = (
  ref: string,
  spec: PartSpec,
  part: PartDoc,
): { boardId: string; anchor: RigidPlacement['anchor'] } | null => {
  const def = rigidDef(ref, spec);
  if (part.pins.length !== def.pins.length) return null;
  const boardId = part.pins[0]!.board;
  if (part.pins.some((p) => p.board !== boardId)) return null;
  const holes = part.pins.map((p) => {
    try {
      return deskHole(p);
    } catch {
      return null;
    }
  });
  const want = holes.map((h) => (h === null ? '' : formatHole(h)));
  const matches = (anchor: RigidPlacement['anchor']): boolean => {
    const placement: RigidPlacement = { ref, def, boardId, anchor };
    try {
      return def.pins.every((pin, i) => formatHole(pinHole(placement, pin.id)) === want[i]);
    } catch {
      return false;
    }
  };
  const first = holes[0];
  if (first === null || first === undefined) return null;
  const pin0 = def.pins[0]!;
  if (first.kind === 'perf') {
    const guess = { kind: 'perf' as const, col: first.col - pin0.dcol, row: first.row };
    for (let dr = -20; dr <= 20; dr++) {
      const a = { ...guess, row: first.row + dr };
      if (a.row >= 1 && matches(a)) return { boardId, anchor: a };
    }
    return null;
  }
  if (first.kind !== 'main') return null;
  // Usually pin 0 pins the anchor down directly; a brute-force pass covers odd footprints.
  const rows = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] as const;
  const guessRow = rows[rows.indexOf(first.row) - pin0.drow];
  if (guessRow !== undefined) {
    const a = { kind: 'main' as const, col: first.col - pin0.dcol, row: guessRow };
    if (matches(a)) return { boardId, anchor: a };
  }
  for (const h of allMainHoles()) {
    if (matches(h)) return { boardId, anchor: h };
  }
  return null;
};

/** Desk document → layout sections of the variant's YAML. */
export const deskToYamlLayout = (desk: CircuitDoc, netlist: NetlistDoc): YamlLayout => {
  const parts = netlist.parts ?? {};
  const unexpressed: string[] = [];
  const boardIds = new Set(desk.boards.map((b) => b.id));
  const main = desk.boards.find((b) => !b.on) ?? desk.boards[0];
  const single = desk.boards.length === 1 && main !== undefined && main.id === 'b1' && main.x === 0 && main.z === 0;
  const keepDeskMeta = netlist.meta?.desk !== undefined;
  const boards = single && !keepDeskMeta ? null : desk.boards.map((b) => ({ id: b.id, type: b.type, x: b.x, z: b.z }));
  const defaultBoardId = boards?.[0]?.id ?? main?.id ?? 'b1';
  const scoped = (boardId: string, hole: Hole): string =>
    boardId === defaultBoardId ? formatHole(hole) : `${boardId}>${formatHole(hole)}`;

  const placement: Record<string, PlacementValue> = {};
  const offBoard: Record<string, { x: number; y: number; z: number }> = {};
  const deskParts = new Map(desk.parts.map((p) => [p.id, p]));
  for (const [ref, spec] of Object.entries(parts)) {
    const part = deskParts.get(ref);
    if (part === undefined) continue;
    if (spec.offBoard !== undefined) {
      if (part.x !== undefined && part.z !== undefined)
        offBoard[ref] = { x: round(part.x), y: spec.offBoard.y, z: round(part.z) };
      continue;
    }
    if (RIGID_TYPES.has(spec.type)) {
      const found = anchorFor(ref, spec, part);
      if (found === null) {
        unexpressed.push(`${ref} : posé d'une façon que le YAML ne sait pas dire (retourné ?)`);
        continue;
      }
      placement[ref] =
        found.boardId === defaultBoardId
          ? formatHole(found.anchor)
          : { board: found.boardId, at: formatHole(found.anchor) };
      continue;
    }
    if (FLEXIBLE_TYPES.has(spec.type)) {
      const [a, b] = part.pins;
      if (a === undefined || b === undefined || a.board !== b.board) {
        unexpressed.push(`${ref} : pattes sur deux planches`);
        continue;
      }
      try {
        const at: [string, string] = [formatHole(deskHole(a)), formatHole(deskHole(b))];
        placement[ref] = a.board === defaultBoardId ? at : { board: a.board, at };
      } catch {
        unexpressed.push(`${ref} : trou illisible`);
      }
    }
  }

  const wires: YamlLayout['wires'] = [];
  const end = (ref: HoleRef): string | null => {
    if (boardIds.has(ref.board)) return scoped(ref.board, deskHole(ref));
    const part = deskParts.get(ref.board);
    if (part !== undefined && parts[ref.board]?.offBoard !== undefined) return `${ref.board}.${ref.hole}`;
    return null;
  };
  for (const w of desk.wires) {
    let a: string | null = null;
    let b: string | null = null;
    try {
      a = end(w.a);
      b = end(w.b);
    } catch {
      /* unreadable hole */
    }
    if (a === null || b === null) {
      unexpressed.push(
        `fil ${w.a.board}:${w.a.hole}↔${w.b.board}:${w.b.hole} (vers un instrument ou une pièce hors netlist)`,
      );
      continue;
    }
    wires.push(w.solder ? [a, b, 'solder'] : [a, b]);
  }
  return { placement, wires, boards, offBoard, unexpressed };
};

const round = (v: number): number => Math.round(v * 100) / 100;

const flowSeq = (doc: Document, items: unknown[]) => {
  const node = doc.createNode(items);
  if (isSeq(node)) node.flow = true;
  return node;
};

/**
 * Writes the layout into the YAML text, leaving everything else (comments, netlist, order) as it
 * was, and marks the file `meta.layout: desk` so loading reconciles it with later netlist edits.
 */
export const patchYamlLayout = (text: string, layout: YamlLayout): string => {
  const doc = parseDocument(text);
  if (!isMap(doc.contents)) throw new Error('Le YAML ne décrit pas un montage');
  doc.setIn(['meta', 'layout'], 'desk');
  if (layout.boards !== null) {
    const boards = doc.createNode(layout.boards);
    if (isSeq(boards)) for (const item of boards.items) if (isMap(item)) item.flow = true;
    doc.setIn(['meta', 'desk', 'boards'], boards);
  }
  for (const [ref, at] of Object.entries(layout.offBoard)) {
    const node = doc.createNode(at);
    if (isMap(node)) node.flow = true;
    doc.setIn(['parts', ref, 'offBoard'], node);
  }
  const placement = new YAMLMap<unknown, unknown>();
  {
    for (const [ref, where] of Object.entries(layout.placement)) {
      if (Array.isArray(where)) placement.set(ref, flowSeq(doc, where));
      else if (typeof where === 'object') {
        const node = doc.createNode(
          Array.isArray(where.at) ? { board: where.board, at: flowSeq(doc, where.at) } : where,
        );
        if (isMap(node)) node.flow = true;
        placement.set(ref, node);
      } else placement.set(ref, where);
    }
  }
  doc.set('placement', placement);
  const wires = new YAMLSeq<unknown>();
  for (const w of layout.wires) wires.items.push(flowSeq(doc, w));
  doc.set('wires', wires);
  return doc.toString({ lineWidth: 0 });
};

/** Removes the desk layout (back to a netlist-only file the solver lays out). */
export const stripYamlLayout = (text: string): string => {
  const doc = parseDocument(text);
  doc.delete('placement');
  doc.delete('wires');
  doc.deleteIn(['meta', 'layout']);
  return doc.toString({ lineWidth: 0 });
};

const yamlValue = (spec: PartSpec): number | undefined => {
  if (spec.value === undefined) return undefined;
  try {
    if (spec.type === 'resistor' || spec.type === 'potentiometer')
      return typeof spec.value === 'number' ? spec.value : parseOhms(String(spec.value));
    if (spec.type === 'cap-ceramic' || spec.type === 'cap-electrolytic') return parseFarads(spec.value);
  } catch {
    return undefined;
  }
  return undefined;
};

/** `4700` → `4.7k`, `1e-7` → `100n`: the way netlists write values. */
export const formatSiValue = (value: number, kind: 'ohm' | 'farad'): string => {
  const steps =
    kind === 'ohm'
      ? ([
          [1e6, 'M'],
          [1e3, 'k'],
          [1, ''],
        ] as const)
      : ([
          [1e-6, 'u'],
          [1e-9, 'n'],
          [1e-12, 'p'],
        ] as const);
  for (const [scale, suffix] of steps) {
    if (value >= scale * 0.999) return `${Number((value / scale).toPrecision(3))}${suffix}`;
  }
  const [scale, suffix] = steps[steps.length - 1]!;
  return `${Number((value / scale).toPrecision(3))}${suffix}`;
};

/** Compares the desk with the netlist after the layout has been written into `yamlText`. */
export const deskDrift = (desk: CircuitDoc, yamlText: string, layout: YamlLayout): DeskDrift => {
  const netlist = (parseYaml(yamlText) ?? {}) as NetlistDoc;
  const parts = netlist.parts ?? {};
  const deskParts = new Map(desk.parts.map((p) => [p.id, p]));
  const values: DeskDrift['values'] = [];
  for (const [ref, spec] of Object.entries(parts)) {
    const part = deskParts.get(ref);
    const want = yamlValue(spec);
    if (part?.value === undefined || want === undefined) continue;
    if (Math.abs(part.value - want) > Math.max(1e-15, want * 1e-6)) {
      const kind = spec.type.startsWith('cap') ? 'farad' : 'ohm';
      values.push({ ref, desk: formatSiValue(part.value, kind), yaml: String(spec.value) });
    }
  }
  let lvs: DeskDrift['lvs'] = [];
  try {
    // LVS on the human's arrangement as saved, not on what reconcile would make of it.
    const circuit = loadPinnedGeometry(yamlText);
    const removed = new Set(Object.keys(parts).filter((r) => !deskParts.has(r)));
    lvs = runLvsLite(circuit, netlist, removed);
  } catch (error) {
    lvs = [{ code: 'compile', ref: '', message: error instanceof Error ? error.message : String(error) }];
  }
  return {
    deskOnlyParts: desk.parts.filter((p) => parts[p.id] === undefined).map((p) => p.id),
    removedParts: Object.keys(parts).filter((ref) => !deskParts.has(ref)),
    values,
    lvs,
    unexpressed: layout.unexpressed,
  };
};

const runLvsLite = (
  circuit: ReturnType<typeof loadPinnedGeometry>,
  netlist: NetlistDoc,
  removed: ReadonlySet<string>,
): DeskDrift['lvs'] => {
  const result = runLvs(circuit, boardOptionsFromDoc(netlist));
  return result.findings
    .filter((f) => f.severity === 'error')
    .filter((f) => ![...removed].some((r) => f.ref === r || f.ref.startsWith(`${r}.`)))
    .map((f) => ({ code: f.code, ref: f.ref, message: f.message }));
};

/**
 * "Update netlist from desk": the human's wiring becomes the declared netlist. Removed parts
 * leave `parts`/`placement`; nets are re-extracted from the saved geometry, keeping the existing
 * names (a split net keeps its name on the larger half, the rest get `_2`, `_3`…); desk values
 * are written back. Parts that exist only on the desk can't be added (no netlist type for them).
 */
export const netlistFromDesk = (desk: CircuitDoc, yamlText: string): string => {
  const doc = parseDocument(yamlText);
  const plain = (parseYaml(yamlText) ?? {}) as NetlistDoc;
  const parts = plain.parts ?? {};
  const deskParts = new Map(desk.parts.map((p) => [p.id, p]));
  for (const ref of Object.keys(parts)) {
    if (deskParts.has(ref)) continue;
    doc.deleteIn(['parts', ref]);
    doc.deleteIn(['placement', ref]);
  }
  for (const [ref, spec] of Object.entries(parts)) {
    const part = deskParts.get(ref);
    const want = yamlValue(spec);
    if (part?.value === undefined || want === undefined) continue;
    if (Math.abs(part.value - want) <= Math.max(1e-15, want * 1e-6)) continue;
    doc.setIn(['parts', ref, 'value'], formatSiValue(part.value, spec.type.startsWith('cap') ? 'farad' : 'ohm'));
  }
  // Extract with the old nets out of the way: the saved geometry alone decides.
  const known = new Set(Object.keys(parts).filter((ref) => deskParts.has(ref)));
  const oldNets = Object.entries(plain.nets ?? {}).map(([name, pins]) => ({
    name,
    pins: pins.filter((p) => known.has(p.slice(0, p.indexOf('.')))),
  }));
  doc.set('nets', doc.createNode({}));
  doc.set('unconnected', doc.createNode([]));
  const interim = doc.toString({ lineWidth: 0 });
  const interimPlain = (parseYaml(interim) ?? {}) as NetlistDoc;
  const circuit = loadPinnedGeometry(interim);
  const extraction = extractNets({ ...circuit, nets: [] }, boardOptionsFromDoc(interimPlain));
  const declaredOf = new Map(oldNets.flatMap((n) => n.pins.map((p) => [p, n.name] as const)));
  const groups = extraction.nets
    .map((n) => [...n.pins].sort())
    .filter((pins) => pins.length >= 2)
    .sort((a, b) => b.length - a.length);
  const used = new Set<string>();
  const nets: Record<string, string[]> = {};
  for (const pins of groups) {
    const counts = new Map<string, number>();
    for (const p of pins) {
      const n = declaredOf.get(p);
      if (n !== undefined) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    let name = ranked.find(([n]) => !used.has(n))?.[0];
    if (name === undefined) {
      const base = ranked[0]?.[0] ?? `N_${pins[0]!.replace('.', '_')}`;
      let i = 2;
      name = used.has(base) ? `${base}_${i}` : base;
      while (used.has(name)) name = `${base}_${++i}`;
    }
    used.add(name);
    nets[name] = pins;
  }
  const inNet = new Set(Object.values(nets).flat());
  const allPins = [
    ...circuit.rigid.flatMap((p) => p.def.pins.map((pin) => `${p.ref}.${pin.id}`)),
    ...circuit.flexible.flatMap((f) => f.def.leads.map((l) => `${f.ref}.${l}`)),
    ...circuit.offBoard.flatMap((o) => o.terminals.map((t) => `${o.ref}.${t}`)),
  ];
  const unconnected = allPins.filter((p) => !inNet.has(p));
  const netsNode = new YAMLMap<unknown, unknown>();
  for (const [name, pins] of Object.entries(nets)) netsNode.set(name, flowSeq(doc, pins));
  doc.set('nets', netsNode);
  doc.set('unconnected', flowSeq(doc, unconnected));
  return doc.toString({ lineWidth: 0 });
};

/** The main board's strip id of a hole, for tests and diagnostics. */
export const stripOfHole = (netlist: NetlistDoc, boardId: string, hole: Hole): string =>
  nodeId(hole, { ...boardOptionsFromDoc(netlist), profile: profileForBoardId(netlist, boardId) });

export { defaultBoardIdFromDoc };
