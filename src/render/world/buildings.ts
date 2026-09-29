import * as THREE from 'three';
import type { LocalProjection } from '../../core/geo';
import { canvasTexture, mergedMesh, pointInPolygon, polygonGeometry, rng, signedArea } from './geom';
import type { GroundProfile } from './ground';
import type { TextureLibrary } from './textures';

export interface BuildingFootprint { h: number; p: [number, number][] }

const FLOOR = 3.2;   // window row pitch (m)
const BAY = 3.0;     // window column pitch (m)
const TILES = 8;     // larger nonuniform occupancy pattern, shifted independently for each building
const CHUNK = 600;

interface Variant { name: string; wall: string; frame: string; glass: string; roughness: number; metalness: number; winW: number; winH: number; sill: boolean }
const VARIANTS: Variant[] = [
  { name: 'white-tile', wall: '#e9e6df', frame: '#b9b6ae', glass: '#3a4652', roughness: 0.75, metalness: 0.05, winW: 0.55, winH: 0.45, sill: true },
  { name: 'beige', wall: '#d8c9ad', frame: '#9e8f77', glass: '#2f3a44', roughness: 0.85, metalness: 0.02, winW: 0.5, winH: 0.42, sill: true },
  { name: 'grey-concrete', wall: '#b4b1aa', frame: '#7c7a75', glass: '#2c343c', roughness: 0.9, metalness: 0.0, winW: 0.6, winH: 0.4, sill: false },
  { name: 'glass-blue', wall: '#5d7d97', frame: '#2d3a45', glass: '#7fa6c4', roughness: 0.25, metalness: 0.55, winW: 0.92, winH: 0.8, sill: false },
];

export interface FacadeMaterials { walls: THREE.MeshStandardMaterial[]; roof: THREE.MeshStandardMaterial }

