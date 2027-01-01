// A desk without a browser: the real Store, SceneSync and Tools, driven through the mouse and key
// listeners Tools registers. Only the canvas, the camera's surroundings and the simulator are stand-ins.

import * as THREE from 'three';
import type { SceneSync } from '../../src/app/scene-sync';
import type { Simulation } from '../../src/app/simulation';
import type { Store } from '../../src/app/store';
import type { Tools } from '../../src/app/tools/tools';
import type { CircuitDoc, HoleRef } from '../../src/engine/circuit';
import type { View } from '../../src/view/view';

type Listener = (event: Record<string, unknown>) => void;
type At = { clientX: number; clientY: number };
type Keys = { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean };

const WIDTH = 1600;
const HEIGHT = 1000;
const windowListeners: Record<string, Listener[]> = {};

/** An object where anything not named does nothing when called. */
const stub = <T>(known: object): T =>
  new Proxy(known, {
    get: (target, key) => (key in target ? target[key as keyof typeof target] : () => undefined),
  }) as T;

const drawing = stub<object>({
  measureText: () => ({ width: 8 }),
  createRadialGradient: () => ({ addColorStop() {} }),
  createLinearGradient: () => ({ addColorStop() {} }),
  createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
  getImageData: (_x: number, _y: number, width: number, height: number) => ({
    data: new Uint8ClampedArray(width * height * 4),
  }),
});

const element = (): Record<string, unknown> => ({
  addEventListener() {},
  append() {},
  style: {},
  dataset: {},
  width: 64,
  height: 64,
  getContext: () => drawing,
});

function installBrowser(): void {
  const globals = globalThis as unknown as Record<string, unknown>;
  globals.document ??= {
    body: element(),
    documentElement: element(),
    createElement: element,
    querySelector: () => null,
  };
  globals.window ??= {
    addEventListener: (type: string, listener: Listener) => (windowListeners[type] ??= []).push(listener),
    setTimeout,
    clearTimeout,
  };
  globals.getComputedStyle ??= () => ({ getPropertyValue: () => 'sans-serif' });
  globals.localStorage ??= { getItem: () => null, setItem() {} };
}

export interface DeskRig {
  store: Store;
  sync: SceneSync;
  tools: Tools;
  toasts: string[];
  click: (at: At, keys?: Keys) => void;
  press: (at: At, keys?: Keys) => void;
  glide: (from: At, to: At) => void;
  release: (at: At) => void;
  drag: (from: At, to: At) => void;
  key: (key: string, keys?: Keys) => void;
  /** Where a point on the desk is on the screen. */
  screen: (x: number, y: number, z: number) => At;
  hole: (name: string, board?: string) => At;
  /** A spot on the screen where the pointer is on `id`; `near` is a point on the desk to look around. */
  on: (id: string, near?: { x: number; y: number; z: number }, want?: (item: object) => boolean) => At;
}

/** A desk seen from straight above. */
export async function deskRig(doc: CircuitDoc): Promise<DeskRig> {
  installBrowser();
  const { Store } = await import('../../src/app/store');
  const { SceneSync } = await import('../../src/app/scene-sync');
  const { Tools } = await import('../../src/app/tools/tools');
  for (const type in windowListeners) windowListeners[type] = [];
  const canvasListeners: Record<string, Listener[]> = {};
  const canvas = {
    ...element(),
    addEventListener: (type: string, listener: Listener) => (canvasListeners[type] ??= []).push(listener),
    setPointerCapture() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: WIDTH, bottom: HEIGHT, width: WIDTH, height: HEIGHT }),
  } as unknown as HTMLCanvasElement;
  const camera = new THREE.PerspectiveCamera(40, WIDTH / HEIGHT, 1, 5000);
  camera.up.set(0, 0, -1);
  camera.position.set(0, 420, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const view = stub<View>({
    camera,
    overlay: new THREE.Group(),
    world: new THREE.Group(),
    rayFrom: (at: THREE.Vector2) => {
      const caster = new THREE.Raycaster();
      caster.setFromCamera(at, camera);
      return caster.ray;
    },
  });
  const sim = stub<Simulation>({
    result: { live: false, leds: new Map(), volts: () => NaN, warnings: [] },
    isHeld: () => false,
    isOn: false,
    isPaused: false,
  });
  const store = new Store(structuredClone(doc));
  const sync = new SceneSync(view, store);
  const tools = new Tools(view, store, sync, sim, canvas);
  const toasts: string[] = [];
  tools.toast = (message) => toasts.push(message);

  const screen = (x: number, y: number, z: number): At => {
    const p = new THREE.Vector3(x, y, z).project(camera);
    return { clientX: ((p.x + 1) / 2) * WIDTH, clientY: ((1 - p.y) / 2) * HEIGHT };
  };
  const send = (type: string, at: At, keys: Keys = {}): void => {
    const event = { button: 0, pointerId: 1, pointerType: 'mouse', preventDefault() {}, ...at, ...keys };
    for (const listener of canvasListeners[type] ?? []) listener(event);
    if (type === 'pointerup') for (const listener of windowListeners.pointerup ?? []) listener(event);
  };
  const press = (at: At, keys?: Keys): void => {
    send('pointermove', at, keys);
    send('pointerdown', at, keys);
  };
  const glide = (from: At, to: At): void => {
    for (let i = 1; i <= 8; i++)
      send('pointermove', {
        clientX: from.clientX + ((to.clientX - from.clientX) * i) / 8,
        clientY: from.clientY + ((to.clientY - from.clientY) * i) / 8,
      });
  };
  const release = (at: At): void => send('pointerup', at);
  return {
    store,
    sync,
    tools,
    toasts,
    screen,
    press,
    glide,
    release,
    click: (at, keys) => {
      press(at, keys);
      send('pointerup', at, keys);
    },
    drag: (from, to) => {
      press(from);
      glide(from, to);
      release(to);
    },
    key: (key, keys = {}) => {
      for (const listener of windowListeners.keydown ?? [])
        listener({ key, target: null, preventDefault() {}, ...keys });
    },
    hole: (hole, board = 'b1') => {
      const at = sync.holeWorld({ board, hole } satisfies HoleRef)!;
      return screen(at.x, at.y, at.z);
    },
    on: (id, near, want = () => true) => {
      const box = sync.partOutline(id);
      const middle = near ?? box!.getCenter(new THREE.Vector3()).setY(box!.max.y);
      for (let d = 0; d <= 70; d += 0.5)
        for (let a = 0; a < 16; a++) {
          const angle = (a * Math.PI) / 8;
          const at = screen(middle.x + d * Math.cos(angle), middle.y, middle.z + d * Math.sin(angle));
          send('pointermove', at);
          const item = (tools as unknown as { hoverItem: { id: string } | null }).hoverItem;
          if (item?.id === id && want(item)) return at;
        }
      throw new Error(`nowhere on the screen is ${id}`);
    },
  };
}
