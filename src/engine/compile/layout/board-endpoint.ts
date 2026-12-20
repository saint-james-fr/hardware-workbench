import { formatHole, type Hole, type MainHole } from '../board/layout.js';
import type { BoardHole, Endpoint } from './types.js';
import { isBoardHole } from './types.js';

export const boardHole = (boardId: string, hole: Hole): BoardHole => ({
  kind: 'board-hole',
  boardId,
  hole,
});

export const holeFrom = (endpoint: Endpoint): Hole | null => (isBoardHole(endpoint) ? endpoint.hole : null);

export const mainFrom = (endpoint: Endpoint): MainHole | null => {
  const hole = holeFrom(endpoint);
  return hole?.kind === 'main' ? hole : null;
};

export const endpointLabel = (endpoint: Endpoint, scopeBoardIds: boolean): string => {
  if (!isBoardHole(endpoint)) return endpoint.ref;
  const hole = formatHole(endpoint.hole);
  return scopeBoardIds ? `${endpoint.boardId}>${hole}` : hole;
};

export const boardIdsInCircuit = (circuit: {
  rigid: readonly { boardId: string }[];
  flexible: readonly { boardId: string }[];
  wires: readonly { from: Endpoint; to: Endpoint }[];
}): Set<string> => {
  const ids = new Set<string>();
  for (const p of circuit.rigid) ids.add(p.boardId);
  for (const f of circuit.flexible) ids.add(f.boardId);
  for (const w of circuit.wires) {
    if (isBoardHole(w.from)) ids.add(w.from.boardId);
    if (isBoardHole(w.to)) ids.add(w.to.boardId);
  }
  return ids;
};
