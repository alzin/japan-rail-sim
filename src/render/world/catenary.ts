import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Track } from '../../core/track';
import { frameMatrix, InstanceBatch, mergedMesh, newSample } from './geom';
import type { LoopPair } from './ground';

const SPAN = 50;          // gantry spacing (m)
const CONTACT = 5.1;      // contact wire height above rail (JR East standard)
const MESSENGER = 6.2;    // messenger height at supports (1.1 m system height)
const AUX = 5.55;         // auxiliary messenger (compound catenary)
const BEAM_BOTTOM = 7.7;  // underside of the portal cross beam

export interface CatenaryResult { wireMaterial: LineMaterial }

function hBeamUpright(): THREE.BufferGeometry {
  // unit-height H section 300x300, flanges in z
  const parts = [new THREE.BoxGeometry(0.3, 1, 0.024).translate(0, 0.5, 0.138), new THREE.BoxGeometry(0.3, 1, 0.024).translate(0, 0.5, -0.138), new THREE.BoxGeometry(0.028, 1, 0.25).translate(0, 0.5, 0)];
  return mergedMesh(parts, new THREE.MeshBasicMaterial())!.geometry;
}
function hBeamCross(): THREE.BufferGeometry {
  // unit-length H section 600 deep along x
  const parts = [new THREE.BoxGeometry(1, 0.026, 0.4).translate(0, 0.287, 0), new THREE.BoxGeometry(1, 0.026, 0.4).translate(0, -0.287, 0), new THREE.BoxGeometry(1, 0.55, 0.03)];
  return mergedMesh(parts, new THREE.MeshBasicMaterial())!.geometry;
}

/**
 * Portal gantries every 50 m spanning both loops, insulators and drop tubes, compound catenary
 * (messenger + auxiliary + contact + droppers) and feeder wires as screen-space lines.
 */
