import * as THREE from 'three';
import { LocalProjection } from './geo';

export type StructureKind = 'ground' | 'bridge' | 'embankment' | 'tunnel';
export interface RouteStation { code: string; name: string; nameEn: string; nameHira: string; lon: number; lat: number; s: number; doorSide?: 'left' | 'right'; groundEle?: number }
export interface RouteData {
  line: { name: string; nameEn: string; ref: string; operator: string; direction: string; gauge_mm: number; voltage: number; atc: string; lengthM: number; source: string };
  origin: { lon: number; lat: number };
  track: ([number, number, StructureKind, number] | [number, number, StructureKind, number, number])[]; // lon, lat, structure, maxspeed km/h, [ground elevation m (GSI DEM, from scripts/add-elevation.mjs)]
  elevationSource?: string;
  stations: RouteStation[];
}

export interface TrackSample { pos: THREE.Vector3; tan: THREE.Vector3; left: THREE.Vector3; curvature: number; grade: number; structure: StructureKind; maxSpeed: number }

/**
 * Arc-length parameterised closed track built from real OSM geometry.
 * World frame: x = east, y = up, z = -north (Three.js right-handed, y-up).
 */
export class Track {
  readonly length: number;
  readonly step = 2; // metres between samples
  readonly n: number;
  private px: Float32Array; private py: Float32Array; private pz: Float32Array;
  private tx: Float32Array; private tz: Float32Array;
  private curv: Float32Array; private grade: Float32Array;
  private struct: Uint8Array; private vmax: Float32Array;
  private gy: Float32Array; // smoothed ground elevation (m, no structure offset) per sample
  /** True when the route data carries real DEM ground elevation (5th track element). */
  readonly hasElevation: boolean;
  readonly stations: RouteStation[];
  readonly proj: LocalProjection;
  readonly curve: THREE.CatmullRomCurve3;
  static readonly STRUCT: StructureKind[] = ['ground', 'bridge', 'embankment', 'tunnel'];

