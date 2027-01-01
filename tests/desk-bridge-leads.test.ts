// @vitest-environment happy-dom
// The Bench page wires a meter for each step and unwires it after. Only its own leads may go.
import { expect, it } from 'vitest';
import { Store } from '../src/app/store';
import { installDeskBridge } from '../src/embed/bridge';
import { allocId, type WireDoc } from '../src/engine/circuit';
import { compileFromYaml } from '../src/engine/compile/pipeline';
import type { DeskFocus, DeskProbePlacement } from '../src/shared/desk-bridge';

const YAML = `meta: {name: v}
parts:
  R1: {type: resistor, value: 1k}
  R2: {type: resistor, value: 1k}
nets:
  A: [R1.1]
  B: [R1.2, R2.1]
  C: [R2.2]
`;

const desk = (): { store: Store; api: ReturnType<typeof installDeskBridge> } => {
  const store = new Store(compileFromYaml(YAML).doc);
  const box = { isEmpty: () => true, clone: () => box, expandByScalar: () => box };
  const at = (role: 'red' | 'black', hole: string): DeskProbePlacement =>
    ({ role, targetLabel: hole, probeHole: { board: store.doc.boards[0]!.id, hole }, adjusted: false }) as never;
  const placements = { ok: true, probePlacements: [at('red', 'a40'), at('black', 'a45')] };
  const api = installDeskBridge({
    store,
    tools: { group: [], selection: null, onSelectionChange: () => () => {}, deselect() {}, setMeter() {} },
    view: { fit() {}, invalidate() {} },
    sync: { boardsBox: () => box, itemBounds: () => box },
    overlay: { apply: () => placements, refresh: () => placements, clear() {}, currentBox: () => box },
    sim: { isOn: false, isPaused: false, setRunning: () => true, setPaused() {}, meterInputs: () => ({}) },
  } as never);
  return { store, api };
};

const step: DeskFocus = {
  kind: 'probes',
  red: { net: 'A' },
  black: { net: 'C' },
  instrument: { kind: 'multimeter', mode: 'dcv' },
};
const leads = (store: Store): WireDoc[] => store.doc.wires.filter((w) => w.benchAuto);
const draw = (store: Store, a: string, b: string): string => {
  let id = '';
  store.update((doc) => {
    const board = doc.boards[0]!.id;
    id = allocId(doc, 'w');
    doc.wires.push({ id, a: { board, hole: a }, b: { board, hole: b }, color: 'green' });
  });
  return id;
};

it('keeps wires drawn after an undo took the Bench leads away', async () => {
  const { store, api } = desk();
  await Promise.resolve();
  api.focus(step);
  expect(leads(store)).toHaveLength(2);
  store.undo(); // the meter and its leads go; their ids are free again
  const mine = [draw(store, 'a50', 'a55'), draw(store, 'b50', 'b55')];
  api.focus(step);
  expect(store.doc.wires.map((w) => w.id)).toEqual(expect.arrayContaining(mine));
  api.clear();
  expect(leads(store)).toHaveLength(0);
  expect(store.doc.wires.map((w) => w.id)).toEqual(expect.arrayContaining(mine));
});
