import { formatHole, holePosition, type BoardOptions, type Hole, type MainHole } from "../board/layout.js";
import { RAVINE_SPAN } from "../board/spec.js";
import { bodyBlocksHole, horizontalBodies } from "./clearance-geometry.js";
import { isDupontAgainstFlexLead, roomiestRowNear } from "../geometry/dupont-clearance.js";
import { boardHole, mainFrom } from "../layout/board-endpoint.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import { isBoardHole, type Circuit, type Endpoint } from "../layout/types.js";

export type Severity = "error" | "warning";

export type Finding = {
  severity: Severity;
  code: string;
  ref: string;
  message: string;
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
      if (hole.kind !== "main") return;
      flexLeads.push({ boardId: item.boardId, ref: `${item.ref}.${item.def.leads[i]}`, hole });
    });
  }

  circuit.wires.forEach((wire, wireIndex) => {
    const wireLabel = `fil #${wireIndex + 1}`;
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
          severity: "warning",
          code: "encombrement",
          ref: formatHole(main),
          message: `${wireLabel} et ${lead.ref} sur la colonne ${main.col} mais rangées voisines — connecteur Dupont et patte se mordent ; écarter le fil dans la même demi-colonne (ex. ${roomier})`,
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
    bodiesByBoard.set(
      boardId,
      horizontalBodies(circuit.flexible.filter((f) => f.boardId === boardId)),
    );
  }

  circuit.wires.forEach((wire, wireIndex) => {
    const wireLabel = `fil #${wireIndex + 1}`;
    for (const end of [wire.from, wire.to]) {
      if (!isBoardHole(end)) continue;
      const main = mainFrom(end);
      if (main === null) continue;
      const bodies = bodiesByBoard.get(end.boardId);
      if (bodies === undefined || !bodyBlocksHole(bodies, main)) continue;
      const body = bodies.find(
        (b) => b.row === main.row && main.col > b.colLo && main.col < b.colHi,
      )!;
      findings.push({
        severity: "error",
        code: "corps-souple",
        ref: formatHole(main),
        message: `${wireLabel} sur ${formatHole(main)} : le corps de ${body.ref} occupe ${body.colLo}${body.row}–${body.colHi}${body.row}`,
      });
    }
  });
  return findings;
};

const checkRigid = (placement: RigidPlacement): Finding[] => {
  const findings: Finding[] = [];
  let holes: Hole[];
  try {
    holes = placement.def.pins.map((pin) => pinHole(placement, pin.id));
  } catch (error) {
    return [
      {
        severity: "error",
        code: "hors-planche",
        ref: placement.ref,
        message: `pose impossible : ${(error as Error).message}`,
      },
    ];
  }

  const zs = holes.map((hole) => holePosition(hole).z);
  const span = Math.max(...zs) - Math.min(...zs);
  if (round(span) !== round(placement.def.rowSpanMm)) {
    findings.push({
      severity: "error",
      code: "entraxe",
      ref: placement.ref,
      message: `entraxe ${round(span)} mm entre les deux rangées de pattes, le boîtier impose ${placement.def.rowSpanMm} mm`,
    });
  }

  if (placement.def.rowSpanMm >= RAVINE_SPAN) {
    const straddles = zs.some((z) => z > 0) && zs.some((z) => z < 0);
    if (!straddles) {
      findings.push({
        severity: "error",
        code: "ravine",
        ref: placement.ref,
        message: "le boîtier doit enjamber la ravine, ses deux rangées sont du même côté",
      });
    }
  }

  return findings;
};

export const checkPlacement = (circuit: Circuit, options: BoardOptions = {}): Finding[] => {
  const findings: Finding[] = [];

  for (const placement of circuit.rigid) findings.push(...checkRigid(placement));

  for (const item of circuit.flexible) {
    const span = distance(item.at[0], item.at[1], options);
    if (span < item.def.minSpanMm - TOLERANCE) {
      findings.push({
        severity: "error",
        code: "trop-serré",
        ref: item.ref,
        message: `${round(span)} mm entre les deux trous, le corps et ses coudes demandent au moins ${item.def.minSpanMm} mm — à monter debout`,
      });
    }
    if (span > item.def.maxSpanMm + TOLERANCE) {
      findings.push({
        severity: "error",
        code: "trop-écarté",
        ref: item.ref,
        message: `${round(span)} mm entre les deux trous, les pattes n'atteignent que ${item.def.maxSpanMm} mm`,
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
        claim(
          boardHole(placement.boardId, pinHole(placement, pin.id)),
          `${placement.ref}.${pin.id}`,
        );
      } catch {
        /* déjà signalé par checkRigid */
      }
    }
  }
  for (const item of circuit.flexible) {
    item.at.forEach((hole, i) =>
      claim(boardHole(item.boardId, hole), `${item.ref}.${item.def.leads[i]}`),
    );
  }
  circuit.wires.forEach((wire, i) => {
    // Underside solder bridges / tinned bus traces join copper pads beneath the board and do not occupy through-holes.
    if (wire.solder) return;
    claim(wire.from, `fil #${i + 1}`);
    claim(wire.to, `fil #${i + 1}`);
  });

  for (const [key, users] of occupants) {
    if (users.length <= 1) continue;
    const componentLeads = users.filter((u) => !u.startsWith("fil #"));
    const wireLabels = users.filter((u) => u.startsWith("fil #"));
    // Dupont jumpers routinely share a hole with the pin they clamp onto.
    if (componentLeads.length === 1 && wireLabels.length >= 1) continue;
    if (componentLeads.length === 0 && wireLabels.length === 1) continue;
    findings.push({
      severity: "error",
      code: "trou-occupé",
      ref: key,
      message: `${users.length} pattes dans le même trou : ${users.join(", ")}`,
    });
  }

  findings.push(...checkWireFlexCrowding(circuit));
  findings.push(...checkHorizontalBodyWireCrossing(circuit));

  return findings;
};

export const formatFindings = (findings: readonly Finding[]): string =>
  findings.length === 0
    ? "placement conforme"
    : findings
        .map((f) => `${f.severity === "error" ? "✗" : "!"} [${f.code}] ${f.ref} — ${f.message}`)
        .join("\n");
