import { parse as parseYaml } from 'yaml';
import { emitCircuitDoc } from './emit/circuit-doc.js';
import { emitNetlistCircuitDoc } from './emit/netlist-doc.js';
import { loadNetlist, loadPinnedGeometry } from './intent/load.js';
import { isDeskPinned, isDeskSkipped } from './intent/desk-policy.js';
import { boardOptionsFromDoc, docToNetlist, isNetlistOnly, type NetlistDoc } from './intent/parse-doc.js';
import { lintDeclaredNetlist } from './lvs/netlist-lint.js';
import { runLvs } from './lvs/lvs.js';
import type { Extraction } from './lvs/extract.js';
import type { ProjectBuildDefaults } from '../../shared/build-config.js';

export const compileFromYaml = (text: string, project: ProjectBuildDefaults = {}) => {
  const doc = parseYaml(text) as NetlistDoc;
  if (doc === null || typeof doc !== 'object') throw new Error('Invalid YAML');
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

/**
 * A desk-pinned layout is checked as it is written. Loading it for the desk drops wires that short two
 * nets and routes what is missing, which would hide exactly the errors LVS is for. Only a part that has
 * no placement yet needs that repair: what it did is then reported, and a written short stays an error.
 */
const lvsOfPinnedDesk = (text: string, doc: NetlistDoc) => {
  const options = boardOptionsFromDoc(doc);
  const written = runLvs(loadPinnedGeometry(text), options);
  const isPlaced = ([ref, spec]: [string, { offBoard?: unknown }]): boolean =>
    spec.offBoard !== undefined || doc.placement?.[ref] !== undefined;
  if (Object.entries(doc.parts ?? {}).every(isPlaced)) return written;

  const circuit = loadNetlist(text);
  const repaired = runLvs(circuit, options);
  const notes = (circuit.reconciled ?? []).map((message) => ({
    severity: 'warning' as const,
    code: 'layout-reconciled' as const,
    ref: doc.name ?? 'circuit',
    message,
  }));
  return {
    ...repaired,
    findings: [...written.findings.filter((f) => f.code === 'short-circuit'), ...repaired.findings, ...notes],
  };
};

export const lvsFromYaml = (text: string, project: ProjectBuildDefaults = {}) => {
  const doc = parseYaml(text) as NetlistDoc;
  if (doc === null || typeof doc !== 'object') throw new Error('Invalid YAML');
  if (isDeskSkipped(doc, project)) {
    const lint = lintDeclaredNetlist(docToNetlist(doc, true));
    const skippedNote = {
      severity: 'warning' as const,
      code: 'LVS_DESK_SKIPPED',
      ref: doc.name ?? 'circuit',
      message:
        '3D desk wiring check skipped (meta.layout: netlist or meta.desk: skip). Use schematic/PCB EDA verification for this variant.',
    };
    return {
      findings: [...lint.findings, skippedNote],
      extraction: emptyExtraction(),
    };
  }
  if (isDeskPinned(doc)) return lvsOfPinnedDesk(text, doc);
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
