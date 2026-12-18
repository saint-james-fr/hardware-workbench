import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadNetlist } from '../src/engine/compile/intent/load.js';
import { parseNetlistYaml } from '../src/engine/compile/intent/parse-doc.js';
import { checkPlacement } from '../src/engine/compile/lvs/placement.js';
import { runLvs } from '../src/engine/compile/lvs/lvs.js';
import { solveNetlist } from '../src/engine/compile/solve/index.js';
import { extractNets } from '../src/engine/compile/lvs/extract.js';
import { compileFromYaml } from '../src/engine/compile/pipeline.js';

const netlistYaml = readFileSync(
  join(import.meta.dirname, '../circuits/breadboard-debug.netlist.yaml'),
  'utf8',
);

describe('placeur-routeur', () => {
  it('produit un montage sans collision composant/composant', () => {
    const circuit = solveNetlist(parseNetlistYaml(netlistYaml));
    const errors = checkPlacement(circuit).filter(
      (f) => f.severity === 'error' && f.code !== 'trou-occupé',
    );
    expect(errors).toEqual([]);
  });

  it('passe le LVS sur breadboard-debug (netlist seule)', () => {
    const circuit = loadNetlist(netlistYaml);
    expect(runLvs(circuit).findings).toEqual([]);
  });

  it('ne pose pas une patte souple sur la bande d’une pin rigide non connectée', () => {
    // Regression: on this 4-step sequencer netlist the auto-placer used to land RQ2 on
    // column 45 row j, sharing U2.6's half-column strip (CD4017/74LS161 pin 6, declared
    // unconnected) — extracted LVS then reported `nc-relié U2.6`.
    const yaml = `# 4-step analog sequencer — first-pass block netlist (new-agent probe)
# U1 NE555 clock -> U2 CD4017 one-hot 4-step counter -> Q1..Q4 NMOS step switches
# RV1..RV4 step voltage pots -> common CV bus -> U3 TL072 buffer -> CV_OUT
name: step-sequencer — 4-step analog v0
meta:
  project: step-sequencer
  board: bb830

parts:
  U1: { type: dip, part: NE555, pins: 8 }
  U2: { type: dip, part: 74LS161, pins: 16 }
  U3: { type: dip, part: TL072CP }
  Q1: { type: nmos-2n7000 }
  Q2: { type: nmos-2n7000 }
  Q3: { type: nmos-2n7000 }
  Q4: { type: nmos-2n7000 }
  RV1: { type: potentiometer, value: 100k }
  RV2: { type: potentiometer, value: 100k }
  RV3: { type: potentiometer, value: 100k }
  RV4: { type: potentiometer, value: 100k }
  RA: { type: resistor, value: 1k }
  RB: { type: resistor, value: 10k }
  RCV: { type: resistor, value: 10k }
  RQ1: { type: resistor, value: 100 }
  RQ2: { type: resistor, value: 100 }
  RQ3: { type: resistor, value: 100 }
  RQ4: { type: resistor, value: 100 }
  C1: { type: cap-ceramic, value: 10n }
  C2: { type: cap-electrolytic, value: 10u }
  D1: { type: led-5mm, color: rouge }
  D2: { type: led-5mm, color: jaune }
  D3: { type: led-5mm, color: verte }
  D4: { type: led-5mm, color: bleue }
  J1:
    type: jack-3.5mm
    terminals: [tip, sleeve]
    offBoard: { x: 70, y: 0, z: -20 }
  J2:
    type: jack-3.5mm
    terminals: [tip, sleeve]
    offBoard: { x: 90, y: 0, z: -20 }

nets:
  PWR:
    - U1.8
    - U1.4
    - U2.16
    - U3.8
    - RV1.3
    - RV2.3
    - RV3.3
    - RV4.3
    - RA.1
    - C1.2
  GND:
    - U1.1
    - U1.5
    - U2.8
    - U2.13
    - U3.4
    - RV1.1
    - RV2.1
    - RV3.1
    - RV4.1
    - C1.1
    - C2.1
    - RCV.2
    - D1.k
    - D2.k
    - D3.k
    - D4.k
    - J1.sleeve
    - J2.sleeve
  DIS: [U1.7, RA.2, RB.1]
  TIMING: [U1.6, U1.2, RB.2, C2.2]
  CLK: [U1.3, U2.14]
  RESET: [U2.15, U2.10]
  STEP1: [U2.3, Q1.2, RQ1.1]
  STEP2: [U2.2, Q2.2, RQ2.1]
  STEP3: [U2.4, Q3.2, RQ3.1]
  STEP4: [U2.7, Q4.2, RQ4.1]
  STEP1_LED: [RQ1.2, D1.a]
  STEP2_LED: [RQ2.2, D2.a]
  STEP3_LED: [RQ3.2, D3.a]
  STEP4_LED: [RQ4.2, D4.a]
  CV1: [RV1.2, Q1.3]
  CV2: [RV2.2, Q2.3]
  CV3: [RV3.2, Q3.3]
  CV4: [RV4.2, Q4.3]
  CV_BUS: [Q1.1, Q2.1, Q3.1, Q4.1, RCV.1, U3.3]
  CV_OUT: [U3.1, U3.2, J1.tip]
  GATE_OUT: [U2.12, J2.tip]

unconnected:
  - U2.1
  - U2.5
  - U2.6
  - U2.9
  - U2.11
  - U3.5
  - U3.6
  - U3.7
`;
    const circuit = loadNetlist(yaml);
    expect(runLvs(circuit).findings).toEqual([]);
    const extraction = extractNets(circuit);
    const u26Net = extraction.netOfPin.get('U2.6')!;
    const u26 = extraction.nets.find((n) => n.id === u26Net)!;
    expect(u26.pins).toEqual(['U2.6']);
    const { doc, lvs } = compileFromYaml(yaml);
    expect(lvs.findings).toEqual([]);
    expect(doc.parts.find((p) => p.id === 'U2')?.def).toBe('74LS161');
    expect(doc.parts).toHaveLength(26);
  });
});
