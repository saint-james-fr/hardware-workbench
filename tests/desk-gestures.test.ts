import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { boardSpec } from '../src/engine/breadboard';
import { createDoc, type CircuitDoc, type HoleRef } from '../src/engine/circuit';
import { Store } from '../src/app/store';
import { deleteItem, railHolesResize } from '../src/app/tools/edits';
import { InstanceBatcher } from '../src/view/batcher';
import { Markers } from '../src/view/markers';
import { detachRails, settledDesk } from '../src/engine/rails';
import { deskRig, type DeskRig } from './helpers/desk-rig';

const h = (hole: string, board = 'b1'): HoleRef => ({ board, hole });
const by = (at: { clientX: number; clientY: number }, x: number) => ({ ...at, clientX: at.clientX + x });
const pins = (desk: DeskRig) => Object.fromEntries(desk.store.doc.parts.map((p) => [p.id, p.pins.map((r) => r.hole)]));

/** A board with three resistors in row a. */
function resistors(): CircuitDoc {
  const doc = createDoc();
  doc.nextId = 50;
  for (const [id, col] of [
    ['r1', 10],
    ['r2', 20],
    ['r3', 40],
  ] as const)
    doc.parts.push({ id, def: 'resistor', pins: [h(`a${col}`), h(`a${col + 4}`)], value: 1000 });
  return doc;
}

const withSupply = (doc = createDoc()): CircuitDoc => {
  doc.supplies = [{ id: 's1', x: 0, z: 120, volts: 5, limit: 1 }];
  return doc;
};

/** A board with a panel jack standing in front of it, its tip wired to f38. */
function jack(): CircuitDoc {
  const doc = createDoc();
  doc.nextId = 50;
  doc.parts.push({ id: 'J1', def: 'jack-3.5mm', x: 0, z: 70, pins: [h('tip', 'J1'), h('sleeve', 'J1')] });
  doc.wires.push({ id: 'w1', a: h('f38'), b: h('tip', 'J1'), color: 'red' });
  return doc;
}

const pickTwo = (desk: DeskRig) => {
  const first = desk.on('r1');
  desk.click(first);
  desk.click(desk.on('r2'), { shiftKey: true });
  return first;
};

describe('selecting', () => {
  it('drags a part outside the selection on its own, and Delete takes only that one', async () => {
    const desk = await deskRig(resistors());
    pickTwo(desk);
    const third = desk.on('r3');
    desk.drag(third, by(third, 60));
    expect(desk.tools.selection).toEqual({ kind: 'part', id: 'r3' });
    desk.key('Delete');
    expect(Object.keys(pins(desk))).toEqual(['r1', 'r2']);
  });
});

describe('undo during a move', () => {
  it('ends the move of a group', async () => {
    const desk = await deskRig(resistors());
    const from = pickTwo(desk);
    desk.press(from);
    desk.glide(from, by(from, 60));
    expect(pins(desk).r1).not.toEqual(['a10', 'a14']);
    desk.key('z', { ctrlKey: true });
    desk.glide(by(from, 60), by(from, 110));
    desk.release(by(from, 110));
    expect(pins(desk).r1).toEqual(['a10', 'a14']);
    expect(desk.store.changed).toBe(false);
  });

  it('ends the move of an instrument', async () => {
    const desk = await deskRig(withSupply());
    const from = desk.on('s1', { x: 0, y: 40, z: 120 }, (item) => !('knob' in item && item.knob));
    desk.press(from);
    desk.glide(from, by(from, 60));
    desk.key('z', { ctrlKey: true });
    desk.glide(by(from, 60), by(from, 120));
    desk.release(by(from, 120));
    expect(desk.store.doc.supplies?.[0].x).toBe(0);
  });

  it('leaves an edit that arrived from outside during a move', async () => {
    const desk = await deskRig(resistors());
    const from = pickTwo(desk);
    desk.press(from);
    desk.glide(from, by(from, 60));
    const agents = structuredClone(desk.store.doc);
    agents.parts[0].value = 470;
    desk.tools.dropUnfinished();
    desk.store.adopt(agents);
    desk.key('Escape');
    expect(desk.store.doc.parts[0].value).toBe(470);
  });
});

