import { parse as parseYaml } from 'yaml';
import { emitCircuitDoc } from './emit/circuit-doc.js';
import { loadNetlist } from './intent/load.js';
import {
  boardOptionsFromDoc,
  docToNetlist,
  isNetlistOnly,
  type NetlistDoc,
} from './intent/parse-doc.js';
import { lintDeclaredNetlist } from './lvs/netlist-lint.js';
import { runLvs } from './lvs/lvs.js';

export const compileFromYaml = (text: string) => {
  const doc = parseYaml(text) as NetlistDoc;
  if (doc === null || typeof doc !== 'object') throw new Error('YAML invalide');
  const circuit = loadNetlist(text);
  const boardOpts = boardOptionsFromDoc(doc);
  const emitted = emitCircuitDoc(circuit, doc);
  return { ...emitted, boardOpts };
};

export const lvsFromYaml = (text: string) => {
  const doc = parseYaml(text) as NetlistDoc;
  if (doc === null || typeof doc !== 'object') throw new Error('YAML invalide');
  // Netlist-only YAML is auto-placed/routed by loadNetlist, so LVS checks the
  // actual solved geometry — never just the declared netlist. Declaration lint
  // still supplies diagnostics when a malformed netlist cannot be placed.
  const lint = isNetlistOnly(doc) ? lintDeclaredNetlist(docToNetlist(doc)) : null;
  try {
    const circuit = loadNetlist(text);
    const result = runLvs(circuit, boardOptionsFromDoc(doc));
    if (lint === null || lint.findings.length === 0) return result;
    const key = (f: { code: string; ref: string; message: string }) => `${f.code}\0${f.ref}\0${f.message}`;
    const seen = new Set(result.findings.map(key));
    return {
      ...result,
      findings: [...lint.findings.filter((f) => !seen.has(key(f))), ...result.findings],
    };
  } catch (error) {
    if (lint !== null && lint.findings.some((f) => f.severity === 'error')) return lint;
    throw error;
  }
};
