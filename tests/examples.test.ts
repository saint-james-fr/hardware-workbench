import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { helloWorldDoc } from '../src/app/examples/make/hello-world';
import { nandGatePulldownDoc } from '../src/app/examples/make/nand-gate-pulldown';
import saved from '../src/app/examples/6502-hello-world.breadboard.json';
import { BOARD_LENGTH, BOARD_WIDTH } from '../src/engine/breadboard';
import type { CircuitDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { lcdText } from '../src/engine/sim/lcd';
import { Simulator } from '../src/engine/sim/simulator';

// MAKE_EXAMPLES=1 npx vitest run tests/examples.test.ts writes the made examples to their files.
if (process.env.MAKE_EXAMPLES) {
  const path = new URL('../src/app/examples/6502-hello-world.breadboard.json', import.meta.url);
  writeFileSync(path, JSON.stringify(helloWorldDoc(), null, 2) + '\n');
}
if (process.env.MAKE_NAND_PULLDOWN) {
  const path = new URL('../src/app/examples/nand-gate-pulldown.breadboard.json', import.meta.url);
  writeFileSync(path, JSON.stringify(nandGatePulldownDoc(), null, 2) + '\n');
  const pub = new URL('../public/circuits/nand-gate-pulldown.breadboard.json', import.meta.url);
  writeFileSync(pub, JSON.stringify(nandGatePulldownDoc(), null, 2) + '\n');
}

/** Runs a circuit for `seconds` of circuit time and returns its problems and what its LCD shows. */
function run(doc: CircuitDoc, seconds: number): { problems: string[]; screen: string[] } {
  const sim = new Simulator();
  sim.update(doc, new Connectivity(doc));
  for (let t = 0; t < seconds; t += 0.05) sim.advance(0.05);
  const r = sim.snapshot();
  const lcd = [...r.lcds.values()][0];
  return { problems: r.problems.map((p) => p.message), screen: lcd ? lcdText(lcd) : [] };
}

describe('NAND gate (pull-down)', () => {
  it('routes wires with bends and simulates active-high buttons', () => {
    const doc = nandGatePulldownDoc();
    expect(doc.wires.some((w) => (w.points?.length ?? 0) > 0)).toBe(true);
    doc.parts.find((p) => p.def === 'power')!.state = 1;
    const sim = new Simulator();
    const conn = new Connectivity(doc);
    const led = doc.parts.find((p) => p.def === 'led-red')!.id;
    const buttons = doc.parts.filter((p) => p.def === 'button').map((p) => p.id);
    const cur = (pressed: string[]) => sim.run(doc, conn, new Set(pressed)).leds.get(led)!.current;
    expect(cur([]) * 1000).toBeGreaterThan(4);
    expect(cur(buttons) * 1000).toBeLessThan(0.5);
  });
});

describe('6502 Hello world', () => {
  it('prints Hello, world! with nothing wrong', () => {
    const { problems, screen } = run(saved as CircuitDoc, 6);
    expect(problems).toEqual([]);
    expect(screen[0].trimEnd()).toBe('Hello, world!');
  });

  it('keeps every wire on the boards', () => {
    const doc = saved as CircuitDoc;
    const zs = doc.boards.map((b) => b.z);
    const off = doc.wires.flatMap((w) =>
      (w.points ?? []).filter(
        (p) =>
          Math.abs(p.x) > BOARD_LENGTH / 2 + 1 ||
          p.z < Math.min(...zs) - BOARD_WIDTH / 2 - 1 ||
          p.z > Math.max(...zs) + BOARD_WIDTH / 2 + 1,
      ),
    );
    expect(off).toEqual([]);
  });
});
