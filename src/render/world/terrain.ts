import * as THREE from 'three';
import type { Track } from '../../core/track';
import { canvasTexture, chunkRanges, mergedMesh, newSample, ribbon, rng, type Section } from './geom';
import type { GroundProfile, LoopPair } from './ground';
import type { TextureLibrary } from './textures';
import type { Run } from './trackwork';

const HALF = 120; // metres of terrain ribbon either side of the formation
const SKIRT = 60; // extra width sloping down to the far plane
const FADE = 30;  // outer band blended into the far-terrain colour so no seam shows
const GROUND_TILE = 1.5; // metres; individual grains are millimetres rather than giant photographic swirls

/** Seamless, bounded microtexture: no baked cracks, stones or other recognizable repeating objects. */
function groundMaterial(vertexColors: boolean): THREE.MeshStandardMaterial {
  const size = 512, random = rng(72419), values = new Uint8Array(size * size);
  for (let i = 0; i < values.length; i++) values[i] = 162 + Math.floor(random() * 37);
  const map = canvasTexture(size, size, (g, w, h) => {
    const pixels = g.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, p = i * 4;
      const coarse = values[Math.floor(y / 3) * 3 * w + Math.floor(x / 3) * 3];
      const value = values[i] * 0.68 + coarse * 0.32;
      pixels.data[p] = value; pixels.data[p + 1] = value - 1; pixels.data[p + 2] = value - 4; pixels.data[p + 3] = 255;
    }
    g.putImageData(pixels, 0, 0);
  }, true);
  // The same tiny grain contrast supplies relief; low bump amplitude avoids sparkling and moire at distance.
  const bump = map.clone(); bump.colorSpace = THREE.NoColorSpace;
  return new THREE.MeshStandardMaterial({ color: 0xa3a299, map, bumpMap: bump, bumpScale: 0.012, roughness: 1, vertexColors });
}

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
export function buildTerrain(outer: Track, pair: LoopPair, ground: GroundProfile, runs: Run[], _tex: TextureLibrary, group: THREE.Group) {
  const mat = groundMaterial(true);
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
  // Neutral urban substrate. Grass appears only in mapped parks and bounded trackside details, never indiscriminately
  // beneath streets/buildings. World-space low-frequency tint breaks repetition without baked large-scale objects.
  const mineralC = new THREE.Color(0.94, 0.96, 0.98), soilC = new THREE.Color(1.03, 1.0, 0.94), bedC = new THREE.Color(0.82, 0.80, 0.76), farC = new THREE.Color(1, 1, 1);
  const kind = ['far', 'far', 'mix', 'mix', 'mix', 'bed', 'bed', 'bed', 'bed', 'mix', 'mix', 'mix', 'far', 'far'];
  const tmp = new THREE.Color();
  for (const [a, b] of chunkRanges(0, outer.length, 1000)) {
    const g = ribbon(outer, { from: a, to: b, step: a < 2500 ? 8 : 20, absoluteY: true, uScale: GROUND_TILE, vScale: GROUND_TILE, section });
    const pos = g.attributes.position as THREE.BufferAttribute; const n = pos.count; const col = new Float32Array(n * 3);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) {
      const k = kind[i % 14];
      if (k === 'far') tmp.copy(farC); else if (k === 'bed') tmp.copy(bedC);
      else { const t = noise2(pos.getX(i) * 0.018, pos.getZ(i) * 0.018) * 0.7 + noise2(pos.getX(i) * 0.09, pos.getZ(i) * 0.09) * 0.3; tmp.copy(soilC).lerp(mineralC, t); }
      uv.setXY(i, pos.getX(i) / GROUND_TILE, pos.getZ(i) / GROUND_TILE);
      col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const m = mergedMesh([g], mat, 'receive'); if (m) group.add(m);
  }
  // far terrain: coarse grid following the loop's DEM profile (nearest 200 m sample), hidden under the ribbon near the line
  const SIZE = 30000, SEG = 200; const b = ground.bbox; const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
  const farGeom = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG); farGeom.rotateX(-Math.PI / 2);
  const fp = farGeom.attributes.position as THREE.BufferAttribute; const fuv = farGeom.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < fp.count; i++) { const x = fp.getX(i) + cx, z = fp.getZ(i) + cz; fp.setXYZ(i, x, ground.coarseAt(x, z) - DROP - 0.05, z); fuv.setXY(i, x / GROUND_TILE, z / GROUND_TILE); }
  farGeom.computeVertexNormals(); farGeom.computeBoundingSphere();
  const farMat = mat.clone(); farMat.vertexColors = false;
  const plane = new THREE.Mesh(farGeom, farMat);
  plane.receiveShadow = true; group.add(plane);
}
