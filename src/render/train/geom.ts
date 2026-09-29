import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Geometry helpers for the procedural E235 model.
 * Car-local frame used by every builder: +x = direction of travel (car length), +y = up (rail top = 0),
 * +z = right-hand side of the train (this matches TrainMesh.update(): zAxis = cross(dir, up)).
 */
export type XY = [number, number];

export const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function nonIndexed(g: THREE.BufferGeometry): THREE.BufferGeometry {
  if (!g.index) return g;
  const n = g.toNonIndexed(); g.dispose(); return n;
}

/** Merge geometries with the same attribute layout (position/normal/uv). Returns null for an empty list. */
export function mergeAll(parts: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (parts.length === 0) return null;
  const list = parts.map(nonIndexed);
  for (const g of list) if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
  const merged = mergeGeometries(list, false);
  list.forEach(g => g.dispose());
  return merged;
}

/** Merge several material slots into one geometry with groups; returns the geometry and the materials actually used. */
export function mergeSlots(lists: THREE.BufferGeometry[][], mats: THREE.Material[]): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } | null {
  const geoms: THREE.BufferGeometry[] = []; const materials: THREE.Material[] = [];
  lists.forEach((l, i) => { const g = mergeAll(l); if (g) { geoms.push(g); materials.push(mats[i]); } });
  if (geoms.length === 0) return null;
  const geometry = mergeGeometries(geoms, true)!; geoms.forEach(g => g.dispose());
  return { geometry, materials };
}

/** Axis-aligned box of size w (x) × h (y) × d (z) centred at (x, y, z). */
export function box(w: number, h: number, d: number, x = 0, y = 0, z = 0): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}
/** Axis-aligned box from min/max corners. */
export function boxMinMax(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): THREE.BufferGeometry {
  return box(x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

/** Cylinder of radius r between two points. */
export function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, seg = 8): THREE.BufferGeometry {
  const d = new THREE.Vector3().subVectors(b, a); const len = d.length();
  const g = new THREE.CylinderGeometry(r, r, len, seg);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
/** Cylinder with its axis along z (wheels, axles). */
export function cylZ(r: number, len: number, x: number, y: number, z: number, seg = 24): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, len, seg).rotateX(Math.PI / 2).translate(x, y, z);
}
/** Cylinder with its axis along x (air reservoirs). */
export function cylX(r: number, len: number, x: number, y: number, z: number, seg = 16): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, len, seg).rotateZ(Math.PI / 2).translate(x, y, z);
}
/** Flat disc facing +x (lamps). */
export function discX(r: number, x: number, y: number, z: number, seg = 18): THREE.BufferGeometry {
  return new THREE.CircleGeometry(r, seg).rotateY(Math.PI / 2).translate(x, y, z);
}

export type Facing = 'px' | 'nx' | 'py' | 'ny' | 'pz' | 'nz';
/**
 * Flat quad w × h centred at (cx, cy, cz) whose normal points along `n`.
 * 'px'/'nx': w runs along z, h along y. 'py'/'ny': w along x, h along z. 'pz'/'nz': w along x, h along y.
 * For 'px' the texture u axis runs toward -z, i.e. left-to-right for a viewer standing in front of the train.
 */
export function quad(w: number, h: number, cx: number, cy: number, cz: number, n: Facing): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h);
  switch (n) {
    case 'px': g.rotateY(Math.PI / 2); break;
    case 'nx': g.rotateY(-Math.PI / 2); break;
    case 'py': g.rotateX(-Math.PI / 2); break;
    case 'ny': g.rotateX(Math.PI / 2); break;
    case 'nz': g.rotateY(Math.PI); break;
  }
  return g.translate(cx, cy, cz);
}

export function shapeOf(pts: XY[], holes: THREE.Path[] = []): THREE.Shape {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  s.holes.push(...holes);
  return s;
}

/** Rectangle x0..x1 × y0..y1 with rounded top corners (rTop) and bottom corners (rBottom). */
export function roundedRect(x0: number, y0: number, x1: number, y1: number, rTop: number, rBottom: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(x0 + rBottom, y0); s.lineTo(x1 - rBottom, y0); s.quadraticCurveTo(x1, y0, x1, y0 + rBottom);
  s.lineTo(x1, y1 - rTop); s.quadraticCurveTo(x1, y1, x1 - rTop, y1);
  s.lineTo(x0 + rTop, y1); s.quadraticCurveTo(x0, y1, x0, y1 - rTop);
  s.lineTo(x0, y0 + rBottom); s.quadraticCurveTo(x0, y0, x0 + rBottom, y0);
  return s;
}

/** Rectangular ring (window rubber frame) of outer size w × h and band width t, centred on the origin. */
export function ringShape(w: number, h: number, t: number): THREE.Shape {
  const s = shapeOf([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]);
  s.holes.push(new THREE.Path([new THREE.Vector2(-w / 2 + t, -h / 2 + t), new THREE.Vector2(w / 2 - t, -h / 2 + t), new THREE.Vector2(w / 2 - t, h / 2 - t), new THREE.Vector2(-w / 2 + t, h / 2 - t)]));
  return s;
}

/**
 * Extrude a cross-section drawn in the (lateral, height) plane along the car axis from x0 to x1.
 * Shape X maps to car z (right-hand side positive), shape Y to car y. End caps are closed.
 */
export function extrudeX(shape: THREE.Shape, x0: number, x1: number, curveSegments = 6): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false, curveSegments, steps: 1 });
  g.rotateY(-Math.PI / 2); // extrusion ran along local +z; now (x, y, z) -> (-z, y, x): depth along -x, shape X on +z
  return g.translate(x1, 0, 0); // x ∈ [x0, x1]
}

/** Flat shape drawn in the (lateral, height) plane, placed at x and facing +x (1) or -x (-1). Shape X always maps to car +z. */
export function shapeAtX(shape: THREE.Shape, x: number, facing: 1 | -1, curveSegments = 8): THREE.BufferGeometry {
  let s = shape;
  if (facing > 0) { // rotating a +z-facing shape to +x mirrors its X axis, so mirror the outline first
    const pts = shape.extractPoints(curveSegments);
    s = new THREE.Shape(pts.shape.map(p => new THREE.Vector2(-p.x, p.y)));
    s.holes.push(...pts.holes.map(h => new THREE.Path(h.map(p => new THREE.Vector2(-p.x, p.y)))));
  }
  const g = new THREE.ShapeGeometry(s, curveSegments);
  g.rotateY(facing > 0 ? Math.PI / 2 : -Math.PI / 2);
  return g.translate(x, 0, 0);
}

/** Flat shape drawn in the (length, height) plane, placed at z and facing +z (1) or -z (-1); centred shapes only (mirrored for -z). */
export function shapeAtZ(shape: THREE.Shape, x: number, y: number, z: number, facing: 1 | -1, curveSegments = 4): THREE.BufferGeometry {
  const g = new THREE.ShapeGeometry(shape, curveSegments);
  if (facing < 0) g.rotateY(Math.PI);
  return g.translate(x, y, z);
}
