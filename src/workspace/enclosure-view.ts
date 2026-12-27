// 3D view of a built enclosure: assembly.glb with one node per printed part, board, components and faceplate
// (written by scripts/enclosure/enclosure.py). Loaded on demand: Three.js stays out of the other pages.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

export type EnclosureViewer = {
  /** Node names of the file: `part:<name>`, `board`, `components`, `faceplate`. */
  groups: string[];
  show(name: string, visible: boolean): void;
  /** 0 = assembled, 1 = taken apart. */
  explode(amount: number): void;
  dispose(): void;
};

/** How far each group goes up when the assembly is taken apart, in heights of the assembly. */
const LIFT: Record<string, number> = { board: 1.1, components: 1.1, faceplate: 2.2 };

export async function openEnclosureViewer(stage: HTMLElement, url: string): Promise<EnclosureViewer> {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const { scene: model } = await new GLTFLoader().loadAsync(url).catch((error: unknown) => {
    renderer.dispose();
    throw error;
  });
  const nodes = [...(model.getObjectByName('assembly')?.children ?? [])];
  for (const node of nodes) {
    if (node instanceof THREE.Mesh) node.geometry = toCreasedNormals(node.geometry, 0.6);
  }
  // GLTFLoader cleans node names (`part:tray` → `parttray`) and keeps the original in userData.
  const nameOf = (node: THREE.Object3D): string => String(node.userData.name ?? node.name);
  const byName = new Map(nodes.map((node) => [nameOf(node), node]));

  const scene = new THREE.Scene();
  const key = new THREE.DirectionalLight(0xffffff, 2);
  key.position.set(-0.6, 1.5, 0.9);
  scene.add(model, new THREE.HemisphereLight(0xffffff, 0x9a958c, 2.2), key);

  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const radius = size.length() / 2;
  const camera = new THREE.PerspectiveCamera(32, 1, radius / 50, radius * 40);
  const canvas = renderer.domElement;
  const controls = new OrbitControls(camera, canvas);
  box.getCenter(controls.target);
  controls.minDistance = radius;
  controls.maxDistance = radius * 12;
  controls.enableZoom = false; // until the person clicks in the view: the wheel scrolls the page
  canvas.addEventListener('pointerdown', () => (controls.enableZoom = true));
  canvas.addEventListener('pointerleave', () => (controls.enableZoom = false));
  camera.position.copy(controls.target).add(new THREE.Vector3(0.75, 0.75, 1).setLength(radius * 4.2));

  const draw = (): void => renderer.render(scene, camera);
  const resize = (): void => {
    const { clientWidth: width, clientHeight: height } = stage;
    if (width === 0 || height === 0) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    draw();
  };
  controls.addEventListener('change', draw);
  stage.replaceChildren(canvas);
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  controls.update();
  resize();

  const centre = controls.target.y;
  return {
    groups: [...byName.keys()],
    show(name, visible) {
      const node = byName.get(name);
      if (node) node.visible = visible;
      draw();
    },
    explode(amount) {
      // The nodes are z up and in millimetres; their parent turns and scales them.
      const height = size.y * 1000;
      for (const [name, node] of byName) node.position.z = (LIFT[name] ?? 0) * height * amount;
      const target = centre + size.y * amount * 1.1;
      camera.position.y += target - controls.target.y;
      controls.target.y = target;
      controls.update();
      draw();
    },
    dispose() {
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
