// What LVS must say about a layout that does not match its netlist or cannot be built, and that the
// automatic layout of an ordinary netlist passes it on every board.
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline.js';
import { Connectivity } from '../src/engine/netlist.js';

const codes = (doc: object): string[] => lvsFromYaml(stringify({ name: 't', ...doc })).findings.map((f) => f.code);
const R = (value: number | string = '10k') => ({ type: 'resistor', value });
const C = (value = '100nF') => ({ type: 'cap-ceramic', value });
const jack = (x = 112) => ({ type: 'jack-3.5mm', terminals: ['tip', 'sleeve'], offBoard: { x, y: 0, z: 0 } });
const TL072 = { type: 'dip', part: 'TL072CP' };
const unused = ['U1.5', 'U1.6', 'U1.7'];

describe('LVS of a written layout', () => {
  const two = { parts: { R1: R(), R2: R() }, nets: { A: ['R1.1', 'R2.1'], B: ['R1.2'], C: ['R2.2'] } };

  it('reports two leads in one hole, even on the same net', () => {
    const found = codes({ ...two, placement: { R1: ['10a', '15a'], R2: ['10a', '10j'] } });
    expect(found).toContain('hole-conflict');
  });

  it('reports a part and a wire on a board the desk does not have', () => {
    const found = codes({
      ...two,
      placement: { R1: ['5a', '9a'], R2: { board: 'card-z', at: ['5j', '9j'] } },
      wires: [['5b', 'card-z>5i']],
    });
    expect(found).toContain('pin-unplaced');
    expect(found).toContain('off-board');
  });

  it('reports pins past the last column of the board', () => {
    const doc = { meta: { board: 'bb400' }, parts: { U1: TL072 }, nets: {}, unconnected: ['U1.*'] };
    expect(codes({ ...doc, placement: { U1: '29f' } })).toContain('pin-unplaced');
    expect(codes({ ...doc, placement: { U1: '27f' } })).toEqual([]);
  });

  it('reads the file as it is: a chip is not moved off a written short', () => {
    const found = codes({
      parts: { U1: TL072, R1: R() },
      nets: { A: ['U1.1'], B: ['R1.1'] },
      unconnected: ['U1.*', 'R1.2'],
      placement: { U1: '20f', R1: ['20g', '30g'] },
    });
    expect(found).toContain('short-circuit');
  });

  it('keeps a missing wire an error when a new part has no placement yet', () => {
    const pinned = {
      meta: { layout: 'desk' },
      parts: { R1: R(), R2: R() },
      nets: { MID: ['R1.2', 'R2.1'] },
      unconnected: ['R1.1', 'R2.2'],
      placement: { R1: ['5a', '9a'], R2: ['15a', '19a'] },
      wires: [],
    };
    expect(codes(pinned)).toEqual(['open-net']);
    const withNew = { ...pinned, parts: { ...pinned.parts, R3: R() }, nets: { ...pinned.nets, N: ['R3.1', 'R1.1'] } };
    expect(codes({ ...withNew, unconnected: ['R2.2', 'R3.2'] })).toContain('open-net');
  });

  it('warns when two nets meet inside a part', () => {
    const doc = { parts: { S1: { type: 'button' } }, placement: { S1: '10f' } };
    expect(codes({ ...doc, nets: { SENSE: ['S1.1'], GND: ['S1.2'] }, unconnected: ['S1.*'] })).toEqual([
      'joined-inside',
    ]);
    const paired = codes({ ...doc, nets: { SENSE: ['S1.1', 'S1.2'], GND: ['S1.3', 'S1.4'] } });
    expect(paired).not.toContain('joined-inside');
  });

  it('checks the declared names of a laid-out and of a PCB-only file alike', () => {
    const doc = { parts: { R1: R() }, nets: { A: ['R1.1'], B: ['R1.1'] }, unconnected: ['R1.2', 'R9.1'] };
    const wanted = ['duplicate-pin', 'unknown-pin'];
    expect(codes({ ...doc, placement: { R1: ['5a', '9a'] } })).toEqual(expect.arrayContaining(wanted));
    const pcb = { ...doc, meta: { layout: 'netlist' } };
    expect(codes(pcb)).toEqual([...wanted, 'LVS_DESK_SKIPPED']);
    expect(compileFromYaml(stringify(pcb)).lvs.findings.map((f) => f.code)).toEqual(codes(pcb));
  });

  it.each([
    [{ parts: { R1: null }, nets: {} }, /R1: a part is written/],
    [{ parts: { R1: R() }, nets: { A: null } }, /net A: write a list of pins/],
    [{ parts: { R1: R() }, nets: { A: [1.1] } }, /net A: 1.1 is not a pin/],
    [{ parts: { U1: { ...TL072, pins: 14 } }, nets: {} }, /TL072CP has 8 pins/],
    [{ parts: { J1: { ...jack(), terminals: ['tpi'] } }, nets: {} }, /no terminal "tpi"/],
    [
      { parts: { R1: R() }, nets: {}, meta: { desk: { boards: [{ id: 'x', type: 'bb999' }] } } },
      /"bb999".*not a board type/,
    ],
  ])('names what is malformed: %j', (doc, message) => {
    expect(() => lvsFromYaml(stringify(doc))).toThrow(message);
  });
});