describe('undo and what the circuit holds', () => {
  it('leaves a supply set as it is, but puts it back where it stood', async () => {
    const desk = await deskRig(withSupply());
    desk.store.update((doc) => Object.assign(doc.supplies![0], { x: 30 }));
    desk.tools.setSupply('s1', { volts: 9, off: true });
    desk.store.undo();
    expect(desk.store.doc.supplies).toEqual([{ id: 's1', x: 0, z: 120, volts: 9, limit: 1, off: true }]);
  });

  it('takes back a saved Pico program, and keeps a memory chip with the source of its bytes', () => {
    const doc = createDoc();
    doc.parts.push({ id: 'u1', def: 'pico', pins: [], state: 1 }, { id: 'u2', def: '28C256', pins: [] });
    const store = new Store(doc);
    store.update((d) => {
      d.parts[0].data = 'print(1)';
      delete d.parts[0].state;
    });
    store.update((d) => Object.assign(d.parts[1], { data: 'AA==', source: '.org 0' }));
    store.undo();
    expect(store.doc.parts[1]).toMatchObject({ data: 'AA==', source: '.org 0' });
    store.undo();
    expect(store.doc.parts[0]).toEqual({ id: 'u1', def: 'pico', pins: [], state: 1 });
  });
});

describe('a panel jack', () => {
  it('slides on the desk, and never into the holes of a board', async () => {
    const desk = await deskRig(jack());
    const from = desk.on('J1');
    desk.drag(from, by(from, 90));
    const moved = desk.store.doc.parts[0];
    expect(moved.x).toBeGreaterThan(20);
    desk.drag(desk.on('J1'), desk.hole('h52'));
    desk.key('r');
    expect(desk.store.doc.parts[0].pins).toEqual([h('tip', 'J1'), h('sleeve', 'J1')]);
    expect(desk.store.doc.parts[0]).not.toMatchObject({ x: 0, z: 70 });
  });

  it('takes its leads with it when deleted', () => {
    const doc = jack();
    deleteItem(doc, { kind: 'part', id: 'J1' });
    expect(doc.wires).toEqual([]);
  });
});

describe('wires and copies', () => {
  it('won’t finish a wire whose first hole was filled meanwhile', async () => {
    const desk = await deskRig(createDoc());
    desk.key('w');
    desk.click(desk.hole('a5'));
    desk.click(desk.hole('a9'));
    desk.key('z', { ctrlKey: true });
    desk.click(desk.hole('a5'));
    desk.key('y', { ctrlKey: true });
    desk.click(desk.hole('a20'));
    expect(desk.store.doc.wires.map((w) => [w.a.hole, w.b.hole])).toEqual([['a5', 'a9']]);
    expect(desk.toasts).toEqual(['That hole already has a lead in it']);
  });

  it('copies a Pico with its program and power setting', async () => {
    const doc = createDoc();
    const at = (row: string, from: number) => Array.from({ length: 20 }, (_, i) => h(`${row}${from + i}`));
    doc.parts.push({
      id: 'u1',
      def: 'pico',
      pins: [...at('c', 5), ...at('h', 5).reverse()],
      data: 'print(1)',
      usbPower: false,
    });
    const desk = await deskRig(doc);
    desk.tools.select({ kind: 'part', id: 'u1' });
    desk.key('c', { ctrlKey: true });
    desk.click(desk.hole('c40'));
    expect(desk.store.doc.parts).toHaveLength(2);
    expect(desk.store.doc.parts[1]).toMatchObject({ def: 'pico', data: 'print(1)', usbPower: false });
  });

  it('won’t paste a lead onto an instrument that is gone', async () => {
    const doc = withSupply(resistors());
    doc.wires.push({ id: 'w1', a: h('+', 's1'), b: h('b12'), color: 'red' });
    const desk = await deskRig(doc);
    desk.click(desk.on('r1'));
    const wire = desk.hole('b12');
    desk.click(wire, { shiftKey: true });
    expect(desk.tools.group).toHaveLength(2);
    desk.key('c', { ctrlKey: true });
    desk.key('Escape');
    desk.store.update((d) => deleteItem(d, { kind: 'supply', id: 's1' }));
    desk.key('v', { ctrlKey: true });
    desk.click(desk.hole('a30'));
    expect(desk.store.doc.wires).toEqual([]);
    expect(desk.toasts.at(-1)).toMatch(/gone/);
  });
});

