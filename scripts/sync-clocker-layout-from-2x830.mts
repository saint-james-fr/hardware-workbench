/**
 * Clone audited clocker-breadboard-2x830 placement + wires → clocker-perma-full-2x
 * (perma-mcu is 60 cols; RV1 anchor is 58b not 59b).
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import { compileFromYaml } from '../src/engine/compile/pipeline.ts';
import type { NetlistDoc } from '../src/engine/compile/intent/parse-doc.js';

const root = resolve(import.meta.dirname, '..');

const shiftPermaMcuCol = (col: number): number | null => {
  if (col <= 60) return col;
  if (col === 61) return 59;
  if (col === 62) return 60;
  if (col === 63) return 60;
  return null;
};

const remapBareHole = (h: string): string | null => {
  const m = /^(\d+)([a-z]+)$/i.exec(h);
  if (!m) return h;
  let col = Number(m[1]);
  // RV1 anchor 59b (bb830) → 58b (perma): shift RV1 island wires one column left before clamp.
  if (col >= 59) col -= 1;
  const shifted = shiftPermaMcuCol(col);
  if (shifted === null) return null;
  return `${shifted}${m[2]}`;
};

const remapHole = (h: string): string | null => {
  if (h.includes('>')) {
    const [board, hole] = h.split('>');
    if (board === 'bb-mcu') {
      const r = remapBareHole(hole!);
      return r === null ? null : `perma-mcu>${r}`;
    }
    if (board === 'bb-iso') return `perma-iso>${hole}`;
    return h;
  }
  return remapBareHole(h);
};

const src = parseYaml(
  readFileSync(resolve(root, 'circuits/clocker/clocker-breadboard-2x830.yaml'), 'utf8'),
) as NetlistDoc;

const dst = parseYaml(readFileSync(resolve(root, 'circuits/clocker/clocker-perma-full-2x.yaml'), 'utf8')) as NetlistDoc;

const remapPlacement = (placement: NetlistDoc['placement']) => {
  if (!placement) return placement;
  const out: NonNullable<NetlistDoc['placement']> = {};
  for (const [ref, val] of Object.entries(placement)) {
    if (typeof val === 'string') {
      if (ref === 'RV1') out[ref] = { board: 'perma-mcu', at: '58b' };
      else out[ref] = val.includes('bb-') ? val.replace('bb-mcu', 'perma-mcu').replace('bb-iso', 'perma-iso') : val;
      continue;
    }
    if (val && typeof val === 'object' && 'board' in val) {
      const board = String(val.board).replace('bb-mcu', 'perma-mcu').replace('bb-iso', 'perma-iso');
      let at = val.at;
      if (ref === 'RV1') at = '58b';
      else if (board === 'perma-mcu' && typeof at === 'string') {
        const r = remapBareHole(at);
        if (r) at = r;
      }
      out[ref] = { board, at };
      continue;
    }
    if (Array.isArray(val)) {
      const holes = val
        .map((x) => String(x).replace('bb-mcu', 'perma-mcu').replace('bb-iso', 'perma-iso'))
        .map((x) => {
          if (x.startsWith('perma-mcu>')) {
            const r = remapHole(x);
            return r ?? x;
          }
          if (!x.includes('>')) return remapBareHole(x) ?? x;
          return x;
        });
      if (holes.length >= 2) {
        out[ref] = [holes[0]!, holes[1]!];
      }
      continue;
    }
    out[ref] = val;
  }
  return out;
};

const wires: NonNullable<NetlistDoc['wires']> = [];
for (const w of src.wires ?? []) {
  const mapped = w.map((h) => remapHole(String(h)));
  if (mapped.some((h) => h === null)) continue;
  const a = mapped[0]!;
  const b = mapped[1]!;
  if (w.length > 2 && w[2] === 'solder') wires.push([a, b, 'solder']);
  else wires.push([a, b]);
}

const outDoc: NetlistDoc = {
  ...dst,
  placement: remapPlacement(src.placement),
  wires,
};

const yamlText = stringifyYaml(outDoc, { lineWidth: 0 });
const { lvs } = compileFromYaml(yamlText);
const errors = lvs.findings.filter((f) => f.severity === 'error');
if (errors.length > 0) {
  console.error('LVS failed after sync:');
  for (const f of errors) console.error(`  ${f.code} ${f.ref}: ${f.message}`);
  process.exit(1);
}

const outPath = resolve(root, 'circuits/clocker/clocker-perma-full-2x.yaml');
writeFileSync(outPath, yamlText);
console.log(`OK ${outPath} — ${wires.length} wires, LVS clean`);

const { doc } = compileFromYaml(yamlText);
const json = `${JSON.stringify(doc, null, 2)}\n`;
for (const rel of [
  'agent-out/clocker-perma-full-2x.breadboard.json',
  'public/circuits/clocker-perma-full-2x.breadboard.json',
]) {
  const abs = resolve(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, json);
  console.log(`wrote ${rel}`);
}
