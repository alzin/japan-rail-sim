import * as THREE from 'three';
import { SLOT, type TrainMaterials } from './materials';
import { DIM, addBodySegments, addCabFace, addSaloonInterior, bodyUVs, cabBay, endBay, leafParts, newBins, windowBay, type LeafBins } from './body';
import { PANTO_X, addBogieFrame, addRoof, addUnderframe, axleGeometry, pantographGeometry } from './underframe';
import { addCabInterior } from './cab';
import { box, mergeAll, mergeSlots, quad } from './geom';

export type CabKind = 'none' | 'face' | 'shell' | 'driver';
export interface DoorLeafMesh { mesh: THREE.Mesh; side: 1 | -1; dir: 1 | -1 }
export interface BogieBuild { group: THREE.Group; offset: number; axles: THREE.Mesh[] }
export interface CarBuild {
  hull: THREE.Group; farHull?: THREE.Group; bogies: BogieBuild[]; doors: DoorLeafMesh[]; axles: THREE.Mesh[];
  pantograph?: THREE.Mesh; lever?: THREE.Object3D; windscreen?: THREE.Mesh; instruments: THREE.Mesh[];
  head: THREE.Mesh[]; tail: THREE.Mesh[]; anchor: THREE.Vector3;
  /** Release this instance's shared geometry reference. Safe while other trains still use it. */
  release(): void;
}
export interface CarOptions { cab: CabKind; detail: 'full' | 'low'; pantograph: boolean; gangway: boolean; headMat: THREE.Material; tailMat: THREE.Material }
type CarTemplate = Omit<CarBuild, 'release'>;
interface CachedCar { template: CarTemplate; users: number }
const cache = new WeakMap<TrainMaterials, Map<string, CachedCar>>();

/** A few stock variants are constructed once; every train gets only its own transforms. */
export function buildCar(mats: TrainMaterials, o: CarOptions): CarBuild {
  let variants = cache.get(mats); if (!variants) { variants = new Map(); cache.set(mats, variants); }
  const key = `${o.cab}/${o.detail}/${o.pantograph}/${o.gangway}`;
  let entry = variants.get(key);
  if (!entry) { entry = { template: buildTemplate(mats, o), users: 0 }; variants.set(key, entry); }
  entry.users++;
  const source = entry.template, clones = new Map<THREE.Object3D, THREE.Object3D>();
  const cloneTree = <T extends THREE.Object3D>(node: T): T => {
    const copy = node.clone(true) as T;
    const pair = (a: THREE.Object3D, b: THREE.Object3D) => { clones.set(a, b); a.children.forEach((c, i) => pair(c, b.children[i])); };
    pair(node, copy); return copy;
  };
  const hull = cloneTree(source.hull), farHull = source.farHull ? cloneTree(source.farHull) : undefined;
  const bogies = source.bogies.map(b => ({ group: cloneTree(b.group), offset: b.offset, axles: b.axles.map(a => clones.get(a) as THREE.Mesh) }));
  const get = <T extends THREE.Object3D>(node: T | undefined): T | undefined => node ? clones.get(node) as T : undefined;
  const head = source.head.map(m => get(m)!); head.forEach(m => m.material = o.headMat);
  const tail = source.tail.map(m => get(m)!); tail.forEach(m => m.material = o.tailMat);
  let released = false;
  return {
    hull, farHull, bogies, doors: source.doors.map(d => ({ ...d, mesh: get(d.mesh)! })), axles: source.axles.map(m => get(m)!),
    head, tail, anchor: source.anchor.clone(), pantograph: get(source.pantograph), lever: get(source.lever), windscreen: get(source.windscreen), instruments: source.instruments.map(m => get(m)!),
    release() {
      if (released) return; released = true;
      if (--entry!.users > 0) return;
      variants!.delete(key);
      const geometries = new Set<THREE.BufferGeometry>();
      const collect = (node: THREE.Object3D) => node.traverse(c => { if ((c as THREE.Mesh).isMesh) geometries.add((c as THREE.Mesh).geometry); });
      collect(source.hull); if (source.farHull) collect(source.farHull); source.bogies.forEach(b => collect(b.group));
      geometries.forEach(g => g.dispose());
    },
  };
}