describe('rails', () => {
  it('saves a board whose rail was only picked as the whole board it is', async () => {
    const doc = createDoc();
    doc.parts.push({ id: 'r1', def: 'resistor', pins: [h('B-10'), h('a10')], value: 1000 });
    const desk = await deskRig(doc);
    const whole = JSON.stringify({ ...desk.store.doc, nextId: 0 });
    const rail = desk.hole('B+30');
    desk.click(rail);
    desk.click(rail);
    expect(desk.store.doc.boards).toHaveLength(3);
    expect(JSON.stringify({ ...settledDesk(desk.store.doc), nextId: 0 })).toBe(whole);
  });

  it('keeps a rail that was pulled away as its own board', () => {
    const doc = createDoc();
    const rails = detachRails(doc, 'b1');
    if (!('top' in rails)) throw new Error(rails.reason);
    doc.boards.find((b) => b.id === rails.top)!.z -= 30;
    expect(settledDesk(doc).boards).toHaveLength(3);
  });

  it('takes a rail moved with other boards off the board that stays', async () => {
    const doc = createDoc();
    doc.nextId = 50;
    const rails = detachRails(doc, 'b1');
    if (!('top' in rails)) throw new Error(rails.reason);
    doc.boards.push({ id: 'b9', type: 'bb400', x: 0, z: 100 });
    const desk = await deskRig(doc);
    desk.click(desk.hole('B+30', rails.bottom));
    desk.click(desk.hole('B+30', rails.bottom));
    const other = desk.hole('e5', 'b9');
    desk.click(other, { shiftKey: true });
    desk.press(other);
    desk.glide(other, { ...other, clientY: other.clientY + 80 });
    desk.release({ ...other, clientY: other.clientY + 80 });
    const rail = () => desk.store.doc.boards.find((b) => b.id === rails.bottom);
    expect(rail()?.on).toBeUndefined();
    desk.store.update((d) => deleteItem(d, { kind: 'board', id: 'b1' }));
    expect(rail()).toBeDefined();
  });

  it('won’t cut off a hole with a probe or a note on it', () => {
    const doc = createDoc();
    doc.boards = [{ id: 'r', type: 'rail', x: 0, z: 0 }];
    const last = boardSpec('rail').holes.at(-1)!.name;
    doc.notes = [{ id: 'n', at: h(last, 'r'), text: 'GND' }];
    expect(railHolesResize(doc, 'r', 10)).toEqual({ error: 'Those holes are in use' });
    doc.notes = [];
    doc.probes = [{ id: 'p', at: h(last, 'r') }];
    expect(railHolesResize(doc, 'r', 10)).toEqual({ error: 'Those holes are in use' });
  });
});

describe('lighting a net', () => {
  it('puts parts back as solid as they were', () => {
    const batcher = new InstanceBatcher();
    const geometry = new THREE.BoxGeometry();
    const body = new THREE.MeshStandardMaterial();
    const lens = new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.8 });
    const piece = (key: string, material: THREE.Material) => ({ key, geometry, material, matrix: new THREE.Matrix4() });
    batcher.rebuild([piece('body', body), piece('lens', lens)]);
    batcher.setDim(0.36);
    expect(body).toMatchObject({ transparent: true, opacity: 0.36 });
    batcher.rebuild([piece('body', body)]);
    batcher.setDim(1);
    batcher.rebuild([piece('body', body), piece('lens', lens)]);
    expect(body).toMatchObject({ transparent: false, opacity: 1 });
    expect(lens).toMatchObject({ transparent: true, opacity: 0.8 });
    expect(batcher.group.children.map((m) => (m as THREE.Mesh).receiveShadow)).toEqual([true, false]);
  });

  it('keeps the traced holes orange when the pointer moves', () => {
    const markers = new Markers();
    const color = () =>
      (
        (markers.group.children.find((o) => o instanceof THREE.InstancedMesh) as THREE.InstancedMesh)
          .material as THREE.MeshBasicMaterial
      ).color.getHex();
    markers.setPathNet(true);
    markers.setLevel('high');
    expect(color()).toBe(0xff6a00);
    markers.setPathNet(false);
    expect(color()).not.toBe(0xff6a00);
  });
});