  constructor(public data: RouteData, proj?: LocalProjection) {
    this.proj = proj ?? new LocalProjection(data.origin);
    const pts: THREE.Vector3[] = [];
    const rawStruct: StructureKind[] = []; const rawV: number[] = []; const rawS: number[] = []; const rawG: number[] = [];
    let acc = 0; let prev: THREE.Vector3 | null = null; let hasElev = data.track.length > 0;
    for (const tp of data.track) {
      const [lon, lat, st, ms] = tp; const ge = tp[4];
      const [e, n] = this.proj.toLocal(lon, lat);
      const p = new THREE.Vector3(e, 0, -n);
      if (prev && prev.distanceTo(p) < 0.5) continue;
      if (prev) acc += prev.distanceTo(p);
      const gOk = typeof ge === 'number' && Number.isFinite(ge);
      if (!gOk) hasElev = false;
      pts.push(p); rawStruct.push(st); rawV.push(ms); rawS.push(acc); rawG.push(gOk ? ge : 0); prev = p;
    }
    if (pts[0].distanceTo(pts[pts.length - 1]) < 1) { pts.pop(); rawStruct.pop(); rawV.pop(); rawS.pop(); rawG.pop(); }
    this.hasElevation = hasElev;
    const loopLen = rawS[rawS.length - 1] + pts[pts.length - 1].distanceTo(pts[0]);
    // Vertical profile: rail level = ground elevation (GSI 5 m DEM, from scripts/add-elevation.mjs) + structure offset:
    // viaduct/bridge +6.5 m, embankment +3.5 m, tunnel -6 m (cut-and-cover), at grade +0.6 m (ballast + rail). Without DEM data the ground is flat at 0.
    const offsetY = (k: StructureKind) => k === 'bridge' ? 6.5 : k === 'embankment' ? 3.5 : k === 'tunnel' ? -6 : 0.6; // tunnel -6 keeps grades under the line's real 34‰ ceiling
    const gRaw = hasElev ? rawG : rawG.map(() => 0);
    const yRaw = rawStruct.map((k, i) => gRaw[i] + offsetY(k));
    // Arc-length moving average over ±150 m -> realistic vertical ramps at structure transitions (no step changes).
    const SMOOTH_HALF = 150;
    const railProfile = Track.smoothLoop(yRaw, rawS, loopLen, SMOOTH_HALF);
    const groundProfile = Track.smoothLoop(gRaw, rawS, loopLen, SMOOTH_HALF);
    pts.forEach((p, i) => { p.y = railProfile.at(rawS[i]); });
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
    this.curve.arcLengthDivisions = pts.length * 20;
    this.length = this.curve.getLength();
    this.n = Math.ceil(this.length / this.step);
    this.px = new Float32Array(this.n); this.py = new Float32Array(this.n); this.pz = new Float32Array(this.n);
    this.tx = new Float32Array(this.n); this.tz = new Float32Array(this.n);
    this.curv = new Float32Array(this.n); this.grade = new Float32Array(this.n);
    this.struct = new Uint8Array(this.n); this.vmax = new Float32Array(this.n); this.gy = new Float32Array(this.n);
    const tmp = new THREE.Vector3();
    const rawTotal = rawS[rawS.length - 1];
    for (let i = 0; i < this.n; i++) {
      const u = i / this.n;
      this.curve.getPointAt(u, tmp); this.px[i] = tmp.x; this.py[i] = tmp.y; this.pz[i] = tmp.z;
      this.curve.getTangentAt(u, tmp); const h = Math.hypot(tmp.x, tmp.z) || 1; this.tx[i] = tmp.x / h; this.tz[i] = tmp.z / h;
      const sRaw = (i * this.step) * (rawTotal / this.length);
      let lo = 0, hi = rawS.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (rawS[mid] < sRaw) lo = mid + 1; else hi = mid; }
      this.struct[i] = Track.STRUCT.indexOf(rawStruct[lo]); this.vmax[i] = rawV[lo];
      this.gy[i] = groundProfile.at((i * this.step) * (loopLen / this.length));
    }
    // signed curvature (+ = left turn) and grade, smoothed over ±30 m
    const K = 15;
    for (let i = 0; i < this.n; i++) {
      const a = (i - K + this.n) % this.n, b = (i + K) % this.n;
      const h0 = Math.atan2(this.tx[a], -this.tz[a]), h1 = Math.atan2(this.tx[b], -this.tz[b]);
      let dh = h1 - h0; while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
      this.curv[i] = -dh / (2 * K * this.step);
      this.grade[i] = (this.py[b] - this.py[a]) / (2 * K * this.step);
    }
    this.stations = data.stations;
  }

  /**
   * Circular arc-length box filter: resample (values at arc positions s on a loop of length loopLen) onto a uniform
   * grid, average over ±halfWindow metres, and return an evaluator for any arc position.
   */
  private static smoothLoop(vals: number[], s: number[], loopLen: number, halfWindow: number): { at(pos: number): number } {
    const cell = 2; const m = Math.max(2, Math.round(loopLen / cell)); const dx = loopLen / m;
    const grid = new Float64Array(m);
    let j = 0;
    for (let k = 0; k < m; k++) {
      const g = k * dx;
      while (j < s.length - 1 && s[j + 1] <= g) j++;
      const s0 = s[j], s1 = j < s.length - 1 ? s[j + 1] : loopLen;
      const v0 = vals[j], v1 = j < s.length - 1 ? vals[j + 1] : vals[0];
      const t = s1 > s0 ? Math.min(1, Math.max(0, (g - s0) / (s1 - s0))) : 0;
      grid[k] = v0 + (v1 - v0) * t;
    }
    const W = Math.min(Math.round(halfWindow / dx), (m - 1) >> 1);
    const pre = new Float64Array(m + 1); for (let k = 0; k < m; k++) pre[k + 1] = pre[k] + grid[k];
    const sm = new Float64Array(m);
    for (let k = 0; k < m; k++) {
      const lo = k - W, hi = k + W; let sum: number;
      if (lo < 0) sum = pre[hi + 1] + (pre[m] - pre[m + lo]);
      else if (hi >= m) sum = (pre[m] - pre[lo]) + pre[hi - m + 1];
      else sum = pre[hi + 1] - pre[lo];
      sm[k] = sum / (2 * W + 1);
    }
    return {
      at(pos: number): number {
        let f = (pos / dx) % m; if (f < 0) f += m;
        const a = Math.floor(f) % m, b = (a + 1) % m, t = f - Math.floor(f);
        return sm[a] + (sm[b] - sm[a]) * t;
      },
    };
  }

  wrap(s: number): number { s %= this.length; return s < 0 ? s + this.length : s; }

  /** Smoothed ground elevation (m, world y) at arc position s, without the structure offset; for terrain placement. */
  groundHeightAt(s: number): number {
    s = this.wrap(s);
    const f = s / this.step; const i = Math.floor(f) % this.n; const j = (i + 1) % this.n; const t = f - Math.floor(f);
    return this.gy[i] + (this.gy[j] - this.gy[i]) * t;
  }

  sample(s: number, out?: TrackSample): TrackSample {
    s = this.wrap(s);
    const f = s / this.step; const i = Math.floor(f) % this.n; const j = (i + 1) % this.n; const t = f - Math.floor(f);
    const o = out ?? { pos: new THREE.Vector3(), tan: new THREE.Vector3(), left: new THREE.Vector3(), curvature: 0, grade: 0, structure: 'ground' as StructureKind, maxSpeed: 90 };
    o.pos.set(this.px[i] + (this.px[j] - this.px[i]) * t, this.py[i] + (this.py[j] - this.py[i]) * t, this.pz[i] + (this.pz[j] - this.pz[i]) * t);
    o.tan.set(this.tx[i] + (this.tx[j] - this.tx[i]) * t, 0, this.tz[i] + (this.tz[j] - this.tz[i]) * t).normalize();
    o.left.set(o.tan.z, 0, -o.tan.x);
    o.curvature = this.curv[i]; o.grade = this.grade[i];
    o.structure = Track.STRUCT[this.struct[i]]; o.maxSpeed = this.vmax[i];
    return o;
  }

  /** Permitted speed (km/h): min(OSM line limit, curve limit for 1067 mm gauge with 105 mm cant + 60 mm deficiency). */
  speedLimit(s: number): number {
    const i = Math.floor(this.wrap(s) / this.step) % this.n;
    const k = Math.abs(this.curv[i]);
    let v = this.vmax[i];
    if (k > 1e-5) { const R = Math.max(1 / k, 160); const vCurve = Math.sqrt(9.81 * R * 0.165 / 1.067) * 3.6; v = Math.min(v, Math.floor(vCurve / 5) * 5); }
    return Math.max(v, 35);
  }
  radiusAt(s: number): number { const i = Math.floor(this.wrap(s) / this.step) % this.n; const k = Math.abs(this.curv[i]); return k > 1e-5 ? 1 / k : Infinity; }
  curvatureAt(s: number): number { return this.curv[Math.floor(this.wrap(s) / this.step) % this.n]; }
  gradeAt(s: number): number { return this.grade[Math.floor(this.wrap(s) / this.step) % this.n]; }

  /** Successive lower speed limits between s and s+dist. */
  limitAhead(s: number, dist: number): { limit: number; at: number }[] {
    const res: { limit: number; at: number }[] = []; let cur = this.speedLimit(s);
    for (let d = 0; d <= dist; d += this.step) { const l = this.speedLimit(s + d); if (l < cur) { res.push({ limit: l, at: d }); cur = l; } }
    return res;
  }

  nextStationIndex(s: number): number {
    s = this.wrap(s);
    for (let i = 0; i < this.stations.length; i++) if (this.stations[i].s > s + 1) return i;
    return 0;
  }
  distanceForward(from: number, to: number): number { let d = this.wrap(to) - this.wrap(from); if (d < 0) d += this.length; return d; }
}
