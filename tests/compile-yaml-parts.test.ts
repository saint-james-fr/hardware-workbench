import { describe, expect, it } from 'vitest';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';
import { bredbordDefForYamlType } from '../src/engine/compile/catalog/registry.js';
import { KNOWN_DIPS, listYamlPartTypes, RIGID_TYPES, rigidDef } from '../src/engine/compile/intent/parts-from-spec.js';
import { readDoc } from '../src/engine/document.js';
import { PARTS, pinCount } from '../src/engine/parts.js';

const compileClean = (yaml: string) => {
  const result = compileFromYaml(yaml);
  expect(result.lvs.findings).toEqual([]);
  for (const part of result.doc.parts) {
    expect(PARTS[part.def], `unknown desk def ${part.def} for ${part.id}`).toBeDefined();
    expect(part.pins).toHaveLength(pinCount(PARTS[part.def]!));
  }
  const read = readDoc(JSON.parse(JSON.stringify(result.doc)));
  expect('error' in read).toBe(false);
  if ('error' in read) throw new Error(read.error);
  expect(read.notes).toEqual([]);
  expect(read.doc.parts.map((p) => p.id).sort()).toEqual(result.doc.parts.map((p) => p.id).sort());
  return result.doc;
};

const SCREEN_NETLIST = `
name: screen parts probe
meta:
  board: perma-full
parts:
  LCD1: { type: lcd-1602 }
  DS1: { type: 7seg-cc, color: verte }
  DS2: { type: 7seg-ca, color: jaune }
  BAR1: { type: bargraph }
  BTN1: { type: button }
  PWR1: { type: power }

nets:
  PWR: [LCD1.2, DS2.3, DS2.8, PWR1.1, PWR1.3, BTN1.1]
  GND: [LCD1.1, DS1.3, DS1.8, PWR1.2, PWR1.4, BTN1.3]
  SEG_A: [DS1.7, DS2.7, LCD1.4]
  BAR_AN: [BAR1.1, LCD1.11]

unconnected:
  - LCD1.3
  - LCD1.5
  - LCD1.6
  - LCD1.7
  - LCD1.8
  - LCD1.9
  - LCD1.10
  - LCD1.12
  - LCD1.13
  - LCD1.14
  - LCD1.15
  - LCD1.16
  - DS1.1
  - DS1.2
  - DS1.4
  - DS1.5
  - DS1.6
  - DS1.9
  - DS1.10
  - DS2.1
  - DS2.2
  - DS2.4
  - DS2.5
  - DS2.6
  - DS2.9
  - DS2.10
  - BAR1.2
  - BAR1.3
  - BAR1.4
  - BAR1.5
  - BAR1.6
  - BAR1.7
  - BAR1.8
  - BAR1.9
  - BAR1.10
  - BAR1.11
  - BAR1.12
  - BAR1.13
  - BAR1.14
  - BAR1.15
  - BAR1.16
  - BAR1.17
  - BAR1.18
  - BAR1.19
  - BAR1.20
  - BTN1.2
  - BTN1.4
`;

const CONTROL_NETLIST = `
name: control parts probe
meta:
  board: perma-full
parts:
  NANO1: { type: nano }
  PWR1: { type: power }
  SW1: { type: slide-switch }
  SW2: { type: push-switch }
  SW3: { type: dip-switch-4 }
  SW4: { type: dip-switch-8 }

nets:
  PWR: [NANO1.27, PWR1.1, PWR1.3, SW3.1, SW4.1]
  GND: [NANO1.4, NANO1.29, PWR1.2, PWR1.4, SW3.8]
  SIG: [NANO1.5, SW1.2, SW2.2]
  SIG2: [NANO1.6, SW4.2]

unconnected:
  - NANO1.1
  - NANO1.2
  - NANO1.3
  - NANO1.7
  - NANO1.8
  - NANO1.9
  - NANO1.10
  - NANO1.11
  - NANO1.12
  - NANO1.13
  - NANO1.14
  - NANO1.15
  - NANO1.16
  - NANO1.17
  - NANO1.18
  - NANO1.19
  - NANO1.20
  - NANO1.21
  - NANO1.22
  - NANO1.23
  - NANO1.24
  - NANO1.25
  - NANO1.26
  - NANO1.28
  - NANO1.30
  - SW1.1
  - SW1.3
  - SW2.1
  - SW2.3
  - SW2.4
  - SW2.5
  - SW2.6
  - SW3.2
  - SW3.3
  - SW3.4
  - SW3.5
  - SW3.6
  - SW3.7
  - SW4.3
  - SW4.4
  - SW4.5
  - SW4.6
  - SW4.7
  - SW4.8
  - SW4.9
  - SW4.10
  - SW4.11
  - SW4.12
  - SW4.13
  - SW4.14
  - SW4.15
  - SW4.16
`;

