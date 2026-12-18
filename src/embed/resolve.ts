// Pure probe/part/net resolution for the desk bridge. No Three.js and no DOM: tests can exercise it
// against a synthetic CircuitDoc, and DebugOverlay turns the resolved HoleRef into a world position.

import { boardSpec } from '../engine/breadboard';
import type { CircuitDoc, HoleRef, PartDoc } from '../engine/circuit';
import { deskTraceFor } from '../engine/compile/analyze/desk-trace';
import { compilePinKey } from '../engine/compile/analyze/pin-keys';
import { PARTS, type PartDef } from '../engine/parts';
import type { DeskProbePoint } from '../shared/desk-bridge';
import { partRef } from '../ui/refs';

export type ResolvedProbe = {
  hole: HoleRef;
  /** Human/agent label, e.g. `J2.tip`, `U4.3`, `GND (J1.ring)`, `b1:a10`. */
  label: string;
  source: 'part' | 'hole' | 'net';
  partId?: string;
  partRef?: string;
  pinIndex?: number;
  pinLabel?: string;
};

export type ProbeResolution = { ok: true; target: ResolvedProbe } | { ok: false; error: string };

export type PinResolution = { ok: true; index: number; label: string } | { ok: false; error: string };

const refOf = (doc: CircuitDoc, part: PartDoc): string => partRef(doc, part.id) || part.id;

/** Finds a part by YAML/compile ref (`U4`, `J2`), desk ref (`R1`) or internal id (`p3`). */
export function findPartByRef(doc: CircuitDoc, ref: string): PartDoc | undefined {
  const needle = ref.trim();
  if (!needle) return undefined;
  const exact = doc.parts.find((p) => p.id === needle || (partRef(doc, p.id) || p.id) === needle);
  if (exact) return exact;
  const lower = needle.toLowerCase();
  return doc.parts.find((p) => p.id.toLowerCase() === lower || (partRef(doc, p.id) || p.id).toLowerCase() === lower);
}

const hasPinNames = (def: PartDef): def is PartDef & { pinNames: readonly string[] } => 'pinNames' in def;

/** Human pin label matching compile pin keys where they exist (jack `tip`, DIP `3`, LED `a`, pot `W`). */
function pinLabelAt(part: PartDoc, def: PartDef, index: number): string {
  if (def.kind === 'jack' && hasPinNames(def) && def.pinNames[index]) return def.pinNames[index]!;
  try {
    const key = compilePinKey(part, def, index);
    const dot = key.indexOf('.');
    return dot >= 0 ? key.slice(dot + 1) : key;
  } catch {
    return String(index + 1);
  }
}

function pinAliases(def: PartDef, index: number): string[] {
  switch (def.kind) {
    case 'led':
    case 'diode':
      return index === 0 ? ['anode', 'a', '+'] : ['cathode', 'k', '-'];
    case 'capacitor':
      return index === 0 ? ['+', 'positive', 'anode', '1'] : ['-', 'negative', 'cathode', '2'];
    case 'pot':
      return index === 0 ? ['1', 'end1', 'end 1'] : index === 1 ? ['2', 'wiper', 'w'] : ['3', 'end3', 'end 3'];
    case 'transistor':
      return [['emitter'], ['base'], ['collector']][index] ?? [];
    case 'slide':
      return index === 1 ? ['2', 'common', 'com'] : [String(index + 1)];
    case 'pushswitch':
      return index === 1 || index === 4 ? [String(index + 1), 'common', 'com'] : [String(index + 1)];
    default:
      return [String(index + 1)];
  }
}

function pinCandidates(part: PartDoc, def: PartDef, index: number): Set<string> {
  const names = new Set<string>();
  if (hasPinNames(def) && def.pinNames[index]) names.add(def.pinNames[index]!.toLowerCase());
  names.add(pinLabelAt(part, def, index).toLowerCase());
  for (const alias of pinAliases(def, index)) names.add(alias.toLowerCase());
  return names;
}

function knownPinsText(part: PartDoc, def: PartDef): string {
  const names = hasPinNames(def) ? def.pinNames : null;
  if (names && names.length) {
    const shown = names.slice(0, 12).join(', ');
    return `${names.length} (${shown}${names.length > 12 ? ', …' : ''})`;
  }
  return `1..${part.pins.length}`;
}

