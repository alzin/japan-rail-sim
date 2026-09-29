import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TrainMesh, TRAIN_RAIL_HEAD_HEIGHT } from '../src/render/trainMesh';
import { E235 } from '../src/core/rollingStock';
import type { Track, TrackSample } from '../src/core/track';
import { DIM } from '../src/render/train/body';

// Material canvases are stubbed; this suite checks transforms and resource ownership,
// while the browser playtest checks the rendered appearance and readable instruments.
const drawnText: string[] = [];
Object.defineProperty(globalThis, 'document', { value: { createElement() {
  const context = new Proxy({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), fillText: (text: string) => drawnText.push(text) }, { get(target, key) { return (target as any)[key] ?? (() => {}); } });
  return { width: 0, height: 0, getContext: () => context };
} } });

function makeTrack(radius: number, incline: number): Track {
  return { sample(s: number, out?: TrackSample) {
    const p = out ?? { pos: new THREE.Vector3(), tan: new THREE.Vector3(), left: new THREE.Vector3(), curvature: 0, grade: 0, structure: 'ground', maxSpeed: 90 };
    const a = s / radius;
    p.pos.set(radius * Math.sin(a), incline * s + 0.4 * Math.sin(s / 50), radius * (1 - Math.cos(a)));
    p.tan.set(Math.cos(a), 0, Math.sin(a)); p.left.set(p.tan.z, 0, -p.tan.x);
    p.curvature = 1 / radius; p.grade = incline + 0.008 * Math.cos(s / 50); return p;
  } } as Track;
}

const stock = { ...E235, cars: 3 }, track = makeTrack(125, 0.026);
const player = new TrainMesh(stock, track, true);
let maxError = 0, articulated = false;
for (const s of [0, 81, 413, 697]) {
  player.update(track, s, 7); player.setWheelRotation(s); player.group.updateMatrixWorld(true);
  const data = (player as any).carData;
  for (let c = 0; c < stock.cars; c++) for (const bogie of data[c].bogies) {
    if (Math.abs(bogie.group.quaternion.y) > 0.001) articulated = true;
    for (const axle of bogie.axles) {
      const at = s - stock.carLength * (c + 0.5) + bogie.offset + axle.offset, sample = track.sample(at);
      const normal = new THREE.Vector3(-sample.tan.x * sample.grade, 1, -sample.tan.z * sample.grade).normalize();
      const expected = sample.pos.clone().addScaledVector(normal, DIM.wheelR); expected.y += TRAIN_RAIL_HEAD_HEIGHT;
      const actual = axle.mesh.getWorldPosition(new THREE.Vector3());
      maxError = Math.max(maxError, actual.distanceTo(expected));
      assert.ok(actual.distanceTo(expected) < 1e-7, 'wheel centre must remain one tread radius above its own rail sample, independently of body roll');
    }
  }
}
assert.ok(articulated, 'bogies must yaw independently on a curve');
// Trace the driver's actual view through the assembled cab, rather than checking
// monitor height alone: the tilted fascia previously obscured the lower text rows.
const cabBuild = (player as any).carData[0].built;
const eye = player.cabAnchor.getWorldPosition(new THREE.Vector3()), sightline = new THREE.Raycaster();
let clearInstrumentSightlines = 0;
for (let i = 0; i < cabBuild.instruments.length; i++) {
  const screen = cabBuild.instruments[i] as THREE.Mesh, points: THREE.Vector3[] = [];
  if (i < 2) {
    const positions = screen.geometry.getAttribute('position');
    const corner = new THREE.Vector3().fromBufferAttribute(positions, 0);
    const across = new THREE.Vector3().fromBufferAttribute(positions, 1).sub(corner);
    const down = new THREE.Vector3().fromBufferAttribute(positions, 2).sub(corner);
    for (const u of [0.08, 0.5, 0.92]) for (const v of [0.08, 0.5, 0.92]) points.push(corner.clone().addScaledVector(across, u).addScaledVector(down, v));
  } else {
    screen.geometry.computeBoundingBox(); const center = screen.geometry.boundingBox!.getCenter(new THREE.Vector3()); points.push(center);
    for (let a = 0; a < 8; a++) points.push(center.clone().add(new THREE.Vector3(0, Math.sin(a * Math.PI / 4) * 0.06, Math.cos(a * Math.PI / 4) * 0.06)));
  }
  for (const point of points) {
    screen.localToWorld(point); const direction = point.clone().sub(eye), distance = direction.length();
    sightline.set(eye, direction.normalize()); sightline.near = 0; sightline.far = distance - 0.0001;
    const blocked = sightline.intersectObject(player.cars[0], true).some(hit => {
      const mesh = hit.object as THREE.Mesh, material = Array.isArray(mesh.material) ? mesh.material[hit.face?.materialIndex ?? 0] : mesh.material;
      return !material.transparent || material.opacity >= 0.5;
    });
    assert.equal(blocked, false, `Driver sightline to instrument ${i} is obscured by cab geometry`); clearInstrumentSightlines++;
  }
}
player.updateInstruments({ speedKmh: 42, limitKmh: 65, notch: 3, nextStation: 'Osaki', distanceM: 650, clock: '12:34:56' });
assert.ok(drawnText.includes('42') && drawnText.includes('ATC  65') && drawnText.includes('Osaki') && drawnText.includes('12:34:56'));
const instrumentState = { speedKmh: 0, limitKmh: 0, nextStation: 'Osaki', distanceM: -12, clock: '12:35:00' };
player.updateInstruments({ ...instrumentState, notch: 3.146 });
assert.ok(drawnText.includes('P3') && !drawnText.includes('P3.146'), 'Automatic traction demand must display a discrete power notch');
player.updateInstruments({ ...instrumentState, notch: -4.728 });
assert.ok(drawnText.includes('B5') && !drawnText.includes('B4.728'), 'Automatic brake demand must display a discrete brake notch');
assert.ok(drawnText.includes('OVER 12 m'), 'Cab instruments must show a stop overrun instead of clamping to zero');

const first = new TrainMesh(stock, track, true, 'low'), second = new TrainMesh(stock, track, true, 'low');
const firstData = (first as any).carData, secondData = (second as any).carData;
assert.equal(firstData[0].built.hull.visible, false); assert.equal(firstData[0].built.farHull.visible, true);
first.setDoors(1); first.setActiveDetail(true);
assert.equal(firstData[0].built.hull.visible, true); assert.equal(firstData[0].built.farHull.visible, false);
const rightDoor = firstData[0].built.doors.find((d: any) => d.side === 1);
assert.equal(Math.abs(rightDoor.mesh.position.x), DIM.leafTravel);
const geometry = firstData[1].built.doors[0].mesh.geometry;
assert.equal(geometry, secondData[1].built.doors[0].mesh.geometry, 'car variants share geometry');
let disposals = 0; geometry.addEventListener('dispose', () => disposals++);
first.dispose(); assert.equal(disposals, 0, 'disposing a train cannot invalidate another train');
second.dispose(); assert.equal(disposals, 1, 'last reference releases shared geometry exactly once');
second.dispose(); assert.equal(disposals, 1, 'disposal is idempotent');
player.dispose();
console.log(JSON.stringify({ passed: true, checks: ['curved graded wheel contact', 'independent bogie yaw', 'body sway isolation', 'unobstructed cab instrument sightlines', 'working cab instruments', 'discrete automatic notch labels', 'signed stop overrun display', 'near AI door animation', 'shared geometry lifetime'], clearInstrumentSightlines, maxWheelCentreErrorM: maxError }, null, 2));