export function buildCatenary(outer: Track, inner: Track, pairOI: LoopPair, pairIO: LoopPair, group: THREE.Group): CatenaryResult {
  const steel = new THREE.MeshStandardMaterial({ color: 0x6b7076, metalness: 0.55, roughness: 0.55 });
  const porcelain = new THREE.MeshStandardMaterial({ color: 0x7a4a2a, roughness: 0.45 });
  const uprights = new InstanceBatch(hBeamUpright(), steel); const beams = new InstanceBatch(hBeamCross(), steel);
  const insul = new InstanceBatch(new THREE.CylinderGeometry(0.08, 0.1, 0.4, 8).translate(0, -0.2, 0), porcelain);
  const drops = new InstanceBatch(new THREE.CylinderGeometry(0.03, 0.03, 1, 6).translate(0, 0.5, 0), steel);
  const smp = newSample(); const m = new THREE.Matrix4(); const L = outer.length;
  const nG = Math.floor(L / SPAN);
  for (let i = 0; i < nG; i++) {
    const s = i * SPAN; outer.sample(s, smp); const g = Math.abs(pairOI.gap(s)); const yi = pairOI.innerY(s);
    const yTop = Math.max(smp.pos.y, yi) + BEAM_BOTTOM;
    const xl = 3.95, xr = -(g + 3.95);
    uprights.add(frameMatrix(smp, xl, -1.5, 1, yTop + 0.7 - (smp.pos.y - 1.5), 1, m), s);
    uprights.add(frameMatrix(smp, xr, -1.5, 1, yTop + 0.7 - (smp.pos.y - 1.5), 1, m), s);
    beams.add(frameMatrix(smp, (xl + xr) / 2, yTop + 0.3 - smp.pos.y, xl - xr + 0.3, 1, 1, m), s);
    // one insulator + drop tube above each track, from the beam down to the messenger
    for (const [lat, ry] of [[0, smp.pos.y], [-g, yi]] as [number, number][]) {
      insul.add(frameMatrix(smp, lat, yTop - smp.pos.y, 1, 1, 1, m), s);
      const h = yTop - 0.4 - (ry + MESSENGER);
      drops.add(frameMatrix(smp, lat, ry + MESSENGER - smp.pos.y, 1, Math.max(0.2, h), 1, m), s);
    }
  }
  for (const im of [...uprights.build('cast'), ...beams.build('cast')]) group.add(im);
  for (const im of [...insul.build('none'), ...drops.build('none')]) { im.userData.lod = 1500; group.add(im); }

  // wires
  const wireMaterial = new LineMaterial({ color: 0x2b2b2b, linewidth: 1.6, worldUnits: false, resolution: new THREE.Vector2(innerWidth, innerHeight) });
  const addWires = (track: Track, phase: (s: number) => number, chunkKey: (s: number) => number) => {
    const chunks = new Map<number, number[]>();
    const step = 5; const a = newSample(), b = newSample();
    const push = (k: number, ...v: number[]) => { let arr = chunks.get(k); if (!arr) { arr = []; chunks.set(k, arr); } arr.push(...v); };
    for (let s = 0; s < track.length; s += step) {
      track.sample(s, a); track.sample(Math.min(s + step, track.length), b);
      const t0 = phase(s), t1 = phase(s + step);
      const sag = (t: number) => 4 * t * (1 - t);
      const mess0 = MESSENGER - 0.5 * sag(t0), mess1 = MESSENGER - 0.5 * sag(t1);
      const aux0 = AUX - 0.12 * sag(t0), aux1 = AUX - 0.12 * sag(t1);
      const k = chunkKey(s);
      push(k, a.pos.x, a.pos.y + mess0, a.pos.z, b.pos.x, b.pos.y + mess1, b.pos.z);
      push(k, a.pos.x, a.pos.y + aux0, a.pos.z, b.pos.x, b.pos.y + aux1, b.pos.z);
      push(k, a.pos.x, a.pos.y + CONTACT, a.pos.z, b.pos.x, b.pos.y + CONTACT, b.pos.z);
      // droppers messenger -> auxiliary -> contact
      push(k, a.pos.x, a.pos.y + mess0, a.pos.z, a.pos.x, a.pos.y + aux0, a.pos.z);
      push(k, a.pos.x, a.pos.y + aux0, a.pos.z, a.pos.x, a.pos.y + CONTACT, a.pos.z);
      // feeder on the outside of this loop, on the gantry uprights
      const fx = 3.7, fy = 8.6 - 0.35 * sag(t0), fy1 = 8.6 - 0.35 * sag(t1);
      push(k, a.pos.x + a.left.x * fx, a.pos.y + fy, a.pos.z + a.left.z * fx, b.pos.x + b.left.x * fx, b.pos.y + fy1, b.pos.z + b.left.z * fx);
    }
    for (const arr of chunks.values()) {
      const geo = new LineSegmentsGeometry(); geo.setPositions(arr);
      const line = new LineSegments2(geo, wireMaterial); line.computeLineDistances(); line.geometry.computeBoundingSphere(); line.raycast = () => { /* wires are not pickable */ }; group.add(line);
    }
  };
  addWires(outer, s => (s % SPAN) / SPAN, s => Math.floor(s / 1000));
  addWires(inner, s => (pairIO.innerS(s) % SPAN) / SPAN, s => Math.floor(s / 1000));

  buildLineside(outer, group);
  return { wireMaterial };
}

/** Texture atlas of small signs (16 x 16 cells of 128 x 160 px) so all boards share one material. */
class SignAtlas {
  static COLS = 16; static ROWS = 16; static CW = 128; static CH = 160;
  canvas = document.createElement('canvas'); g: CanvasRenderingContext2D; n = 0; texture: THREE.CanvasTexture;
  constructor() {
    this.canvas.width = SignAtlas.COLS * SignAtlas.CW; this.canvas.height = SignAtlas.ROWS * SignAtlas.CH; this.g = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas); this.texture.colorSpace = THREE.SRGBColorSpace; this.texture.anisotropy = 8;
  }
  /** Draws into a cell and returns [u0, v0, u1, v1] (v measured from the bottom, as three.js expects). */
  add(draw: (g: CanvasRenderingContext2D, w: number, h: number) => void): [number, number, number, number] {
    const i = this.n++ % (SignAtlas.COLS * SignAtlas.ROWS); const cx = (i % SignAtlas.COLS) * SignAtlas.CW, cy = Math.floor(i / SignAtlas.COLS) * SignAtlas.CH;
    this.g.save(); this.g.translate(cx, cy); this.g.beginPath(); this.g.rect(0, 0, SignAtlas.CW, SignAtlas.CH); this.g.clip(); draw(this.g, SignAtlas.CW, SignAtlas.CH); this.g.restore();
    this.texture.needsUpdate = true;
    const u0 = (cx + 1) / this.canvas.width, u1 = (cx + SignAtlas.CW - 1) / this.canvas.width;
    const v1 = 1 - (cy + 1) / this.canvas.height, v0 = 1 - (cy + SignAtlas.CH - 1) / this.canvas.height;
    return [u0, v0, u1, v1];
  }
}

