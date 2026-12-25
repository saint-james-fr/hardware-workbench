import { describe, expect, it } from 'vitest';
import { checkDesk } from '../src/app/desk-sync';
import type { CircuitDoc } from '../src/engine/circuit';
import { compileFromYaml } from '../src/engine/compile/pipeline';
import { keyText } from '../src/ui/dom';

const YAML = `name: two resistors
parts:
  R1: { type: resistor, value: 1k }
  R2: { type: resistor, value: 1k }
nets:
  VBUS: [R1.1, R2.1]
  3V3: [R1.2]
  GND: [R2.2]
`;

const desk = (): CircuitDoc => structuredClone(compileFromYaml(YAML).doc);
const pin = (doc: CircuitDoc, ref: string, i: number) => doc.parts.find((p) => p.id === ref)!.pins[i]!;
const codes = (doc: CircuitDoc): string[] => checkDesk(doc, YAML).findings.map((f) => `${f.severity}:${f.code}`);

describe('LVS of the wiring on the desk', () => {
  it('has nothing to say only when the wiring matches the netlist', () => {
    expect(checkDesk(desk(), YAML).findings).toEqual([]);
  });

  it('reports a short that is only in the saved desk, not in the netlist', () => {
    const doc = desk();
    doc.wires.push({ id: 'short', a: pin(doc, 'R1', 0), b: pin(doc, 'R1', 1), color: 'red' });
    const { findings, drift } = checkDesk(doc, YAML);
    const short = findings.find((f) => f.ref === '3V3 ↔ VBUS');
    expect(short?.severity).toBe('error');
    expect(drift?.lvs.map((f) => f.ref)).toContain('3V3 ↔ VBUS');
  });

  it('reports a lead moved away and a part taken off', () => {
    const cut = desk();
    cut.parts.find((p) => p.id === 'R2')!.pins[0] = { board: 'b1', hole: 'a60' };
    expect(codes(cut).some((c) => c.startsWith('error:'))).toBe(true);
    const without = desk();
    without.parts = without.parts.filter((p) => p.id !== 'R2');
    expect(codes(without).some((c) => c.startsWith('error:'))).toBe(true);
  });

  it('is never clean about what LVS cannot see', () => {
    const doc = desk();
    doc.parts.push({ ...structuredClone(doc.parts[0]!), id: 'extra' });
    expect(codes(doc)).toContain('warning:desk-only');
    const other = desk();
    other.parts[0]!.value = 2200;
    expect(codes(other)).toContain('warning:value-changed');
    expect(checkDesk(desk(), 'not a circuit').findings.map((f) => f.code)).toEqual(['not-run']);
  });
});

it('names shortcuts with the keys of a Mac', () => {
  expect(keyText('Version restored. Ctrl+Z, or History', true)).toBe('Version restored. ⌘Z, or History');
  expect(['Ctrl Z', 'Ctrl Y', 'Ctrl', 'Shift N'].map((t) => keyText(t, true))).toEqual(['⌘Z', '⇧⌘Z', '⌘', 'Shift N']);
  expect(keyText('Ctrl+Z', false)).toBe('Ctrl+Z');
});
