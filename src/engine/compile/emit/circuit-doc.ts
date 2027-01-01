import { allocId, createDoc, type CircuitDoc, type CompileMeta, type PartDoc, type WireDoc } from '../../circuit.js';
import { boardProfile } from '../board/layout.js';
import { boardOptionsFromDoc, defaultBoardIdFromDoc, deskBoardsOf } from '../intent/parse-doc.js';
import { nameExtractedNets, runLvs } from '../lvs/lvs.js';
import { withWireRoles } from '../layout/colorise.js';
import { roleToBredbordColor } from '../layout/net-colors.js';
import { pinHole } from '../layout/parts-types.js';
import { isBoardHole, type Circuit, type Endpoint } from '../layout/types.js';
import { bredbordDefForYamlType } from '../catalog/registry.js';
import { PARTS, pinCount } from '../../parts.js';
import { compileHoleToRef } from './holes.js';
import { specValue } from '../intent/values.js';
import type { NetlistDoc } from '../intent/parse-doc.js';
import { NetlistError } from '../intent/errors.js';

const endpointRef = (endpoint: Endpoint, offTerminals: ReadonlySet<string>): { board: string; hole: string } | null => {
  if (isBoardHole(endpoint)) return compileHoleToRef(endpoint.hole, endpoint.boardId);
  const terminal = endpoint.ref;
  if (!offTerminals.has(terminal)) return null;
  const dot = terminal.indexOf('.');
  if (dot <= 0) return null;
  return { board: terminal.slice(0, dot), hole: terminal.slice(dot + 1) };
};

const requireDeskDef = (
  ref: string,
  yamlType: string,
  yamlPart: string | undefined,
  defId: string,
  placedPins: number,
): void => {
  const source = yamlPart === undefined ? `type "${yamlType}"` : `type "${yamlType}", part "${yamlPart}"`;
  const def = PARTS[defId];
  if (def === undefined) {
    throw new NetlistError(
      `${ref}: YAML part (${source}) maps to desk def "${defId}", which is missing from the bredbord parts catalog (src/engine/parts.ts). Use a supported part/def id or add a mapping for it before compiling.`,
    );
  }
  const expected = pinCount(def);
  if (placedPins !== expected) {
    throw new NetlistError(
      `${ref}: YAML part (${source}) places ${placedPins} pin(s) but desk def "${defId}" expects ${expected}; the desk document would silently drop this part. Fix the YAML part/package pin count.`,
    );
  }
};

export type EmitResult = {
  doc: CircuitDoc;
  layout: Circuit;
  lvs: ReturnType<typeof runLvs>;
};

export const emitCircuitDoc = (circuit: Circuit, doc: NetlistDoc): EmitResult => {
  const boardOpts = boardOptionsFromDoc(doc);
  const lvsPreview = runLvs(circuit, boardOpts);
  const netNames = nameExtractedNets(circuit, lvsPreview.extraction);
  const coloured = withWireRoles(circuit, lvsPreview.extraction, netNames);

  const base = createDoc();
  const deskBoards = deskBoardsOf(doc);
  const boards =
    deskBoards !== undefined && deskBoards.length > 0
      ? deskBoards.map((b) => ({
          id: b.id,
          type: b.type as CircuitDoc['boards'][number]['type'],
          x: b.x,
          z: b.z,
        }))
      : [{ id: defaultBoardIdFromDoc(doc), type: boardProfile(boardOpts).kind, x: 0, z: 0 }];
  const out: CircuitDoc = {
    ...base,
    name: circuit.name,
    boards,
    parts: [],
    wires: [],
  };

  const offTerminals = new Set(circuit.offBoard.flatMap((p) => p.terminals.map((t) => `${p.ref}.${t}`)));

  for (const placement of coloured.rigid) {
    const spec = doc.parts?.[placement.ref];
    const defId = bredbordDefForYamlType(spec?.type ?? 'dip', spec?.part, { color: spec?.color });
    const pins = placement.def.pins.map((pin) => compileHoleToRef(pinHole(placement, pin.id), placement.boardId));
    requireDeskDef(placement.ref, spec?.type ?? 'dip', spec?.part, defId, pins.length);
    const value = specValue(spec);
    const part: PartDoc = {
      id: placement.ref,
      def: defId,
      pins,
      ...(value !== undefined ? { value } : {}),
    };
    out.parts.push(part);
  }

  for (const flex of coloured.flexible) {
    const spec = doc.parts?.[flex.ref];
    const defId = bredbordDefForYamlType(spec?.type ?? 'resistor', spec?.part, { color: spec?.color });
    const pins = flex.at.map((hole) => compileHoleToRef(hole, flex.boardId));
    requireDeskDef(flex.ref, spec?.type ?? 'resistor', spec?.part, defId, pins.length);
    const part: PartDoc = {
      id: flex.ref,
      def: defId,
      pins,
      value: specValue(spec),
    };
    out.parts.push(part);
  }

  for (const off of circuit.offBoard) {
    const offSpec = doc.parts?.[off.ref];
    const defId = bredbordDefForYamlType(offSpec?.type ?? 'jack-3.5mm', offSpec?.part);
    const def = PARTS[defId];
    // Desk jacks always have every terminal of their part (a mono 1/4 in jack is the TRS body
    // with its ring left unwired), so pins follow the desk part's pin order, not just the
    // terminals named in the YAML.
    const terminals = def?.kind === 'jack' ? def.pinNames : off.terminals;
    const pins: PartDoc['pins'] = terminals.map((t) => ({
      board: off.ref,
      hole: t,
    }));
    requireDeskDef(off.ref, offSpec?.type ?? 'jack-3.5mm', offSpec?.part, defId, pins.length);
    out.parts.push({
      id: off.ref,
      def: defId,
      pins,
      x: off.at.x,
      z: off.at.z,
    });
  }

  for (const wire of coloured.wires) {
    const a = endpointRef(wire.from, offTerminals);
    const b = endpointRef(wire.to, offTerminals);
    if (a === null || b === null) continue;
    const w: WireDoc = {
      id: allocId(out, 'w'),
      a,
      b,
      color: roleToBredbordColor(wire.role),
      ...(wire.solder === true ? { solder: true } : {}),
    };
    out.wires.push(w);
  }

  const declaredNets = Object.entries(doc.nets ?? {}).map(([name, pins]) => ({
    name,
    pins: [...pins],
  }));
  const compileMeta: CompileMeta = {
    ...(doc.source === undefined ? {} : { source: doc.source }),
    declaredNets,
    ...(doc.unconnected === undefined ? {} : { unconnected: [...doc.unconnected] }),
    ...(doc.board?.splitRails === true ? { splitRails: true } : {}),
  };
  out.compileMeta = compileMeta;

  return { doc: out, layout: coloured, lvs: lvsPreview };
};
