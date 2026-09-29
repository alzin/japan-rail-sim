import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TrackSample } from '../../core/track';

/** Anything that can be sampled by arc length into a moving frame (Track, or a corridor Polyline). */
export interface Sampleable { readonly length: number; sample(s: number, out?: TrackSample): TrackSample }

/**
 * Cross-section strip: a smooth polyline in the (lateral, vertical) plane. Consecutive points are joined by quads;
 * separate strips give hard edges. Traverse each strip with the solid on your RIGHT so normals point outward
 * (e.g. a ballast bed is drawn left slope -> top left -> top right -> right slope).
 * [lateral, y] with y either relative to the rail (default) or absolute (absoluteY option).
 */
export type Strip = [number, number][];
export type Section = Strip[];

export interface RibbonOpts {
  from: number; to: number; step: number;
  section: Section | ((s: number) => Section);
  /** metres of track per texture tile (U). */
  uScale: number;
  /** metres across the strip per texture tile (V). */
  vScale: number;
  /** y values in the section are absolute world heights instead of offsets from the rail. */
  absoluteY?: boolean;
  /** extra vertical offset when not absolute */
  yOff?: number;
}

export function newSample(): TrackSample {
  return { pos: new THREE.Vector3(), tan: new THREE.Vector3(), left: new THREE.Vector3(), curvature: 0, grade: 0, structure: 'ground', maxSpeed: 90 };
}

/** Build a textured ribbon along a Sampleable. Returns an indexed BufferGeometry with position/normal/uv. */
export function ribbon(src: Sampleable, o: RibbonOpts): THREE.BufferGeometry {
  const count = Math.max(2, Math.ceil((o.to - o.from) / o.step) + 1);
  const ds = (o.to - o.from) / (count - 1);
  const sec0 = typeof o.section === 'function' ? o.section(o.from) : o.section;
  const stripLens = sec0.map(st => st.length);
  const perSample = stripLens.reduce((a, b) => a + b, 0);
  const pos = new Float32Array(count * perSample * 3), nrm = new Float32Array(count * perSample * 3), uv = new Float32Array(count * perSample * 2);
  const idx = new Uint32Array((count - 1) * (perSample - sec0.length) * 6);
  const smp = newSample(); let ii = 0;
  const n2 = new THREE.Vector2(); const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), fn = new THREE.Vector3(), vn = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const s = o.from + i * ds; src.sample(s, smp);
    const sec = typeof o.section === 'function' ? o.section(s) : o.section;
    let base = i * perSample;
    for (let k = 0; k < sec.length; k++) {
      const st = sec[k]; let vAcc = 0;
      for (let j = 0; j < st.length; j++) {
        const [lx, ly] = st[j]; const v = base + j; const o3 = v * 3;
        pos[o3] = smp.pos.x + smp.left.x * lx; pos[o3 + 1] = (o.absoluteY ? 0 : smp.pos.y + (o.yOff ?? 0)) + ly; pos[o3 + 2] = smp.pos.z + smp.left.z * lx;
        // section normal from neighbouring edges: n = (-dy, dx)
        const a = st[Math.max(0, j - 1)], b = st[Math.min(st.length - 1, j + 1)];
        n2.set(-(b[1] - a[1]), b[0] - a[0]); if (n2.lengthSq() < 1e-12) n2.set(0, 1); n2.normalize();
        nrm[o3] = smp.left.x * n2.x; nrm[o3 + 1] = n2.y; nrm[o3 + 2] = smp.left.z * n2.x;
        if (j > 0) vAcc += Math.hypot(st[j][0] - st[j - 1][0], st[j][1] - st[j - 1][1]);
        uv[v * 2] = s / o.uScale; uv[v * 2 + 1] = vAcc / o.vScale;
      }
      if (i > 0) for (let j = 0; j < st.length - 1; j++) {
        const A = base - perSample + j, B = A + 1, C = base + j, D = C + 1;
        // orient winding to match the analytic normal
        p0.fromArray(pos, A * 3); p1.fromArray(pos, B * 3); p2.fromArray(pos, C * 3);
        fn.subVectors(p2, p0).cross(p1.sub(p0)); vn.fromArray(nrm, A * 3);
        if (fn.dot(vn) >= 0) { idx[ii++] = A; idx[ii++] = C; idx[ii++] = B; idx[ii++] = B; idx[ii++] = C; idx[ii++] = D; }
        else { idx[ii++] = A; idx[ii++] = B; idx[ii++] = C; idx[ii++] = B; idx[ii++] = D; idx[ii++] = C; }
      }
      base += st.length;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx.subarray(0, ii), 1));
  g.computeBoundingSphere();
  return g;
}

