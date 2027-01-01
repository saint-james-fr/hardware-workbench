// What the bench supply and the oscilloscope look the same in: the light case, its feet and vents, and
// the dark front panel with its printing.

import * as THREE from 'three';
import { canvasFont } from '../fonts';
import { roundedRect } from './geometry';

/** Corner radius of the case, mm. */
export const CASE_R = 4.5;
/** Canvas pixels per millimetre of panel. */
export const PX = 10;

export const caseMaterial = new THREE.MeshStandardMaterial({ color: 0xdedcd6, roughness: 0.55 });
export const footMaterial = new THREE.MeshStandardMaterial({ color: 0x1d1e20, roughness: 0.9 });
export const ventMaterial = new THREE.MeshStandardMaterial({ color: 0xa9a7a1, roughness: 0.8 });

/** The panel on the flat of a case's front, clear of its rounded edges: its size, and how high its middle is. */
export interface FrontPanel {
  w: number;
  h: number;
  y: number;
}

export const frontPanel = (size: { x: number; y: number }): FrontPanel => ({
  w: size.x - 2 * CASE_R - 2,
  h: size.y - 2 * CASE_R - 2,
  y: size.y / 2 + 2,
});

/** A blank panel to print on. `X` and `Y` take mm: across from the centre, and up from the desk. */
export function printedPanel(panel: FrontPanel): {
  g: CanvasRenderingContext2D;
  X: (x: number) => number;
  Y: (y: number) => number;
  font: (weight: number, mm: number) => string;
} {
  const canvas = document.createElement('canvas');
  canvas.width = panel.w * PX;
  canvas.height = panel.h * PX;
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#26282c';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  return {
    g,
    X: (x) => (x + panel.w / 2) * PX,
    Y: (y) => (panel.y + panel.h / 2 - y) * PX,
    font: (weight, mm) => canvasFont('label', weight, mm * PX),
  };
}

/** Puts the raised frame round the display, and makes the printing a texture. */
export function finishPanel(
  g: CanvasRenderingContext2D,
  panel: FrontPanel,
  display: { x: number; y: number; w: number; h: number },
): THREE.CanvasTexture {
  const pad = 1.4;
  g.fillStyle = '#1a1b1e';
  g.beginPath();
  g.roundRect(
    (display.x - display.w / 2 - pad + panel.w / 2) * PX,
    (panel.y + panel.h / 2 - display.y - display.h / 2 - pad) * PX,
    (display.w + 2 * pad) * PX,
    (display.h + 2 * pad) * PX,
    1.6 * PX,
  );
  g.fill();
  const texture = new THREE.CanvasTexture(g.canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The panel's face, standing just off the case's front at z = `front`; the printing spans it. */
export function panelGeometry(panel: FrontPanel, front: number): THREE.BufferGeometry {
  const { w, h, y } = panel;
  const geometry = new THREE.ShapeGeometry(roundedRect(w, h, 3), 8);
  // A shape's UVs are its own millimetres: bring them to 0..1.
  const pos = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / w + 0.5, pos.getY(i) / h + 0.5);
  return geometry.translate(0, y, front + 0.05);
}
