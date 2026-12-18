import { describe, expect, it } from 'vitest';
import { findPartByRef, resolvePartPin, resolveProbePoint } from '../src/embed/resolve';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import {
  isDeskFocus,
  isDeskMeterReading,
  isDeskProbePlacement,
  isDeskProbePoint,
  isDeskToWorkspaceMessage,
  isWorkspaceToDeskMessage,
} from '../src/shared/desk-bridge';

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });

/** A small desk like demo-pedal: U4 DIP on b1, J2 off-board jack, R1 resistor (desk id p1), declared nets. */
function probeDoc(): CircuitDoc {
  const doc = createDoc();
  doc.parts.push({
    id: 'U4',
    def: 'tlp-optocoupler',
    pins: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'].map((hole) => h(hole)),
  });
  doc.parts.push({
    id: 'J2',
    def: 'jack-3.5mm',
    pins: [
      { board: 'J2', hole: 'tip' },
      { board: 'J2', hole: 'sleeve' },
    ],
    x: 45,
    z: -42,
  });
  doc.parts.push({ id: 'p1', def: 'resistor', pins: [h('a10'), h('a14')], value: 1000 });
  doc.compileMeta = {
    declaredNets: [
      { name: 'GND', pins: ['J2.sleeve', 'U4.4'] },
      { name: 'AUDIO_L', pins: ['J2.tip'] },
    ],
  };
  return doc;
}

