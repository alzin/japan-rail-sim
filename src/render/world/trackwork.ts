import * as THREE from 'three';
import type { Track } from '../../core/track';
import { chunkRanges, frameMatrix, InstanceBatch, mergedMesh, newSample, ribbon, type Section } from './geom';
import type { GroundProfile, LoopPair } from './ground';
import type { TextureLibrary } from './textures';
import { RAIL_HEAD_HEIGHT } from './dimensions';

export const GAUGE = 1.067;
const CHUNK = 1000;
/** Loops closer than this share one formation (ballast meets at the midline, one deck, no wall between). */
const SHARED_GAP = 14;

export interface TrackworkMaterials {
  railHead: THREE.MeshStandardMaterial; railBody: THREE.MeshStandardMaterial; ballast: THREE.MeshStandardMaterial;
  sleeper: THREE.MeshStandardMaterial; concrete: THREE.MeshStandardMaterial; concreteDark: THREE.MeshStandardMaterial; grass: THREE.MeshStandardMaterial;
}

export function trackworkMaterials(tex: TextureLibrary): TrackworkMaterials {
  return {
    railHead: new THREE.MeshStandardMaterial({ color: 0xcfd2d4, metalness: 0.85, roughness: 0.3 }),
    railBody: (() => { const m = tex.standard('metal', { metalness: 0.35, roughness: 0.78, normalScale: 0.5 }); m.map = null; m.color.set(0x5a4a3c); return m; })(),
    ballast: tex.standard('ballast', { color: 0xa39d93, roughness: 1 }),
    sleeper: tex.standard('concrete', { color: 0xb9b6ae, vertexColors: true, roughness: 0.95 }),
    concrete: tex.standard('concrete', { color: 0xcdcdc9, roughness: 0.9 }),
    concreteDark: tex.standard('concrete', { color: 0x6e6c68, roughness: 0.95 }),
    grass: tex.standard('ballast', { color: 0x6f8a48, roughness: 1, normalScale: 0.5 }),
  };
}

/** JIS 60 kg rail profile (metres): foot 145 mm, head 65 mm, height 174 mm, drawn with the solid on the right. */
function railBodyStrip(c: number): [number, number][] {
  return [[c + 0.0325, RAIL_HEAD_HEIGHT], [c + 0.0325, 0.14], [c + 0.009, 0.125], [c + 0.009, 0.03], [c + 0.0725, 0.012], [c + 0.0725, 0.0],
    [c - 0.0725, 0.0], [c - 0.0725, 0.012], [c - 0.009, 0.03], [c - 0.009, 0.125], [c - 0.0325, 0.14], [c - 0.0325, RAIL_HEAD_HEIGHT]];
}

export type FormationClass = 'ground' | 'viaduct' | 'embank' | 'cut' | 'tunnel';
export interface Run { cls: FormationClass; from: number; to: number }

/** Classify the formation along a loop from structure tags + rail height above the inferred ground. */
export function classifyRuns(track: Track, ground: GroundProfile, step = 5): Run[] {
  const smp = newSample(); const L = track.length; const raw: FormationClass[] = [];
  const n = Math.ceil(L / step);
  for (let i = 0; i < n; i++) {
    const s = i * step; track.sample(s, smp); const dh = smp.pos.y - ground.at(s);
    let c: FormationClass = 'ground';
    if (smp.structure === 'tunnel' && dh < -3) c = 'tunnel';
    else if ((dh > 2.5 && smp.structure !== 'embankment') || (smp.structure === 'bridge' && dh > 1.2)) c = 'viaduct';
    else if (dh > 1.0) c = 'embank';
    else if (dh < -0.9) c = 'cut';
    raw.push(c);
  }
  // runs, absorbing anything shorter than 20 m into its predecessor
  const runs: Run[] = [];
  for (let i = 0; i < n; i++) {
    const last = runs[runs.length - 1];
    if (last && last.cls === raw[i]) last.to = (i + 1) * step; else runs.push({ cls: raw[i], from: i * step, to: (i + 1) * step });
  }
  const merged: Run[] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && r.to - r.from < 20) { last.to = r.to; continue; }
    if (last && last.cls === r.cls) { last.to = r.to; continue; }
    merged.push({ ...r });
  }
  return merged;
}

