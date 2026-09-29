import * as THREE from 'three';
import type { Track } from '../../core/track';
import { frameMatrix, mergedMesh, newSample, rng } from './geom';
import { PLATFORM_SURFACE_HEIGHT, RAIL_HEAD_HEIGHT } from './dimensions';

export interface WorldActivityState {
  playerS: number; playerLength: number; playerDoors: number; playerStationIndex: number;
  ai: readonly { s: number; lengthM: number; loop: 'outer' | 'inner'; stationIndex: number; doors: number }[];
  clock: number;
}

interface PlatformFace {
  track: Track; loop: 'outer' | 'inner'; stationIndex: number; mid: number;
  doors: number[]; leaves: THREE.InstancedMesh[]; people: THREE.InstancedMesh[];
  center: THREE.Vector3; opening: number; dwell: number; closedFor: number; served: boolean; seed: number;
}

/** A rendering adapter: only the simulation may decide when a service has stopped and opened its doors. */
export class StationActivity {
  private faces: PlatformFace[] = [];
  private sample = newSample(); private matrix = new THREE.Matrix4();
  private facing = new THREE.Matrix4().makeRotationY(-Math.PI / 2); private translate = new THREE.Matrix4();
  private camera = new THREE.Vector3();
  private body = mergedMesh([
    new THREE.BoxGeometry(0.4, 0.61, 0.23).translate(0, 1.08, 0),
    new THREE.BoxGeometry(0.11, 0.53, 0.12).translate(-0.255, 1.02, 0),
    new THREE.BoxGeometry(0.11, 0.53, 0.12).translate(0.255, 1.02, 0),
  ], new THREE.MeshStandardMaterial())!.geometry;
  private head = new THREE.SphereGeometry(0.125, 8, 6).translate(0, 1.55, 0);
  private leg = new THREE.BoxGeometry(0.14, 0.72, 0.17).translate(0, 0.38, 0);
  private clothes = new THREE.MeshStandardMaterial({ roughness: 0.95 });
  private skin = new THREE.MeshStandardMaterial({ color: 0xc8987b, roughness: 0.9 });
  private trousers = new THREE.MeshStandardMaterial({ color: 0x252932, roughness: 0.95 });
  private range = 550;
  private lights: THREE.PointLight[] = [];
  private lampPositions: THREE.Vector3[] = [];
  private nearestLamps: THREE.Vector3[] = [];
  private compareLamps = (a: THREE.Vector3, b: THREE.Vector3) => a.distanceToSquared(this.camera) - b.distanceToSquared(this.camera);
  private night = 0; private lightCount = 4;

  constructor(scene: THREE.Scene) {
    // Reused nearest-light pool; 30 stations never create 30 sets of per-pixel lights.
    for (let i = 0; i < 6; i++) {
      const light = new THREE.PointLight(i % 2 ? 0xffe6c8 : 0xe2edff, 0, 27, 2);
      scene.add(light); this.lights.push(light);
    }
  }

  addFace(track: Track, loop: 'outer' | 'inner', stationIndex: number, mid: number,
    doors: number[], leaves: THREE.InstancedMesh[], group: THREE.Group) {
    const seed = stationIndex * 97 + (loop === 'inner' ? 73 : 0);
    const random = rng(seed + 12), count = 28;
    const people = [new THREE.InstancedMesh(this.body, this.clothes, count), new THREE.InstancedMesh(this.head, this.skin, count),
      new THREE.InstancedMesh(this.leg, this.trousers, count), new THREE.InstancedMesh(this.leg, this.trousers, count)];
    const palette = [0x293b50, 0xb8ae96, 0x8e979d, 0x33484a, 0xe4e0d8, 0x5c3c48, 0x495568];
    for (let i = 0; i < count; i++) people[0].setColorAt(i, new THREE.Color(palette[Math.floor(random() * palette.length)]));
    for (const person of people) {
      person.castShadow = true; person.receiveShadow = true;
      person.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Conservative stationary bound includes boarding/alighting paths; no every-frame bound allocation.
      person.boundingSphere = new THREE.Sphere(track.sample(mid).pos, 125);
      group.add(person);
    }
    const face = { track, loop, stationIndex, mid, doors, leaves, people, center: track.sample(mid).pos, opening: -1, dwell: 0, closedFor: 0, served: false, seed };
    this.faces.push(face); this.animateFace(face, 0, 0);
    for (const delta of [-80, -40, 0, 40, 80]) {
      track.sample(mid + delta, this.sample);
      this.lampPositions.push(this.sample.pos.clone().addScaledVector(this.sample.left, -2.7).add(new THREE.Vector3(0, 4.15 + RAIL_HEAD_HEIGHT, 0)));
    }
  }

  setQuality(quality: 'high' | 'balanced' | 'low') {
    this.range = quality === 'high' ? 650 : quality === 'balanced' ? 500 : 300;
    this.lightCount = quality === 'high' ? 6 : quality === 'balanced' ? 4 : 2;
    this.updateView(this.camera);
  }
  setNight(night: number) { this.night = night; }