function buildTemplate(mats: TrainMaterials, o: CarOptions): CarTemplate {
  const b = newBins(), hull = new THREE.Group();
  const cabFront = o.cab !== 'none', hollow = o.cab === 'shell' || o.cab === 'driver';
  addBodySegments(b, hollow, cabFront);
  for (const side of [1, -1] as const) {
    endBay(b, -DIM.halfBody, -DIM.cabRear, side, 'x1'); windowBay(b, -6.58, -3.06, side); windowBay(b, -1.76, 1.76, side); windowBay(b, 3.06, 6.58, side);
    if (cabFront) cabBay(b, side); else endBay(b, DIM.cabRear, DIM.halfBody, side, 'x0');
  }
  addSaloonInterior(b, cabFront); addUnderframe(b, o.gangway); addRoof(b);
  const doors: DoorLeafMesh[] = [];
  // Nearby AI uses the same moving leaves as the player's train.
  for (const side of [1, -1] as const) for (const dir of [-1, 1] as const) {
    const lb: LeafBins = { green: [], glass: [], rubber: [] };
    for (const xc of DIM.doorCentres) leafParts(lb, dir < 0 ? xc - DIM.leafWidth : xc, side, dir < 0 ? 'x1' : 'x0');
    const m = mergeSlots([lb.green, lb.glass, lb.rubber], [mats.green, mats.tintedGlass, mats.rubber])!;
    const mesh = new THREE.Mesh(m.geometry, m.materials); hull.add(mesh); doors.push({ mesh, side, dir });
  }
  let windscreen: THREE.Mesh | undefined, lever: THREE.Object3D | undefined;
  let head: THREE.Mesh[] = [], tail: THREE.Mesh[] = [], instruments: THREE.Mesh[] = [];
  let anchor = new THREE.Vector3(DIM.front - 1.0, 2.15, -0.55);
  if (cabFront) {
    const f = addCabFace(b, hollow);
    if (f.windscreen) { windscreen = new THREE.Mesh(f.windscreen, mats.clearGlass); hull.add(windscreen); }
    // Lamps stay independent even in low detail, so arriving trains show their lights.
    head = [new THREE.Mesh(mergeAll(f.head)!, mats.lensOff)]; tail = [new THREE.Mesh(mergeAll(f.tail)!, mats.lensOff)]; hull.add(...head, ...tail);
    if (hollow) {
      const c = addCabInterior(b, o.cab === 'driver'); anchor = c.anchor;
      if (c.lever) { lever = new THREE.Object3D(); lever.position.copy(c.leverPivot); lever.add(new THREE.Mesh(c.lever, mats.darkMetal)); hull.add(lever); }
      instruments = (c.instruments ?? []).map(g => new THREE.Mesh(g, mats.slots[SLOT.screen])); if (instruments.length) hull.add(...instruments);
    }
  }
  const axles: THREE.Mesh[] = [], bogies: BogieBuild[] = [];
  for (const offset of [-DIM.bogieCentre, DIM.bogieCentre]) {
    const bb = newBins(); addBogieFrame(bb); const frame = mergeSlots(bb.slots, mats.slots)!;
    const group = new THREE.Group(); group.add(new THREE.Mesh(frame.geometry, frame.materials));
    const wheels: THREE.Mesh[] = [];
    for (const x of [-DIM.wheelbase / 2, DIM.wheelbase / 2]) {
      const mesh = new THREE.Mesh(axleGeometry(), mats.darkMetal); mesh.position.set(x, DIM.wheelR, 0); group.add(mesh); wheels.push(mesh); axles.push(mesh);
    }
    bogies.push({ group, offset, axles: wheels });
  }
  let pantograph: THREE.Mesh | undefined;
  if (o.pantograph) { pantograph = new THREE.Mesh(pantographGeometry(), mats.dark); pantograph.position.x = PANTO_X; hull.add(pantograph); }
  b.slots[SLOT.stainless].forEach(bodyUVs);
  const st = mergeSlots(b.slots, mats.slots); if (st) hull.add(new THREE.Mesh(st.geometry, st.materials));
  const gl = mergeAll(b.glass); if (gl) hull.add(new THREE.Mesh(gl, mats.tintedGlass));
  const shadows = (node: THREE.Object3D) => node.traverse(c => {
    if (!(c as THREE.Mesh).isMesh) return;
    const mesh = c as THREE.Mesh, material = mesh.material;
    mesh.castShadow = Array.isArray(material) || !material.transparent;
    mesh.receiveShadow = true;
  });
  shadows(hull); bogies.forEach(bogie => shadows(bogie.group));
  const farHull = o.detail === 'low' ? distantCar(mats, cabFront) : undefined;
  if (farHull) {
    const farHead = head.map(m => m.clone()), farTail = tail.map(m => m.clone());
    if (farHead.length + farTail.length) farHull.add(...farHead, ...farTail);
    head.push(...farHead); tail.push(...farTail);
  }
  return { hull, farHull, bogies, doors, axles, pantograph, lever, windscreen, instruments, head, tail, anchor };
}

/** Four material groups per distant car, no transparent sorting, no bogie objects. */
function distantCar(mats: TrainMaterials, cab: boolean): THREE.Group {
  const group = new THREE.Group(), bins: THREE.BufferGeometry[][] = [[], [], [], []];
  bins[0].push(box(19.5, 2.52, 2.84, 0, 2.18, 0));
  bins[2].push(box(4.0, 0.35, 1.9, 0, 3.78, 0));
  for (const x of [-DIM.bogieCentre, DIM.bogieCentre]) bins[2].push(box(2.95, 0.78, 1.3, x, 0.39, 0));
  for (const side of [-1, 1]) {
    bins[1].push(quad(19.5, 0.09, 0, 3.10, side * 1.423, side > 0 ? 'pz' : 'nz'));
    for (const x of DIM.doorCentres) bins[1].push(quad(1.30, 1.86, x, 2.06, side * 1.423, side > 0 ? 'pz' : 'nz'));
    for (const x of [-4.82, 0, 4.82]) bins[3].push(quad(2.25, 0.81, x, 2.42, side * 1.425, side > 0 ? 'pz' : 'nz'));
  }
  if (cab) { bins[3].push(quad(2.68, 2.10, DIM.front + 0.005, 2.40, 0, 'px')); bins[1].push(quad(2.50, 0.3, DIM.front + 0.01, 1.68, 0, 'px')); }
  const merged = mergeSlots(bins, [mats.stainless, mats.green, mats.dark, mats.slots[SLOT.gloss]])!;
  const mesh = new THREE.Mesh(merged.geometry, merged.materials); mesh.receiveShadow = true; group.add(mesh); return group;
}
