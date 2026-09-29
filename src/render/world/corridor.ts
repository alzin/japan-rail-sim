import * as THREE from 'three';
import type { LocalProjection } from '../../core/geo';
import type { Track } from '../../core/track';
import { canvasTexture, chunkRanges, InstanceBatch, mergedMesh, newSample, pointInPolygon, Polyline, polygonGeometry, ribbon, rng, signedArea, type Section } from './geom';
import type { GroundProfile } from './ground';
import type { TextureLibrary } from './textures';
import type { TrackworkMaterials } from './trackwork';

/** Schema of public/data/corridor.json (produced by scripts/fetch-corridor). Coordinates are [lon, lat]. */
export interface CorridorData {
  rails?: { p: [number, number][]; name?: string; kind?: string; tunnel?: boolean }[];
  roads?: { p: [number, number][]; w?: number; k?: string; bridge?: boolean; tunnel?: boolean }[];
  water?: { p: [number, number][]; w?: number; line?: boolean }[];
  green?: { p: [number, number][]; k?: string }[];
}

const CHUNK = 600;
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link']);
const KEEP_OUT = 6; // metres either side of a railway / road centreline kept free of trees and piers

/** Merges geometries per spatial chunk (by bounding-sphere centre) into one mesh per material. */
class ChunkMerger {
  private chunks = new Map<string, THREE.BufferGeometry[]>();
  add(g: THREE.BufferGeometry) { if (!g.boundingSphere) g.computeBoundingSphere(); const c = g.boundingSphere!.center; const k = `${Math.floor(c.x / CHUNK)},${Math.floor(c.z / CHUNK)}`; let a = this.chunks.get(k); if (!a) { a = []; this.chunks.set(k, a); } a.push(g); }
  build(mat: THREE.Material, group: THREE.Group, shadows: 'cast' | 'receive' | 'both' | 'none') { for (const geoms of this.chunks.values()) { const m = mergedMesh(geoms, mat, shadows); if (m) group.add(m); } }
}

