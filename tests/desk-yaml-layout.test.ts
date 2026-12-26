import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse, parseDocument, type YAMLSeq } from 'yaml';
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline';
import {
  deskDrift,
  deskToYamlLayout,
  netlistFromDesk,
  patchYamlLayout,
  stripYamlLayout,
} from '../src/engine/compile/emit/yaml-layout';
import type { CircuitDoc } from '../src/engine/circuit';

// A real netlist-only file with comments (the clocker/demo-pedal style), from this repo.
const SOURCE = readFileSync(new URL('../circuits/breadboard-debug.netlist.yaml', import.meta.url), 'utf8');

const holes = (d: CircuitDoc) => JSON.stringify(d.parts.map((p) => [p.id, p.pins]).sort());
const wires = (d: CircuitDoc) => JSON.stringify(d.wires.map((w) => [w.a, w.b]).sort());
const errors = (text: string) => lvsFromYaml(text).findings.filter((f) => f.severity === 'error');

const pinned = () => {
  const before = compileFromYaml(SOURCE);
  const layout = deskToYamlLayout(before.doc, parse(SOURCE));
  return { before, layout, yaml: patchYamlLayout(SOURCE, layout) };
};

describe('desk → YAML layout', () => {
  it('pins the desk exactly: same holes, same wires, LVS unchanged, netlist and comments untouched', () => {
    const { before, layout, yaml } = pinned();
    expect(layout.unexpressed).toEqual([]);
    const after = compileFromYaml(yaml);
    expect(holes(after.doc)).toBe(holes(before.doc));
    expect(wires(after.doc)).toBe(wires(before.doc));
    expect(errors(yaml).length).toBe(errors(SOURCE).length);
    expect(parse(yaml).nets).toEqual(parse(SOURCE).nets);
    expect(parse(yaml).meta.layout).toBe('desk');
    const firstComment = SOURCE.split('\n').find((l) => l.startsWith('#'));
    if (firstComment) expect(yaml).toContain(firstComment);
  });

  it('strips back to a netlist-only file', () => {
    const { yaml } = pinned();
    const stripped = parse(stripYamlLayout(yaml));
    expect(stripped.placement).toBeUndefined();
    expect(stripped.wires).toBeUndefined();
  });
});

describe('reconcile: an agent edits the netlist of a desk-pinned file', () => {
  it('keeps every hand-placed part where it is and places only what is new', () => {
    const { before, yaml } = pinned();
    const doc = parseDocument(yaml);
    const netName = Object.keys(parse(yaml).nets)[0]!;
    const gnd = Object.keys(parse(yaml).nets).find((n) => /^GND$/i.test(n)) ?? netName;
    doc.setIn(['parts', 'RNEW'], doc.createNode({ type: 'resistor', value: '10k' }));
    (doc.getIn(['nets', netName]) as YAMLSeq).add('RNEW.1');
    if (gnd === netName) doc.setIn(['nets', 'RNEW_B'], doc.createNode(['RNEW.2']));
    else (doc.getIn(['nets', gnd]) as YAMLSeq).add('RNEW.2');
    const re = compileFromYaml(doc.toString());
    const old = new Map(before.doc.parts.map((p) => [p.id, JSON.stringify(p.pins)]));
    const moved = re.doc.parts.filter((p) => old.has(p.id) && old.get(p.id) !== JSON.stringify(p.pins));
    expect(moved).toEqual([]);
    expect(re.doc.parts.some((p) => p.id === 'RNEW')).toBe(true);
    expect(re.layout.reconciled?.some((n) => n.includes('RNEW'))).toBe(true);
  });

  it('drops wires that end on terminals that no longer exist instead of failing', () => {
    const { yaml } = pinned();
    const doc = parseDocument(yaml);
    (doc.get('wires') as YAMLSeq).add(doc.createNode(['30f', 'GHOST.tip']));
    const re = compileFromYaml(doc.toString());
    expect(re.layout.reconciled?.some((n) => n.includes('GHOST.tip'))).toBe(true);
  });
});

describe('LVS of a desk-pinned file', () => {
  // Two holes of different nets, taken from the parts of the pinned desk.
  const shorted = (edit?: (doc: ReturnType<typeof parseDocument>) => void) => {
    const { yaml } = pinned();
    const { nets, placement } = parse(yaml) as {
      nets: Record<string, string[]>;
      placement: Record<string, string | string[]>;
    };
    const ends = Object.values(nets)
      .map((pins) => pins.map((pin) => placement[pin.split('.')[0]!]).find((at) => Array.isArray(at)))
      .filter((at): at is string[] => Array.isArray(at));
    const part = ends[0]!;
    const doc = parseDocument(yaml);
    (doc.get('wires') as YAMLSeq).add(doc.createNode([part[0], part[1]]));
    edit?.(doc);
    return lvsFromYaml(doc.toString()).findings;
  };

  it('reports a wire that shorts two nets instead of dropping it first', () => {
    expect(shorted().map((f) => f.code)).toContain('short-circuit');
  });

  it('still reports it when a new part has no placement yet, and says what it placed', () => {
    const findings = shorted((doc) => {
      doc.setIn(['parts', 'RNEW'], doc.createNode({ type: 'resistor', value: '10k' }));
      doc.setIn(['nets', 'RNEW_A'], doc.createNode(['RNEW.1']));
      doc.setIn(['nets', 'RNEW_B'], doc.createNode(['RNEW.2']));
    });
    expect(findings.map((f) => f.code)).toContain('short-circuit');
    expect(findings.some((f) => f.code === 'layout-reconciled' && f.message.includes('RNEW'))).toBe(true);
  });

  it('reports a missing wire instead of routing it first', () => {
    const { yaml } = pinned();
    // Some wires only double another path, so look at what each single removal gives.
    const codes = (parse(yaml).wires as unknown[]).flatMap((_, i) => {
      const doc = parseDocument(yaml);
      (doc.get('wires') as YAMLSeq).delete(i);
      return lvsFromYaml(doc.toString()).findings.map((f) => f.code);
    });
    expect(codes).toContain('open-net');
  });
});

describe('drift and update-netlist-from-desk', () => {
  it('reports a wire moved to another net, and the netlist can be rebuilt from the desk', () => {
    const { before, yaml } = pinned();
    const desk = structuredClone(before.doc);
    // Move one wire end one column over: almost certainly another strip/net.
    const w = desk.wires.find((x) => /^[a-j]\d+$/.test(x.b.hole))!;
    w.b = { board: w.b.board, hole: w.b.hole.replace(/\d+$/, (n) => String(Number(n) + 1)) };
    const layout = deskToYamlLayout(desk, parse(yaml));
    const saved = patchYamlLayout(yaml, layout);
    const drift = deskDrift(desk, saved, layout);
    expect(drift.lvs.length).toBeGreaterThan(0);
    const fixed = netlistFromDesk(desk, saved);
    expect(errors(fixed)).toEqual([]);
  });

  it('reports no drift for an untouched desk', () => {
    const { before, layout, yaml } = pinned();
    const drift = deskDrift(before.doc, yaml, layout);
    expect(drift.removedParts).toEqual([]);
    expect(drift.values).toEqual([]);
    expect(drift.lvs.length).toBe(errors(SOURCE).length);
  });
});
