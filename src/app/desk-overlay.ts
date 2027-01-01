// When the project YAML changed under the desk (an agent edited the netlist), the desk recompiles
// it, and this carries over everything the YAML doesn't hold from the desk as it was: wire colours
// and bends, knob/switch states, EEPROM/firmware/code, notes, probes, bench instruments, rail strips
// and parts that exist only on the desk. Matching is by stable keys (part ref, a wire's two holes).

import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { allocId, holeKey, occupancy, type CircuitDoc, type HoleRef, type WireDoc } from '../engine/circuit';

const wireKey = (w: Pick<WireDoc, 'a' | 'b'>): string => [holeKey(w.a), holeKey(w.b)].sort().join('|');

const PART_DETAILS = ['state', 'data', 'initialMemory', 'firmware', 'firmwareName', 'source', 'usbPower'] as const;

type Netlist = {
  parts?: Record<string, { value?: unknown } | null>;
  nets?: Record<string, string[]>;
  unconnected?: string[];
  placement?: Record<string, unknown>;
  wires?: string[][];
};

/**
 * What to compile for a desk when the YAML changed under it: the new YAML without the parts that were
 * taken off the desk (they're a difference the user hasn't settled, not something to put back), or null
 * when nothing but the text changed and `old` is still right. `old` was saved with `oldYaml`, if known.
 */
export const netlistForDesk = (
  yaml: string,
  old: CircuitDoc,
  oldYaml: string | null,
  oldYamlParts: readonly string[],
): string | null => {
  const now = (parseYaml(yaml) ?? {}) as Netlist;
  if (oldYaml !== null && JSON.stringify(now) === JSON.stringify(parseYaml(oldYaml) ?? {})) return null;
  const gone = new Set(oldYamlParts.filter((ref) => now.parts?.[ref] && !old.parts.some((p) => p.id === ref)));
  if (gone.size === 0) return yaml;
  const stays = (pin: string): boolean => !gone.has(pin.slice(0, pin.indexOf('.')));
  const without = <T>(map: Record<string, T> = {}): Record<string, T> =>
    Object.fromEntries(Object.entries(map).filter(([ref]) => !gone.has(ref)));
  return stringifyYaml({
    ...now,
    parts: without(now.parts),
    nets: Object.fromEntries(
      Object.entries(now.nets ?? {})
        .map(([name, pins]) => [name, pins.filter(stays)] as const)
        .filter(([, pins]) => pins.length > 0),
    ),
    ...(now.unconnected ? { unconnected: now.unconnected.filter(stays) } : {}),
    ...(now.placement ? { placement: without(now.placement) } : {}),
    ...(now.wires ? { wires: now.wires.filter(([a = '', b = '']) => stays(a) && stays(b)) } : {}),
  });
};

/**
 * `oldYamlParts`: the parts the YAML had when `old` was saved. A part of `old` that the new YAML
 * lacks was removed by whoever edited the netlist if it was one of those; otherwise it only ever
 * lived on the desk and is kept. `yaml`: the text `old` was saved with and the new one, to keep a value
 * changed on the desk unless the netlist edit changed that same value.
 */
