import * as THREE from 'three';
import type { RollingStock } from '../core/rollingStock';
import type { Track, TrackSample } from '../core/track';
import { getTrainMaterials } from './train/materials';
import { buildCar, type CabKind } from './train/carBuilder';
import { DIM } from './train/body';

export type TrainDetail = 'full' | 'low';
type DoorSide = 'left' | 'right';

/**
 * Procedural JR East E235-0 (Yamanote) train: 11 articulated cars built from the real body cross-section
 * (see train/body.ts for every dimension), sliding doors, DT80 bogies with spinning wheels, single-arm
 * pantographs, cab faces with working head/tail lights and a driveable cab interior in car 0.
 *
 * Frame: each car group has +x = direction of travel, +y up (rail top = 0), +z = right-hand side. The trailing
 * cab car is built like the leading one and turned 180 degrees, so its "right" is the train's left.
 *
 * `detail: 'low'` (AI trains) merges doors, wheels and pantograph into the static body, skips the cab interior,
 * the windscreen opening and the lights: two meshes per car.
 */
export class TrainMesh {
  group = new THREE.Group();
  cars: THREE.Group[] = [];
  cabAnchor = new THREE.Object3D(); // eye position in the leading cab (2.15 m above rail, 0.55 m left, 1.0 m behind the windscreen)
  readonly detail: TrainDetail;

  private stock: RollingStock;
  private smpA: TrackSample; private smpB: TrackSample;
  private doorsOpenAmt = 0; private doorSide: DoorSide = 'right';
  private doorMeshes: { mesh: THREE.Mesh; side: DoorSide; dir: number }[] = [];
  private axles: { mesh: THREE.Mesh; sign: number }[] = [];
  private headSpots: THREE.SpotLight[] = [];
  private headGlowMat: THREE.MeshStandardMaterial; private tailGlowMat: THREE.MeshStandardMaterial;
  private lever?: THREE.Object3D;
  private _headlightsOn: boolean; private _taillightsOn = true;

  constructor(stock: RollingStock, track: Track, headlightsOn = true, detail: TrainDetail = 'full') {
    this.stock = stock; this.detail = detail; this._headlightsOn = headlightsOn;
    this.smpA = track.sample(0); this.smpB = track.sample(0);
    const mats = getTrainMaterials(stock);
    this.headGlowMat = new THREE.MeshStandardMaterial({ color: 0x3a3a3a, emissive: 0xfff1d0, emissiveIntensity: headlightsOn ? 2.5 : 0, roughness: 0.2 });
    this.tailGlowMat = new THREE.MeshStandardMaterial({ color: 0x3a1010, emissive: 0xff2020, emissiveIntensity: 2.0, roughness: 0.2 });
    const full = detail === 'full';

    for (let i = 0; i < stock.cars; i++) {
      const isFront = i === 0, isLast = i === stock.cars - 1;
      const cab: CabKind = !(isFront || isLast) ? 'none' : !full ? 'face' : isFront ? 'driver' : 'shell';
      const built = buildCar(mats, {
        cab, detail, pantograph: i % 2 === 1, gangway: i < stock.cars - 1,
        headMat: isFront ? this.headGlowMat : mats.lensOff, tailMat: isLast ? this.tailGlowMat : mats.lensOff,
      });
      const car = new THREE.Group(); const hull = built.hull;
      if (isLast) hull.rotation.y = Math.PI; // trailing cab faces backwards
      car.add(hull);
      for (const d of built.doors) this.doorMeshes.push({ mesh: d.mesh, side: (d.side > 0) !== isLast ? 'right' : 'left', dir: d.dir });
      for (const m of built.axles) this.axles.push({ mesh: m, sign: isLast ? -1 : 1 });
      if (isFront) {
        this.cabAnchor.position.copy(built.anchor); hull.add(this.cabAnchor);
        this.lever = built.lever;
        if (full) {
          // headlights: two warm-white spots low on the face, aimed 60 m ahead
          for (const z of [-1.02, 1.02]) {
            const spot = new THREE.SpotLight(0xfff2cc, 40, 120, 0.35, 0.6, 1.2);
            spot.position.set(DIM.front + 0.1, 1.41, z); spot.target.position.set(DIM.front + 60, 0.6, z); spot.visible = headlightsOn;
            hull.add(spot, spot.target); this.headSpots.push(spot);
          }
        }
      }
      this.cars.push(car); this.group.add(car);
    }
  }

