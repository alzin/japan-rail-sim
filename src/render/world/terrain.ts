import * as THREE from 'three';
import type { Track } from '../../core/track';
import { chunkRanges, mergedMesh, newSample, ribbon, type Section } from './geom';
import type { GroundProfile, LoopPair } from './ground';
import type { TextureLibrary } from './textures';
import type { Run } from './trackwork';

const HALF = 120; // metres of terrain ribbon either side of the formation
const SKIRT = 60; // extra width sloping down to the far plane
const FADE = 30;  // outer band blended into the far-terrain colour so no seam shows

/** Smooth value noise in [0, 1] from a hashed lattice. */
function noise2(x: number, z: number): number {
  const h = (i: number, j: number) => { let n = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); n ^= n >>> 16; return (n >>> 0) / 4294967295; };
  const x0 = Math.floor(x), z0 = Math.floor(z), fx = x - x0, fz = z - z0; const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  const a = h(x0, z0), b = h(x0 + 1, z0), c = h(x0, z0 + 1), d = h(x0 + 1, z0 + 1);
  return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}

/**
 * Terrain: a ribbon following the reference loop (covering both loops), at inferred ground height, trenching down
 * to the trackbed between the retaining walls in cuttings, plus a far plane at the mean elevation for the horizon.
 */
export function buildTerrain(outer: Track, pair: LoopPair, ground: GroundProfile, runs: Run[], tex: TextureLibrary, group: THREE.Group) {
  const mat = tex.standard('asphalt', { color: 0x7e7c76, roughness: 1, vertexColors: true, normalScale: 0.4 });
  const smp = newSample(); const DROP = 0.35;
  const cls = (s: number) => { for (const r of runs) if (s >= r.from && s < r.to) return r.cls; return 'ground'; };
  // 14-point section, right (negative) to left (positive): skirt, ±HALF, fade start, mid, verge, trench, verge, mid, fade start, ±HALF, skirt
  const section = (s: number): Section => {
    const gy = ground.at(s); const g = Math.abs(pair.gap(s)); const c = cls(s);
    outer.sample(s, smp); const bed = Math.min(smp.pos.y, pair.innerY(s)) - 0.6;
    const trench = c === 'cut' && bed < gy - 0.3;
    const bedY = trench ? bed : gy; const far = gy - DROP;
    const R = -(g + 3.5), Lc = 3.5;
    return [[
      [-(g + HALF + SKIRT), far], [-(g + HALF), gy], [-(g + HALF - FADE), gy], [-(g + 45), gy], [-(g + 12), gy], [R, gy], [R, bedY],
      [Lc, bedY], [Lc, gy], [12, gy], [45, gy], [HALF - FADE, gy], [HALF, gy], [HALF + SKIRT, far],
    ]];
  };
  // vertex colours: noise-mixed grass / bare soil inside ±90 m, plain far-terrain colour (1,1,1) from ±HALF outwards, so the
  // 30 m band in between interpolates to the far mesh; the trackbed verge is a darker gravel grey.
  const grassC = new THREE.Color(0.62, 0.86, 0.45), soilC = new THREE.Color(1.02, 0.98, 0.92), bedC = new THREE.Color(0.8, 0.8, 0.79), farC = new THREE.Color(1, 1, 1);
  const kind = ['far', 'far', 'mix', 'mix', 'mix', 'bed', 'bed', 'bed', 'bed', 'mix', 'mix', 'mix', 'far', 'far'];
  const tmp = new THREE.Color();
  for (const [a, b] of chunkRanges(0, outer.length, 1000)) {
    const g = ribbon(outer, { from: a, to: b, step: 20, absoluteY: true, uScale: 8, vScale: 8, section });
    const pos = g.attributes.position as THREE.BufferAttribute; const n = pos.count; const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const k = kind[i % 14];
      if (k === 'far') tmp.copy(farC); else if (k === 'bed') tmp.copy(bedC);
      else { const t = noise2(pos.getX(i) * 0.02, pos.getZ(i) * 0.02) * 0.65 + noise2(pos.getX(i) * 0.09, pos.getZ(i) * 0.09) * 0.35; tmp.copy(soilC).lerp(grassC, Math.min(1, Math.max(0, (t - 0.3) * 2.6))); }
      col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = mergedMesh([g], mat, 'receive'); if (m) group.add(m);
  }
  // far terrain: coarse grid following the loop's DEM profile (nearest 200 m sample), hidden under the ribbon near the line
  const SIZE = 30000, SEG = 200; const b = ground.bbox; const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const farGeom = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); farGeom.rotateX(-Math.PI / 2);
  const fp = farGeom.attributes.position as THREE.BufferAttribute; const fuv = farGeom.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < fp.count; i++) { const x = fp.getX(i) + cx, z = fp.getZ(i) + cz; fp.setXYZ(i, x, ground.coarseAt(x, z) - DROP - 0.05, z); fuv.setXY(i, x / 8, z / 8); }
  farGeom.computeVertexNormals(); farGeom.computeBoundingSphere();
  const plane = new THREE.Mesh(farGeom, tex.standard('asphalt', { color: 0x7e7c76, roughness: 1, normalScale: 0.3 }));
  plane.receiveShadow = true; group.add(plane);
}
