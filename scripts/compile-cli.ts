#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { compileFromYaml, lvsFromYaml } from '../src/engine/compile/pipeline.ts';
import { readProjectBuildDefaults } from '../src/harness/build-config.ts';

const usage = `Usage:
  npm run compile -- <circuit.yaml> [-o out.json]
  npm run lvs -- <circuit.yaml>
`;

const fail = (message: string): never => {
  console.error(message);
  process.exit(2);
};

const args = process.argv.slice(2);
const outFlag = args.indexOf('-o');
const outArg = outFlag >= 0 ? (args.splice(outFlag, 2)[1] ?? '') : null;
const [input] = args;
if (input === undefined || args.length > 1 || input.startsWith('-')) fail(usage);
if (outArg !== null && !/\.json$/i.test(outArg)) fail(`-o needs a .json file, got "${outArg}"`);

const path = resolve(input!);
const yaml = readFileSync(path, 'utf8');
// A project keeps its netlists in circuits/, next to the hwb.yaml that may turn the desk off.
const project = readProjectBuildDefaults(dirname(dirname(path)));

const lvsOnly = process.env.COMPILE_MODE === 'lvs';
const compiled = lvsOnly ? null : compileFromYaml(yaml, project);
const { findings } = compiled?.lvs ?? lvsFromYaml(yaml, project);
const report = findings.map((f) => `${f.severity} [${f.code}] ${f.ref}: ${f.message}`).join('\n') || 'LVS: OK';
if (compiled === null) {
  console.log(report);
} else {
  // The document goes to stdout, so the report does not.
  console.error(report);
  const json = JSON.stringify(compiled.doc, null, 2);
  if (outArg !== null) writeFileSync(resolve(outArg), json);
  else console.log(json);
}
process.exit(findings.some((f) => f.severity === 'error') ? 1 : 0);
