// Real Three.js debug overlay for the workspace bridge: glowing boxes around focused parts and
// red/black probe markers placed at the exact world coordinates of resolved holes/terminals.
// Everything here is scene geometry in `view.overlay` — no HTML spot circles.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../engine/breadboard';
import type { DeskFocus } from '../shared/desk-bridge';
import { findPartByRef, resolveProbePoint, type ResolvedProbe } from '../embed/resolve';
import { partRef } from '../ui/refs';
import type { SceneSync } from '../app/scene-sync';
import type { Store } from '../app/store';
import type { View } from './view';

/** Room between a part's body outline and its debug highlight box. */
const PART_PAD = 0.45;
/** Debug part highlight colour, distinct from the warm-grey selection box. */
const HIGHLIGHT = 0x2563eb;
const PROBE_RED = 0xe2362a;
const PROBE_BLACK = 0x1f1d1a;

export type DebugOverlayProbe = {
  role: 'red' | 'black';
  point: THREE.Vector3;
  label: string;
};

export type DebugOverlayResult = {
  ok: boolean;
  focus: DeskFocus;
  partRefs: string[];
  probePoints: DebugOverlayProbe[];
  box: THREE.Box3 | null;
  error?: string;
};

const EMPTY_RESULT = (focus: DeskFocus): DebugOverlayResult => ({
  ok: true,
  focus,
  partRefs: [],
  probePoints: [],
  box: null,
});

function disposeObject(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const material = mesh.material;
    if (Array.isArray(material)) for (const m of material) materials.add(m);
    else if (material) materials.add(material);
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

/** An outlined, slightly translucent box shell drawn over everything so it reads through the part. */
function makePartHighlight(box: THREE.Box3): THREE.Group {
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const geometry = new THREE.BoxGeometry(size.x, size.y, size.z).translate(center.x, center.y, center.z);
  const fillMaterial = new THREE.MeshBasicMaterial({
    color: HIGHLIGHT,
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    depthTest: true,
  });
  const fill = new THREE.Mesh(geometry, fillMaterial);
  fill.renderOrder = 11;

  const edgeMaterial = new THREE.LineBasicMaterial({
    color: HIGHLIGHT,
    transparent: true,
    opacity: 0.95,
    depthTest: false,
  });
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), edgeMaterial);
  edges.renderOrder = 12;

  const outerGeometry = new THREE.BoxGeometry(size.x + 0.3, size.y + 0.3, size.z + 0.3).translate(
    center.x,
    center.y,
    center.z,
  );
  const outerMaterial = new THREE.LineBasicMaterial({
    color: HIGHLIGHT,
    transparent: true,
    opacity: 0.35,
    depthTest: false,
  });
  const outer = new THREE.LineSegments(new THREE.EdgesGeometry(outerGeometry), outerMaterial);
  outerGeometry.dispose();
  outer.renderOrder = 12;

  const group = new THREE.Group();
  group.add(fill, edges, outer);
  return group;
}

/** A flat ring/disc on the hole plus a vertical probe pin, coloured red or black. */
function makeProbeMarker(world: THREE.Vector3, color: number): THREE.Group {
  const group = new THREE.Group();
  group.position.set(world.x, world.y, world.z);

  const ringMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.96,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.65, 32).rotateX(-Math.PI / 2), ringMaterial);
  ring.position.y = 0.09;
  ring.renderOrder = 20;

  const haloMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.35,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(new THREE.RingGeometry(1.8, 2.05, 32).rotateX(-Math.PI / 2), haloMaterial);
  halo.position.y = 0.085;
  halo.renderOrder = 19;

  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.55, 24).rotateX(-Math.PI / 2), ringMaterial);
  disc.position.y = 0.095;
  disc.renderOrder = 21;

  const pinMaterial = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.28,
    roughness: 0.4,
    metalness: 0.1,
  });
  const stem = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.15, 5.4, 12).translate(0, 2.7, 0),
    pinMaterial,
  );
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.6, 16).translate(0, 6.2, 0), pinMaterial);
  stem.renderOrder = 17;
  head.renderOrder = 17;

  group.add(halo, ring, disc, stem, head);
  return group;
}

export class DebugOverlay {
  readonly group = new THREE.Group();
  private current: DeskFocus = { kind: 'clear' };
  private key = '';
  private result: DebugOverlayResult = EMPTY_RESULT({ kind: 'clear' });

  constructor(
    private readonly view: View,
    private readonly store: Store,
    private readonly sync: SceneSync,
  ) {
    this.group.name = 'hwb-debug-overlay';
    view.overlay.add(this.group);
  }

  /** Last applied focus state (may be a focus whose target disappeared; `refresh` reports that). */
  get focus(): DeskFocus {
    return this.current;
  }

