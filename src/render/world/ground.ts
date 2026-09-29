import type { Track, TrackSample } from '../../core/track';
import { newSample } from './geom';

/**
 * Ground elevation along and around the line.
 * Uses track.groundHeightAt(s) when the Track provides it (future DEM); otherwise the terrain is inferred:
 * on at-grade sections the ground is 0.6 m below the rail, and under viaducts / embankments / tunnels it is
 * interpolated between the neighbouring at-grade sections, so elevated track really is elevated above ground.
 */
export class GroundProfile {
  readonly step = 10;
  private h: Float32Array;
  readonly n: number;
  readonly mean: number; readonly min: number;
  /** Bounding box of the reference loop (world x/z). */
  readonly bbox = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  private coarseIdx: number[] = [];
  // spatial hash of the reference loop for height lookups by position
  private cell = 100; private grid = new Map<string, number[]>();
  private px: Float32Array; private pz: Float32Array;

  constructor(public track: Track) {
    const L = track.length; this.n = Math.ceil(L / this.step);
    this.h = new Float32Array(this.n); this.px = new Float32Array(this.n); this.pz = new Float32Array(this.n);
    const smp = newSample();
    const t = track as unknown as { groundHeightAt?: (s: number) => number };
    const hasDem = typeof t.groundHeightAt === 'function';
    const known = new Uint8Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const s = i * this.step; track.sample(s, smp); this.px[i] = smp.pos.x; this.pz[i] = smp.pos.z;
      if (hasDem) { this.h[i] = t.groundHeightAt!(s); known[i] = 1; }
      else if (smp.structure === 'ground') { this.h[i] = smp.pos.y - 0.6; known[i] = 1; }
    }
    if (!hasDem) {
      // fill gaps by circular linear interpolation between known samples
      let anyKnown = false; for (let i = 0; i < this.n; i++) if (known[i]) { anyKnown = true; break; }
      if (!anyKnown) for (let i = 0; i < this.n; i++) { track.sample(i * this.step, smp); this.h[i] = smp.pos.y - 0.6; }
      else for (let i = 0; i < this.n; i++) {
        if (known[i]) continue;
        let a = i, b = i, da = 0, db = 0;
        while (!known[a]) { a = (a - 1 + this.n) % this.n; da++; }
        while (!known[b]) { b = (b + 1) % this.n; db++; }
        this.h[i] = (this.h[a] * db + this.h[b] * da) / (da + db);
      }
      // gentle smoothing (±50 m) so terrain is not jagged
      const sm = new Float32Array(this.n);
      for (let i = 0; i < this.n; i++) { let acc = 0; for (let k = -5; k <= 5; k++) acc += this.h[(i + k + this.n) % this.n]; sm[i] = acc / 11; }
      this.h = sm;
    }
    let sum = 0, mn = Infinity; for (let i = 0; i < this.n; i++) { sum += this.h[i]; mn = Math.min(mn, this.h[i]); } this.mean = sum / this.n; this.min = mn;
    for (let i = 0; i < this.n; i++) {
      const k = this.key(this.px[i], this.pz[i]); let a = this.grid.get(k); if (!a) { a = []; this.grid.set(k, a); } a.push(i);
      const b = this.bbox; b.minX = Math.min(b.minX, this.px[i]); b.maxX = Math.max(b.maxX, this.px[i]); b.minZ = Math.min(b.minZ, this.pz[i]); b.maxZ = Math.max(b.maxZ, this.pz[i]);
      if (i % 20 === 0) this.coarseIdx.push(i); // every 200 m
    }
  }

  private key(x: number, z: number) { return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`; }

  /** Ground height at arc length s of the reference track. */
  at(s: number): number {
    const f = this.track.wrap(s) / this.step; const i = Math.floor(f) % this.n, j = (i + 1) % this.n, t = f - Math.floor(f);
    return this.h[i] + (this.h[j] - this.h[i]) * t;
  }

  /** Ground height far from the line: nearest 200 m sample of the loop (brute force, for coarse far-terrain vertices). */
  coarseAt(x: number, z: number): number {
    let best = 0, bd = Infinity;
    for (const i of this.coarseIdx) { const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    return this.h[best];
  }

  /** Ground height at a world position: height of the nearest reference sample (search radius ~300 m), else the coarse lookup. */
  atXZ(x: number, z: number): number {
    let best = -1, bd = Infinity;
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    for (let r = 0; r <= 3 && best < 0; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const a = this.grid.get(`${cx + dx},${cz + dz}`); if (!a) continue;
        for (const i of a) { const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
      }
    }
    return best >= 0 ? this.h[best] : this.coarseAt(x, z);
  }
}

/**
 * Relates the two loops: for an arc length on the outer loop, where is the inner loop?
 * Built from station anchors (same station code on both loops) with piecewise-linear interpolation, then refined
 * by a local nearest-point search so the lateral gap is accurate to a few centimetres.
 */
export class LoopPair {
  private anchors: { so: number; si: number }[] = [];
  private cacheS = new Float32Array(0); private cacheG = new Float32Array(0); private cacheSi = new Float32Array(0);
  readonly step = 10;
  private tmp = newSample(); private tmp2 = newSample();

  constructor(public outer: Track, public inner: Track) {
    for (const st of outer.stations) { const m = inner.stations.find(x => x.code === st.code); if (m) this.anchors.push({ so: st.s, si: m.s }); }
    this.anchors.sort((a, b) => a.so - b.so);
    const n = Math.ceil(outer.length / this.step) + 1;
    this.cacheS = new Float32Array(n); this.cacheG = new Float32Array(n); this.cacheSi = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const so = i * this.step; const si = this.refine(so, this.guess(so));
      this.cacheSi[i] = si; this.cacheS[i] = so;
      outer.sample(so, this.tmp); inner.sample(si, this.tmp2);
      // signed lateral offset of the inner track in the outer frame (negative = to the right of outer travel)
      const dx = this.tmp2.pos.x - this.tmp.pos.x, dz = this.tmp2.pos.z - this.tmp.pos.z;
      this.cacheG[i] = dx * this.tmp.left.x + dz * this.tmp.left.z;
    }
  }

  private guess(so: number): number {
    const a = this.anchors; if (a.length < 2) return so;
    let k = 0; while (k < a.length - 1 && a[k + 1].so <= so) k++;
    const A = a[k], B = a[(k + 1) % a.length];
    const dso = (B.so - A.so + this.outer.length) % this.outer.length || this.outer.length;
    // inner runs the opposite direction, so its s decreases as outer's increases
    let dsi = (A.si - B.si + this.inner.length) % this.inner.length; if (dsi === 0) dsi = this.inner.length;
    const t = ((so - A.so + this.outer.length) % this.outer.length) / dso;
    return this.inner.wrap(A.si - dsi * t);
  }

  private refine(so: number, si: number): number {
    this.outer.sample(so, this.tmp); const p = this.tmp.pos;
    let best = si, bd = Infinity;
    for (let d = -60; d <= 60; d += 4) { this.inner.sample(si + d, this.tmp2); const dd = this.tmp2.pos.distanceToSquared(p); if (dd < bd) { bd = dd; best = si + d; } }
    for (let d = -4; d <= 4; d += 0.5) { this.inner.sample(best + d, this.tmp2); const dd = this.tmp2.pos.distanceToSquared(p); if (dd < bd) { bd = dd; best = best + d; } }
    return this.inner.wrap(best);
  }

  /** Signed lateral offset (m) of the inner track in the outer frame at outer arc length so (typically about -3.8 to -12). */
  gap(so: number): number {
    const f = this.outer.wrap(so) / this.step; const i = Math.floor(f), j = Math.min(i + 1, this.cacheG.length - 1), t = f - i;
    return this.cacheG[i] + (this.cacheG[j] - this.cacheG[i]) * t;
  }
  /** Inner arc length nearest to outer arc length so. */
  innerS(so: number): number {
    const f = this.outer.wrap(so) / this.step; const i = Math.floor(f);
    return this.cacheSi[Math.min(i, this.cacheSi.length - 1)];
  }
  /** Inner rail height at outer arc length so. */
  innerY(so: number, out?: TrackSample): number { return this.inner.sample(this.innerS(so), out ?? this.tmp2).pos.y; }
}
