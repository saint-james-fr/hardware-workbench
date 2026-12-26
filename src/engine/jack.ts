// 3.5 mm panel jack: tip and sleeve terminals, like a bench supply's binding posts.

import type { Hole } from './breadboard';
import type { HoleSet } from './supply';

/** Terminal positions relative to the jack's centre on the desk (mm). Front faces +z. */
export const JACK_TERMINALS = {
  tip: { x: -2.54, y: 10, z: 6 },
  sleeve: { x: 2.54, y: 10, z: -4 },
} as const;
export type JackTerminalName = keyof typeof JACK_TERMINALS;

/** Three-terminal TRS jack (tip, ring, sleeve) for stereo / 1/4 in pedal connectors. */
export const TRS_JACK_TERMINALS = {
  tip: { x: -2.54, y: 10, z: 6 },
  ring: { x: 0, y: 10, z: 1 },
  sleeve: { x: 2.54, y: 10, z: -4 },
} as const;
export type TrsJackTerminalName = keyof typeof TRS_JACK_TERMINALS;
export type AnyJackTerminalName = JackTerminalName | TrsJackTerminalName;

const terminal = (name: AnyJackTerminalName, index: number, x: number, z: number): Hole => ({
  index,
  name,
  kind: 'rail',
  col: -1,
  row: -1,
  x,
  z,
  group: index,
});

const TERMINAL_HOLES = [
  terminal('tip', 0, JACK_TERMINALS.tip.x, JACK_TERMINALS.tip.z),
  terminal('sleeve', 1, JACK_TERMINALS.sleeve.x, JACK_TERMINALS.sleeve.z),
];

export const JACK_HOLES: HoleSet = {
  holes: TERMINAL_HOLES,
  groups: [[0], [1]],
  hole: (name) => TERMINAL_HOLES.find((h) => h.name === name),
};

const TRS_TERMINAL_HOLES = [
  terminal('tip', 0, TRS_JACK_TERMINALS.tip.x, TRS_JACK_TERMINALS.tip.z),
  terminal('ring', 1, TRS_JACK_TERMINALS.ring.x, TRS_JACK_TERMINALS.ring.z),
  terminal('sleeve', 2, TRS_JACK_TERMINALS.sleeve.x, TRS_JACK_TERMINALS.sleeve.z),
];

/** Terminals of a 6.35 mm TRS jack; mono 1/4 in jacks use the same part with only tip/sleeve wired. */
export const TRS_JACK_HOLES: HoleSet = {
  holes: TRS_TERMINAL_HOLES,
  groups: [[0], [1], [2]],
  hole: (name) => TRS_TERMINAL_HOLES.find((h) => h.name === name),
};

export const jackHolesFor = (defId: string): HoleSet => (defId === 'jack-6.35mm' ? TRS_JACK_HOLES : JACK_HOLES);

export const isJackTerminal = (hole: string): hole is AnyJackTerminalName =>
  hole === 'tip' || hole === 'ring' || hole === 'sleeve';

/** DIN-5 MIDI panel connector pins (numbered 1–5) on the rear of the housing (front faces +z). */
export const DIN5_PIN_NAMES = ['1', '2', '3', '4', '5'] as const;
export type Din5PinName = (typeof DIN5_PIN_NAMES)[number];

/**
 * Pins from left to right, looking into the socket (its front faces +z); from the solder side it
 * reads 1-4-2-5-3. Switchcraft 57PC5F drawing, rev D.
 */
const DIN5_FRONT_ORDER: readonly Din5PinName[] = ['3', '5', '2', '4', '1'];

export const DIN5_PIN_REAR_Z = -6;
export const DIN5_PIN_Y = 8;

const din5Terminal = (name: Din5PinName, index: number): Hole => ({
  index,
  name,
  kind: 'rail',
  col: -1,
  row: -1,
  x: (DIN5_FRONT_ORDER.indexOf(name) - 2) * 2.2,
  z: DIN5_PIN_REAR_Z,
  group: index,
});

const DIN5_TERMINAL_HOLES = DIN5_PIN_NAMES.map((name, index) => din5Terminal(name, index));

export const DIN5_HOLES: HoleSet = {
  holes: DIN5_TERMINAL_HOLES,
  groups: DIN5_PIN_NAMES.map((_, i) => [i]),
  hole: (name) => DIN5_TERMINAL_HOLES.find((h) => h.name === name),
};

export const isDin5Pin = (hole: string): hole is Din5PinName => (DIN5_PIN_NAMES as readonly string[]).includes(hole);

export const jackTerminalWorld = (
  x: number,
  z: number,
  name: AnyJackTerminalName,
): { x: number; y: number; z: number } => {
  const t = name === 'ring' ? TRS_JACK_TERMINALS.ring : JACK_TERMINALS[name];
  return { x: x + t.x, y: t.y, z: z + t.z };
};

export const din5TerminalWorld = (x: number, z: number, name: Din5PinName): { x: number; y: number; z: number } => {
  const h = DIN5_HOLES.hole(name);
  if (!h) return { x, y: DIN5_PIN_Y, z: z + DIN5_PIN_REAR_Z };
  return { x: x + h.x, y: DIN5_PIN_Y, z: z + h.z };
};
