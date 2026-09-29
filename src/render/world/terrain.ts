import * as THREE from 'three';
import type { Track } from '../../core/track';
import { chunkRanges, mergedMesh, newSample, ribbon, type Section } from './geom';
import type { GroundProfile, LoopPair } from './ground';
import type { TextureLibrary } from './textures';
import type { Run } from './trackwork';

const HALF = 120; // metres of terrain ribbon either side of the formation
const SKIRT = 60; // extra width sloping down to the far plane

/**
 * Terrain: a ribbon following the reference loop (covering both loops), at inferred ground height, trenching down
 * to the trackbed between the retaining walls in cuttings, plus a far plane at the mean elevation for the horizon.
 */
export function buildTerrain(outer: Track, pair: LoopPair, ground: GroundProfile, runs: Run[], tex: TextureLibrary, group: THREE.Group) {
  const mat = tex.standard('asphalt', { color: 0x7e7c76, roughness: 1, vertexColors: true, normalScale: 0.4 });
  const smp = newSample(); const DROP = 0.35;
  const cls = (s: number) => { for (const r of runs) if (s >= r.from && s < r.to) return r.cls; return 'ground'; };
  // 12-point section, right (negative) to left (positive): skirt, ±HALF, green band, verge, trench, verge, green band, ±HALF, skirt
  const section = (s: number): Section => {
    const gy = ground.at(s); const g = Math.abs(pair.gap(s)); const c = cls(s);
    outer.sample(s, smp); const bed = Math.min(smp.pos.y, pair.innerY(s)) - 0.6;
    const trench = c === 'cut' && bed < gy - 0.3;
    const bedY = trench ? bed : gy; const far = gy - DROP;
    const R = -(g + 3.5), Lc = 3.5;
    return [[
      [-(g + HALF + SKIRT), far], [-(g + HALF), gy], [-(g + 45), gy], [-(g + 12), gy], [R, gy], [R, bedY],
      [Lc, bedY], [Lc, gy], [12, gy], [45, gy], [HALF, gy], [HALF + SKIRT, far],
    ]];
  };
  // colour per section point: urban grey far out, greener band at 12-45 m, dark gravel/asphalt verge beside the formation
  const far0 = new THREE.Color(1, 1, 0.98), green = new THREE.Color(0.82, 1.0, 0.66), verge = new THREE.Color(0.92, 0.92, 0.9), bed = new THREE.Color(0.78, 0.78, 0.78);
  const cols = [far0, far0, green, verge, bed, bed, bed, bed, verge, green, far0, far0];
  for (const [a, b] of chunkRanges(0, outer.length, 1000)) {
    const g = ribbon(outer, { from: a, to: b, step: 20, absoluteY: true, uScale: 8, vScale: 8, section });
    const n = g.attributes.position.count; const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const c = cols[i % 12]; col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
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
