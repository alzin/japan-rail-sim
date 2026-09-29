import * as THREE from 'three';
import type { RollingStock } from '../core/rollingStock';
import type { Track, TrackSample } from '../core/track';

/** Procedural E235-style side texture: silver body, Yamanote green door band, window row. */
function sideTexture(stock: RollingStock, isCab: boolean, doorsOpen: number): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 2048; c.height = 384; const g = c.getContext('2d')!;
  const W = c.width, H = c.height; const px = W / stock.carLength; // px per metre
  g.fillStyle = stock.livery.body; g.fillRect(0, 0, W, H);
  // subtle stainless corrugation
  g.fillStyle = 'rgba(0,0,0,0.05)'; for (let y = 0; y < H; y += 8) g.fillRect(0, y, W, 2);
  // windows: 4 doors per side at 1.3 m wide, windows between doors
  const doorW = 1.3 * px, winTop = H * 0.20, winH = H * 0.30;
  const doorPos = [2.4, 7.4, 12.6, 17.6].map(d => d * px); // metres from the car end -> approx E235 door pitch
  g.fillStyle = '#1b2530';
  for (let i = 0; i < doorPos.length - 1; i++) { const x0 = doorPos[i] + doorW / 2 + 0.25 * px, x1 = doorPos[i + 1] - doorW / 2 - 0.25 * px; g.fillRect(x0, winTop, x1 - x0, winH); g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(x0, winTop, x1 - x0, winH * 0.25); g.fillStyle = '#1b2530'; }
  const endWin = 1.0 * px; g.fillRect(0.6 * px, winTop, endWin, winH); g.fillRect(W - 1.6 * px, winTop, endWin, winH);
  // doors with green band (E235 livery: green vertical band on doors, dark grey door frame)
  for (const dx of doorPos) {
    const x = dx - doorW / 2; const open = doorsOpen * (doorW / 2);
    g.fillStyle = stock.livery.stripe; g.fillRect(x, H * 0.12, doorW, H * 0.82);
    g.fillStyle = '#2a2f33'; g.fillRect(x + doorW / 2 - 4, H * 0.12, 8, H * 0.82);
    g.fillStyle = '#0f151b'; g.fillRect(x + doorW * 0.15, winTop, doorW * 0.3, winH); g.fillRect(x + doorW * 0.55, winTop, doorW * 0.3, winH);
    if (open > 0) { g.fillStyle = '#0a0c0e'; g.fillRect(x + doorW / 2 - open, H * 0.12, open * 2, H * 0.82); }
  }
  // roof/skirt lines
  g.fillStyle = '#9a9ea3'; g.fillRect(0, 0, W, H * 0.06); g.fillStyle = '#4c5257'; g.fillRect(0, H * 0.94, W, H * 0.06);
  // JR East logo & car number
  g.fillStyle = '#0a7a3a'; g.font = 'bold 40px sans-serif'; g.fillText('JR', 0.4 * px, H * 0.9);
  if (isCab) { g.fillStyle = stock.livery.stripe; g.fillRect(0, H * 0.06, 0.4 * px, H * 0.88); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

function faceTexture(stock: RollingStock): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 640; const g = c.getContext('2d')!;
  g.fillStyle = '#e6e8ea'; g.fillRect(0, 0, 512, 640);
  // E235 face: large black window area with green band lower and LED destination display top
  g.fillStyle = '#0d1116'; g.beginPath(); g.roundRect(30, 120, 452, 260, 40); g.fill();
  g.fillStyle = stock.livery.stripe; g.fillRect(30, 380, 452, 70);
  g.fillStyle = '#111'; g.fillRect(90, 40, 332, 60); g.fillStyle = '#ff7a00'; g.font = 'bold 40px "Noto Sans JP", sans-serif'; g.textAlign = 'center'; g.fillText('山手線 外回り', 256, 84);
  // headlights
  g.fillStyle = '#fff6d8'; g.beginPath(); g.arc(70, 500, 22, 0, 7); g.arc(442, 500, 22, 0, 7); g.fill();
  g.fillStyle = '#ff2a2a'; g.beginPath(); g.arc(120, 500, 12, 0, 7); g.arc(392, 500, 12, 0, 7); g.fill();
  g.fillStyle = '#3b4046'; g.fillRect(0, 560, 512, 80);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class TrainMesh {
  group = new THREE.Group();
  cars: THREE.Group[] = [];
  private sideMats: THREE.MeshStandardMaterial[] = [];
  private doorsOpenAmt = 0;
  private stock: RollingStock;
  private smpA: TrackSample; private smpB: TrackSample;
  cabAnchor = new THREE.Object3D(); // driver's eye position in the leading car

  constructor(stock: RollingStock, track: Track, public headlightsOn = true) {
    this.stock = stock; this.smpA = track.sample(0); this.smpB = track.sample(0);
    const L = stock.carLength - 0.5, Wd = stock.carWidth, H = stock.carHeight;
    const face = faceTexture(stock);
    for (let i = 0; i < stock.cars; i++) {
      const car = new THREE.Group();
      const isCab = i === 0 || i === stock.cars - 1;
      const side = sideTexture(stock, isCab, 0);
      const sideMat = new THREE.MeshStandardMaterial({ map: side, roughness: 0.35, metalness: 0.55 });
      this.sideMats.push(sideMat);
      const roofMat = new THREE.MeshStandardMaterial({ color: 0xb9bdc2, roughness: 0.6, metalness: 0.4 });
      const endMat = isCab ? new THREE.MeshStandardMaterial({ map: face, roughness: 0.4, metalness: 0.3 }) : new THREE.MeshStandardMaterial({ color: 0x8a8f94 });
      const floorMat = new THREE.MeshStandardMaterial({ color: 0x3a3e42 });
      // box: x = along track (length), y up, z lateral
      const grey = new THREE.MeshStandardMaterial({ color: 0x8a8f94 });
      // BoxGeometry face order: +x, -x, +y, -y, +z, -z ; car local +x = direction of travel
      const body = new THREE.Mesh(new THREE.BoxGeometry(L, H - 0.9, Wd), [i === 0 ? endMat : grey, i === stock.cars - 1 ? endMat : grey, roofMat, floorMat, sideMat, sideMat]);
      body.position.y = 1.15 + (H - 0.9) / 2; car.add(body);
      // roof air-con units
      for (const dx of [-5, 5]) { const ac = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.35, 1.9), new THREE.MeshStandardMaterial({ color: 0x9fa4a8 })); ac.position.set(dx, 1.15 + H - 0.9 + 0.17, 0); car.add(ac); }
      // pantograph on motor cars (single-arm), every other car
      if (i % 2 === 1) { const pan = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.08, 1.2), new THREE.MeshStandardMaterial({ color: 0x555 })); pan.position.set(2, 1.15 + H - 0.9 + 1.0, 0); car.add(pan); const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.0, 0.08), pan.material); arm.position.set(1.4, 1.15 + H - 0.9 + 0.5, 0); car.add(arm); }
      // bogies + wheels (DT80 bogie, 2.1 m wheelbase, 860 mm wheels)
      for (const bx of [-7, 7]) {
        const bogie = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.5, 2.3), new THREE.MeshStandardMaterial({ color: 0x2b2e31 })); bogie.position.set(bx, 0.7, 0); car.add(bogie);
        for (const wx of [-1.05, 1.05]) for (const wz of [-0.75, 0.75]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.43, 0.43, 0.13, 20), new THREE.MeshStandardMaterial({ color: 0x4a4d50, metalness: 0.7, roughness: 0.4 })); w.rotation.x = Math.PI / 2; w.position.set(bx + wx, 0.43, wz); car.add(w); }
      }
      // skirt & underfloor equipment
      const eq = new THREE.Mesh(new THREE.BoxGeometry(L * 0.6, 0.6, Wd * 0.8), new THREE.MeshStandardMaterial({ color: 0x33373b })); eq.position.y = 0.85; car.add(eq);
      if (i === 0 && headlightsOn) {
        for (const z of [-1.1, 1.1]) { const spot = new THREE.SpotLight(0xfff2cc, 40, 120, 0.35, 0.6, 1.2); spot.position.set(L / 2, 1.3, z); spot.target.position.set(L / 2 + 50, 0.5, z); car.add(spot, spot.target); }
        this.cabAnchor.position.set(L / 2 - 1.6, 2.35, 0.6); // driver on the left (Japan), 2.35 m eye height
        car.add(this.cabAnchor);
      }
      this.cars.push(car); this.group.add(car);
    }
  }

  setDoors(openAmount: number) {
    if (Math.abs(openAmount - this.doorsOpenAmt) < 0.02) return; this.doorsOpenAmt = openAmount;
    this.sideMats.forEach((m, i) => { const isCab = i === 0 || i === this.stock.cars - 1; m.map?.dispose(); m.map = sideTexture(this.stock, isCab, openAmount); m.needsUpdate = true; });
  }

  /** Place all cars along the track; sFront = position of the front coupler. Bogie-based orientation gives true articulation on curves. */
  update(track: Track, sFront: number, lateralSway = 0) {
    const pitch = this.stock.carLength; const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < this.stock.cars; i++) {
      const sc = sFront - pitch * (i + 0.5);
      track.sample(sc + 7, this.smpA); track.sample(sc - 7, this.smpB);
      const car = this.cars[i];
      car.position.addVectors(this.smpA.pos, this.smpB.pos).multiplyScalar(0.5);
      const dir = new THREE.Vector3().subVectors(this.smpA.pos, this.smpB.pos).normalize();
      // local +x -> dir
      const m = new THREE.Matrix4(); const zAxis = new THREE.Vector3().crossVectors(dir, up).normalize(); const yAxis = new THREE.Vector3().crossVectors(zAxis, dir).normalize();
      m.makeBasis(dir, yAxis, zAxis); car.quaternion.setFromRotationMatrix(m);
      // cant / roll on curves (real cant up to 105 mm over 1067 mm gauge ≈ 5.6°) + body sway
      const curv = (this.smpA.curvature + this.smpB.curvature) / 2;
      const cant = Math.max(-0.098, Math.min(0.098, curv * 220 * 0.098));
      car.rotateX(cant + lateralSway * 0.004);
    }
  }
}
