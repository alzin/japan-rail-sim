import * as THREE from 'three';
import type { Track } from '../../core/track';
import type { TextureLibrary } from './textures';
import { canvasTexture, chunkRanges, frameMatrix, InstanceBatch, mergedMesh, newSample, ribbon, rng } from './geom';

/** Procedural maintenance detail follows the real rail alignment, not invented landmark coordinates. */
export function buildCorridorDetail(track: Track, tex: TextureLibrary, group: THREE.Group) {
  const shinagawa = track.stations.find(s => s.code === 'JY25'), osaki = track.stations.find(s => s.code === 'JY24');
  if (!shinagawa || !osaki) return;
  const from = shinagawa.s - 150, to = shinagawa.s + track.distanceForward(shinagawa.s, osaki.s) + 150;
  const dark = new THREE.MeshStandardMaterial({ color: 0x474b46, roughness: 0.88 });
  const concrete = tex.standard('concrete', { color: 0x848781, roughness: 0.97, normalScale: 0.35 });
  const galvanized = new THREE.MeshStandardMaterial({ color: 0x90968c, roughness: 0.66, metalness: 0.4 });
  const green = new THREE.MeshStandardMaterial({ color: 0x4b5d32, roughness: 1, side: THREE.DoubleSide });
  const shoulderSoil = tex.standard('ballast', { color: 0x716b5c, roughness: 1, normalScale: 0.3 });
  const meshTex = canvasTexture(64, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h); g.strokeStyle = '#8b938b'; g.lineWidth = 1.2;
    for (let x = -64; x <= 128; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 64, h); g.stroke(); g.beginPath(); g.moveTo(x, 0); g.lineTo(x - 64, h); g.stroke(); }
  }, true); meshTex.repeat.set(5, 3);
  const fenceMat = new THREE.MeshStandardMaterial({ map: meshTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7, metalness: 0.25 });
  const pole = new InstanceBatch(new THREE.BoxGeometry(0.07, 1.7, 0.07).translate(0, 0.85, 0), galvanized, 250);
  const fence = new InstanceBatch(new THREE.PlaneGeometry(5.0, 1.45).rotateY(Math.PI / 2).translate(0, 0.9, 0), fenceMat, 250);
  const cabinet = new InstanceBatch(new THREE.BoxGeometry(0.6, 1.1, 0.45).translate(0, 0.55, 0), galvanized, 250);
  const drain = new InstanceBatch(new THREE.BoxGeometry(0.48, 0.045, 0.64), dark, 250);
  const grassGeom = mergedMesh([new THREE.PlaneGeometry(0.27, 0.32).translate(0, 0.15, 0), new THREE.PlaneGeometry(0.23, 0.27).rotateY(Math.PI / 2).translate(0, 0.12, 0)], green)!.geometry;
  const weeds = new InstanceBatch(grassGeom, green, 250);
  const matrix = new THREE.Matrix4(), sample = newSample(), random = rng(25024);
  for (const [a, b] of chunkRanges(from, to, 250)) {
    const detail = new THREE.Group(); detail.userData.lod = 850; detail.userData.center = track.sample((a + b) / 2).pos;
    if (track.sample((a + b) / 2).structure !== 'tunnel') {
      // Drain channels have a dark recessed bed with concrete lips; segmented cable covers follow the track.
      detail.add(mergedMesh([ribbon(track, { from: a, to: b, step: 4, section: [[[2.62, -0.41], [2.93, -0.41]]], uScale: 3, vScale: 0.3 })], dark, 'receive')!);
      detail.add(mergedMesh([ribbon(track, { from: a, to: b, step: 4, section: [[[2.56, -0.3], [2.62, -0.3], [2.62, -0.44]], [[2.93, -0.44], [2.93, -0.3], [3.02, -0.3]], [[2.15, -0.04], [2.4, -0.04], [2.4, -0.17]]], uScale: 0.65, vScale: 0.4 })], concrete, 'both')!);
      const patches: THREE.BufferGeometry[] = [];
      for (let s = a + random() * 12; s < b; s += 18 + random() * 17) {
        const edge = 2.4 + random() * 0.08, width = 0.1 + random() * 0.12;
        const shoulderY = (lateral: number) => -0.06 - (lateral - 2.1) * 0.44 / 0.65 + 0.008;
        patches.push(ribbon(track, { from: s, to: Math.min(b, s + 4 + random() * 6), step: 2,
          section: [[[edge, shoulderY(edge)], [edge + width, shoulderY(edge + width)]]], uScale: 0.6, vScale: 0.6 }));
      }
      const patchMesh = mergedMesh(patches, shoulderSoil, 'receive'); if (patchMesh) detail.add(patchMesh);
      group.add(detail);
    }
  }
  for (let s = from; s < to; s += 5) {
    track.sample(s, sample); if (sample.structure === 'tunnel') continue;
    // Perimeter fences are kept off station platforms and viaduct parapets.
    if (sample.structure === 'ground' && track.stations.every(st => Math.min(track.distanceForward(s, st.s), track.distanceForward(st.s, s)) > 125)) {
      pole.add(frameMatrix(sample, 3.2, -0.5, 1, 1, 1, matrix), s);
      track.sample(s + 2.5, sample); fence.add(frameMatrix(sample, 3.2, -0.5, 1, 1, 1, matrix), s);
    }
    track.sample(s, sample);
    if (Math.floor(s / 5) % 8 === 0) drain.add(frameMatrix(sample, 2.78, -0.27, 1, 1, 1, matrix), s);
    if (Math.floor(s / 5) % 22 === 0) cabinet.add(frameMatrix(sample, 3.4, -0.35, 1, 1, 1, matrix), s);
    for (let i = 0; i < 2; i++) if (random() > 0.25) {
      const scale = 0.6 + random();
      weeds.add(frameMatrix(sample, 2.78 + random() * 0.3, -0.48, scale, scale, scale, matrix), s);
    }
  }
  for (const batch of [pole, fence, cabinet, drain, weeds]) for (const mesh of batch.build(batch === fence || batch === weeds ? 'none' : 'both')) {
    mesh.userData.lod = batch === weeds ? 300 : 750; group.add(mesh);
  }
}
