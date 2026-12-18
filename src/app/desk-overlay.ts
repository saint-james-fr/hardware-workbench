// When the project YAML changed under the desk (an agent edited the netlist), the desk recompiles
// it, and this carries over everything the YAML doesn't hold from the desk as it was: wire colours
// and bends, knob/switch states, EEPROM/firmware/code, notes, probes, bench instruments, rail strips
// and parts that exist only on the desk. Matching is by stable keys (part ref, a wire's two holes).

import { allocId, holeKey, occupancy, type CircuitDoc, type HoleRef, type WireDoc } from '../engine/circuit';

const wireKey = (w: Pick<WireDoc, 'a' | 'b'>): string => [holeKey(w.a), holeKey(w.b)].sort().join('|');

const PART_DETAILS = ['state', 'data', 'initialMemory', 'firmware', 'firmwareName', 'source', 'usbPower'] as const;

/**
 * `oldYamlParts`: the parts the YAML had when `old` was saved. A part of `old` that the new YAML
 * lacks was removed by whoever edited the netlist if it was one of those; otherwise it only ever
 * lived on the desk and is kept.
 */
export const overlayDesk = (
  fresh: CircuitDoc,
  old: CircuitDoc | null,
  oldYamlParts: ReadonlySet<string> = new Set(),
): CircuitDoc => {
  if (!old) return fresh;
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
    if (part.value === undefined && was.value !== undefined) part.value = was.value;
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