/** Resolves a 1-based pin number or terminal/pin name (`tip`, `sleeve`, `ring`, `OUT`, `3`, `anode`). */
export function resolvePartPin(doc: CircuitDoc, part: PartDoc, pin?: string | number): PinResolution {
  const ref = refOf(doc, part);
  const def = PARTS[part.def];
  if (!def) return { ok: false, error: `Unknown part definition "${part.def}" for ${ref}` };
  const count = part.pins.length;
  if (count === 0) return { ok: false, error: `Part ${ref} has no pins placed in holes` };
  if (pin === undefined) return { ok: true, index: 0, label: pinLabelAt(part, def, 0) };
  if (typeof pin === 'number') {
    if (!Number.isInteger(pin) || pin < 1 || pin > count)
      return {
        ok: false,
        error: `Part ${ref} has no pin ${String(pin)} — known: ${knownPinsText(part, def)}`,
      };
    return { ok: true, index: pin - 1, label: pinLabelAt(part, def, pin - 1) };
  }
  const raw = pin.trim();
  if (!raw) return { ok: false, error: `Part ${ref} has an empty pin name` };
  const query = raw.replace(/^pin\s+/i, '').toLowerCase();
  if (/^\d+$/.test(query)) {
    const n = Number(query);
    if (n < 1 || n > count)
      return {
        ok: false,
        error: `Part ${ref} has no pin ${raw} — known: ${knownPinsText(part, def)}`,
      };
    return { ok: true, index: n - 1, label: pinLabelAt(part, def, n - 1) };
  }
  for (let i = 0; i < count; i++) {
    if (pinCandidates(part, def, i).has(query))
      return { ok: true, index: i, label: pinLabelAt(part, def, i) };
  }
  return {
    ok: false,
    error: `Part ${ref} has no pin "${raw}" — known: ${knownPinsText(part, def)}`,
  };
}

function holeExistsIn(doc: CircuitDoc, board: string, hole: string): boolean {
  const b = doc.boards.find((x) => x.id === board);
  if (b && boardSpec(b.type).hole(hole)) return true;
  if (doc.supplies?.some((s) => s.id === board) && (hole === '+' || hole === '-')) return true;
  const part = doc.parts.find((p) => p.id === board);
  if (part) {
    const def = PARTS[part.def];
    if (def?.kind === 'jack' && def.pinNames.includes(hole)) return true;
  }
  return false;
}

function holeLabelOf(ref: HoleRef): string {
  return ref.board === 'b1' ? `b1:${ref.hole}` : `${ref.board}:${ref.hole}`;
}

/** Resolves `{hole}` to a board hole across the doc (optionally `board:hole` scoped). */
export function resolveHoleTarget(doc: CircuitDoc, rawHole: string): ProbeResolution {
  const raw = rawHole.trim();
  if (!raw) return { ok: false, error: 'Hole name is empty' };
  const colon = raw.indexOf(':');
  if (colon > 0) {
    const board = raw.slice(0, colon);
    const hole = raw.slice(colon + 1);
    if (hole && holeExistsIn(doc, board, hole))
      return { ok: true, target: { hole: { board, hole }, source: 'hole', label: `${board}:${hole}` } };
    return { ok: false, error: `Unknown hole "${raw}" — no board "${board}" has hole "${hole}"` };
  }
  for (const b of doc.boards) {
    if (boardSpec(b.type).hole(raw))
      return {
        ok: true,
        target: { hole: { board: b.id, hole: raw }, source: 'hole', label: holeLabelOf({ board: b.id, hole: raw }) },
      };
  }
  return { ok: false, error: `Unknown hole "${raw}" on this circuit's boards` };
}

function tryResolveCompilePin(doc: CircuitDoc, pinKey: string): ResolvedProbe | null {
  const key = pinKey.trim();
  const dot = key.lastIndexOf('.');
  if (dot <= 0 || dot === key.length - 1) return null;
  const part = findPartByRef(doc, key.slice(0, dot));
  if (!part) return null;
  const pinPart = key.slice(dot + 1);
  const resolved = resolvePartPin(doc, part, pinPart);
  if (!resolved.ok) return null;
  const hole = part.pins[resolved.index];
  if (!hole) return null;
  const ref = refOf(doc, part);
  return {
    hole,
    source: 'part',
    partId: part.id,
    partRef: ref,
    pinIndex: resolved.index,
    pinLabel: resolved.label,
    label: `${ref}.${resolved.label}`,
  };
}

