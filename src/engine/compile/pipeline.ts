import { parse as parseYaml } from 'yaml';
import { emitCircuitDoc } from './emit/circuit-doc.js';
import { emitNetlistCircuitDoc } from './emit/netlist-doc.js';
import { loadNetlist } from './intent/load.js';
import { isDeskSkipped } from './intent/desk-policy.js';
import { boardOptionsFromDoc, docToNetlist, isNetlistOnly, type NetlistDoc } from './intent/parse-doc.js';
import { lintDeclaredNetlist } from './lvs/netlist-lint.js';
import { runLvs } from './lvs/lvs.js';
import type { Extraction } from './lvs/extract.js';
import type { ProjectBuildDefaults } from '../../shared/build-config.js';

export const compileFromYaml = (text: string, project: ProjectBuildDefaults = {}) => {
  const doc = parseYaml(text) as NetlistDoc;
  if (doc === null || typeof doc !== 'object') throw new Error('YAML invalide');
  const boardOpts = boardOptionsFromDoc(doc);
  if (isDeskSkipped(doc, project)) {
    const emitted = emitNetlistCircuitDoc(doc);
    return { ...emitted, boardOpts };
  }
  const circuit = loadNetlist(text);
  const emitted = emitCircuitDoc(circuit, doc);
  return { ...emitted, boardOpts };
};

const emptyExtraction = (): Extraction => ({
  nets: [],
  netOfPin: new Map(),
  netOfNode: new Map(),
  unplaced: [],
});

export const lvsFromYaml = (text: string, project: ProjectBuildDefaults = {}) => {
  const doc = parseYaml(text) as NetlistDoc;
  if (doc === null || typeof doc !== 'object') throw new Error('YAML invalide');
  if (isDeskSkipped(doc, project)) {
    const lint = lintDeclaredNetlist(docToNetlist(doc));
    const skippedNote = {
      severity: 'warning' as const,
      code: 'LVS_DESK_SKIPPED',
      ref: doc.name ?? 'circuit',
      message:
        'Bredbord desk geometry LVS skipped (meta.layout: netlist or meta.desk: skip). Use schematic/PCB EDA verification for this variant.',
    };
    return {
      findings: [...lint.findings, skippedNote],
      extraction: emptyExtraction(),
    };
  }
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
