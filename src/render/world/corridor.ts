import * as THREE from 'three';
import type { LocalProjection } from '../../core/geo';
import { chunkRanges, InstanceBatch, mergedMesh, pointInPolygon, Polyline, polygonGeometry, ribbon, rng, signedArea, type Section } from './geom';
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

/** Merges geometries per spatial chunk (by bounding-sphere centre) into one mesh per material. */
class ChunkMerger {
  private chunks = new Map<string, THREE.BufferGeometry[]>();
  add(g: THREE.BufferGeometry) { if (!g.boundingSphere) g.computeBoundingSphere(); const c = g.boundingSphere!.center; const k = `${Math.floor(c.x / CHUNK)},${Math.floor(c.z / CHUNK)}`; let a = this.chunks.get(k); if (!a) { a = []; this.chunks.set(k, a); } a.push(g); }
  build(mat: THREE.Material, group: THREE.Group, shadows: 'cast' | 'receive' | 'both' | 'none') { for (const geoms of this.chunks.values()) { const m = mergedMesh(geoms, mat, shadows); if (m) group.add(m); } }
}

function treeGeometry(): THREE.BufferGeometry {
  const crown = new THREE.ConeGeometry(1.9, 4.6, 7); crown.translate(0, 4.4, 0);
  const trunk = new THREE.CylinderGeometry(0.14, 0.2, 2.2, 6); trunk.translate(0, 1.1, 0);
  const paint = (g: THREE.BufferGeometry, c: THREE.Color) => { const n = g.attributes.position.count; const a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  return mergedMesh([paint(crown, new THREE.Color(0x3f6b34)), paint(trunk, new THREE.Color(0x5a4630))], new THREE.MeshBasicMaterial())!.geometry;
}

/**
 * Surrounding infrastructure: other railway lines (ballast + rails), roads (asphalt, centre lines, bridges with piers),
 * water polygons/ribbons and parks with scattered trees. Everything sits on the inferred ground height.
 */
export function buildCorridor(data: CorridorData, proj: LocalProjection, ground: GroundProfile, tex: TextureLibrary, trackMats: TrackworkMaterials, group: THREE.Group) {
  const toXZ = ([lon, lat]: [number, number]): [number, number] => { const [e, n] = proj.toLocal(lon, lat); return [e, -n]; };
  const polyline = (p: [number, number][], dy: number, extra = 0) => {
    const pts: THREE.Vector3[] = [];
    for (const ll of p) { const [x, z] = toXZ(ll); const v = new THREE.Vector3(x, ground.atXZ(x, z) + dy + extra, z); if (!pts.length || pts[pts.length - 1].distanceTo(v) > 0.5) pts.push(v); }
    // smooth heights along the line so roads do not staircase between ground samples
    for (let k = 0; k < 2; k++) for (let i = 1; i < pts.length - 1; i++) pts[i].y = (pts[i - 1].y + pts[i].y * 2 + pts[i + 1].y) / 4;
    return pts.length >= 2 ? new Polyline(pts) : null;
  };
  const asphalt = tex.standard('asphalt', { color: 0x9a9892, roughness: 1 });
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xe6e2d3, roughness: 0.8 });
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x55707c, roughness: 0.12, metalness: 0.35 });
  const deckMat = tex.standard('concrete', { color: 0xb5b2aa, roughness: 0.9 });
  const ballast = new ChunkMerger(), rails = new ChunkMerger(), roads = new ChunkMerger(), lines = new ChunkMerger(), decks = new ChunkMerger(), water = new ChunkMerger(), grass = new ChunkMerger();
  const pierGeom = new THREE.BoxGeometry(1.4, 1, 1.4); pierGeom.translate(0, 0.5, 0);
  const piers = new InstanceBatch(pierGeom, deckMat, CHUNK);
  const trees = new InstanceBatch(treeGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), CHUNK);
  const m = new THREE.Matrix4(); const rand = rng(7);

  // other railways: ballast bed + two rail heads at ground + 0.6
  const railSec: Section = [[[-0.5685, 0], [-0.5685, 0.15], [-0.4985, 0.15], [-0.4985, 0]], [[0.4985, 0], [0.4985, 0.15], [0.5685, 0.15], [0.5685, 0]]];
  for (const r of data.rails ?? []) {
    if (r.tunnel) continue; const pl = polyline(r.p, 0.6); if (!pl) continue;
    for (const [a, b] of chunkRanges(0, pl.length, 1000)) {
      ballast.add(ribbon(pl, { from: a, to: b, step: 6, section: [[[-2.3, -0.45], [-1.8, -0.05], [1.8, -0.05], [2.3, -0.45]]], uScale: 2, vScale: 2 }));
      rails.add(ribbon(pl, { from: a, to: b, step: 6, section: railSec, uScale: 2, vScale: 0.5 }));
    }
  }
  // roads
  for (const r of data.roads ?? []) {
    if (r.tunnel) continue; const w = Math.max(3, r.w ?? 6); const lift = r.bridge ? 6 : 0.05;
    const pl = polyline(r.p, lift); if (!pl) continue;
    for (const [a, b] of chunkRanges(0, pl.length, 1000)) {
      roads.add(ribbon(pl, { from: a, to: b, step: 8, section: [[[-w / 2, 0], [w / 2, 0]]], uScale: 6, vScale: 6 }));
      if (r.k && MAJOR.has(r.k)) lines.add(ribbon(pl, { from: a, to: b, step: 8, section: [[[-0.08, 0.012], [0.08, 0.012]]], uScale: 1, vScale: 1 }));
      if (r.bridge) decks.add(ribbon(pl, { from: a, to: b, step: 8, section: [[[w / 2 + 0.4, -0.02], [w / 2 + 0.4, -1.2], [-w / 2 - 0.4, -1.2], [-w / 2 - 0.4, -0.02]], [[w / 2 + 0.1, -0.02], [w / 2 + 0.1, 1.0], [w / 2 + 0.4, 1.0], [w / 2 + 0.4, -0.02]], [[-w / 2 - 0.4, -0.02], [-w / 2 - 0.4, 1.0], [-w / 2 - 0.1, 1.0], [-w / 2 - 0.1, -0.02]]], uScale: 4, vScale: 4 }));
    }
    if (r.bridge) {
      const smp = pl.sample(0);
      for (let s = 10; s < pl.length; s += 20) {
        pl.sample(s, smp); const gy = ground.atXZ(smp.pos.x, smp.pos.z); const h = smp.pos.y - 1.2 - gy; if (h < 1) continue;
        m.makeScale(1, h, 1).setPosition(smp.pos.x, gy, smp.pos.z); piers.addAt(m, smp.pos.x, smp.pos.z);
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
  // parks / green with scattered trees
  for (const gr of data.green ?? []) {
    const pts = gr.p.map(toXZ); if (pts.length < 3) continue; if (Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.01) pts.pop();
    let cx = 0, cz = 0; for (const [x, z] of pts) { cx += x; cz += z; } cx /= pts.length; cz /= pts.length;
    const gy = ground.atXZ(cx, cz); const g = polygonGeometry(pts, gy + 0.02, 4); if (!g) continue; grass.add(g);
    const area = Math.abs(signedArea(pts)); const want = Math.min(60, Math.floor(area / 220));
    if (want <= 0) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity; for (const [x, z] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z); }
    for (let t = 0, tries = 0; t < want && tries < want * 10; tries++) {
      const x = minX + rand() * (maxX - minX), z = minZ + rand() * (maxZ - minZ); if (!pointInPolygon(x, z, pts)) continue;
      const sc = 0.7 + rand() * 0.6; m.makeRotationY(rand() * Math.PI * 2).scale(new THREE.Vector3(sc, sc, sc)).setPosition(x, gy, z); trees.addAt(m, x, z); t++;
    }
  }
  ballast.build(trackMats.ballast, group, 'receive'); rails.build(trackMats.railBody, group, 'none');
  roads.build(asphalt, group, 'receive'); lines.build(lineMat, group, 'none'); decks.build(deckMat, group, 'both');
  water.build(waterMat, group, 'receive'); grass.build(trackMats.grass, group, 'receive');
  piers.build('both').forEach(o => group.add(o)); trees.build('cast').forEach(o => { o.userData.lod = 2500; group.add(o); });
}
