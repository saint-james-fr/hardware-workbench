// 3.5 mm panel jack: tip and sleeve terminals, like a bench supply's binding posts.

import type { Hole } from './breadboard';
import type { HoleSet } from './supply';

/** Terminal positions relative to the jack's centre on the desk (mm). Front faces +z. */
export const JACK_TERMINALS = {
  tip: { x: -2.54, y: 10, z: 6 },
  sleeve: { x: 2.54, y: 10, z: -4 },
} as const;
export type JackTerminalName = keyof typeof JACK_TERMINALS;

const terminal = (name: JackTerminalName, index: number): Hole => ({
  index,
  name,
  kind: 'rail',
  col: -1,
  row: -1,
  x: JACK_TERMINALS[name].x,
  z: JACK_TERMINALS[name].z,
  group: index,
});

const TERMINAL_HOLES = [terminal('tip', 0), terminal('sleeve', 1)];

export const JACK_HOLES: HoleSet = {
  holes: TERMINAL_HOLES,
  groups: [[0], [1]],
  hole: (name) => TERMINAL_HOLES.find((h) => h.name === name),
};

export const isJackTerminal = (hole: string): hole is JackTerminalName => hole === 'tip' || hole === 'sleeve';

/** DIN-5 MIDI panel connector pins (numbered 1–5) on the rear of the housing (front faces +z). */
export const DIN5_PIN_NAMES = ['1', '2', '3', '4', '5'] as const;
export type Din5PinName = (typeof DIN5_PIN_NAMES)[number];

export const DIN5_PIN_REAR_Z = -6;
export const DIN5_PIN_Y = 8;

const din5Terminal = (name: Din5PinName, index: number): Hole => ({
  index,
  name,
  kind: 'rail',
  col: -1,
  row: -1,
  x: (index - 2) * 2.2,
  z: DIN5_PIN_REAR_Z,
  group: index,
});

const DIN5_TERMINAL_HOLES = DIN5_PIN_NAMES.map((name, index) => din5Terminal(name, index));

export const DIN5_HOLES: HoleSet = {
  holes: DIN5_TERMINAL_HOLES,
  groups: DIN5_PIN_NAMES.map((_, i) => [i]),
  hole: (name) => DIN5_TERMINAL_HOLES.find((h) => h.name === name),
};

export const isDin5Pin = (hole: string): hole is Din5PinName =>
  (DIN5_PIN_NAMES as readonly string[]).includes(hole);

export const jackTerminalWorld = (
  x: number,
  z: number,
  name: JackTerminalName,
): { x: number; y: number; z: number } => {
  const t = JACK_TERMINALS[name];
  return { x: x + t.x, y: t.y, z: z + t.z };
};

export const din5TerminalWorld = (
  x: number,
  z: number,
  name: Din5PinName,
): { x: number; y: number; z: number } => {
  const h = DIN5_HOLES.hole(name);
  if (!h) return { x, y: DIN5_PIN_Y, z: z + DIN5_PIN_REAR_Z };
  return { x: x + h.x, y: DIN5_PIN_Y, z: z + h.z };
};