describe('desk probe/part resolution', () => {
  it('finds parts by YAML ref, generated desk ref and id', () => {
    const doc = probeDoc();
    expect(findPartByRef(doc, 'U4')?.id).toBe('U4');
    expect(findPartByRef(doc, 'u4')?.id).toBe('U4');
    expect(findPartByRef(doc, 'J2')?.id).toBe('J2');
    expect(findPartByRef(doc, 'R1')?.id).toBe('p1');
    expect(findPartByRef(doc, 'p1')?.id).toBe('p1');
    expect(findPartByRef(doc, 'NOPE')).toBeUndefined();
  });

  it('resolves pin numbers and terminal names', () => {
    const doc = probeDoc();
    const u4 = doc.parts[0]!;
    expect(resolvePartPin(doc, u4, 3)).toEqual({ ok: true, index: 2, label: '3' });
    expect(resolvePartPin(doc, u4, '3')).toEqual({ ok: true, index: 2, label: '3' });
    expect(resolvePartPin(doc, u4, 'GND')).toEqual({ ok: true, index: 5, label: '6' });
    expect(resolvePartPin(doc, u4, undefined)).toEqual({ ok: true, index: 0, label: '1' });
    const bad = resolvePartPin(doc, u4, 99);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('known');
  });

  it('resolves {ref, pin} part probes to the exact hole', () => {
    const doc = probeDoc();
    const u4 = resolveProbePoint(doc, { ref: 'U4', pin: 3 });
    expect(u4).toMatchObject({
      ok: true,
      target: { hole: { board: 'b1', hole: 'a3' }, source: 'part', partId: 'U4', label: 'U4.3', pinIndex: 2 },
    });
    const named = resolveProbePoint(doc, { ref: 'U4', pin: 'GND' });
    expect(named).toMatchObject({ ok: true, target: { hole: { board: 'b1', hole: 'a6' }, label: 'U4.6' } });
    const jack = resolveProbePoint(doc, { ref: 'J2', pin: 'tip' });
    expect(jack).toMatchObject({
      ok: true,
      target: { hole: { board: 'J2', hole: 'tip' }, label: 'J2.tip', source: 'part' },
    });
    const sleeve = resolveProbePoint(doc, { ref: 'J2', pin: 'sleeve' });
    expect(sleeve).toMatchObject({ ok: true, target: { hole: { board: 'J2', hole: 'sleeve' } } });
    const resistor = resolveProbePoint(doc, { ref: 'R1', pin: 2 });
    expect(resistor).toMatchObject({ ok: true, target: { hole: { board: 'b1', hole: 'a14' }, label: 'R1.2' } });
    const defaultPin = resolveProbePoint(doc, { ref: 'U4' });
    expect(defaultPin).toMatchObject({ ok: true, target: { hole: { board: 'b1', hole: 'a1' } } });
  });

  it('resolves {hole} across boards and rejects unknown holes', () => {
    const doc = probeDoc();
    expect(resolveProbePoint(doc, { hole: 'a10' })).toMatchObject({
      ok: true,
      target: { hole: { board: 'b1', hole: 'a10' }, source: 'hole', label: 'b1:a10' },
    });
    expect(resolveProbePoint(doc, { hole: 'b1:a14' })).toMatchObject({
      ok: true,
      target: { hole: { board: 'b1', hole: 'a14' }, label: 'b1:a14' },
    });
    expect(resolveProbePoint(doc, { hole: 'J2:sleeve' })).toMatchObject({
      ok: true,
      target: { hole: { board: 'J2', hole: 'sleeve' } },
    });
    const bad = resolveProbePoint(doc, { hole: 'z99' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('Unknown hole');
  });

  it('resolves {net} and `{ref: GND}` shorthand via declared nets', () => {
    const doc = probeDoc();
    expect(resolveProbePoint(doc, { net: 'GND' })).toMatchObject({
      ok: true,
      target: {
        hole: { board: 'J2', hole: 'sleeve' },
        source: 'net',
        label: 'GND (J2.sleeve)',
      },
    });
    expect(resolveProbePoint(doc, { ref: 'GND' })).toMatchObject({
      ok: true,
      target: { hole: { board: 'J2', hole: 'sleeve' }, source: 'net' },
    });
    expect(resolveProbePoint(doc, { net: 'AUDIO_L' })).toMatchObject({
      ok: true,
      target: { hole: { board: 'J2', hole: 'tip' }, label: 'AUDIO_L (J2.tip)' },
    });
    const unknownNet = resolveProbePoint(doc, { net: 'NOPE' });
    expect(unknownNet.ok).toBe(false);
    if (!unknownNet.ok) expect(unknownNet.error).toContain('Unknown net');
    const unknownRef = resolveProbePoint(doc, { ref: 'NOPE' });
    expect(unknownRef.ok).toBe(false);
    if (!unknownRef.ok) expect(unknownRef.error).toContain('Unknown probe target');
  });

  it('reports clear errors for bad pin/ref targets', () => {
    const doc = probeDoc();
    const ring = resolveProbePoint(doc, { ref: 'J2', pin: 'ring' });
    expect(ring.ok).toBe(false);
    if (!ring.ok) expect(ring.error).toContain('no pin "ring"');
    const missing = resolveProbePoint(doc, { ref: 'J2', pin: 3 });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain('no pin 3');
    const unknownRefWithPin = resolveProbePoint(doc, { ref: 'NOPE', pin: 1 });
    expect(unknownRefWithPin.ok).toBe(false);
    if (!unknownRefWithPin.ok) expect(unknownRefWithPin.error).toContain('Unknown part ref');
  });
});

describe('desk bridge protocol validation', () => {
  it('validates probe points and focus payloads', () => {
    expect(isDeskProbePoint({ ref: 'J2', pin: 'tip' })).toBe(true);
    expect(isDeskProbePoint({ hole: 'a10' })).toBe(true);
    expect(isDeskProbePoint({ net: 'GND' })).toBe(true);
    expect(isDeskProbePoint({ ref: '   ' })).toBe(false);
    expect(isDeskProbePoint({})).toBe(false);
    expect(isDeskFocus({ kind: 'part', ref: 'U4' })).toBe(true);
    expect(isDeskFocus({ kind: 'probes', red: { ref: 'J2', pin: 'tip' }, black: { ref: 'GND' } })).toBe(true);
    expect(
      isDeskFocus({
        kind: 'probes',
        red: { ref: 'U9', pin: 4 },
        instrument: { kind: 'multimeter', mode: 'cont' },
      }),
    ).toBe(true);
    expect(
      isDeskFocus({
        kind: 'probes',
        red: { ref: 'U9', pin: 4 },
        instrument: { kind: 'multimeter', mode: 'nope' },
      }),
    ).toBe(false);
    expect(
      isDeskFocus({
        kind: 'probes',
        red: { ref: 'U9', pin: 4 },
        instrument: { kind: 'scope', mode: 'dcv' },
      }),
    ).toBe(false);
    expect(isDeskFocus({ kind: 'clear' })).toBe(true);
    expect(isDeskFocus({ kind: 'part', ref: '' })).toBe(false);
    expect(isDeskFocus({ kind: 'probes', red: { nope: 1 } })).toBe(false);
    expect(isDeskFocus({ kind: 'other' })).toBe(false);
  });

  it('validates workspace -> desk messages', () => {
    expect(isWorkspaceToDeskMessage({ type: 'hwb:focus', focus: { kind: 'part', ref: 'U4' } })).toBe(true);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:clear' })).toBe(true);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:frame' })).toBe(true);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:frame', ref: 'J2' })).toBe(true);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:frame-instrument' })).toBe(true);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:ping' })).toBe(true);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:frame', ref: 4 })).toBe(false);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:focus', focus: { kind: 'part' } })).toBe(false);
    expect(isWorkspaceToDeskMessage({ type: 'hwb:nope' })).toBe(false);
  });

  it('validates desk -> workspace messages', () => {
    expect(isDeskToWorkspaceMessage({ type: 'hwb:ready', projectId: 'demo-pedal', variantId: 'prototype-v1' })).toBe(
      true,
    );
    expect(isDeskToWorkspaceMessage({ type: 'hwb:ready', projectId: null, variantId: null })).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:selection',
        selection: { refs: ['J2'], nets: ['GND'], holes: ['b1:a1'] },
      }),
    ).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:selection',
        selection: { refs: ['J2'], nets: [], holes: [1] },
      }),
    ).toBe(false);
    expect(isDeskToWorkspaceMessage({ type: 'hwb:focus-applied', focus: { kind: 'clear' } })).toBe(true);
    const placement = {
      role: 'red',
      targetLabel: 'U9.2',
      targetHole: { board: 'b1', hole: 'a10' },
      probeHole: { board: 'b1', hole: 'b10' },
      adjusted: true,
      reason: 'target hole is under a component body; probe an exposed hole on the same strip',
    };
    expect(isDeskProbePlacement(placement)).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
      }),
    ).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
        probes: [placement],
      }),
    ).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
        probes: [],
      }),
    ).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
        probes: 'nope',
      }),
    ).toBe(false);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
        probes: [{ ...placement, role: 'green' }],
      }),
    ).toBe(false);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
        probes: [{ ...placement, targetHole: { board: 'b1' } }],
      }),
    ).toBe(false);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
        probes: [{ ...placement, reason: 4 }],
      }),
    ).toBe(false);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:focus-applied',
        focus: { kind: 'probes', red: { ref: 'U9', pin: 2 } },
        probes: [{ ...placement, adjusted: 'yes' }],
      }),
    ).toBe(false);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:instrument-applied',
        instrument: { kind: 'multimeter', mode: 'dcv' },
        meterId: 'm1',
        created: true,
      }),
    ).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:instrument-applied',
        instrument: { kind: 'multimeter', mode: 'dcv' },
        meterId: '',
        created: true,
      }),
    ).toBe(false);
    const reading = {
      meterId: 'm1',
      mode: 'dcv',
      text: '4.98',
      unit: 'V',
      value: 4.98,
      beep: false,
      circuitOn: true,
      paused: false,
    };
    expect(isDeskMeterReading(reading)).toBe(true);
    expect(isDeskToWorkspaceMessage({ type: 'hwb:meter-reading', reading })).toBe(true);
    expect(isDeskMeterReading({ ...reading, mode: 'nope' })).toBe(false);
    expect(isDeskMeterReading({ ...reading, value: '4.98' })).toBe(false);
    expect(isDeskMeterReading({ ...reading, value: null })).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:instrument-applied',
        instrument: { kind: 'multimeter', mode: 'dcv' },
        meterId: 'm1',
        created: false,
        wiredRoles: ['red', 'black'],
        powerAction: 'on',
        circuitOn: true,
        paused: false,
        note: null,
      }),
    ).toBe(true);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:instrument-applied',
        instrument: { kind: 'multimeter', mode: 'dcv' },
        meterId: 'm1',
        created: false,
        wiredRoles: ['green'],
      }),
    ).toBe(false);
    expect(
      isDeskToWorkspaceMessage({
        type: 'hwb:instrument-applied',
        instrument: { kind: 'multimeter', mode: 'dcv' },
        meterId: 'm1',
        created: false,
        powerAction: 'sideways',
      }),
    ).toBe(false);
    expect(isDeskToWorkspaceMessage({ type: 'hwb:error', message: 'Unknown part ref "X"' })).toBe(true);
    expect(isDeskToWorkspaceMessage({ type: 'hwb:error', message: 3 })).toBe(false);
  });
});