  /** Leading-car headlights (spot lights + lens glow). */
  get headlightsOn() { return this._headlightsOn; }
  set headlightsOn(v: boolean) { this._headlightsOn = v; this.headSpots.forEach(s => s.visible = v); this.headGlowMat.emissiveIntensity = v ? 2.5 : 0; }
  /** Trailing-car red tail lights. */
  get taillightsOn() { return this._taillightsOn; }
  set taillightsOn(v: boolean) { this._taillightsOn = v; this.tailGlowMat.emissiveIntensity = v ? 2.0 : 0; }

  /** Slide the door leaves on the active side: each leaf moves amount x 0.65 m into its pocket. */
  setDoors(openAmount: number) { this.doorsOpenAmt = Math.max(0, Math.min(1, openAmount)); this.applyDoors(); }
  /** Which side opens at the next setDoors() (platform side; 'right' = +z in the direction of travel). */
  setDoorSide(side: DoorSide) { this.doorSide = side; this.applyDoors(); }
  private applyDoors() {
    for (const d of this.doorMeshes) d.mesh.position.x = (d.side === this.doorSide ? this.doorsOpenAmt : 0) * d.dir * DIM.leafTravel;
  }

  /** Master controller handle: notch -9 (EB) .. -1 (B1) / 0 (N) / 1..5 (P1..P5). Pull back = power, push forward = brake. */
  setNotch(notch: number) {
    if (!this.lever) return;
    const n = Math.max(-9, Math.min(5, notch));
    this.lever.rotation.z = n >= 0 ? n * 0.10 : n * 0.07; // +z rotation tilts the handle toward the driver
  }

  /** Spin the wheels for the distance travelled (860 mm wheels). */
  setWheelRotation(distanceM: number) {
    const a = -(distanceM / DIM.wheelR) % (Math.PI * 2);
    for (const ax of this.axles) ax.mesh.rotation.z = a * ax.sign;
  }

  /** Place all cars along the track; sFront = position of the front coupler. Bogie-based orientation gives true articulation on curves. */
  update(track: Track, sFront: number, lateralSway = 0) {
    const pitch = this.stock.carLength; const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < this.stock.cars; i++) {
      const sc = sFront - pitch * (i + 0.5);
      track.sample(sc + DIM.bogieCentre, this.smpA); track.sample(sc - DIM.bogieCentre, this.smpB);
      const car = this.cars[i];
      car.position.addVectors(this.smpA.pos, this.smpB.pos).multiplyScalar(0.5);
      const dir = new THREE.Vector3().subVectors(this.smpA.pos, this.smpB.pos).normalize();
      // local +x -> dir
      const m = new THREE.Matrix4(); const zAxis = new THREE.Vector3().crossVectors(dir, up).normalize(); const yAxis = new THREE.Vector3().crossVectors(zAxis, dir).normalize();
      m.makeBasis(dir, yAxis, zAxis); car.quaternion.setFromRotationMatrix(m);
      // cant / roll on curves (real cant up to 105 mm over 1067 mm gauge ~ 5.6 deg) + body sway
      const curv = (this.smpA.curvature + this.smpB.curvature) / 2;
      const cant = Math.max(-0.098, Math.min(0.098, curv * 220 * 0.098));
      car.rotateX(cant + lateralSway * 0.004);
    }
  }

  /** Free per-train geometry and the per-instance lamp materials (shared materials are kept for other trains). */
  dispose() {
    this.group.traverse(o => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    this.headGlowMat.dispose(); this.tailGlowMat.dispose();
  }
}