/** [from, to] ranges of at most chunkLen metres covering [from, to]. */
export function chunkRanges(from: number, to: number, chunkLen: number): [number, number][] {
  const out: [number, number][] = []; const n = Math.max(1, Math.ceil((to - from) / chunkLen)); const len = (to - from) / n;
  for (let i = 0; i < n; i++) out.push([from + i * len, from + (i + 1) * len]);
  return out;
}

/** Merge geometries into one mesh (disposes the parts). Returns null for empty input. */
export function mergedMesh(geoms: THREE.BufferGeometry[], mat: THREE.Material, shadows: 'cast' | 'receive' | 'both' | 'none' = 'both'): THREE.Mesh | null {
  const parts = geoms.filter(g => g.attributes.position && g.attributes.position.count > 0);
  if (!parts.length) return null;
  const merged = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
  if (!merged) return null;
  if (parts.length > 1) parts.forEach(g => g.dispose());
  merged.computeBoundingSphere();
  const m = new THREE.Mesh(merged, mat);
  m.castShadow = shadows === 'cast' || shadows === 'both'; m.receiveShadow = shadows === 'receive' || shadows === 'both';
  return m;
}

/** Collects instance matrices tagged with a chunk key and emits one frustum-cullable InstancedMesh per chunk. */
export class InstanceBatch {
  private groups = new Map<number, THREE.Matrix4[]>();
  constructor(public geom: THREE.BufferGeometry, public mat: THREE.Material, private chunkLen = 1000) {}
  add(m: THREE.Matrix4, s: number) { const k = Math.floor(s / this.chunkLen); let g = this.groups.get(k); if (!g) { g = []; this.groups.set(k, g); } g.push(m.clone()); }
  /** Position-keyed variant for items not on a track (spatial 2D hash). */
  addAt(m: THREE.Matrix4, x: number, z: number) { this.add(m, (Math.floor(x / this.chunkLen) * 4096 + Math.floor(z / this.chunkLen)) * this.chunkLen); }
  build(shadows: 'cast' | 'receive' | 'both' | 'none' = 'cast'): THREE.InstancedMesh[] {
    const out: THREE.InstancedMesh[] = [];
    for (const ms of this.groups.values()) {
      const im = new THREE.InstancedMesh(this.geom, this.mat, ms.length);
      ms.forEach((m, i) => im.setMatrixAt(i, m)); im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere(); im.castShadow = shadows === 'cast' || shadows === 'both'; im.receiveShadow = shadows === 'receive' || shadows === 'both';
      out.push(im);
    }
    return out;
  }
  get size() { let n = 0; for (const g of this.groups.values()) n += g.length; return n; }
}

const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _p = new THREE.Vector3(), _sc = new THREE.Vector3();
/** Matrix placing a unit object at pos + left*lateral + up*dy, yawed so local +x = track left and local +z = track direction, scaled. */
export function frameMatrix(smp: TrackSample, lateral: number, dy: number, sx = 1, sy = 1, sz = 1, out = new THREE.Matrix4()): THREE.Matrix4 {
  _q.setFromAxisAngle(_up, Math.atan2(-smp.left.z, smp.left.x));
  _p.set(smp.pos.x + smp.left.x * lateral, smp.pos.y + dy, smp.pos.z + smp.left.z * lateral);
  _sc.set(sx, sy, sz);
  return out.compose(_p, _q, _sc);
}

