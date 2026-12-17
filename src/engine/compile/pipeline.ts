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
  if (isNetlistOnly(doc)) {
    return lintDeclaredNetlist(docToNetlist(doc));
  }
  const circuit = loadNetlist(text);
  return runLvs(circuit, boardOptionsFromDoc(doc));
};