/** Rails, sleepers and ballast for one loop. `pair.gap(s)` gives the other loop's lateral offset in this frame. */
export function buildPermanentWay(track: Track, pair: LoopPair, mats: TrackworkMaterials, group: THREE.Group) {
  const L = track.length; const half = GAUGE / 2 + 0.0325;
  const variedBallast = mats.ballast.clone(); variedBallast.vertexColors = true;
  const bodySec: Section = [railBodyStrip(-half), railBodyStrip(half)];
  const headSec: Section = [[[-half - 0.0325, RAIL_HEAD_HEIGHT], [-half + 0.0325, RAIL_HEAD_HEIGHT]], [[half - 0.0325, RAIL_HEAD_HEIGHT], [half + 0.0325, RAIL_HEAD_HEIGHT]]];
  const ballastSec = (s: number): Section => {
    const g = Math.abs(pair.gap(s));
    // shoulder toward the other loop shrinks so the two beds meet at the midline instead of overlapping
    const rTop = g < SHARED_GAP ? Math.min(2.1, g / 2 - 0.01) : 2.1, rToe = g < SHARED_GAP ? g / 2 : 2.75;
    const rY = g < SHARED_GAP ? -0.06 : -0.5;
    // section x = track-left; the other loop lies to the right (negative), where the shoulder is shortened
    return [[[-rToe, rY], [-rTop, -0.06], [2.1, -0.06], [2.75, -0.5]]];
  };
  for (const [a, b] of chunkRanges(0, L, CHUNK)) {
    const body = mergedMesh([ribbon(track, { from: a, to: b, step: 3, section: bodySec, uScale: 2, vScale: 0.6 })], mats.railBody, 'cast');
    const head = mergedMesh([ribbon(track, { from: a, to: b, step: 3, section: headSec, uScale: 2, vScale: 0.065 })], mats.railHead, 'receive');
    const ballastGeometry = ribbon(track, { from: a, to: b, step: 4, section: ballastSec, uScale: 2, vScale: 2 });
    const positions = ballastGeometry.getAttribute('position'), colors = new Float32Array(positions.count * 3);
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), z = positions.getZ(i);
      const shade = 0.82 + 0.1 * Math.sin(x * 0.13 + z * 0.07) + 0.055 * Math.sin(x * 0.029 - z * 0.041);
      colors.set([shade, shade * 0.97, shade * 0.92], i * 3);
    }
    ballastGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const bal = mergedMesh([ballastGeometry], variedBallast, 'receive');
    if (body) group.add(body); if (head) group.add(head); if (bal) group.add(bal);
  }
  // sleepers: PC type-3 (2.0 m x 0.25 m x 0.17 m) with four dark fasteners, every 0.625 m (39 per 25 m rail)
  const sl = new THREE.BoxGeometry(2.0, 0.17, 0.25); sl.translate(0, -0.085, 0);
  const paint = (g: THREE.BufferGeometry, r: number, gg: number, b: number) => { const n = g.attributes.position.count; const c = new Float32Array(n * 3); for (let i = 0; i < n; i++) { c[i * 3] = r; c[i * 3 + 1] = gg; c[i * 3 + 2] = b; } g.setAttribute('color', new THREE.BufferAttribute(c, 3)); return g; };
  paint(sl, 1, 1, 1);
  const parts: THREE.BufferGeometry[] = [sl];
  for (const side of [-1, 1]) for (const k of [-1, 1]) { const f = new THREE.BoxGeometry(0.07, 0.06, 0.16); f.translate(side * half + k * 0.11, 0.03, 0); parts.push(paint(f, 0.22, 0.2, 0.19)); }
  const sleeperGeom = mergedMesh(parts, mats.sleeper)!.geometry;
  const batch = new InstanceBatch(sleeperGeom, mats.sleeper, CHUNK);
  const smp = newSample(); const m = new THREE.Matrix4();
  for (let s = 0; s < L; s += 0.625) { track.sample(s, smp); batch.add(frameMatrix(smp, 0, 0, 1, 1, 1, m), s); }
  batch.build('both').forEach(im => { im.userData.lod = 2500; group.add(im); });
}

