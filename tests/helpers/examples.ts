// Small working circuits (saved .breadboard.json files) that the engine tests run.

import type { CircuitDoc } from '../../src/engine/circuit';
import nand from '../fixtures/circuits/nand-gate.breadboard.json';
import nandPulldown from '../../public/circuits/nand-gate-pulldown.breadboard.json';
import clock555 from '../fixtures/circuits/555-clock.breadboard.json';
import counter from '../fixtures/circuits/4-bit-counter.breadboard.json';
import register from '../fixtures/circuits/4-bit-register.breadboard.json';
import computerClock from '../fixtures/circuits/8-bit-computer-clock.breadboard.json';
import latch from '../fixtures/circuits/sr-latch.breadboard.json';
import hello from '../fixtures/circuits/6502-hello-world.breadboard.json';

const example = (title: string, saved: unknown) => ({
  title,
  make: (): CircuitDoc => structuredClone(saved) as CircuitDoc,
});

export const EXAMPLES = [
  example('NAND gate', nand),
  example('NAND gate (pull-down)', nandPulldown),
  example('555 clock', clock555),
  example('4-bit counter', counter),
  example('4-bit register', register),
  example('8-bit computer clock', computerClock),
  example('SR latch', latch),
  example('6502 Hello world', hello),
] as const;

export const exampleDoc = (title: (typeof EXAMPLES)[number]['title']): CircuitDoc =>
  EXAMPLES.find((e) => e.title === title)!.make();
