import {
  PERF_ROWS,
  perfColFromLetter,
  perfColLetter,
  type Hole,
} from '../board/layout.js';
import type { Row } from '../board/spec.js';
import type { HoleRef } from '../../circuit.js';

/** `30f` (compile YAML) → `f30` (bredbord saved hole name); `perf-az18` stays `A1`..`Z18`. */
export const compileHoleToBredbordName = (hole: Hole): string => {
  if (hole.kind === 'perf') return `${perfColLetter(hole.col)}${hole.row}`;
  if (hole.kind === 'main') return `${hole.row}${hole.col}`;
  const bank = hole.bank === 'top' ? 'T' : 'B';
  return `${bank}${hole.polarity}${hole.index}`;
};

export const compileHoleToRef = (hole: Hole, boardId: string): HoleRef => ({
  board: boardId,
  hole: compileHoleToBredbordName(hole),
});

/** Invert bredbord name → compile hole (tests & inspector trace). */
export const bredbordNameToCompileHole = (name: string): Hole => {
  const perf = /^([A-Z])(\d{1,2})$/.exec(name);
  if (perf) {
    const row = Number(perf[2]);
    if (row >= 1 && row <= PERF_ROWS) {
      return { kind: 'perf', col: perfColFromLetter(perf[1]!), row };
    }
  }
  const rail = /^(T|B)(\+|-)(\d+)$/.exec(name);
  if (rail) {
    return {
      kind: 'rail',
      bank: rail[1] === 'T' ? 'top' : 'bottom',
      polarity: rail[2] as '+' | '-',
      index: Number(rail[3]),
    };
  }
  const main = /^([a-j])(\d+)$/.exec(name);
  if (!main) throw new SyntaxError(`Trou bredbord illisible : « ${name} »`);
  return { kind: 'main', col: Number(main[2]), row: main[1] as Row };
};