/** Resolves a net name via declared `compileMeta.declaredNets`, then extracted LVS net names. */
export function resolveNetTarget(doc: CircuitDoc, rawName: string, fromRef = false): ProbeResolution {
  const name = rawName.trim();
  if (!name) return { ok: false, error: 'Net name is empty' };
  const declared = doc.compileMeta?.declaredNets ?? [];
  const match =
    declared.find((n) => n.name === name) ?? declared.find((n) => n.name.toLowerCase() === name.toLowerCase());
  if (match) {
    for (const pinKey of match.pins) {
      const inner = tryResolveCompilePin(doc, pinKey);
      if (inner)
        return {
          ok: true,
          target: { ...inner, source: 'net', label: `${match.name} (${inner.label})` },
        };
    }
    return { ok: false, error: `Net "${match.name}" has no placed pin on the desk` };
  }
  try {
    const trace = deskTraceFor(doc);
    if (trace) {
      const found = [...trace.netNames.entries()].find(
        ([, label]) =>
          label === name ||
          label.toLowerCase() === name.toLowerCase() ||
          label.split('/').some((part) => part.toLowerCase() === name.toLowerCase()),
      );
      if (found) {
        const [netId] = found;
        const net = trace.extraction.nets.find((n) => n.id === netId);
        for (const pinKey of net?.pins ?? []) {
          const inner = tryResolveCompilePin(doc, pinKey);
          if (inner)
            return {
              ok: true,
              target: { ...inner, source: 'net', label: `${name} (${inner.label})` },
            };
        }
        return { ok: false, error: `Net "${name}" has no placed pin on the desk` };
      }
    }
  } catch (error: unknown) {
    return {
      ok: false,
      error: `Could not resolve net "${name}": ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return {
    ok: false,
    error: fromRef
      ? `Unknown probe target "${name}" — not a part ref and no net named "${name}" was found`
      : `Unknown net "${name}" — no declared or extracted net has that name`,
  };
}

/** Resolves a DeskProbePoint (`{ref, pin?}`, `{hole}` or `{net}`) against the live document. */
export function resolveProbePoint(doc: CircuitDoc, point: DeskProbePoint): ProbeResolution {
  if (typeof point !== 'object' || point === null) return { ok: false, error: 'Invalid probe point' };
  if ('ref' in point && typeof point.ref === 'string' && point.ref.trim()) {
    const ref = point.ref.trim();
    const pin = 'pin' in point ? point.pin : undefined;
    const part = findPartByRef(doc, ref);
    if (!part) {
      // The bench scenario example uses `{ ref: GND }` as shorthand for the ground net.
      if (pin === undefined) {
        if ('hole' in point && typeof point.hole === 'string' && point.hole.trim()) {
          const byHole = resolveHoleTarget(doc, point.hole);
          if (byHole.ok) return byHole;
        }
        return resolveNetTarget(doc, ref, true);
      }
      return { ok: false, error: `Unknown part ref "${ref}"` };
    }
    if (pin === undefined && 'hole' in point && typeof point.hole === 'string' && point.hole.trim()) {
      const byHole = resolveHoleTarget(doc, point.hole);
      if (byHole.ok) return byHole;
    }
    const resolved = resolvePartPin(doc, part, pin);
    if (!resolved.ok) return resolved;
    const hole = part.pins[resolved.index];
    if (!hole)
      return { ok: false, error: `Part ${ref} pin ${resolved.label} is not placed in a hole` };
    const label = refOf(doc, part);
    return {
      ok: true,
      target: {
        hole,
        source: 'part',
        partId: part.id,
        partRef: label,
        pinIndex: resolved.index,
        pinLabel: resolved.label,
        label: `${label}.${resolved.label}`,
      },
    };
  }
  if ('hole' in point && typeof point.hole === 'string' && point.hole.trim())
    return resolveHoleTarget(doc, point.hole);
  if ('net' in point && typeof point.net === 'string' && point.net.trim())
    return resolveNetTarget(doc, point.net);
  return { ok: false, error: 'Invalid probe point — expected {ref, pin?}, {hole} or {net}' };
}
