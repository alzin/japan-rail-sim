import * as THREE from 'three';
import type { LocalProjection } from '../../core/geo';
import type { GroundProfile } from './ground';
import type { CorridorData } from './corridor';
import { frameMatrix, mergedMesh, newSample, Polyline, rng } from './geom';

/** Small visual traffic layer on existing OSM roads; deliberately not a city traffic simulation. */
export class StreetTraffic {
  private vehicles: { group: THREE.Group; road: Polyline; s: number; speed: number; lane: number }[] = [];
  private sample = newSample(); private matrix = new THREE.Matrix4();
  private camera = new THREE.Vector3();
  private lamps = new THREE.MeshStandardMaterial({ color: 0xe9e0c4, emissive: 0xffefc4, emissiveIntensity: 0 });
  private range = 650;
  constructor(data: CorridorData, proj: LocalProjection, ground: GroundProfile, focus: readonly THREE.Vector3[], parent: THREE.Group) {
    const body = new THREE.BoxGeometry(1.65, 0.67, 3.7).translate(0, 0.62, 0);
    const glass = new THREE.BoxGeometry(1.45, 0.6, 1.95).translate(0, 1.17, -0.12);
    const windowMat = new THREE.MeshStandardMaterial({ color: 0x283b45, roughness: 0.18, metalness: 0.3 });
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x222526, roughness: 0.9 });
    const wheelParts: THREE.BufferGeometry[] = [];
    for (const x of [-0.82, 0.82]) for (const z of [-1.15, 1.15]) wheelParts.push(new THREE.CylinderGeometry(0.31, 0.31, 0.14, 8).rotateZ(Math.PI / 2).translate(x, 0.31, z));
    const wheel = mergedMesh(wheelParts, wheelMat)!.geometry;
    const lightGeom = mergedMesh([-0.56, 0.56].map(x => new THREE.BoxGeometry(0.35, 0.12, 0.04).translate(x, 0.71, 1.87)), this.lamps)!.geometry;
    const random = rng(245), colors = [0xe1e0d8, 0x71818b, 0x34434e, 0xb9bec2, 0x625856];
    const roads = (data.roads ?? []).filter(r => !r.tunnel && (r.w ?? 6) >= 5 && r.k !== 'footway' && r.k !== 'path');
    for (const r of roads) {
      if (this.vehicles.length >= 10) break;
      const points = r.p.map(([lon, lat]) => { const [x, n] = proj.toLocal(lon, lat); return new THREE.Vector3(x, ground.atXZ(x, -n) + (r.bridge ? 6 : 0.05), -n); });
      if (points.length < 2 || !points.some(p => focus.some(f => f.distanceToSquared(p) < 130 ** 2))) continue;
      // Match the road builder's smoothed height profile.
      for (let k = 0; k < 2; k++) for (let j = 1; j < points.length - 1; j++) points[j].y = (points[j - 1].y + points[j].y * 2 + points[j + 1].y) / 4;
      const road = new Polyline(points); if (road.length < 220) continue;
      const group = new THREE.Group();
      const car = new THREE.Mesh(body, new THREE.MeshStandardMaterial({ color: colors[Math.floor(random() * colors.length)], metalness: 0.4, roughness: 0.4 }));
      car.castShadow = true; car.receiveShadow = true;
      group.add(car, new THREE.Mesh(glass, windowMat), new THREE.Mesh(wheel, wheelMat), new THREE.Mesh(lightGeom, this.lamps));
      parent.add(group); this.vehicles.push({ group, road, s: road.length * random() * 0.75, speed: 6 + random() * 3, lane: Math.min(2.2, (r.w ?? 6) / 4) });
    }
  }
  setNight(night: number) { this.lamps.emissiveIntensity = night * 2; }
  setQuality(quality: 'high' | 'balanced' | 'low') { this.range = quality === 'high' ? 750 : quality === 'balanced' ? 650 : 350; }
  updateView(camera: THREE.Vector3) { this.camera.copy(camera); }
  update(dt: number) {
    for (const v of this.vehicles) {
      const remaining = v.road.length - v.s;
      v.s += Math.min(remaining, dt * v.speed * Math.min(1, remaining / 20));
      v.road.sample(v.s, this.sample);
      const dist2 = this.sample.pos.distanceToSquared(this.camera);
      if (remaining < 0.4 && dist2 > 200 ** 2) v.s = 0; // recycle only when the endpoint is out of the local view
      v.group.visible = dist2 < this.range ** 2;
      if (v.group.visible) { frameMatrix(this.sample, v.lane, 0, 1, 1, 1, this.matrix); v.group.matrix.copy(this.matrix); v.group.matrixAutoUpdate = false; v.group.matrixWorldNeedsUpdate = true; }
    }
  }
}
