import {
  formatHole,
  holeExists,
  holePosition,
  optionsForBoard,
  type BoardOptions,
  type Hole,
  type MainHole,
} from '../board/layout.js';
import { RAVINE_SPAN } from '../board/spec.js';
import { bodyBlocksHole, horizontalBodies } from './clearance-geometry.js';
import { isDupontAgainstFlexLead, roomiestRowNear } from '../geometry/dupont-clearance.js';
import { boardHole, mainFrom } from '../layout/board-endpoint.js';
import { pinHole, type RigidPlacement } from '../layout/parts-types.js';
import { isBoardHole, type Circuit, type Endpoint } from '../layout/types.js';

export type Severity = 'error' | 'warning';

/** Every check has one code. A union, so a comparison with a code that no longer exists does not compile. */
export type FindingCode =
  | 'LVS_DESK_SKIPPED'
  | 'body-over-hole'
  | 'center-gap'
  | 'crowded-hole'
  | 'duplicate-pin'
  | 'floating-pin'
  | 'hole-conflict'
  | 'isolation-bridge'
  | 'joined-inside'
  | 'layout-reconciled'
  | 'lead-span-long'
  | 'lead-span-short'
  | 'nc-connected'
  | 'off-board'
  | 'open-net'
  | 'pin-unplaced'
  | 'row-spacing'
  | 'short-circuit'
  | 'unconnected-in-net'
  | 'undeclared-pin'
  | 'unknown-pin';

/** Where a finding is on the board, so the desk can point at it. */
export type FindingPlace = {
  /** The pins it is about. */
  pins: string[];
  /** The wires to look at first: the ones that cause it, or that go to those pins. */
  wires: { from: Endpoint; to: Endpoint }[];
  /** The other side: what the pins should be joined to, or should not touch. */
  others: string[];
};

export type Finding = {
  severity: Severity;
  code: FindingCode;
  ref: string;
  message: string;
  place?: FindingPlace;
};

const distance = (a: Hole, b: Hole, options: BoardOptions): number => {
  const pa = holePosition(a, options);
  const pb = holePosition(b, options);
  return Math.hypot(pa.x - pb.x, pa.z - pb.z);
};

const round = (value: number) => Math.round(value * 100) / 100;

/** Les cotes sont au centième de millimètre ; en deçà c'est du bruit flottant. */
const TOLERANCE = 0.01;

const checkWireFlexCrowding = (circuit: Circuit): Finding[] => {
  const findings: Finding[] = [];
  const flexLeads: { boardId: string; ref: string; hole: MainHole }[] = [];
  for (const item of circuit.flexible) {
    item.at.forEach((hole, i) => {
      if (hole.kind !== 'main') return;
      flexLeads.push({ boardId: item.boardId, ref: `${item.ref}.${item.def.leads[i]}`, hole });
    });
  }

  circuit.wires.forEach((wire, wireIndex) => {
    const wireLabel = `wire #${wireIndex + 1}`;
    for (const end of [wire.from, wire.to]) {
      if (!isBoardHole(end)) continue;
      const main = mainFrom(end);
      if (main === null) continue;
      for (const lead of flexLeads) {
        if (lead.boardId !== end.boardId) continue;
        if (formatHole(main) === formatHole(lead.hole)) continue;
        if (!isDupontAgainstFlexLead(main, lead.hole)) continue;
        const roomier = `${lead.hole.col}${roomiestRowNear(lead.hole)}`;
        findings.push({
          severity: 'warning',
          code: 'crowded-hole',
          ref: formatHole(main),
          message: `${wireLabel} and ${lead.ref} are in neighbouring rows of column ${main.col}, so the jumper connector touches the lead. Move the wire along the same half column (for example ${roomier})`,
        });
      }
    }
  });

  return findings;
};

const checkHorizontalBodyWireCrossing = (circuit: Circuit): Finding[] => {
  const findings: Finding[] = [];
  const bodiesByBoard = new Map<string, ReturnType<typeof horizontalBodies>>();
  const boardIds = new Set(circuit.flexible.map((f) => f.boardId));
  for (const boardId of boardIds) {
    bodiesByBoard.set(boardId, horizontalBodies(circuit.flexible.filter((f) => f.boardId === boardId)));
  }

  circuit.wires.forEach((wire, wireIndex) => {
    const wireLabel = `wire #${wireIndex + 1}`;
    for (const end of [wire.from, wire.to]) {
      if (!isBoardHole(end)) continue;
      const main = mainFrom(end);
      if (main === null) continue;
      const bodies = bodiesByBoard.get(end.boardId);
      if (bodies === undefined || !bodyBlocksHole(bodies, main)) continue;
      const body = bodies.find((b) => b.row === main.row && main.col > b.colLo && main.col < b.colHi)!;
      findings.push({
        severity: 'error',
        code: 'body-over-hole',
        ref: formatHole(main),
        message: `${wireLabel} at ${formatHole(main)}: the body of ${body.ref} covers ${body.colLo}${body.row}–${body.colHi}${body.row}`,
      });
    }
  });
  return findings;
};