  updateView(position: THREE.Vector3) {
    this.camera.copy(position);
    if (this.night <= 0.01) { for (const light of this.lights) light.visible = false; return; }
    // Lights are only repositioned at frame cadence, with no shadow maps.
    // Reuse the candidate array/comparator instead of allocating filter/sort closures every frame.
    this.nearestLamps.length = 0;
    for (const p of this.lampPositions) if (p.distanceToSquared(position) < 180 ** 2) this.nearestLamps.push(p);
    this.nearestLamps.sort(this.compareLamps);
    for (let i = 0; i < this.lights.length; i++) {
      const light = this.lights[i], p = i < this.lightCount ? this.nearestLamps[i] : undefined;
      light.visible = !!p && this.night > 0.01;
      light.intensity = p ? 70 * this.night : 0;
      if (p) light.position.copy(p);
    }
  }

  update(dt: number, state: WorldActivityState) {
    for (const face of this.faces) {
      let opening = 0;
      const aligns = (s: number, length: number) => {
        const delta = face.track.wrap(s - face.mid - length / 2 + face.track.length / 2) - face.track.length / 2;
        return Math.abs(delta) < 1.8;
      };
      if (face.loop === 'outer' && state.playerStationIndex === face.stationIndex && aligns(state.playerS, state.playerLength)) opening = state.playerDoors;
      for (const train of state.ai) if (train.loop === face.loop && train.stationIndex === face.stationIndex && aligns(train.s, train.lengthM)) opening = Math.max(opening, train.doors);
      opening = THREE.MathUtils.clamp(opening, 0, 1);
      if (opening > 0.85) {
        if (face.closedFor > 15) face.dwell = 0;
        face.dwell += dt; face.closedFor = 0; face.served = true;
      } else face.closedFor += dt;
      const near = face.center.distanceToSquared(this.camera) < this.range * this.range;
      face.people.forEach(p => { p.visible = near; });
      if (near || opening !== face.opening) this.animateFace(face, opening, state.clock);
    }
  }

  private animateFace(face: PlatformFace, opening: number, clock: number) {
    if (opening !== face.opening) {
      for (let i = 0; i < face.doors.length; i++) for (let side = 0; side < 2; side++) {
        // Each half leaf slides behind its fixed housing, preserving a full 1.3 m aperture.
        const direction = side === 0 ? -1 : 1;
        face.track.sample(face.doors[i] + direction * (0.325 + 0.67 * opening), this.sample);
        frameMatrix(this.sample, -1.85, PLATFORM_SURFACE_HEIGHT, 1, 1, 1, this.matrix);
        face.leaves.forEach(mesh => mesh.setMatrixAt(i * 2 + side, this.matrix));
      }
      face.leaves.forEach(mesh => { mesh.instanceMatrix.needsUpdate = true; });
      face.opening = opening;
    }
    for (let i = 0; i < 28; i++) {
      let d = face.doors[(Math.floor(i / 2) * 3 + 1) % face.doors.length];
      if (Math.abs(d - face.mid) < 12) d += 20; // central stairs remain unobstructed
      let lateral = -2.55 - (i % 2) * 0.62;
      let along = (i % 2 ? 1 : -1) * 0.55;
      let walking = 0, visible = true;
      const alighting = i % 7 === 0, boarding = i % 3 === 0 && !alighting;
      if (face.served && alighting) {
        const progress = THREE.MathUtils.clamp((face.dwell - i % 4) / 4, 0, 1);
        lateral = THREE.MathUtils.lerp(-0.95, -3.05, progress); along = 0;
        visible = face.dwell > i % 4; walking = progress > 0 && progress < 1 ? 1 : 0;
        // After the service closes, walk toward circulation instead of vanishing at the door-close event.
        if (face.closedFor > 0) { along += Math.min(18, face.closedFor * 0.9); walking = 1; visible = visible && face.closedFor < 20; }
      } else if (face.served && boarding) {
        const progress = THREE.MathUtils.clamp((face.dwell - 6 - i % 5) / 4, 0, 1);
        lateral = THREE.MathUtils.lerp(lateral, -0.9, progress); along *= 1 - progress;
        visible = progress < 0.92; walking = progress > 0 && progress < 0.92 ? 1 : 0;
        if (opening < 0.85 && progress < 0.92) { lateral = -2.55; walking = 0; }
        // New passengers approach their queue from farther along the platform between services.
        if (face.closedFor > 24 + i % 5) {
          const arriving = THREE.MathUtils.clamp((face.closedFor - 24 - i % 5) / 12, 0, 1);
          visible = true; lateral = -2.55 - (i % 2) * 0.62; along += (1 - arriving) * 12; walking = arriving < 1 ? 1 : 0;
        }
      } else if (alighting) visible = false;
      face.track.sample(d + along, this.sample);
      const scale = visible ? 0.96 + (i % 5) * 0.026 : 0;
      const bob = Math.sin(clock * 8 + i) * 0.018 * walking;
      frameMatrix(this.sample, lateral, PLATFORM_SURFACE_HEIGHT + bob, scale, scale, scale, this.matrix);
      this.matrix.multiply(this.facing);
      face.people[0].setMatrixAt(i, this.matrix); face.people[1].setMatrixAt(i, this.matrix);
      for (let side = 0; side < 2; side++) {
        const stride = Math.sin(clock * 8 + i + side * Math.PI) * 0.18 * walking;
        frameMatrix(this.sample, lateral + stride, PLATFORM_SURFACE_HEIGHT, scale, scale, scale, this.matrix);
        this.matrix.multiply(this.facing);
        this.matrix.multiply(this.translate.makeTranslation(side === 0 ? -0.105 : 0.105, 0, 0));
        face.people[side + 2].setMatrixAt(i, this.matrix);
      }
    }
    face.people.forEach(mesh => { mesh.instanceMatrix.needsUpdate = true; });
  }
}
