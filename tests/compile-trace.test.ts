import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { circuitFromDoc } from '../src/engine/compile/analyze/doc-to-layout.js';
import { deskTraceFor } from '../src/engine/compile/analyze/desk-trace.js';
import { compilePinKey } from '../src/engine/compile/analyze/pin-keys.js';
import {
  netFocusForPin,
  pathBetweenPins,
  stripSegmentsOnExtractedNet,
  wiresOnExtractedNet,
} from '../src/engine/compile/analyze/net-path.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { PARTS } from '../src/engine/parts.js';
import { localWiresForPin, pinTraceView } from '../src/ui/pin-trace.js';

const readCircuit = (name: string) =>
  readFileSync(join(import.meta.dirname, '../circuits', name), 'utf8');

describe('desk pin trace', () => {
  it('round-trips breadboard-debug and names GND on Pico ground', () => {
    const { doc } = compileFromYaml(readCircuit('breadboard-debug.yaml'));
    expect(doc.compileMeta?.declaredNets.some((n) => n.name === 'GND')).toBe(true);

    const circuit = circuitFromDoc(doc);
    expect(circuit).not.toBeNull();
    expect(circuit!.offBoard.some((p) => p.ref === 'J1')).toBe(true);

    const desk = deskTraceFor(doc);
    expect(desk).not.toBeNull();

    const pico = doc.parts.find((p) => p.id === 'PICO')!;
    const pinKey = compilePinKey(pico, PARTS['pico-h'], 2);
    expect(pinKey).toBe('PICO.3');

    const view = pinTraceView(doc, pinKey, desk!);
    expect(view?.net).toBe('GND');

    const chip = doc.parts.find((p) => p.def === '74AHCT125')!;
    const chipKey = compilePinKey(chip, PARTS['74AHCT125'], 11);
    const chipView = pinTraceView(doc, chipKey, desk!);
    expect(chipView?.net).toBe('GND');
    expect(chipView?.layoutShort).toBeNull();

    const d1k = doc.parts.find((p) => p.id === 'D1')!;
    const d1Key = compilePinKey(d1k, PARTS[d1k.def], 1);
    const d1View = pinTraceView(doc, d1Key, desk!);
    expect(d1View?.net).toBe('GND');
    const local = localWiresForPin(desk!.circuit, desk!.boardOpts, d1Key, d1View!.hole);
    expect(local.length).toBeGreaterThan(0);
    expect(local.length).toBeLessThan(desk!.circuit.wires.length);

    const path = pathBetweenPins(desk!, d1Key, 'U1.7');
    expect(path).not.toBeNull();
    expect(path!.wires.length).toBeGreaterThan(0);

    const gndWires = wiresOnExtractedNet(desk!, d1Key);
    expect(gndWires.length).toBeGreaterThan(0);

    const focus = netFocusForPin(desk!, doc, d1Key);
    expect(focus).not.toBeNull();
    expect(focus!.pins).toEqual([{ id: 'D1', pin: 1 }]);
    expect(focus!.wireIds.length).toBeGreaterThan(0);
    expect(focus!.strips.length).toBeGreaterThan(0);

    const strips = stripSegmentsOnExtractedNet(desk!, chipKey);
    expect(strips.some((s) => s.from === '32d' && s.to === '32e')).toBe(true);
  });
});