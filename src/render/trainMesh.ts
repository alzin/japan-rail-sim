import * as THREE from 'three';
import type { RollingStock } from '../core/rollingStock';
import type { Track, TrackSample } from '../core/track';
import { getTrainMaterials } from './train/materials';
import { buildCar, type CabKind, type CarBuild } from './train/carBuilder';
import { CabInstruments, type CabInstrumentState } from './train/instruments';
import { DIM } from './train/body';

export type TrainDetail = 'full' | 'low';
export type { CabInstrumentState } from './train/instruments';
type DoorSide = 'left' | 'right';
/** The rendered JIS rail section rises 174 mm above the route's sampled formation datum. */
export const TRAIN_RAIL_HEAD_HEIGHT = 0.174;
interface Axle { mesh: THREE.Mesh; base: THREE.Quaternion; offset: number }
interface Bogie { group: THREE.Group; offset: number; axles: Axle[] }
interface Car { built: CarBuild; suspension: THREE.Group; bogies: Bogie[] }

/** E235 renderer: body suspension, articulated bogies and axle contact use separate frames. */
export class TrainMesh {
  group = new THREE.Group();
  cars: THREE.Group[] = [];
  cabAnchor = new THREE.Object3D();
  readonly detail: TrainDetail;
  private stock: RollingStock;
  private carData: Car[] = [];
  private activeDetail = true;
  private smpA: TrackSample; private smpB: TrackSample; private smpWheel: TrackSample;
  private doorsOpenAmt = 0; private doorSide: DoorSide = 'right';
  private doorMeshes: { mesh: THREE.Mesh; side: DoorSide; dir: number }[] = [];
  private axles: Axle[] = [];
  private headSpots: THREE.SpotLight[] = [];
  private headGlowMat: THREE.MeshStandardMaterial; private tailGlowMat: THREE.MeshStandardMaterial;
  private lever?: THREE.Object3D;
  private instruments?: CabInstruments;
  private _headlightsOn: boolean; private _taillightsOn = true;
  private disposed = false;
  private wheelAngle = 0;
  // Scratch objects are reused across every car, bogie and axle; no frame-loop allocations.
  private up = new THREE.Vector3(0, 1, 0);
  private dir = new THREE.Vector3(); private right = new THREE.Vector3(); private normal = new THREE.Vector3();
  private point = new THREE.Vector3(); private matrix = new THREE.Matrix4();
  private frameQ = new THREE.Quaternion(); private invCarQ = new THREE.Quaternion(); private invBogieQ = new THREE.Quaternion();
  private spinQ = new THREE.Quaternion(); private spinAxis = new THREE.Vector3(0, 0, 1);

  constructor(stock: RollingStock, track: Track, headlightsOn = true, detail: TrainDetail = 'full') {
    this.stock = stock; this.detail = detail; this._headlightsOn = headlightsOn;
    this.smpA = track.sample(0); this.smpB = track.sample(0); this.smpWheel = track.sample(0);
    const mats = getTrainMaterials(stock), full = detail === 'full';
    this.headGlowMat = new THREE.MeshStandardMaterial({ color: 0xe8dfc6, emissive: 0xfff1d0, emissiveIntensity: headlightsOn ? 3 : 0, roughness: 0.2 });
    this.tailGlowMat = new THREE.MeshStandardMaterial({ color: 0x481514, emissive: 0xff2020, emissiveIntensity: 2, roughness: 0.2 });
    for (let i = 0; i < stock.cars; i++) {
      const isFront = i === 0, isLast = i === stock.cars - 1;
      const cab: CabKind = !(isFront || isLast) ? 'none' : !full ? 'face' : isFront ? 'driver' : 'shell';
      const built = buildCar(mats, { cab, detail, pantograph: i % 2 === 1, gangway: i < stock.cars - 1,
        headMat: isFront ? this.headGlowMat : mats.lensOff, tailMat: isLast ? this.tailGlowMat : mats.lensOff });
      const car = new THREE.Group(), suspension = new THREE.Group();
      suspension.position.y = 1.02; built.hull.position.y = -1.02;
      if (isLast) built.hull.rotation.y = Math.PI;
      suspension.add(built.hull); car.add(suspension);
      if (built.farHull) { built.farHull.position.y = -1.02; if (isLast) built.farHull.rotation.y = Math.PI; suspension.add(built.farHull); }
      const bogies: Bogie[] = built.bogies.map(b => {
        const axles = b.axles.map((mesh, j) => ({ mesh, base: new THREE.Quaternion(), offset: (j ? 1 : -1) * DIM.wheelbase / 2 }));
        car.add(b.group); this.axles.push(...axles); return { group: b.group, offset: b.offset, axles };
      });
      for (const d of built.doors) this.doorMeshes.push({ mesh: d.mesh, side: (d.side > 0) !== isLast ? 'right' : 'left', dir: d.dir });
      if (isFront) {
        this.cabAnchor.position.copy(built.anchor); built.hull.add(this.cabAnchor); this.lever = built.lever;
        if (built.instruments.length) this.instruments = new CabInstruments(built.instruments);
        if (full) for (const z of [-1.02, 1.02]) {
          const spot = new THREE.SpotLight(0xfff2da, 40, 120, 0.35, 0.6, 1.2);
          spot.position.set(DIM.front + 0.1, 1.41, z); spot.target.position.set(DIM.front + 60, 0.6, z); spot.visible = headlightsOn;
          built.hull.add(spot, spot.target); this.headSpots.push(spot);
        }
      }
      this.cars.push(car); this.carData.push({ built, suspension, bogies }); this.group.add(car);
    }
    this.setActiveDetail(full);
  }