const checkRigid = (placement: RigidPlacement, options: BoardOptions): Finding[] => {
  const findings: Finding[] = [];
  let zs: number[];
  try {
    zs = placement.def.pins.map((pin) => holePosition(pinHole(placement, pin.id), options).z);
  } catch (error) {
    return [
      {
        severity: 'error',
        code: 'off-board',
        ref: placement.ref,
        message: `cannot be placed: ${(error as Error).message}`,
      },
    ];
  }

  const span = Math.max(...zs) - Math.min(...zs);
  if (round(span) !== round(placement.def.rowSpanMm)) {
    findings.push({
      severity: 'error',
      code: 'row-spacing',
      ref: placement.ref,
      message: `pin rows are ${round(span)} mm apart, the package needs ${placement.def.rowSpanMm} mm`,
    });
  }

  if (placement.def.rowSpanMm >= RAVINE_SPAN) {
    const straddles = zs.some((z) => z > 0) && zs.some((z) => z < 0);
    if (!straddles) {
      findings.push({
        severity: 'error',
        code: 'center-gap',
        ref: placement.ref,
        message: 'the package must straddle the center gap, but both pin rows are on the same side',
      });
    }
  }

  return findings;
};

export const checkPlacement = (circuit: Circuit, options: BoardOptions = {}): Finding[] => {
  const findings: Finding[] = [];

  for (const placement of circuit.rigid)
    findings.push(...checkRigid(placement, optionsForBoard(options, placement.boardId)));

  for (const item of circuit.flexible) {
    const board = optionsForBoard(options, item.boardId);
    if (!item.at.every((hole) => holeExists(item.boardId, hole, options))) continue;
    const span = distance(item.at[0], item.at[1], board);
    if (span < item.def.minSpanMm - TOLERANCE) {
      findings.push({
        severity: 'error',
        code: 'lead-span-short',
        ref: item.ref,
        message: `the holes are ${round(span)} mm apart, but the body and lead bends need at least ${item.def.minSpanMm} mm. Mount it upright or use holes further apart`,
      });
    }
    if (span > item.def.maxSpanMm + TOLERANCE) {
      findings.push({
        severity: 'error',
        code: 'lead-span-long',
        ref: item.ref,
        message: `the holes are ${round(span)} mm apart, but the leads only reach ${item.def.maxSpanMm} mm`,
      });
    }
  }

  const boardIds = new Set<string>();
  for (const p of circuit.rigid) boardIds.add(p.boardId);
  for (const f of circuit.flexible) boardIds.add(f.boardId);
  const scopeOccupancy = boardIds.size > 1;

  const occupants = new Map<string, string[]>();
  const claim = (endpoint: Endpoint, by: string) => {
    if (!isBoardHole(endpoint)) return;
    const hole = formatHole(endpoint.hole);
    const key = scopeOccupancy ? `${endpoint.boardId}>${hole}` : hole;
    occupants.set(key, [...(occupants.get(key) ?? []), by]);
  };

  for (const placement of circuit.rigid) {
    for (const pin of placement.def.pins) {
      try {
        claim(boardHole(placement.boardId, pinHole(placement, pin.id)), `${placement.ref}.${pin.id}`);
      } catch {
        /* déjà signalé par checkRigid */
      }
    }
  }
  for (const item of circuit.flexible) {
    item.at.forEach((hole, i) => claim(boardHole(item.boardId, hole), `${item.ref}.${item.def.leads[i]}`));
  }
  circuit.wires.forEach((wire, i) => {
    // Underside solder bridges / tinned bus traces join copper pads beneath the board and do not occupy through-holes.
    if (wire.solder) return;
    claim(wire.from, `wire #${i + 1}`);
    claim(wire.to, `wire #${i + 1}`);
  });

  for (const [key, users] of occupants) {
    if (users.length <= 1) continue;
    const componentLeads = users.filter((u) => !u.startsWith('wire #'));
    const wireLabels = users.filter((u) => u.startsWith('wire #'));
    // Dupont jumpers routinely share a hole with the pin they clamp onto.
    if (componentLeads.length === 1 && wireLabels.length >= 1) continue;
    if (componentLeads.length === 0 && wireLabels.length === 1) continue;
    findings.push({
      severity: 'error',
      code: 'hole-conflict',
      ref: key,
      message: `${users.length} leads in the same hole: ${users.join(', ')}`,
    });
  }

  findings.push(...checkWireFlexCrowding(circuit));
  findings.push(...checkHorizontalBodyWireCrossing(circuit));

  return findings;
};
