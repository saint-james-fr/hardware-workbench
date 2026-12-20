import type { CircuitDoc } from '../../circuit.js';
import { BB830_PROFILE, profileForKind } from '../board/profile.js';
import type { BoardOptions } from '../board/layout.js';
import { extractNets, type Extraction } from '../lvs/extract.js';
import { nameExtractedNets, runLvs, type LvsResult } from '../lvs/lvs.js';
import type { Circuit } from '../layout/types.js';
import { circuitFromDoc } from './doc-to-layout.js';

export type DeskTrace = {
  circuit: Circuit;
  extraction: Extraction;
  netNames: Map<string, string>;
  boardOpts: BoardOptions;
  lvs: LvsResult;
};

let cacheSig = '';
let cache: DeskTrace | null = null;

const docSig = (doc: CircuitDoc): string =>
  JSON.stringify({
    w: doc.wires,
    p: doc.parts.map((x) => [x.id, x.def, x.pins, x.x, x.z]),
    m: doc.compileMeta,
  });

export const deskTraceFor = (doc: CircuitDoc): DeskTrace | null => {
  const sig = docSig(doc);
  if (sig === cacheSig && cache !== null) return cache;
  const circuit = circuitFromDoc(doc);
  if (circuit === null) return null;
  const kind = doc.compileMeta?.boardKind;
  const boardOpts: BoardOptions = {
    ...(kind !== undefined ? { profile: profileForKind(kind) } : { profile: BB830_PROFILE }),
    ...(doc.compileMeta?.splitRails === true ? { splitRails: true } : {}),
  };
  const extraction = extractNets(circuit, boardOpts);
  const netNames = nameExtractedNets(circuit, extraction);
  const lvs = runLvs(circuit, boardOpts);
  cacheSig = sig;
  cache = { circuit, extraction, netNames, boardOpts, lvs };
  return cache;
};

export const invalidateDeskTrace = (): void => {
  cacheSig = '';
  cache = null;
};