  /** Current target box in world coordinates, or an empty box when nothing is focused. */
  currentBox(): THREE.Box3 {
    return this.result.ok && this.result.box ? this.result.box.clone() : new THREE.Box3();
  }

  probePoints(): readonly DebugOverlayProbe[] {
    return this.result.probePoints;
  }

  /** Applies a focus, rebuilding only when the focus or desk layout changed. Never throws. */
  apply(focus: DeskFocus): DebugOverlayResult {
    if (focus.kind === 'clear') {
      this.clear();
      return this.result;
    }
    const key = `${JSON.stringify(focus)}@${this.sync.layoutVersion}`;
    if (key === this.key && this.current.kind === focus.kind) return this.result;
    this.current = focus;
    this.key = key;
    this.disposeVisuals();

    const doc = this.store.doc;
    const partRefs: string[] = [];
    const probePoints: DebugOverlayProbe[] = [];
    const frameBox = new THREE.Box3();
    const highlighted = new Set<string>();

    const addPartHighlight = (ref: string): boolean => {
      const part = findPartByRef(doc, ref);
      if (!part) return false;
      const outline = this.sync.partOutline(part.id) ?? this.sync.partBounds(part.id);
      if (!outline) return false;
      const box = outline.clone();
      box.expandByScalar(PART_PAD);
      box.min.y = Math.max(box.min.y, H + 0.05);
      const label = partRef(doc, part.id) || part.id;
      const dedupe = label.toLowerCase();
      if (!highlighted.has(dedupe)) {
        highlighted.add(dedupe);
        partRefs.push(label);
        this.group.add(makePartHighlight(box));
        frameBox.union(box);
      }
      return true;
    };

    const fail = (message: string): DebugOverlayResult => {
      this.disposeVisuals();
      this.result = {
        ok: false,
        focus,
        partRefs: [],
        probePoints: [],
        box: null,
        error: message,
      };
      this.view.invalidate();
      return this.result;
    };

    try {
      if (focus.kind === 'part') {
        if (!addPartHighlight(focus.ref)) {
          const part = findPartByRef(doc, focus.ref);
          return fail(part ? `Part ${focus.ref} is not on the desk` : `Unknown part ref "${focus.ref}"`);
        }
      } else {
        const red = resolveProbePoint(doc, focus.red);
        if (!red.ok) return fail(`Red probe: ${red.error}`);
        const probes: { role: 'red' | 'black'; target: ResolvedProbe }[] = [{ role: 'red', target: red.target }];
        if (focus.black) {
          const black = resolveProbePoint(doc, focus.black);
          if (!black.ok) return fail(`Black probe: ${black.error}`);
          probes.push({ role: 'black', target: black.target });
        }
        for (const { role, target } of probes) {
          const world = this.sync.holeWorld(target.hole);
          if (!world) return fail(`${role === 'red' ? 'Red' : 'Black'} probe: no world position for ${target.label}`);
          const color = role === 'red' ? PROBE_RED : PROBE_BLACK;
          this.group.add(makeProbeMarker(world, color));
          probePoints.push({ role, point: world.clone(), label: target.label });
          frameBox.expandByPoint(world);
          frameBox.expandByPoint(world.clone().setY(world.y + 7));
        }
        // Highlight parts referenced explicitly by probe points (not net/board-hole targets).
        const explicitRefs: string[] = [];
        if ('ref' in focus.red && typeof focus.red.ref === 'string' && red.target.source === 'part')
          explicitRefs.push(focus.red.ref);
        if (
          focus.black &&
          'ref' in focus.black &&
          typeof focus.black.ref === 'string' &&
          probes[1]?.target.source === 'part'
        )
          explicitRefs.push(focus.black.ref);
        for (const ref of explicitRefs) addPartHighlight(ref);
        if (!frameBox.isEmpty()) frameBox.expandByScalar(2.5);
      }
    } catch (error: unknown) {
      return fail(`Could not apply focus: ${error instanceof Error ? error.message : String(error)}`);
    }

    const box = frameBox.isEmpty() ? null : frameBox.clone();
    this.result = { ok: true, focus, partRefs, probePoints, box };
    this.view.invalidate();
    return this.result;
  }

  /** Re-applies the current focus after a store/layout change; returns the updated result. */
  refresh(): DebugOverlayResult {
    return this.apply(this.current);
  }

  /** Removes all debug geometry and resets focus to clear. */
  clear(): void {
    this.disposeVisuals();
    this.current = { kind: 'clear' };
    this.key = 'clear';
    this.result = EMPTY_RESULT({ kind: 'clear' });
    this.view.invalidate();
  }

  dispose(): void {
    this.clear();
    this.group.removeFromParent();
  }

  private disposeVisuals(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      disposeObject(child);
    }
  }
}