/** Polyline in world space (x, y, z) sampled by arc length, compatible with Track.sample for the ribbon builder. */
export class Polyline implements Sampleable {
  readonly length: number; private cum: number[] = [0];
  constructor(public pts: THREE.Vector3[]) {
    for (let i = 1; i < pts.length; i++) this.cum.push(this.cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    this.length = this.cum[this.cum.length - 1];
  }
  sample(s: number, out?: TrackSample): TrackSample {
    const o = out ?? newSample(); const p = this.pts, c = this.cum;
    s = Math.min(Math.max(s, 0), this.length);
    let lo = 0, hi = c.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] <= s) lo = mid; else hi = mid; }
    const t = c[hi] > c[lo] ? (s - c[lo]) / (c[hi] - c[lo]) : 0;
    o.pos.lerpVectors(p[lo], p[hi], t);
    // tangent: blend of adjacent segment directions for smooth corners
    const dirA = new THREE.Vector3().subVectors(p[hi], p[lo]).setY(0).normalize();
    const j = t < 0.5 ? lo - 1 : hi + 1;
    if (j >= 0 && j < p.length) {
      const dirB = (t < 0.5 ? new THREE.Vector3().subVectors(p[lo], p[j]) : new THREE.Vector3().subVectors(p[j], p[hi])).setY(0).normalize();
      const w = t < 0.5 ? 0.5 - t : t - 0.5; dirA.lerp(dirB, w * 0.8).normalize();
    }
    if (dirA.lengthSq() < 1e-8) dirA.set(0, 0, -1);
    o.tan.copy(dirA); o.left.set(o.tan.z, 0, -o.tan.x);
    return o;
  }
}

/** Canvas-drawn texture helper. */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, repeat = false): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d')!;
  draw(g, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Signed area of a 2D polygon given as [x, z] pairs (positive = counter-clockwise in x-right/z-up maths frame). */
export function signedArea(p: [number, number][]): number {
  let a = 0; for (let i = 0; i < p.length; i++) { const [x0, z0] = p[i], [x1, z1] = p[(i + 1) % p.length]; a += x0 * z1 - x1 * z0; } return a / 2;
}

export function pointInPolygon(x: number, z: number, p: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Flat polygon geometry (triangulated) at height y with world-unit UVs / tile scale. Upward normal. */
export function polygonGeometry(p: [number, number][], y: number, tileM: number): THREE.BufferGeometry | null {
  if (p.length < 3) return null;
  const pts = p.map(([x, z]) => new THREE.Vector2(x, z));
  let tris: number[][];
  try { tris = THREE.ShapeUtils.triangulateShape(pts, []); } catch { return null; }
  if (!tris.length) return null;
  const pos = new Float32Array(p.length * 3), nrm = new Float32Array(p.length * 3), uv = new Float32Array(p.length * 2);
  p.forEach(([x, z], i) => { pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z; nrm[i * 3 + 1] = 1; uv[i * 2] = x / tileM; uv[i * 2 + 1] = z / tileM; });
  const idx: number[] = [];
  const up = signedArea(p) < 0; // choose winding so the face normal points +y (x-right, z-toward-viewer frame)
  for (const t of tris) { if (up) idx.push(t[0], t[1], t[2]); else idx.push(t[0], t[2], t[1]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  // verify orientation with the first triangle and flip if needed
  const a = new THREE.Vector3().fromArray(pos, idx[0] * 3), b = new THREE.Vector3().fromArray(pos, idx[1] * 3), c = new THREE.Vector3().fromArray(pos, idx[2] * 3);
  if (b.sub(a).cross(c.sub(a)).y < 0) { const arr = g.index!.array as Uint16Array | Uint32Array; for (let i = 0; i < arr.length; i += 3) { const t = arr[i + 1]; arr[i + 1] = arr[i + 2]; arr[i + 2] = t; } }
  g.computeBoundingSphere();
  return g;
}

/** Simple deterministic PRNG so the world is identical every load. */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
