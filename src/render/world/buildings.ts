import * as THREE from 'three';
import type { LocalProjection } from '../../core/geo';
import { canvasTexture, mergedMesh, polygonGeometry, rng, signedArea } from './geom';
import type { GroundProfile } from './ground';
import type { TextureLibrary } from './textures';

export interface BuildingFootprint { h: number; p: [number, number][] }

const FLOOR = 3.2;   // window row pitch (m)
const BAY = 3.0;     // window column pitch (m)
const TILES = 4;     // facade texture holds 4 x 4 windows so lit windows vary
const CHUNK = 600;

interface Variant { name: string; wall: string; frame: string; glass: string; roughness: number; metalness: number; winW: number; winH: number; sill: boolean }
const VARIANTS: Variant[] = [
  { name: 'white-tile', wall: '#e9e6df', frame: '#b9b6ae', glass: '#3a4652', roughness: 0.75, metalness: 0.05, winW: 0.55, winH: 0.45, sill: true },
  { name: 'beige', wall: '#d8c9ad', frame: '#9e8f77', glass: '#2f3a44', roughness: 0.85, metalness: 0.02, winW: 0.5, winH: 0.42, sill: true },
  { name: 'grey-concrete', wall: '#b4b1aa', frame: '#7c7a75', glass: '#2c343c', roughness: 0.9, metalness: 0.0, winW: 0.6, winH: 0.4, sill: false },
  { name: 'glass-blue', wall: '#5d7d97', frame: '#2d3a45', glass: '#7fa6c4', roughness: 0.25, metalness: 0.55, winW: 0.92, winH: 0.8, sill: false },
];

export interface FacadeMaterials { walls: THREE.MeshStandardMaterial[]; roof: THREE.MeshStandardMaterial }

/** Procedural facades: a 4 x 4 window grid per texture (12 m x 12.8 m), with an emissive map of randomly lit windows for night. */
export function facadeMaterials(tex: TextureLibrary): FacadeMaterials {
  const rand = rng(1234);
  const walls = VARIANTS.map(v => {
    const size = 512; const cw = size / TILES, ch = size / TILES;
    const lit: boolean[] = []; for (let i = 0; i < TILES * TILES; i++) lit.push(rand() < 0.35);
    const draw = (emissive: boolean) => (g: CanvasRenderingContext2D, w: number, h: number) => {
      g.fillStyle = emissive ? '#000' : v.wall; g.fillRect(0, 0, w, h);
      if (!emissive && v.name !== 'glass-blue') { // subtle tile/panel joints
        g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 1; for (let y = 0; y < h; y += ch / 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      }
      for (let r = 0; r < TILES; r++) for (let c = 0; c < TILES; c++) {
        const x0 = c * cw + cw * (1 - v.winW) / 2, y0 = r * ch + ch * (1 - v.winH) / 2 + (v.name === 'glass-blue' ? 0 : ch * 0.08);
        const ww = cw * v.winW, wh = ch * v.winH;
        if (emissive) { if (lit[r * TILES + c]) { g.fillStyle = '#ffe9b8'; g.fillRect(x0 + 2, y0 + 2, ww - 4, wh - 4); } continue; }
        g.fillStyle = v.frame; g.fillRect(x0 - 3, y0 - 3, ww + 6, wh + 6);
        const grad = g.createLinearGradient(0, y0, 0, y0 + wh); grad.addColorStop(0, v.glass); grad.addColorStop(1, shade(v.glass, 1.35));
        g.fillStyle = grad; g.fillRect(x0, y0, ww, wh);
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x0, y0, ww, wh * 0.18);
        if (v.name === 'glass-blue') { g.fillStyle = v.frame; g.fillRect(x0 + ww / 2 - 1, y0, 2, wh); }
        if (v.sill) { g.fillStyle = shade(v.wall, 0.8); g.fillRect(x0 - 5, y0 + wh + 3, ww + 10, 4); }
      }
    };
    const map = canvasTexture(size, size, draw(false), true); const emissiveMap = canvasTexture(size, size, draw(true), true);
    const s = new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughness: v.roughness, metalness: v.metalness, vertexColors: true });
    s.name = v.name; return s;
  });
  const roof = tex.standard('asphalt', { color: 0x76746f, roughness: 1, vertexColors: true, normalScale: 0.5 });
  return { walls, roof };
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16); const r = Math.min(255, ((n >> 16) & 255) * k), g = Math.min(255, ((n >> 8) & 255) * k), b = Math.min(255, (n & 255) * k);
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

/**
 * Extrudes real footprints into textured blocks: walls with world-unit UVs (one window per 3 m x 3.2 m), a 0.5 m
 * parapet, flat roofs, per-building variant and tint, merged per 600 m chunk. Returns the number of buildings built.
 */