describe('automatic layout', () => {
  const circuits: Record<string, object> = {
    'timer with its capacitors': {
      parts: { U1: { type: 'dip', part: 'NE555', pins: 8 }, RA: R('1k'), RB: R(), C1: C(), C2: C(), J1: jack() },
      nets: {
        VCC: ['U1.8', 'U1.4', 'RA.1', 'J1.tip'],
        GND: ['U1.1', 'C1.2', 'C2.2', 'J1.sleeve'],
        DIS: ['U1.7', 'RA.2', 'RB.1'],
        THR: ['U1.6', 'U1.2', 'RB.2', 'C1.1'],
        CV: ['U1.5', 'C2.1'],
      },
      unconnected: ['U1.3'],
    },
    'capacitor with its first lead on ground': {
      parts: { U1: TL072, C1: C(), R1: R(), J1: jack() },
      nets: {
        VCC: ['U1.8', 'C1.2'],
        GND: ['U1.4', 'C1.1', 'R1.2', 'J1.sleeve'],
        IN: ['J1.tip', 'R1.1', 'U1.3'],
        FB: ['U1.1', 'U1.2'],
      },
      unconnected: unused,
    },
    'two supplies': {
      parts: { PICO: { type: 'pico-h' }, D1: { type: 'diode' }, J1: jack() },
      nets: { VCC: ['J1.tip', 'D1.a'], VSYS: ['D1.k', 'PICO.39'], GND: ['PICO.38', 'J1.sleeve'] },
      unconnected: ['PICO.*'],
    },
    'two grounds': {
      parts: { PICO: { type: 'pico-h' }, RV1: { type: 'potentiometer', value: '10k' } },
      nets: {
        '3V3': ['PICO.36', 'RV1.3'],
        ADC: ['PICO.31', 'RV1.2'],
        AGND: ['PICO.33', 'RV1.1'],
        GND: ['PICO.38', 'PICO.3'],
      },
      unconnected: ['PICO.*'],
    },
    'a chip beside a transistor': {
      parts: { Q1: { type: 'nmos-2n7000' }, U1: TL072, R1: R() },
      nets: { G: ['Q1.2', 'U1.1'], INV: ['U1.2', 'R1.1'], OUT: ['R1.2', 'Q1.3'], GND: ['Q1.1', 'U1.4'], VCC: ['U1.8'] },
      unconnected: ['U1.3', ...unused],
    },
  };

  for (const board of ['bb830', 'perma-full', 'bb400']) {
    it.each(Object.entries(circuits))(`builds "%s" on ${board}`, (_name, circuit) => {
      expect(codes({ meta: { board }, ...circuit })).toEqual([]);
    });
  }

  it('uses the boards the file declares', () => {
    const boards = [
      { id: 'card-a', type: 'bb400', x: 0, z: 0 },
      { id: 'card-b', type: 'bb400', x: 0, z: 80 },
    ];
    const text = stringify({
      name: 't',
      meta: { desk: { boards } },
      ...circuits['capacitor with its first lead on ground'],
    });
    const { doc, lvs } = compileFromYaml(text);
    expect(lvs.findings).toEqual([]);
    const desk = new Connectivity(doc);
    const ends = [...doc.parts.flatMap((p) => p.pins), ...doc.wires.flatMap((w) => [w.a, w.b])];
    expect(ends.filter((hole) => desk.netOf(hole) < 0)).toEqual([]);
  });

  it('adds a part to a pinned 60-column board without moving what is there', () => {
    const pinned = {
      name: 't',
      meta: { board: 'perma-full', layout: 'desk' },
      parts: { R1: R(), R2: R() },
      nets: { A: ['R1.1', 'R2.1'] },
      unconnected: ['R1.2', 'R2.2'],
      placement: { R1: ['5a', '9a'] },
      wires: [],
    };
    const { layout, lvs } = compileFromYaml(stringify(pinned));
    expect(layout.flexible[0]!.at).toEqual([
      { kind: 'main', col: 5, row: 'a' },
      { kind: 'main', col: 9, row: 'a' },
    ]);
    expect(lvs.findings).toEqual([]);
  });
});
