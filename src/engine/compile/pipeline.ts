import { parse as parseYaml } from 'yaml';
import { emitCircuitDoc } from './emit/circuit-doc.js';
import { emitNetlistCircuitDoc } from './emit/netlist-doc.js';
import { loadNetlist, loadPinnedGeometry } from './intent/load.js';
import { isDeskPinned, isDeskSkipped } from './intent/desk-policy.js';
import { boardOptionsFromDoc, docToNetlist, isNetlistOnly, type NetlistDoc } from './intent/parse-doc.js';
import { lintDeclaredNetlist } from './lvs/netlist-lint.js';
import type { Finding } from './lvs/placement.js';
import { runLvs, type LvsResult } from './lvs/lvs.js';
import type { ProjectBuildDefaults } from '../../shared/build-config.js';

const readDoc = (text: string): NetlistDoc => {
  const doc = parseYaml(text) as NetlistDoc | null;
  if (doc === null || typeof doc !== 'object') throw new Error('Invalid YAML');
  return doc;
};

const emptyExtraction = (): LvsResult['extraction'] => ({
  nets: [],
  netOfPin: new Map(),
  netOfNode: new Map(),
  unplaced: [],
});

/** A PCB-only variant: the netlist itself is checked, there is no wiring to compare it with. */
const skippedLvs = (doc: NetlistDoc): LvsResult => ({
  findings: [
    ...lintDeclaredNetlist(docToNetlist(doc, true)),
    {
      severity: 'warning',
      code: 'LVS_DESK_SKIPPED',
      ref: doc.name ?? 'circuit',
      message:
        '3D desk wiring check skipped (meta.layout: netlist or meta.desk: skip). Use schematic/PCB EDA verification for this variant.',
    },
  ],
  extraction: emptyExtraction(),
});

export const compileFromYaml = (text: string, project: ProjectBuildDefaults = {}) => {
  const doc = readDoc(text);
  const boardOpts = boardOptionsFromDoc(doc);
  if (isDeskSkipped(doc, project)) return { ...emitNetlistCircuitDoc(doc), lvs: skippedLvs(doc), boardOpts };
  return { ...emitCircuitDoc(loadNetlist(text), doc), boardOpts };
};

/**
 * A desk-pinned layout is checked as it is written. Loading it for the desk drops wires that short two
 * nets and routes what is missing, which would hide exactly the errors LVS is for. Only a part that has
 * no placement yet needs that repair: what it did is then reported, and what is wrong between the parts
 * that are placed stays an error.
 */
const lvsOfPinnedDesk = (text: string, doc: NetlistDoc): LvsResult => {
  const options = boardOptionsFromDoc(doc);
  const written = runLvs(loadPinnedGeometry(text), options);
  const isPlaced = ([ref, spec]: [string, { offBoard?: unknown }]): boolean =>
    spec.offBoard !== undefined || doc.placement?.[ref] !== undefined;
  if (Object.entries(doc.parts ?? {}).every(isPlaced)) return written;

  const circuit = loadNetlist(text);
  const repaired = runLvs(circuit, options);
  const notes = (circuit.reconciled ?? []).map((message): Finding => ({
    severity: 'warning',
    code: 'layout-reconciled',
    ref: doc.name ?? 'circuit',
    message,
  }));
  // Repairing hides these two; anything else that is wrong as written is still there afterwards.
  const hidden = written.findings.filter((f) => f.code === 'short-circuit' || f.code === 'open-net');
  return { ...repaired, findings: [...hidden, ...repaired.findings, ...notes] };
};

export const lvsFromYaml = (text: string, project: ProjectBuildDefaults = {}): LvsResult => {
  const doc = readDoc(text);
  if (isDeskSkipped(doc, project)) return skippedLvs(doc);
  if (isDeskPinned(doc) && !isNetlistOnly(doc)) return lvsOfPinnedDesk(text, doc);
  try {
    return runLvs(loadNetlist(text), boardOptionsFromDoc(doc));
  } catch (error) {
    // A malformed netlist often cannot be placed: what is wrong with it says more than the solver's failure.
    const findings = isNetlistOnly(doc) ? lintDeclaredNetlist(docToNetlist(doc)) : [];
    if (findings.length === 0) throw error;
    return { findings, extraction: emptyExtraction() };
  }
};