export function buildBuildings(list: BuildingFootprint[], proj: LocalProjection, ground: GroundProfile, mats: FacadeMaterials, group: THREE.Group): number {
  const rand = rng(99);
  const wallChunks = new Map<string, THREE.BufferGeometry[][]>(); const roofChunks = new Map<string, THREE.BufferGeometry[]>();
  let count = 0;
  for (const b of list) {
    if (!b.p || b.p.length < 4) continue;
    let pts = b.p.map(([lon, lat]) => { const [e, n] = proj.toLocal(lon, lat); return [e, -n] as [number, number]; });
    if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.01) pts = pts.slice(0, -1);
    if (pts.length < 3) continue;
    if (signedArea(pts) < 0) pts.reverse(); // positive orientation: outward normal = (dz, -dx)
    const h = Math.min(Math.max(b.h, 3), 250);
    let cx = 0, cz = 0; for (const [x, z] of pts) { cx += x; cz += z; } cx /= pts.length; cz /= pts.length;
    const y0 = ground.atXZ(cx, cz) - 0.4; const top = y0 + h + 0.5;
    const r = rand();
    const vi = h > 40 ? (r < 0.6 ? 3 : 0) : r < 0.35 ? 0 : r < 0.6 ? 1 : r < 0.9 ? 2 : 3;
    const tint = 0.86 + rand() * 0.18;
    // walls
    const n = pts.length; const pos = new Float32Array(n * 4 * 3), nrm = new Float32Array(n * 4 * 3), uv = new Float32Array(n * 4 * 2), col = new Float32Array(n * 4 * 3); const idx = new Uint32Array(n * 6);
    let cum = 0;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % n]; const len = Math.hypot(x1 - x0, z1 - z0) || 1e-3;
      const nx = (z1 - z0) / len, nz = -(x1 - x0) / len;
      const v = i * 4; const corners = [[x0, y0, z0, cum, 0], [x1, y0, z1, cum + len, 0], [x1, top, z1, cum + len, h + 0.5], [x0, top, z0, cum, h + 0.5]];
      corners.forEach((c, k) => { const o = (v + k) * 3; pos[o] = c[0]; pos[o + 1] = c[1]; pos[o + 2] = c[2]; nrm[o] = nx; nrm[o + 2] = nz; uv[(v + k) * 2] = c[3] / (BAY * TILES); uv[(v + k) * 2 + 1] = c[4] / (FLOOR * TILES); col[o] = col[o + 1] = col[o + 2] = tint; });
      idx.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
      cum += len;
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); wg.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); wg.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); wg.setAttribute('color', new THREE.BufferAttribute(col, 3)); wg.setIndex(new THREE.BufferAttribute(idx, 1));
    // check winding against the outward normal using the first quad
    { const a = new THREE.Vector3().fromArray(pos, 0), bb = new THREE.Vector3().fromArray(pos, 3), c = new THREE.Vector3().fromArray(pos, 6); const fn = bb.sub(a).cross(c.sub(a)); if (fn.x * nrm[0] + fn.z * nrm[2] < 0) { for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; } } }
    // roof (0.5 m below the wall top -> parapet) plus inward-facing parapet band
    const rg = polygonGeometry(pts, top - 0.5, 6);
    if (rg) {
      const rc = new Float32Array(rg.attributes.position.count * 3); for (let i = 0; i < rc.length; i++) rc[i] = tint * 0.9; rg.setAttribute('color', new THREE.BufferAttribute(rc, 3));
      const pp = new Float32Array(n * 4 * 3), pn = new Float32Array(n * 4 * 3), pu = new Float32Array(n * 4 * 2), pc = new Float32Array(n * 4 * 3); const pi = new Uint32Array(n * 6);
      for (let i = 0; i < n; i++) {
        const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % n]; const len = Math.hypot(x1 - x0, z1 - z0) || 1e-3; const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
        const v = i * 4; const cs = [[x0, top - 0.5, z0], [x1, top - 0.5, z1], [x1, top, z1], [x0, top, z0]];
        cs.forEach((c, k) => { const o = (v + k) * 3; pp[o] = c[0]; pp[o + 1] = c[1]; pp[o + 2] = c[2]; pn[o] = nx; pn[o + 2] = nz; pu[(v + k) * 2] = c[0] / 6; pu[(v + k) * 2 + 1] = c[1] / 6; pc[o] = pc[o + 1] = pc[o + 2] = tint * 0.9; });
        pi.set([v, v + 2, v + 1, v, v + 3, v + 2], i * 6);
      }
      const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pp, 3)); pg.setAttribute('normal', new THREE.BufferAttribute(pn, 3)); pg.setAttribute('uv', new THREE.BufferAttribute(pu, 2)); pg.setAttribute('color', new THREE.BufferAttribute(pc, 3)); pg.setIndex(new THREE.BufferAttribute(pi, 1));
      const key = `${Math.floor(cx / CHUNK)},${Math.floor(cz / CHUNK)}`;
      if (!roofChunks.has(key)) roofChunks.set(key, []); roofChunks.get(key)!.push(rg, pg);
    }
    const key = `${Math.floor(cx / CHUNK)},${Math.floor(cz / CHUNK)}`;
    if (!wallChunks.has(key)) wallChunks.set(key, VARIANTS.map(() => [])); wallChunks.get(key)![vi].push(wg);
    count++;
  }
  for (const perVariant of wallChunks.values()) perVariant.forEach((geoms, vi) => { const mesh = mergedMesh(geoms, mats.walls[vi], 'both'); if (mesh) group.add(mesh); });
  for (const geoms of roofChunks.values()) { const mesh = mergedMesh(geoms, mats.roof, 'both'); if (mesh) group.add(mesh); }
  return count;
}
