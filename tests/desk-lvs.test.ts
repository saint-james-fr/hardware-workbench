import { describe, expect, it } from 'vitest';
import { checkDesk } from '../src/app/desk-sync';
import { lvsFocus } from '../src/app/lvs-focus';
import type { CircuitDoc } from '../src/engine/circuit';
import { compileFromYaml } from '../src/engine/compile/pipeline';
import { keyText } from '../src/ui/dom';
import { formatLvsFinding } from '../src/shared/lvs';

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

describe('where an LVS finding is on the desk', () => {
  const find = (doc: CircuitDoc, code: string) => checkDesk(doc, YAML).findings.find((f) => f.code === code)!;

  it('names the wire that makes a short, not the good ones, and lights it with the pins of both sides', () => {
    const doc = desk();
    // Two good wires on 3V3 before the bad one: only the bad one is to blame.
    doc.wires.push(
      {
        id: 'good',
        a: { board: 'b1', hole: 'g1' },
        b: { board: 'b1', hole: 'b55' },
        color: 'red',
      },
      { id: 'bad', a: { board: 'b1', hole: 'c55' }, b: { board: 'b1', hole: 'c60' }, color: 'red' },
      { id: 'on', a: { board: 'b1', hole: 'd60' }, b: pin(doc, 'R2', 1), color: 'red' },
    );
    const short = find(doc, 'short-circuit');
    expect(short.ref).toBe('3V3 ↔ GND');
    expect(short.message).toContain('55c ↔ 60c');
    const focus = lvsFocus(doc, short)!;
    // The three are in a row: taking any of them out separates the nets.
    expect(focus.wireIds).toEqual(['good', 'bad', 'on']);
    expect(focus.pins).toEqual([{ id: 'R1', pin: 1 }]);
    expect(focus.holes).toEqual([pin(doc, 'R2', 1)]);
  });

  it('blames only the wire that both nets go through', () => {
    const doc = desk();
    const vbus = pin(doc, 'R1', 0);
    const before = doc.wires.length;
    doc.wires.push({ id: 'short', a: vbus, b: pin(doc, 'R1', 1), color: 'red' });
    const focus = lvsFocus(doc, find(doc, 'short-circuit'))!;
    expect(before).toBeGreaterThan(0);
    expect(focus.wireIds).toEqual(['short']);
  });

  it('suspects the wire to a pin before the link between two rails', () => {
    // 3V3 has the most pins, so the search starts from VBUS and meets the rail link first.
    const yaml = YAML.replace('3V3: [R1.2]', '3V3: [R1.2, R3.1, R4.1]')
      .replace('GND: [R2.2]', 'GND: [R2.2, R3.2, R4.2]')
      .replace('nets:', '  R3: { type: resistor, value: 1k }\n  R4: { type: resistor, value: 1k }\nnets:');
    const doc = structuredClone(compileFromYaml(yaml).doc);
    const link = doc.wires.find((w) => w.a.hole === 'T+50' && w.b.hole === 'B+50')!;
    const v33 = pin(doc, 'R1', 1);
    doc.wires.push({
      id: 'stray',
      a: { ...v33, hole: v33.hole.replace(/^./, 'h') },
      b: { board: 'b1', hole: 'B+40' },
      color: 'red',
    });
    const short = checkDesk(doc, yaml).findings.find((f) => f.code === 'short-circuit')!;
    expect(lvsFocus(doc, short)!.wireIds).toEqual(['stray', link.id]);
  });

  it('says it is one way among several when two wires make the same short', () => {
    const doc = desk();
    const [a, b] = [pin(doc, 'R1', 0), pin(doc, 'R1', 1)];
    doc.wires.push({ id: 's1', a, b, color: 'red' }, { id: 's2', a: b, b: a, color: 'red' });
    const short = find(doc, 'short-circuit');
    expect(short.message).toContain('more than one place');
    expect(lvsFocus(doc, short)!.wireIds).toHaveLength(1);
  });

  it('shows the pin that came loose and what it should reach', () => {
    const doc = desk();
    doc.parts.find((p) => p.id === 'R2')!.pins[0] = { board: 'b1', hole: 'a60' };
    const open = find(doc, 'open-net');
    expect(open.message).toMatch(/is not connected to the rest of VBUS/);
    const focus = lvsFocus(doc, open)!;
    expect(focus.pins).toHaveLength(1);
    expect(focus.holes).toHaveLength(1);
  });

  it('finds a whole part, and has nothing to show for what is not on the desk', () => {
    const doc = desk();
    const at = (ref: string) => lvsFocus(doc, { severity: 'warning', code: 'value-changed', ref, message: '' });
    expect(at('R1')!.pins).toHaveLength(2);
    expect(at('U99')).toBeNull();
    expect(at('')).toBeNull();
  });

  it('keeps the copied text plain', () => {
    const doc = desk();
    doc.wires.push({ id: 'short', a: pin(doc, 'R1', 0), b: pin(doc, 'R1', 1), color: 'red' });
    expect(formatLvsFinding(find(doc, 'short-circuit'))).toMatch(/^\[ERROR\] \[short-circuit\] 3V3 ↔ VBUS — the wire /);
  });
});

it('names shortcuts with the keys of a Mac', () => {
  expect(keyText('Version restored. Ctrl+Z, or History', true)).toBe('Version restored. ⌘Z, or History');
  expect(['Ctrl Z', 'Ctrl Y', 'Ctrl', 'Shift N'].map((t) => keyText(t, true))).toEqual(['⌘Z', '⇧⌘Z', '⌘', 'Shift N']);
  expect(keyText('Ctrl+Z', false)).toBe('Ctrl+Z');
});
