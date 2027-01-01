import type { CircuitDoc } from '../../circuit.js';
import type { BoardOptions } from '../board/layout.js';
import { extractNets, type Extraction } from '../lvs/extract.js';
import { nameExtractedNets } from '../lvs/lvs.js';
import type { Circuit } from '../layout/types.js';
import { circuitFromDoc } from './doc-to-layout.js';

export type DeskTrace = {
  circuit: Circuit;
  extraction: Extraction;
  netNames: Map<string, string>;
  boardOpts: BoardOptions;
};

let cacheSig = '';
let cache: DeskTrace | null = null;

const docSig = (doc: CircuitDoc): string =>
  JSON.stringify({
    w: doc.wires,
    p: doc.parts.map((x) => [x.id, x.def, x.pins, x.x, x.z]),
    b: doc.boards.map((x) => [x.id, x.type]),
    m: doc.compileMeta,
  });

export const deskTraceFor = (doc: CircuitDoc): DeskTrace | null => {
  const sig = docSig(doc);
  if (sig === cacheSig && cache !== null) return cache;
  const circuit = circuitFromDoc(doc);
  if (circuit === null) return null;
  const boardOpts: BoardOptions = {
    boards: new Map(doc.boards.map((b) => [b.id, b.type])),
    ...(doc.compileMeta?.splitRails === true ? { splitRails: true } : {}),
  };
  const extraction = extractNets(circuit, boardOpts);
  const netNames = nameExtractedNets(circuit, extraction);
  cacheSig = sig;
  cache = { circuit, extraction, netNames, boardOpts };
  return cache;
};
