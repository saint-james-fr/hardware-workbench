// Pure physical probe placement resolver for Bench guidance.
//
// A Bench probe target is a logical net/pin/hole. If that exact board hole sits under a part body,
// the app cannot guide a probe there; a hole on the same board strip (same `boardSpec(type)` hole
// group) is electrically the same node and physically accessible. This module resolves that
// physical placement without touching the logical DeskFocus target or importing Three.js/DOM.

import { boardSpec, type Hole } from '../engine/breadboard';
import { holeKey, type CircuitDoc, type HoleRef } from '../engine/circuit';
import type { DeskHoleRef, DeskProbePlacement } from '../shared/desk-bridge';
import type { ResolvedProbe } from './resolve';

export const PROBE_PLACEMENT_REASON =
  'target hole is under a component body; probe an exposed hole on the same strip';

export const PROBE_PLACEMENT_REASON_OCCUPIED =
  'target hole is filled by a pin/lead; probe an exposed hole on the same strip';

export type ProbePlacementContext = {
  /** The desk's boards (the resolver only needs board ids + types). */
  boards: CircuitDoc['boards'];
  /** Hole keys under a part body, from `SceneSync.covered` (`holeKey(hole)` → part id). */
  covered: ReadonlyMap<string, unknown>;
  /** Holes already holding a wire/part lead, from `SceneSync.occupancy` (optional). */
  occupancy?: ReadonlyMap<string, unknown>;
};

export type ProbePlacementResult = {
  /** Physical hole to guide the probe to (the original hole when unchanged). */
  hole: HoleRef;
  adjusted: boolean;
  reason: string | null;
};

const toDeskHole = (ref: HoleRef): DeskHoleRef => ({ board: ref.board, hole: ref.hole });

const unchanged = (targetHole: HoleRef): ProbePlacementResult => ({
  hole: { board: targetHole.board, hole: targetHole.hole },
  adjusted: false,
  reason: null,
});

/** True when `hole` is a hole on a modeled board (not an off-board jack/supply/meter terminal). */
const boardHoleFor = (
  boards: CircuitDoc['boards'],
  hole: HoleRef,
): { boardId: string; hole: Hole; holeGroup: readonly number[]; spec: ReturnType<typeof boardSpec> } | null => {
  const board = boards.find((candidate) => candidate.id === hole.board);
  if (!board) return null;
  const spec = boardSpec(board.type);
  const specHole = spec.hole(hole.hole);
  if (!specHole) return null;
  return {
    boardId: board.id,
    hole: specHole,
    holeGroup: spec.groups[specHole.group] ?? [],
    spec,
  };
};

/**
 * Resolve a probeable physical hole for `targetHole`.
 *
 * - Free exposed / off-board / unknown holes stay unchanged.
 * - A covered or occupied board hole reroutes only to a hole in the same `boardSpec(type)`
 *   electrical group on the same board that is neither covered nor occupied, choosing the nearest
 *   one to the target (ties broken by the board spec's deterministic hole index).
 * - If no free exposed same-group hole exists, it stays unchanged so the UI can still show the
 *   logical target rather than pointing at an inaccessible or unrelated hole.
 */
export function findProbeableHole(targetHole: HoleRef, context: ProbePlacementContext): ProbePlacementResult {
  const targetKey = holeKey(targetHole);
  const occupied = context.occupancy ?? new Map<string, unknown>();
  const targetCovered = context.covered.has(targetKey);
  const targetOccupied = occupied.has(targetKey);
  // A free exposed hole is directly probeable. A hole under a body OR already filled by a pin/wire
  // is not a good probe target; a free hole on the same electrical strip is the physical equivalent.
  if (!targetCovered && !targetOccupied) return unchanged(targetHole);

  const resolved = boardHoleFor(context.boards, targetHole);
  if (!resolved) return unchanged(targetHole);

  const { boardId, hole: targetBoardHole, holeGroup, spec } = resolved;

  let best: { hole: Hole; distance: number } | null = null;
  for (const index of holeGroup) {
    const candidate = spec.holes[index];
    if (!candidate) continue;
    if (candidate.name === targetBoardHole.name) continue;
    const ref: HoleRef = { board: boardId, hole: candidate.name };
    const key = holeKey(ref);
    if (context.covered.has(key)) continue;
    if (occupied.has(key)) continue;
    const distance = Math.hypot(candidate.x - targetBoardHole.x, candidate.z - targetBoardHole.z);
    if (
      best === null ||
      distance < best.distance - 1e-9 ||
      (Math.abs(distance - best.distance) <= 1e-9 &&
        (candidate.index < best.hole.index ||
          (candidate.index === best.hole.index && candidate.name.localeCompare(best.hole.name) < 0)))
    ) {
      best = { hole: candidate, distance };
    }
  }

  if (!best) return unchanged(targetHole);
  return {
    hole: { board: boardId, hole: best.hole.name },
    adjusted: true,
    reason: targetCovered ? PROBE_PLACEMENT_REASON : PROBE_PLACEMENT_REASON_OCCUPIED,
  };
}

/**
 * Resolve the full bridge placement record for a logical probe target. The logical target label and
 * target hole are always preserved; only `probeHole` may point at an electrically equivalent
 * exposed hole.
 */
export function resolveProbePlacement(
  role: 'red' | 'black',
  target: Pick<ResolvedProbe, 'hole' | 'label'>,
  context: ProbePlacementContext,
): DeskProbePlacement {
  const placement = findProbeableHole(target.hole, context);
  return {
    role,
    targetLabel: target.label,
    targetHole: toDeskHole(target.hole),
    probeHole: toDeskHole(placement.hole),
    adjusted: placement.adjusted,
    reason: placement.reason,
  };
}
