import * as THREE from 'three';
import { SLOT, type TrainMaterials } from './materials';
import { DIM, addBodySegments, addCabFace, addSaloonInterior, bodyUVs, cabBay, endBay, leafParts, newBins, windowBay, type LeafBins } from './body';
import { AXLE_X, PANTO_X, addRoof, addUnderframe, axleGeometry, pantographGeometry } from './underframe';
import { addCabInterior } from './cab';
import { mergeAll, mergeSlots } from './geom';

/** 'none': intermediate car. 'face': cab exterior only (low detail). 'shell': hollow cab with desk (trailing cab). 'driver': full interior. */
export type CabKind = 'none' | 'face' | 'shell' | 'driver';
export interface DoorLeafMesh { mesh: THREE.Mesh; side: 1 | -1; dir: 1 | -1 }
export interface CarBuild {
  hull: THREE.Group; doors: DoorLeafMesh[]; axles: THREE.Mesh[]; pantograph?: THREE.Mesh; lever?: THREE.Object3D;
  windscreen?: THREE.Mesh; head: THREE.Mesh[]; tail: THREE.Mesh[]; anchor: THREE.Vector3;
}
export interface CarOptions { cab: CabKind; detail: 'full' | 'low'; pantograph: boolean; gangway: boolean; headMat: THREE.Material; tailMat: THREE.Material }

/**
 * Build one E235 car in its local frame (+x forward, cab at +x for cab cars). All static parts are merged into one
 * multi-material mesh plus one tinted-glass mesh; doors, axles, pantograph, lever, windscreen and lamps stay separate
 * in 'full' detail (about 20 meshes for a cab car), everything but the glass is merged in 'low' detail (2 meshes).
 */
export function buildCar(mats: TrainMaterials, o: CarOptions): CarBuild {
  const b = newBins(); const hull = new THREE.Group(); const full = o.detail === 'full';
  const cabFront = o.cab !== 'none', hollow = o.cab === 'shell' || o.cab === 'driver';

  addBodySegments(b, hollow);
  for (const side of [1, -1] as const) {
    endBay(b, -DIM.halfBody, -DIM.cabRear, side, 'x1'); windowBay(b, -6.58, -3.06, side); windowBay(b, -1.76, 1.76, side); windowBay(b, 3.06, 6.58, side);
    if (cabFront) cabBay(b, side); else endBay(b, DIM.cabRear, DIM.halfBody, side, 'x0');
  }
  addSaloonInterior(b, cabFront); addUnderframe(b, o.gangway); addRoof(b);

  // sliding doors: per side, one mesh for the leaves sliding toward -x and one for those sliding toward +x
  const doors: DoorLeafMesh[] = [];
  for (const side of [1, -1] as const) for (const dir of [-1, 1] as const) {
    const lb: LeafBins = { green: [], glass: [], rubber: [] };
    for (const xc of DIM.doorCentres) leafParts(lb, dir < 0 ? xc - DIM.leafWidth : xc, side, dir < 0 ? 'x1' : 'x0');
    if (full) {
      const m = mergeSlots([lb.green, lb.glass, lb.rubber], [mats.green, mats.tintedGlass, mats.rubber])!;
      const mesh = new THREE.Mesh(m.geometry, m.materials); hull.add(mesh); doors.push({ mesh, side, dir });
    } else { b.slots[SLOT.green].push(...lb.green); b.glass.push(...lb.glass); b.slots[SLOT.rubber].push(...lb.rubber); }
  }

  // cab face, lamps, windscreen and interior
  let windscreen: THREE.Mesh | undefined, lever: THREE.Object3D | undefined; let head: THREE.Mesh[] = [], tail: THREE.Mesh[] = [];
  let anchor = new THREE.Vector3(DIM.front - 1.4, 2.10, -0.55);
  if (cabFront) {
    const f = addCabFace(b, hollow);
    if (f.windscreen) { windscreen = new THREE.Mesh(f.windscreen, mats.clearGlass); hull.add(windscreen); }
    if (full) { head = f.head.map(g => new THREE.Mesh(g, o.headMat)); tail = f.tail.map(g => new THREE.Mesh(g, o.tailMat)); hull.add(...head, ...tail); }
    else b.slots[SLOT.lensOff].push(...f.head, ...f.tail);
    if (hollow) {
      const c = addCabInterior(b, o.cab === 'driver'); anchor = c.anchor;
      if (c.lever) { lever = new THREE.Object3D(); lever.position.copy(c.leverPivot); lever.add(new THREE.Mesh(c.lever, mats.darkMetal)); hull.add(lever); }
    }
  }

  // wheels: 4 axles, separate meshes so they can spin
  const axles: THREE.Mesh[] = [];
  for (const ax of AXLE_X) {
    if (full) { const m = new THREE.Mesh(axleGeometry(), mats.darkMetal); m.position.set(ax, DIM.wheelR, 0); hull.add(m); axles.push(m); }
    else b.slots[SLOT.darkMetal].push(axleGeometry().translate(ax, DIM.wheelR, 0));
  }
  let pantograph: THREE.Mesh | undefined;
  if (o.pantograph) {
    const g = pantographGeometry();
    if (full) { pantograph = new THREE.Mesh(g, mats.dark); pantograph.position.x = PANTO_X; hull.add(pantograph); }
    else b.slots[SLOT.dark].push(g.translate(PANTO_X, 0, 0));
  }

  // merge everything static
  b.slots[SLOT.stainless].forEach(bodyUVs);
  const st = mergeSlots(b.slots, mats.slots); if (st) hull.add(new THREE.Mesh(st.geometry, st.materials));
  const gl = mergeAll(b.glass); if (gl) hull.add(new THREE.Mesh(gl, mats.tintedGlass));
  return { hull, doors, axles, pantograph, lever, windscreen, head, tail, anchor };
}