/** Procedural facades: an 8 x 8 window grid per texture, with an emissive map of varied occupancy for night. */
export function facadeMaterials(tex: TextureLibrary): FacadeMaterials {
  const rand = rng(1234);
  const walls = VARIANTS.map(v => {
    const size = 512; const cw = size / TILES, ch = size / TILES;
    const lit: number[] = []; for (let i = 0; i < TILES * TILES; i++) lit.push(rand() < 0.34 ? 0.45 + rand() * 0.55 : 0);
    const draw = (emissive: boolean) => (g: CanvasRenderingContext2D, w: number, h: number) => {
      g.fillStyle = emissive ? '#000' : v.wall; g.fillRect(0, 0, w, h);
      if (!emissive && v.name !== 'glass-blue') { // subtle tile/panel joints
        g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 1; for (let y = 0; y < h; y += ch / 4) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
      }
      for (let r = 0; r < TILES; r++) for (let c = 0; c < TILES; c++) {
        const x0 = c * cw + cw * (1 - v.winW) / 2, y0 = r * ch + ch * (1 - v.winH) / 2 + (v.name === 'glass-blue' ? 0 : ch * 0.08);
        const ww = cw * v.winW, wh = ch * v.winH;
        if (emissive) { if (lit[r * TILES + c]) { g.globalAlpha = lit[r * TILES + c]; g.fillStyle = (r + c) % 3 ? '#ffe0a2' : '#d0e4ef'; g.fillRect(x0 + 2, y0 + 2, ww - 4, wh - 4); g.globalAlpha = 1; } continue; }
        g.fillStyle = v.frame; g.fillRect(x0 - 3, y0 - 3, ww + 6, wh + 6);
        const grad = g.createLinearGradient(0, y0, 0, y0 + wh); grad.addColorStop(0, v.glass); grad.addColorStop(1, shade(v.glass, 1.35));
        g.fillStyle = grad; g.fillRect(x0, y0, ww, wh);
        g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x0, y0, ww, 3); g.fillRect(x0, y0, 3, wh);
        g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x0, y0, ww, wh * 0.18);
        if (v.name === 'glass-blue') { g.fillStyle = v.frame; g.fillRect(x0 + ww / 2 - 1, y0, 2, wh); }
        if (v.sill) { g.fillStyle = shade(v.wall, 0.8); g.fillRect(x0 - 5, y0 + wh + 3, ww + 10, 4); }
      }
    };
    const map = canvasTexture(size, size, draw(false), true); const emissiveMap = canvasTexture(size, size, draw(true), true);
    const bumpMap = canvasTexture(size, size, (g, w, h) => {
      g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, w, h);
      for (let r = 0; r < TILES; r++) for (let c = 0; c < TILES; c++) {
        g.fillStyle = '#454545'; g.fillRect(c * cw + cw * (1 - v.winW) / 2, r * ch + ch * (1 - v.winH) / 2 + (v.name === 'glass-blue' ? 0 : ch * 0.08), cw * v.winW, ch * v.winH);
      }
    }, true); bumpMap.colorSpace = THREE.NoColorSpace;
    const s = new THREE.MeshStandardMaterial({ map, emissiveMap, bumpMap, bumpScale: v.name === 'glass-blue' ? 0.04 : 0.12, emissive: 0xffffff, emissiveIntensity: 0, roughness: v.roughness, metalness: v.metalness, vertexColors: true });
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
export function buildBuildings(list: BuildingFootprint[], proj: LocalProjection, ground: GroundProfile, mats: FacadeMaterials, group: THREE.Group, detailPath: readonly THREE.Vector3[] = []): number {
  const rand = rng(99);
  const wallChunks = new Map<string, THREE.BufferGeometry[][]>(); const roofChunks = new Map<string, THREE.BufferGeometry[]>();
  const detailChunks = new Map<string, THREE.BufferGeometry[]>();
  const detailMat = new THREE.MeshStandardMaterial({ color: 0x9b9c93, metalness: 0.25, roughness: 0.7 });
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
    const uShift = Math.floor(rand() * TILES) / TILES, vShift = Math.floor(rand() * TILES) / TILES;
    // walls
    const n = pts.length; const pos = new Float32Array(n * 4 * 3), nrm = new Float32Array(n * 4 * 3), uv = new Float32Array(n * 4 * 2), col = new Float32Array(n * 4 * 3); const idx = new Uint32Array(n * 6);
    let cum = 0;
    for (let i = 0; i < n; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[(i + 1) % n]; const len = Math.hypot(x1 - x0, z1 - z0) || 1e-3;
      const nx = (z1 - z0) / len, nz = -(x1 - x0) / len;
      const v = i * 4; const corners = [[x0, y0, z0, cum, 0], [x1, y0, z1, cum + len, 0], [x1, top, z1, cum + len, h + 0.5], [x0, top, z0, cum, h + 0.5]];
      corners.forEach((c, k) => { const o = (v + k) * 3; pos[o] = c[0]; pos[o + 1] = c[1]; pos[o + 2] = c[2]; nrm[o] = nx; nrm[o + 2] = nz; uv[(v + k) * 2] = c[3] / (BAY * TILES) + uShift; uv[(v + k) * 2 + 1] = c[4] / (FLOOR * TILES) + vShift; col[o] = col[o + 1] = col[o + 2] = tint; });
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
    // Spend actual silhouette geometry near the first 2 km, keeping distant OSM footprints inexpensive.
    if (detailPath.some(p => (p.x - cx) ** 2 + (p.z - cz) ** 2 < 135 ** 2)) {
      const details = detailChunks.get(key) ?? []; detailChunks.set(key, details);
      if (pointInPolygon(cx, cz, pts)) {
        details.push(new THREE.BoxGeometry(2.2, 1.15, 1.3).translate(cx, top + 0.1, cz));
        details.push(new THREE.BoxGeometry(1.5, 0.1, 0.9).translate(cx, top + 0.73, cz));
        if (h > 20) details.push(new THREE.CylinderGeometry(0.055, 0.055, 4, 6).translate(cx + 1, top + 2, cz));
      }
      for (let j = 0; j < n; j++) {
        const [x0, z0] = pts[j], [x1, z1] = pts[(j + 1) % n];
        const len = Math.hypot(x1 - x0, z1 - z0); if (len < 4 || len > 160) continue;
        const nx = (z1 - z0) / len, nz = -(x1 - x0) / len, angle = -Math.atan2(z1 - z0, x1 - x0);
        const x = (x0 + x1) / 2 + nx * 0.12, z = (z0 + z1) / 2 + nz * 0.12;
        // Projecting floor bands cast real narrow shadows; window recess depth comes from the bump map.
        for (let y = y0 + FLOOR; y < Math.min(top, y0 + 32); y += FLOOR) details.push(new THREE.BoxGeometry(len, 0.12, 0.32).rotateY(angle).translate(x, y, z));
        // Vertical pilasters break the glass-tower silhouette without individual window meshes.
        if (vi === 3) for (let offset = 4; offset < len; offset += 7) {
          details.push(new THREE.BoxGeometry(0.15, h, 0.35).rotateY(angle).translate(x0 + (x1 - x0) * offset / len + nx * 0.1, y0 + h / 2, z0 + (z1 - z0) * offset / len + nz * 0.1));
        }
      }
    }
    if (!wallChunks.has(key)) wallChunks.set(key, VARIANTS.map(() => [])); wallChunks.get(key)![vi].push(wg);
    count++;
  }
  const addCityChunk = (mesh: THREE.Mesh | null) => {
    if (!mesh) return;
    // Fog is opaque by 3.2 km. Keep 600 m headroom, extending it for unusually large chunk bounds.
    // Horizontal distance preserves the same neighborhood when the map camera rises to 2.4 km.
    mesh.userData.lod = Math.max(3800, 3200 + (mesh.geometry.boundingSphere?.radius ?? 600));
    mesh.userData.lodHorizontal = true;
    group.add(mesh);
  };
  for (const perVariant of wallChunks.values()) perVariant.forEach((geoms, vi) => addCityChunk(mergedMesh(geoms, mats.walls[vi], 'both')));
  for (const geoms of roofChunks.values()) addCityChunk(mergedMesh(geoms, mats.roof, 'both'));
  for (const geoms of detailChunks.values()) { const mesh = mergedMesh(geoms, detailMat, 'both'); if (mesh) { mesh.userData.lod = 1100; group.add(mesh); } }
  return count;
}