/** Spatial hash of centreline points; `near` answers "is anything within r metres". */
class KeepOut {
  private cell = 10; private cells = new Map<string, number[]>();
  private key(x: number, z: number) { return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`; }
  add(x: number, z: number) { const k = this.key(x, z); let a = this.cells.get(k); if (!a) { a = []; this.cells.set(k, a); } a.push(x, z); }
  addPolyline(pl: Polyline, step = 4) { const s = pl.sample(0); for (let d = 0; d <= pl.length; d += step) { pl.sample(d, s); this.add(s.pos.x, s.pos.z); } }
  addTrack(t: Track, step = 5) { const s = newSample(); for (let d = 0; d < t.length; d += step) { t.sample(d, s); this.add(s.pos.x, s.pos.z); } }
  near(x: number, z: number, r: number): boolean {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell), n = Math.ceil(r / this.cell), r2 = r * r;
    for (let dx = -n; dx <= n; dx++) for (let dz = -n; dz <= n; dz++) {
      const a = this.cells.get(`${cx + dx},${cz + dz}`); if (!a) continue;
      for (let i = 0; i < a.length; i += 2) if ((a[i] - x) ** 2 + (a[i + 1] - z) ** 2 < r2) return true;
    }
    return false;
  }
}

/** Procedural leafy tree card (trunk + canopy), two variants. Unit quad: 1 wide, 1 tall, base at the bottom. */
function treeTexture(variant: number): THREE.CanvasTexture {
  const rand = rng(31 + variant * 17);
  return canvasTexture(256, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    // trunk
    g.fillStyle = '#5a4630'; g.beginPath(); g.moveTo(w * 0.46, h); g.lineTo(w * 0.54, h); g.lineTo(w * 0.52, h * 0.45); g.lineTo(w * 0.48, h * 0.45); g.closePath(); g.fill();
    // canopy: overlapping leaf blobs, darker in the core, lighter at the rim
    const cx = w / 2, cy = variant === 0 ? h * 0.34 : h * 0.38; const rx = w * (variant === 0 ? 0.46 : 0.42), ry = h * (variant === 0 ? 0.3 : 0.34);
    const cols = variant === 0 ? ['#2f5a2a', '#3b7033', '#4b8a3c', '#6aa24a'] : ['#365f2e', '#4a7d3a', '#5f9445', '#7fb356'];
    for (let i = 0; i < 260; i++) {
      const a = rand() * Math.PI * 2, d = Math.sqrt(rand());
      const x = cx + Math.cos(a) * rx * d, y = cy + Math.sin(a) * ry * d * (variant === 0 ? 1 : 0.9) + (variant === 0 ? 0 : 0);
      const r = w * (0.035 + rand() * 0.05) * (1.1 - 0.4 * d);
      g.fillStyle = cols[Math.min(cols.length - 1, Math.floor((1 - d) * 0.5 * cols.length + rand() * cols.length * 0.6))];
      g.globalAlpha = 0.85 + rand() * 0.15; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  });
}

function treeGeometry(): THREE.BufferGeometry {
  const a = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const b = a.clone().rotateY(Math.PI / 2);
  return mergedMesh([a, b], new THREE.MeshBasicMaterial())!.geometry;
}

/**
 * Surrounding infrastructure: other railway lines (ballast + rails), roads (asphalt, centre lines, bridges with decks
 * and piers), water polygons/ribbons and parks with instanced tree cards. Everything sits on the inferred ground height.
 */
export function buildCorridor(data: CorridorData, proj: LocalProjection, ground: GroundProfile, tracks: Track[], tex: TextureLibrary, trackMats: TrackworkMaterials, group: THREE.Group) {
  const toXZ = ([lon, lat]: [number, number]): [number, number] => { const [e, n] = proj.toLocal(lon, lat); return [e, -n]; };
  const polyline = (p: [number, number][], dy: number) => {
    const pts: THREE.Vector3[] = [];
    for (const ll of p) { const [x, z] = toXZ(ll); const v = new THREE.Vector3(x, ground.atXZ(x, z) + dy, z); if (!pts.length || pts[pts.length - 1].distanceTo(v) > 0.5) pts.push(v); }
    // smooth heights along the line so roads do not staircase between ground samples
    for (let k = 0; k < 2; k++) for (let i = 1; i < pts.length - 1; i++) pts[i].y = (pts[i - 1].y + pts[i].y * 2 + pts[i + 1].y) / 4;
    return pts.length >= 2 ? new Polyline(pts) : null;
  };
  const asphalt = tex.standard('asphalt', { color: 0x9a9892, roughness: 1 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe6e2d3, roughness: 0.8 });
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x55707c, roughness: 0.12, metalness: 0.35 });
  const deckMat = tex.standard('concrete', { color: 0xc6c5c0, roughness: 0.9 });
  const ballast = new ChunkMerger(), rails = new ChunkMerger(), roads = new ChunkMerger(), lines = new ChunkMerger(), decks = new ChunkMerger(), water = new ChunkMerger(), grass = new ChunkMerger();
  const pierGeom = new THREE.BoxGeometry(1.2, 1, 1.2); pierGeom.translate(0, 0.5, 0);
  const piers = new InstanceBatch(pierGeom, deckMat, CHUNK);
  const treeGeom = treeGeometry();
  const treeBatches = [0, 1].map(v => new InstanceBatch(treeGeom, new THREE.MeshStandardMaterial({ map: treeTexture(v), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1 }), CHUNK));
  const m = new THREE.Matrix4(); const rand = rng(7);
  const railKeep = new KeepOut(), roadKeep = new KeepOut();
  for (const t of tracks) railKeep.addTrack(t);

  // other railways: same ballast profile and materials as the main line, rail heads at ground + 0.6
  const railSec: Section = [[[-0.5685, 0], [-0.5685, 0.15], [-0.4985, 0.15], [-0.4985, 0]], [[0.4985, 0], [0.4985, 0.15], [0.5685, 0.15], [0.5685, 0]]];
  for (const r of data.rails ?? []) {
    if (r.tunnel) continue; const pl = polyline(r.p, 0.6); if (!pl) continue;
    railKeep.addPolyline(pl);
    for (const [a, b] of chunkRanges(0, pl.length, 1000)) {
      ballast.add(ribbon(pl, { from: a, to: b, step: 6, section: [[[-2.75, -0.5], [-2.1, -0.06], [2.1, -0.06], [2.75, -0.5]]], uScale: 2, vScale: 2 }));
      rails.add(ribbon(pl, { from: a, to: b, step: 6, section: railSec, uScale: 2, vScale: 0.5 }));
    }
  }
  // roads
  for (const r of data.roads ?? []) {
    if (r.tunnel) continue; const w = Math.max(3, r.w ?? 6); const lift = r.bridge ? 6 : 0.05;
    const pl = polyline(r.p, lift); if (!pl) continue;
    roadKeep.addPolyline(pl);
    for (const [a, b] of chunkRanges(0, pl.length, 1000)) {
      roads.add(ribbon(pl, { from: a, to: b, step: 8, section: [[[-w / 2, 0], [w / 2, 0]]], uScale: 6, vScale: 6 }));
      if (r.k && MAJOR.has(r.k)) lines.add(ribbon(pl, { from: a, to: b, step: 8, section: [[[-0.08, 0.012], [0.08, 0.012]]], uScale: 1, vScale: 1 }));
      if (r.bridge) {
        // 0.9 m deck slab only 1 m wider than the carriageway, with 1 m x 0.3 m parapets
        const e = w / 2 + 1;
        decks.add(ribbon(pl, { from: a, to: b, step: 8, uScale: 4, vScale: 4, section: [
          [[e, -0.02], [e, -0.9], [-e, -0.9], [-e, -0.02]],
          [[e - 0.3, -0.02], [e - 0.3, 1.0], [e, 1.0], [e, -0.02]],
          [[-e, -0.02], [-e, 1.0], [-e + 0.3, 1.0], [-e + 0.3, -0.02]],
        ] }));
      }
    }
    if (r.bridge) {
      // pier pairs under the deck edges every 20 m, never on a railway
      const smp = pl.sample(0);
      for (let s = 10; s < pl.length; s += 20) {
        pl.sample(s, smp);
        for (const lat of [w / 2 - 0.2, -(w / 2 - 0.2)]) {
          const x = smp.pos.x + smp.left.x * lat, z = smp.pos.z + smp.left.z * lat;
          if (railKeep.near(x, z, KEEP_OUT)) continue;
          const gy = ground.atXZ(x, z); const h = smp.pos.y - 0.9 - gy; if (h < 1) continue;
          m.makeScale(1, h, 1).setPosition(x, gy, z); piers.addAt(m, x, z);
        }
      }
    }
  }
  // water
  for (const wtr of data.water ?? []) {
    if (wtr.line) { const pl = polyline(wtr.p, -0.5); if (!pl) continue; const w = Math.max(2, wtr.w ?? 6); for (const [a, b] of chunkRanges(0, pl.length, 1000)) water.add(ribbon(pl, { from: a, to: b, step: 10, section: [[[-w / 2, 0], [w / 2, 0]]], uScale: 20, vScale: 20 })); continue; }
    const pts = wtr.p.map(toXZ); if (pts.length < 3) continue; if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.01) pts.pop();
    let cx = 0, cz = 0; for (const [x, z] of pts) { cx += x; cz += z; } cx /= pts.length; cz /= pts.length;
    const g = polygonGeometry(pts, ground.atXZ(cx, cz) - 0.5, 20); if (g) water.add(g);
  }
  // parks / green with scattered tree cards (6-9 m tall), kept 6 m clear of every railway and road centreline
  for (const gr of data.green ?? []) {
    const pts = gr.p.map(toXZ); if (pts.length < 3) continue; if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.01) pts.pop();
    let cx = 0, cz = 0; for (const [x, z] of pts) { cx += x; cz += z; } cx /= pts.length; cz /= pts.length;
    const gy = ground.atXZ(cx, cz); const g = polygonGeometry(pts, gy + 0.02, 4); if (!g) continue; grass.add(g);
    const area = Math.abs(signedArea(pts)); const want = Math.min(60, Math.floor(area / 220));
    if (want <= 0) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity; for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    for (let t = 0, tries = 0; t < want && tries < want * 10; tries++) {
      const x = minX + rand() * (maxX - minX), z = minZ + rand() * (maxZ - minZ); if (!pointInPolygon(x, z, pts)) continue;
      if (railKeep.near(x, z, KEEP_OUT) || roadKeep.near(x, z, KEEP_OUT)) continue;
      const h = 6 + rand() * 3, wdt = h * (0.6 + rand() * 0.2);
      m.makeRotationY(rand() * Math.PI).scale(new THREE.Vector3(wdt, h, wdt)).setPosition(x, ground.atXZ(x, z), z);
      treeBatches[rand() < 0.5 ? 0 : 1].addAt(m, x, z); t++;
    }
  }
  ballast.build(trackMats.ballast, group, 'receive'); rails.build(trackMats.railBody, group, 'none');
  roads.build(asphalt, group, 'receive'); lines.build(lineMat, group, 'none'); decks.build(deckMat, group, 'both');
  water.build(waterMat, group, 'receive'); grass.build(trackMats.grass, group, 'receive');
  piers.build('both').forEach(o => group.add(o));
  for (const tb of treeBatches) tb.build('cast').forEach(o => { o.userData.lod = 2500; group.add(o); });
}