  get headlightsOn() { return this._headlightsOn; }
  set headlightsOn(v: boolean) { this._headlightsOn = v; this.headSpots.forEach(s => s.visible = v); this.headGlowMat.emissiveIntensity = v ? 3 : 0; }
  get taillightsOn() { return this._taillightsOn; }
  set taillightsOn(v: boolean) { this._taillightsOn = v; this.tailGlowMat.emissiveIntensity = v ? 2 : 0; }

  /** AI trains switch to a shared, four-material silhouette outside the close viewing range. */
  setActiveDetail(near: boolean) {
    const active = this.detail === 'full' || near;
    if (this.activeDetail === active) return;
    this.activeDetail = active;
    for (const c of this.carData) {
      c.built.hull.visible = this.activeDetail;
      if (c.built.farHull) c.built.farHull.visible = !this.activeDetail;
      c.bogies.forEach(b => b.group.visible = this.activeDetail);
    }
    if (this.activeDetail) { this.applyDoors(); this.applyWheelRotation(); }
  }

  setDoors(openAmount: number) {
    const value = Math.max(0, Math.min(1, openAmount)); if (value === this.doorsOpenAmt) return;
    this.doorsOpenAmt = value; if (this.activeDetail) this.applyDoors();
  }
  setDoorSide(side: DoorSide) { if (side === this.doorSide) return; this.doorSide = side; if (this.activeDetail) this.applyDoors(); }
  private applyDoors() { for (const d of this.doorMeshes) d.mesh.position.x = (d.side === this.doorSide ? this.doorsOpenAmt : 0) * d.dir * DIM.leafTravel; }
  setNotch(notch: number) {
    if (!this.lever) return;
    const n = Math.max(-9, Math.min(5, notch)); this.lever.rotation.z = n >= 0 ? n * 0.10 : n * 0.07;
  }
  updateInstruments(state: CabInstrumentState) { this.instruments?.update(state); }
  setWheelRotation(distanceM: number) { this.wheelAngle = -(distanceM / DIM.wheelR) % (Math.PI * 2); if (this.activeDetail) this.applyWheelRotation(); }
  private applyWheelRotation() {
    this.spinQ.setFromAxisAngle(this.spinAxis, this.wheelAngle);
    for (const ax of this.axles) ax.mesh.quaternion.copy(ax.base).multiply(this.spinQ);
  }

  private orientation(direction: THREE.Vector3, out: THREE.Quaternion) {
    this.dir.copy(direction).normalize(); this.right.crossVectors(this.dir, this.up).normalize(); this.normal.crossVectors(this.right, this.dir).normalize();
    this.matrix.makeBasis(this.dir, this.normal, this.right); out.setFromRotationMatrix(this.matrix);
  }
  private sampleOrientation(sample: TrackSample, out: THREE.Quaternion) {
    this.dir.copy(sample.tan); this.dir.y = sample.grade; this.orientation(this.dir, out);
  }

  update(track: Track, sFront: number, lateralSway = 0) {
    for (let i = 0; i < this.stock.cars; i++) {
      const sc = sFront - this.stock.carLength * (i + 0.5), car = this.cars[i], data = this.carData[i];
      track.sample(sc + DIM.bogieCentre, this.smpA); track.sample(sc - DIM.bogieCentre, this.smpB);
      car.position.addVectors(this.smpA.pos, this.smpB.pos).multiplyScalar(0.5); car.position.y += TRAIN_RAIL_HEAD_HEIGHT;
      this.point.subVectors(this.smpA.pos, this.smpB.pos); this.orientation(this.point, car.quaternion); this.invCarQ.copy(car.quaternion).invert();
      // Body spring movement is independent of the unbanked rails. Never roll the wheels
      // with an inferred cant that the track geometry does not actually possess.
      const roll = THREE.MathUtils.clamp(lateralSway * 0.004, -0.016, 0.016);
      data.suspension.rotation.x = roll;
      data.suspension.position.set(0, 1.02, THREE.MathUtils.clamp(lateralSway * 0.008, -0.025, 0.025));
      if (data.built.pantograph) {
        // Compress the arm around its roof mounting so the strip meets the 5.10 m wire.
        const p = data.built.pantograph, scale = (5.1 - TRAIN_RAIL_HEAD_HEIGHT - 3.66) / (5.08 - 3.66);
        p.scale.y = scale; p.position.y = 3.66 * (1 - scale);
      }
      if (!this.activeDetail) continue;
      for (const b of data.bogies) {
        track.sample(sc + b.offset, this.smpA);
        this.point.copy(this.smpA.pos); this.point.y += TRAIN_RAIL_HEAD_HEIGHT;
        b.group.position.copy(this.point).sub(car.position).applyQuaternion(this.invCarQ);
        this.sampleOrientation(this.smpA, this.frameQ); this.invBogieQ.copy(this.frameQ).invert();
        b.group.quaternion.copy(this.invCarQ).multiply(this.frameQ);
        // Each axle samples its own rail tangent and elevation, including vertical transitions.
        for (const ax of b.axles) {
          track.sample(sc + b.offset + ax.offset, this.smpWheel);
          this.sampleOrientation(this.smpWheel, this.frameQ);
          ax.base.copy(this.invBogieQ).multiply(this.frameQ);
          this.point.copy(this.smpWheel.pos).addScaledVector(this.normal, DIM.wheelR).sub(this.smpA.pos).applyQuaternion(this.invBogieQ);
          ax.mesh.position.copy(this.point);
        }
      }
    }
    if (this.activeDetail) this.applyWheelRotation();
  }

  dispose() {
    if (this.disposed) return; this.disposed = true;
    this.carData.forEach(c => c.built.release()); this.instruments?.dispose();
    this.headGlowMat.dispose(); this.tailGlowMat.dispose(); this.group.removeFromParent();
  }
}