/** Viaduct decks, parapets, piers, embankment slopes, retaining walls and tunnel linings for one loop. */
export function buildStructures(track: Track, pair: LoopPair, ground: GroundProfile, runs: Run[], mats: TrackworkMaterials, group: THREE.Group, isReference: boolean) {
  const smp = newSample();
  const railY = (s: number) => track.sample(s, smp).pos.y;
  const shared = (s: number) => Math.abs(pair.gap(s)) < SHARED_GAP;
  const rightEdge = (s: number, solo: number) => shared(s) ? -Math.abs(pair.gap(s)) / 2 : -solo;
  const concrete: THREE.BufferGeometry[] = [], grass: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [];
  const pierGeom = new THREE.BoxGeometry(1.3, 1, 1.3); pierGeom.translate(0, 0.5, 0);
  const piers = new InstanceBatch(pierGeom, mats.concrete, CHUNK);
  const portalGeom = new THREE.BoxGeometry(1, 1, 1);
  const portals = new InstanceBatch(portalGeom, mats.concreteDark, CHUNK);
  const m = new THREE.Matrix4();

  const flush = () => {
    const c = mergedMesh(concrete.splice(0), mats.concrete, 'both'); if (c) group.add(c);
    const g = mergedMesh(grass.splice(0), mats.grass, 'receive'); if (g) group.add(g);
    const d = mergedMesh(dark.splice(0), mats.concreteDark, 'none'); if (d) group.add(d);
  };

  for (const run of runs) {
    for (const [a, b] of chunkRanges(run.from, run.to, CHUNK)) {
      if (run.cls === 'viaduct') {
        // deck slab (1.35 m deep) + 1.2 m parapet on the outside; on the shared formation the slab reaches the midline
        concrete.push(ribbon(track, { from: a, to: b, step: 6, absoluteY: true, uScale: 4, vScale: 4, section: s => { const y = railY(s), R = rightEdge(s, 3.6); return [[[3.6, y - 0.55], [3.6, y - 1.9], [R, y - 1.9], [R, y - 0.55]]]; } }));
        concrete.push(ribbon(track, { from: a, to: b, step: 6, absoluteY: true, uScale: 4, vScale: 2, section: s => { const y = railY(s); const sec: Section = [[[3.3, y - 0.55], [3.3, y + 1.2], [3.6, y + 1.2], [3.6, y - 0.55]]]; if (!shared(s)) sec.push([[-3.6, y - 0.55], [-3.6, y + 1.2], [-3.3, y + 1.2], [-3.3, y - 0.55]]); return sec; } }));
        for (let s = a + 10; s < b; s += 20) {
          track.sample(s, smp); const gy = ground.at(s); const top = smp.pos.y - 1.9; const h = top - gy; if (h < 0.5) continue;
          piers.add(frameMatrix(smp, 2.3, gy - smp.pos.y, 1, h, 1, m), s);
          if (!shared(s)) piers.add(frameMatrix(smp, -2.3, gy - smp.pos.y, 1, h, 1, m), s);
          else if (isReference) piers.add(frameMatrix(smp, rightEdge(s, 0), gy - smp.pos.y, 1.2, h, 1.2, m), s);
        }
      } else if (run.cls === 'embank') {
        // 1:1.5 grassed slope from the ballast shoulder down to the ground on the outside (and the inside when separated)
        grass.push(ribbon(track, { from: a, to: b, step: 8, absoluteY: true, uScale: 3, vScale: 3, section: s => {
          const y = railY(s), gy = ground.at(s), dh = Math.max(0.3, y - 0.5 - gy); const w = 2.75 + 1.5 * dh;
          const sec: Section = [[[2.75, y - 0.5], [w, gy]]];
          if (!shared(s)) sec.push([[-w, gy], [-2.75, y - 0.5]]);
          return sec;
        } }));
      } else if (run.cls === 'cut') {
        concrete.push(ribbon(track, { from: a, to: b, step: 6, absoluteY: true, uScale: 3, vScale: 3, section: s => {
          const y = railY(s), gy = Math.max(ground.at(s), y - 0.3);
          const sec: Section = [[[3.3, y - 0.5], [3.3, gy + 0.3], [3.6, gy + 0.3]]];
          if (!shared(s)) sec.push([[-3.6, gy + 0.3], [-3.3, gy + 0.3], [-3.3, y - 0.5]]);
          return sec;
        } }));
      } else if (run.cls === 'tunnel') {
        dark.push(ribbon(track, { from: a, to: b, step: 8, absoluteY: true, uScale: 4, vScale: 4, section: s => {
          const y = railY(s); const sh = shared(s); const R = sh ? rightEdge(s, 0) : -2.5;
          const sec: Section = [[[2.5, y - 0.5], [2.5, y + 4.7], [R, y + 4.7]]];
          if (!sh) sec[0].push([R, y - 0.5]);
          return sec;
        } }));
      }
    }
    if (run.cls === 'tunnel') {
      for (const s of [run.from, run.to]) {
        track.sample(s, smp); const w = shared(s) ? Math.abs(pair.gap(s)) + 7 : 7; const cx = shared(s) ? -Math.abs(pair.gap(s)) / 2 : 0;
        if (shared(s) && !isReference) continue;
        // portal frame: two pillars and a head beam around the tunnel mouth
        portals.add(frameMatrix(smp, cx + w / 2 - 0.5, 2.3, 1.0, 5.8, 1.2, m), s);
        portals.add(frameMatrix(smp, cx - w / 2 + 0.5, 2.3, 1.0, 5.8, 1.2, m), s);
        portals.add(frameMatrix(smp, cx, 5.9, w, 1.4, 1.2, m), s);
      }
    }
    if (concrete.length + grass.length + dark.length > 24) flush();
  }
  flush();
  piers.build('both').forEach(im => group.add(im));
  portals.build('both').forEach(im => group.add(im));
}