describe('YAML palette — desk screen and control parts', () => {
  it('compiles LCD, 7-seg (both polarities + colours), bargraph, button, power', () => {
    const doc = compileClean(SCREEN_NETLIST);
    const def = Object.fromEntries(doc.parts.map((p) => [p.id, p.def]));
    expect(def).toEqual({
      LCD1: 'lcd-1602',
      DS1: '7seg-cc-green',
      DS2: '7seg-ca-yellow',
      BAR1: 'bargraph',
      BTN1: 'button',
      PWR1: 'power',
    });
  });

  it('compiles nano, slide/push/DIP switches and power', () => {
    const doc = compileClean(CONTROL_NETLIST);
    const def = Object.fromEntries(doc.parts.map((p) => [p.id, p.def]));
    expect(def).toEqual({
      NANO1: 'nano',
      PWR1: 'power',
      SW1: 'slide-switch',
      SW2: 'push-switch',
      SW3: 'dip-switch-4',
      SW4: 'dip-switch-8',
    });
  });
});

describe('YAML palette — category mappings and DIP catalog', () => {
  it('maps each new YAML type to an existing desk PartDef id', () => {
    const cases: [string, string, string | undefined][] = [
      ['lcd-1602', 'lcd-1602', undefined],
      ['7seg-cc', '7seg-cc', undefined],
      ['7seg-cc', '7seg-cc-blue', 'blue'],
      ['7seg-cc', '7seg-cc-white', 'blanche'],
      ['7seg-ca', '7seg-ca', undefined],
      ['7seg-ca', '7seg-ca-green', 'verte'],
      ['bargraph', 'bargraph', undefined],
      ['button', 'button', undefined],
      ['slide-switch', 'slide-switch', undefined],
      ['push-switch', 'push-switch', undefined],
      ['dip-switch-4', 'dip-switch-4', undefined],
      ['dip-switch-8', 'dip-switch-8', undefined],
      ['nano', 'nano', undefined],
      ['power', 'power', undefined],
    ];
    for (const [type, expected, color] of cases) {
      const defId = bredbordDefForYamlType(type, undefined, color ? { color } : undefined);
      expect(defId).toBe(expected);
      expect(PARTS[defId], `missing PARTS[${defId}]`).toBeDefined();
      expect(RIGID_TYPES.has(type)).toBe(true);
    }
  });

  it('keeps named desk DIPs working with or without explicit pins', () => {
    expect(bredbordDefForYamlType('dip', 'NE555')).toBe('NE555');
    expect(PARTS['NE555']).toBeDefined();
    const ne555 = rigidDef('U1', { type: 'dip', part: 'NE555', pins: 8 });
    expect(ne555.pins).toHaveLength(8);
    expect(ne555.pins.map((p) => p.name)).toContain('VCC');
    const ls161 = PARTS['74LS161'];
    expect(ls161).toBeDefined();
    const inferred = rigidDef('U2', { type: 'dip', part: '74LS161' });
    expect(inferred.pins).toHaveLength(pinCount(ls161!));
    expect(Object.keys(KNOWN_DIPS)).toContain('TL072CP');
    expect(() => rigidDef('U3', { type: 'dip', part: 'NE555', pins: 16 })).toThrow(/8 pins/);
  });

  it('takes odd-pin packages and unplaced jacks in a PCB-only netlist, never on a breadboard', () => {
    const yaml = (layout: string): string => `
name: sot
meta: { layout: ${layout} }
parts:
  Q1: { type: dip, part: SOT23-TEST, pins: 3 }
  J1: { type: jack-6.35mm, terminals: [tip, sleeve] }
nets:
  OUT: [Q1.3, J1.tip]
  GND: [Q1.1, J1.sleeve]
unconnected: [Q1.2]
`;
    const { doc } = compileFromYaml(yaml('netlist'));
    expect(doc.parts.map((p) => [p.id, p.pins.length])).toEqual([
      ['Q1', 3],
      ['J1', 3],
    ]);
    expect(() => compileFromYaml(yaml('desk'))).toThrow(/even number/);
  });

  it('lists YAML part types and known DIP ids for catalog tooling', () => {
    const catalog = listYamlPartTypes();
    for (const type of ['lcd-1602', '7seg-cc', '7seg-ca', 'bargraph', 'button', 'nano', 'power']) {
      expect(catalog.rigid).toContain(type);
    }
    expect(catalog.knownDips).toContain('TL072CP');
    expect(catalog.deskDips).toContain('NE555');
    expect(catalog.deskDips).toContain('74LS161');
  });
});
