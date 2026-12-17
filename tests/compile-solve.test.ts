import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadNetlist } from '../src/engine/compile/intent/load.js';
import { parseNetlistYaml } from '../src/engine/compile/intent/parse-doc.js';
import { checkPlacement } from '../src/engine/compile/lvs/placement.js';
import { runLvs } from '../src/engine/compile/lvs/lvs.js';
import { solveNetlist } from '../src/engine/compile/solve/index.js';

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
});