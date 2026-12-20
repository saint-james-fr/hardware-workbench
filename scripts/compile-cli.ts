#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline.ts';

const usage = `Usage:
  npm run compile -- <circuit.yaml> [-o out.json]
  npm run lvs -- <circuit.yaml>
`;

const args = process.argv.slice(2);
const mode = process.env.COMPILE_MODE ?? 'compile';
const input = args.find((a) => !a.startsWith('-'));
if (input === undefined) {
  console.error(usage);
  process.exit(2);
}

const path = resolve(input);
const yaml = readFileSync(path, 'utf8');

if (mode === 'lvs') {
  const { findings } = lvsFromYaml(yaml);
  if (findings.length === 0) {
    console.log('LVS: OK');
    process.exit(0);
  }
  for (const f of findings) console.log(`${f.severity} [${f.code}] ${f.ref}: ${f.message}`);
  process.exit(1);
}

const outFlag = args.indexOf('-o');
const outPath = outFlag >= 0 ? resolve(args[outFlag + 1]!) : null;
const result = compileFromYaml(yaml);
if (result.lvs.findings.length > 0) {
  console.error('LVS findings (document still written):');
  for (const f of result.lvs.findings) console.error(`  ${f.code} ${f.ref}: ${f.message}`);
}
const json = JSON.stringify(result.doc, null, 2);
if (outPath) writeFileSync(outPath, json);
else console.log(json);
process.exit(result.lvs.findings.length > 0 ? 1 : 0);