export const overlayDesk = (
  fresh: CircuitDoc,
  old: CircuitDoc | null,
  oldYamlParts: ReadonlySet<string> = new Set(),
  yaml: { before: string | null; now: string } | null = null,
): CircuitDoc => {
  if (!old) return fresh;
  const valueIn = (text: string): ((ref: string) => string) => {
    const parts = ((parseYaml(text) ?? {}) as Netlist).parts ?? {};
    return (ref) => JSON.stringify(parts[ref]?.value ?? null);
  };
  const before = yaml?.before ? valueIn(yaml.before) : null;
  const now = yaml ? valueIn(yaml.now) : null;
  const deskOnlyPart = (id: string): boolean => !fresh.parts.some((p) => p.id === id) && !oldYamlParts.has(id);
  const out: CircuitDoc = structuredClone(fresh);
  out.nextId = Math.max(fresh.nextId, old.nextId);
  if (!out.name && old.name) out.name = old.name;

  const oldParts = new Map(old.parts.map((p) => [p.id, p]));
  for (const part of out.parts) {
    const was = oldParts.get(part.id);
    if (!was || was.def !== part.def) continue;
    for (const key of PART_DETAILS) {
      if (was[key] !== undefined) (part as unknown as Record<string, unknown>)[key] = structuredClone(was[key]);
    }
    const sameInYaml = before !== null && now !== null && before(part.id) === now(part.id);
    if (was.value !== undefined && (part.value === undefined || sameInYaml)) part.value = was.value;
  }

  const oldWires = new Map(old.wires.map((w) => [wireKey(w), w]));
  for (const wire of out.wires) {
    const was = oldWires.get(wireKey(wire));
    if (!was) continue;
    wire.color = was.color;
    if (was.points) wire.points = structuredClone(was.points);
  }

  // Rail strips clipped to a board that's still there.
  const boardIds = new Set(out.boards.map((b) => b.id));
  for (const b of old.boards) {
    if (boardIds.has(b.id) || !b.on || !boardIds.has(b.on)) continue;
    out.boards.push(structuredClone(b));
    boardIds.add(b.id);
  }

  // Bench gear stands on the desk, not in the netlist.
  for (const key of ['supplies', 'meters', 'scopes'] as const) {
    const items = old[key];
    if (items?.length) (out as unknown as Record<string, unknown>)[key] = structuredClone(items);
  }
  const anchors = new Set<string>([
    ...boardIds,
    ...out.parts.map((p) => p.id),
    ...(out.supplies ?? []).map((s) => s.id),
    ...(out.meters ?? []).map((m) => m.id),
    ...(out.scopes ?? []).map((s) => s.id),
  ]);
  const reachable = (ref: HoleRef): boolean => anchors.has(ref.board);

  // Parts only the desk has (the netlist never named them), where their holes are still free.
  const taken = occupancy(out);
  for (const part of old.parts) {
    if (!deskOnlyPart(part.id)) continue;
    if (!part.pins.every((pin) => boardIds.has(pin.board) || anchors.has(pin.board))) continue;
    if (part.pins.some((pin) => taken.has(holeKey(pin)))) continue;
    out.parts.push(structuredClone(part));
    for (const pin of part.pins) taken.set(holeKey(pin), { kind: 'part', id: part.id, pin: 0 });
    anchors.add(part.id);
  }

  // Wires only the desk has: to bench gear or desk-only parts, where their ends are still free.
  const freshKeys = new Set(out.wires.map(wireKey));
  const deskOnly = new Set([
    ...(out.supplies ?? []).map((s) => s.id),
    ...(out.meters ?? []).map((m) => m.id),
    ...(out.scopes ?? []).map((s) => s.id),
    ...old.parts.filter((p) => deskOnlyPart(p.id)).map((p) => p.id),
  ]);
  for (const wire of old.wires) {
    if (freshKeys.has(wireKey(wire))) continue;
    if (!deskOnly.has(wire.a.board) && !deskOnly.has(wire.b.board)) continue;
    if (!reachable(wire.a) || !reachable(wire.b)) continue;
    if (!wire.solder && (taken.has(holeKey(wire.a)) || taken.has(holeKey(wire.b)))) continue;
    const kept = { ...structuredClone(wire), id: allocId(out, 'w') };
    out.wires.push(kept);
    if (!wire.solder) {
      taken.set(holeKey(wire.a), { kind: 'wire', id: kept.id, pin: 0 });
      taken.set(holeKey(wire.b), { kind: 'wire', id: kept.id, pin: 1 });
    }
  }

  const probes = (old.probes ?? []).filter((p) => reachable(p.at));
  if (probes.length) out.probes = structuredClone(probes);
  const notes = (old.notes ?? []).filter((n) => reachable(n.at));
  if (notes.length) out.notes = structuredClone(notes);
  return out;
};
