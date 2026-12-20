// Writes nand-gate-pulldown.breadboard.json from the routed maker (same as MAKE_NAND_PULLDOWN=1).

import { writeFileSync } from 'node:fs';
import { nandGatePulldownDoc } from '../src/app/examples/make/nand-gate-pulldown.ts';

const doc = nandGatePulldownDoc();
const json = JSON.stringify(doc, null, 2) + '\n';
for (const rel of [
  'src/app/examples/nand-gate-pulldown.breadboard.json',
  'public/circuits/nand-gate-pulldown.breadboard.json',
]) {
  writeFileSync(new URL(`../${rel}`, import.meta.url), json);
}
console.log('wrote nand-gate-pulldown.breadboard.json (routed)');