/** Kilometre posts every 1 km and speed-restriction boards where the permitted speed drops. */
function buildLineside(track: Track, group: THREE.Group) {
  const smp = newSample(); const post = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.6 });
  const postGeom = new THREE.BoxGeometry(0.14, 1.3, 0.14).translate(0, 0.65, 0);
  const posts = new InstanceBatch(postGeom, post); const m = new THREE.Matrix4();
  const atlas = new SignAtlas(); const boards = new Map<number, THREE.BufferGeometry[]>();
  const addBoard = (s: number, lateral: number, h: number, w: number, hh: number, cell: [number, number, number, number], faceForward: boolean) => {
    track.sample(s, smp);
    const g = new THREE.PlaneGeometry(w, hh); const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, cell[0] + (cell[2] - cell[0]) * uv.getX(i), cell[1] + (cell[3] - cell[1]) * uv.getY(i));
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), faceForward ? smp.tan.clone().negate() : smp.left.clone());
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(smp.pos.x + smp.left.x * lateral, smp.pos.y + h, smp.pos.z + smp.left.z * lateral), q, new THREE.Vector3(1, 1, 1)));
    const k = Math.floor(s / 1000); let arr = boards.get(k); if (!arr) { arr = []; boards.set(k, arr); } arr.push(g);
  };
  const kmCell = (km: number) => atlas.add((g, w, h) => {
    g.fillStyle = '#fafaf7'; g.fillRect(0, 0, w, h); g.strokeStyle = '#222'; g.lineWidth = 6; g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = '#111'; g.font = 'bold 64px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(km), w / 2, h / 2 - 14);
    g.font = '22px "Helvetica Neue", Arial, sans-serif'; g.fillText('km', w / 2, h / 2 + 40);
  });
  const speedCell = (v: number) => atlas.add((g, w, h) => {
    g.fillStyle = '#fafaf7'; g.fillRect(0, 0, w, h); g.strokeStyle = '#111'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = '#111'; g.font = 'bold 84px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(v), w / 2, h / 2 + 4);
  });
  for (let km = 0; km * 1000 < track.length - 500; km++) {
    const s = km * 1000; track.sample(s, smp);
    posts.add(frameMatrix(smp, 4.7, -0.4, 1, 1, 1, m), s);
    addBoard(s, 4.7, 1.1, 0.34, 0.42, kmCell(km), false);
  }
  // speed boards: where the permitted speed drops and stays lower for >= 100 m
  let prev = track.speedLimit(0); let count = 0;
  for (let s = 10; s < track.length && count < 200; s += 10) {
    const v = track.speedLimit(s);
    if (v < prev - 4) {
      let holds = true; for (let d = 10; d <= 100; d += 10) if (track.speedLimit(s + d) > v + 4) { holds = false; break; }
      if (holds) { track.sample(s, smp); posts.add(frameMatrix(smp, 4.7, -0.4, 1, 1.6, 1, m), s); addBoard(s, 4.7, 2.2, 0.5, 0.62, speedCell(v), true); count++; }
    }
    prev = v;
  }
  posts.build('cast').forEach(im => { im.userData.lod = 2500; group.add(im); });
  const boardMat = new THREE.MeshBasicMaterial({ map: atlas.texture, side: THREE.DoubleSide });
  for (const arr of boards.values()) { const mesh = mergedMesh(arr, boardMat, 'none'); if (mesh) { mesh.userData.lod = 2500; group.add(mesh); } }
}
