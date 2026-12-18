import { describe, expect, it } from 'vitest';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit.js';
import { Connectivity } from '../src/engine/netlist.js';
import { Simulator } from '../src/engine/sim/simulator.js';
import {
  buildFlowGraph,
  computeFlowCurrents,
  FLOW_MIN_CURRENT,
  flowSpeed,
  solveFlowCurrents,
} from '../src/engine/sim/current-flow.js';

const h = (hole: string): HoleRef => ({ board: 'b1', hole });

describe('current flow graph + Laplacian', () => {
  it('splits equally through a symmetric loop and preserves KCL', () => {
    const graph = {
      nodes: ['A', 'B', 'C', 'D'],
      edges: [
        { id: 'AB', a: 'A', b: 'B', kind: 'strip' as const, conductance: 1 },
        { id: 'AC', a: 'A', b: 'C', kind: 'strip' as const, conductance: 1 },
        { id: 'BD', a: 'B', b: 'D', kind: 'strip' as const, conductance: 1 },
        { id: 'CD', a: 'C', b: 'D', kind: 'strip' as const, conductance: 1 },
      ],
    };
    const injections = new Map([
      ['A', 1],
      ['D', -1],
    ]);
    const currents = solveFlowCurrents(graph, injections);
    expect(currents.get('AB')).toBeCloseTo(0.5, 6);
    expect(currents.get('AC')).toBeCloseTo(0.5, 6);
    expect(currents.get('BD')).toBeCloseTo(0.5, 6);
    expect(currents.get('CD')).toBeCloseTo(0.5, 6);
    // KCL at B: in from A = out to D.
    expect(currents.get('AB')! - currents.get('BD')!).toBeCloseTo(0, 9);
  });

  it('handles a series path carrying the full injected current', () => {
    const graph = {
      nodes: ['A', 'B', 'C'],
      edges: [
        { id: 'AB', a: 'A', b: 'B', kind: 'wire' as const, conductance: 1 },
        { id: 'BC', a: 'B', b: 'C', kind: 'wire' as const, conductance: 1 },
      ],
    };
    const currents = solveFlowCurrents(
      graph,
      new Map([
        ['A', 0.005],
        ['C', -0.005],
      ]),
    );
    expect(currents.get('AB')).toBeCloseTo(0.005, 9);
    expect(currents.get('BC')).toBeCloseTo(0.005, 9);
  });

  it('places wire dots only above 1 µA and scales speed logarithmically', () => {
    expect(flowSpeed(0)).toBe(0);
    expect(flowSpeed(FLOW_MIN_CURRENT * 0.5)).toBe(0);
    expect(flowSpeed(FLOW_MIN_CURRENT)).toBeGreaterThan(0);
    expect(flowSpeed(0.001)).toBeGreaterThan(flowSpeed(FLOW_MIN_CURRENT));
    expect(flowSpeed(100)).toBeLessThanOrEqual(90);
  });

  it('builds a flow graph with wires and internal strips, solving wire currents with KCL', () => {
    const doc = createDoc();
    doc.supplies = [{ id: 's1', x: -250, z: 0, volts: 5, limit: 1 }];
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 1000 });
    doc.wires.push(
      { id: 'w1', a: { board: 's1', hole: '+' }, b: h('b10'), color: 'red' },
      { id: 'w2', a: h('b14'), b: { board: 's1', hole: '-' }, color: 'black' },
    );
    const graph = buildFlowGraph(doc);
    expect(graph.edges.some((e) => e.id === 'wire:w1')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'strip')).toBe(true);

    const conn = new Connectivity(doc);
    const result = new Simulator().run(doc, conn, new Set(), true);
    expect(result.live).toBe(true);
    const sim = new Simulator();
    sim.run(doc, conn, new Set(), true);
    const flow = sim.currentFlow(doc);
    expect(flow.wires.get('w1')!).toBeCloseTo(0.005, 3);
    expect(flow.wires.get('w2')!).toBeCloseTo(0.005, 3);
    // KCL over each net: current entering at source equals load current.
    expect(Math.abs(flow.wires.get('w1')!) - Math.abs(flow.wires.get('w2')!)).toBeLessThan(1e-6);
  });

  it('splits a parallel pair of jumper wires between the same copper', () => {
    const doc: CircuitDoc = createDoc();
    doc.supplies = [{ id: 's1', x: -250, z: 0, volts: 5, limit: 1 }];
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 1000 });
    doc.wires.push(
      { id: 'w1', a: { board: 's1', hole: '+' }, b: h('b10'), color: 'red' },
      { id: 'w2', a: { board: 's1', hole: '+' }, b: h('b10'), color: 'red' },
      { id: 'w3', a: h('b14'), b: { board: 's1', hole: '-' }, color: 'black' },
    );
    const conn = new Connectivity(doc);
    const sim = new Simulator();
    sim.run(doc, conn, new Set(), true);
    const flow = sim.currentFlow(doc);
    const a = Math.abs(flow.wires.get('w1')!);
    const b = Math.abs(flow.wires.get('w2')!);
    const total = Math.abs(flow.wires.get('w3')!);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
    expect(a + b).toBeCloseTo(total, 4);
    expect(Math.abs(a - b) / total).toBeLessThan(0.05);
  });

  it('returns empty flow when the power is off', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('a10'), h('a14')], value: 1000 });
    const flow = computeFlowCurrents(doc, new Map());
    expect(flow.wires.size).toBe(0);
  });
});
