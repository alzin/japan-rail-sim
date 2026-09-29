import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { Track } from '../core/track';
import type { LocalProjection } from '../core/geo';

export interface BuildingFootprint { h: number; p: [number, number][] }

/** Builds a ribbon mesh following the track with the given cross-section (x = lateral, y = vertical). */
function ribbon(track: Track, section: [number, number][], from: number, to: number, step: number, color: number, closed = false, yOff = 0): THREE.Mesh {
  const count = Math.ceil((to - from) / step) + 1; const m = section.length;
  const pos = new Float32Array(count * m * 3); const nrm = new Float32Array(count * m * 3);
  const idx: number[] = [];
  const smp = track.sample(from);
  for (let i = 0; i < count; i++) {
    track.sample(from + i * step, smp);
    for (let k = 0; k < m; k++) {
      const [lx, ly] = section[k]; const o = (i * m + k) * 3;
      pos[o] = smp.pos.x + smp.left.x * lx; pos[o + 1] = smp.pos.y + ly + yOff; pos[o + 2] = smp.pos.z + smp.left.z * lx;
      nrm[o] = 0; nrm[o + 1] = 1; nrm[o + 2] = 0;
    }
    if (i > 0) for (let k = 0; k < m - (closed ? 0 : 1); k++) {
      const a = (i - 1) * m + k, b = (i - 1) * m + (k + 1) % m, c = i * m + k, d = i * m + (k + 1) % m;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3)); g.setIndex(idx);
  g.computeVertexNormals();
  // make horizontal surfaces face up regardless of the curve's turning direction
  const nAttr = g.attributes.normal as THREE.BufferAttribute; let sumY = 0; for (let i = 0; i < nAttr.count; i++) sumY += nAttr.getY(i);
  if (sumY < 0) { const arr = g.index!.array; for (let i = 0; i < arr.length; i += 3) { const t = arr[i + 1]; arr[i + 1] = arr[i + 2]; arr[i + 2] = t; } g.index!.needsUpdate = true; g.computeVertexNormals(); }
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.1, side: THREE.DoubleSide }));
  mesh.frustumCulled = true; return mesh;
}

export class World {
  scene = new THREE.Scene();
  sun: THREE.DirectionalLight; sky: Sky;
  trackGroup = new THREE.Group(); sceneryGroup = new THREE.Group(); platformsGroup = new THREE.Group();
  gauge = 1.067;

  constructor(public outer: Track, public inner: Track, public proj: LocalProjection) {
    this.scene.fog = new THREE.Fog(0xcfd8e3, 600, 3200);
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x6b6b5a, 0.9));
    this.sun = new THREE.DirectionalLight(0xfff2dc, 2.2); this.sun.position.set(-800, 1200, -600); this.scene.add(this.sun);
    this.sky = new Sky(); this.sky.scale.setScalar(5500);
    const u = this.sky.material.uniforms; u.turbidity.value = 6; u.rayleigh.value = 1.6; u.mieCoefficient.value = 0.006; u.mieDirectionalG.value = 0.8;
    u.sunPosition.value.copy(this.sun.position).normalize(); this.scene.add(this.sky);
    // ground
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), new THREE.MeshStandardMaterial({ color: 0x8d8b82, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.6; this.scene.add(ground);
    this.scene.add(this.trackGroup, this.sceneryGroup, this.platformsGroup);
    this.buildTrack(outer); this.buildTrack(inner);
    this.buildCatenary(outer, 1); this.buildCatenary(inner, -1);
    this.buildPlatforms();
    this.buildViaducts(outer); this.buildViaducts(inner);
  }

  private buildTrack(track: Track) {
    const L = track.length; const step = 3;
    // ballast bed: 4.4 m top width, 0.35 m high, trapezoid — 60 kg rail on PC sleepers (JR narrow gauge standard)
    this.trackGroup.add(ribbon(track, [[-2.6, -0.45], [-2.0, 0], [2.0, 0], [2.6, -0.45]], 0, L, step, 0x6f6a62));
    // rails: head 65 mm wide, 174 mm tall (JIS 60 kg)
    const half = this.gauge / 2 + 0.0325;
    for (const side of [-1, 1]) {
      const c = side * half;
      this.trackGroup.add(ribbon(track, [[c - 0.0325, 0.0], [c - 0.0325, 0.174], [c + 0.0325, 0.174], [c + 0.0325, 0.0]], 0, L, step, 0x5a5652));
    }
    // sleepers: instanced, every 0.6 m -> 2.4 m in far LOD would need chunks; use 0.6 m (≈57k instances) for now
    const sleeperGeom = new THREE.BoxGeometry(2.4, 0.16, 0.24);
    const sleeperMat = new THREE.MeshStandardMaterial({ color: 0x9a9791, roughness: 0.95 });
    const n = Math.floor(L / 0.6);
    const inst = new THREE.InstancedMesh(sleeperGeom, sleeperMat, n);
    const smp = track.sample(0); const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < n; i++) {
      track.sample(i * 0.6, smp);
      q.setFromUnitVectors(new THREE.Vector3(1, 0, 0), smp.left);
      m.compose(new THREE.Vector3(smp.pos.x, smp.pos.y + 0.0, smp.pos.z), q, new THREE.Vector3(1, 1, 1));
      inst.setMatrixAt(i, m);
    }
    inst.instanceMatrix.needsUpdate = true; inst.frustumCulled = false;
    this.trackGroup.add(inst);
    void up;
  }

  private buildViaducts(track: Track) {
    // Elevated sections: concrete deck slab under the ballast and piers every 20 m where y > 2 m
    const L = track.length; const smp = track.sample(0);
    const pierGeom = new THREE.BoxGeometry(1.6, 1, 1.6); const pierMat = new THREE.MeshStandardMaterial({ color: 0xb9b6ae, roughness: 0.9 });
    const piers: THREE.Matrix4[] = [];
    for (let s = 0; s < L; s += 20) { track.sample(s, smp); if (smp.pos.y > 2.0) { const h = smp.pos.y + 0.5; const m = new THREE.Matrix4(); m.compose(new THREE.Vector3(smp.pos.x, smp.pos.y - 0.6 - h / 2, smp.pos.z), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), smp.left), new THREE.Vector3(1, h, 1)); piers.push(m); } }
    const inst = new THREE.InstancedMesh(pierGeom, pierMat, piers.length); piers.forEach((m, i) => inst.setMatrixAt(i, m)); inst.instanceMatrix.needsUpdate = true; inst.frustumCulled = false;
    this.sceneryGroup.add(inst);
    // deck + parapet walls along the whole line (represents viaduct deck / retaining walls / fence)
    this.sceneryGroup.add(ribbon(track, [[-3.4, -1.2], [-3.4, -0.5], [3.4, -0.5], [3.4, -1.2]], 0, L, 6, 0xa8a49b));
  }

  private buildCatenary(track: Track, side: number) {
    // JR East simple catenary: poles every ~50 m, 5.1 m contact wire height, messenger 6.2 m
    const L = track.length; const smp = track.sample(0);
    const poleGeom = new THREE.CylinderGeometry(0.15, 0.2, 8, 8); const mat = new THREE.MeshStandardMaterial({ color: 0x5b6066, roughness: 0.7, metalness: 0.4 });
    const n = Math.floor(L / 50); const poles = new THREE.InstancedMesh(poleGeom, mat, n); const arms = new THREE.InstancedMesh(new THREE.BoxGeometry(3.6, 0.1, 0.1), mat, n);
    const m = new THREE.Matrix4(); const q = new THREE.Quaternion(); const x = new THREE.Vector3(1, 0, 0);
    const wirePts: number[] = [];
    for (let i = 0; i < n; i++) {
      track.sample(i * 50, smp); q.setFromUnitVectors(x, smp.left);
      const px = smp.pos.x + smp.left.x * 3.2 * side, pz = smp.pos.z + smp.left.z * 3.2 * side;
      m.compose(new THREE.Vector3(px, smp.pos.y + 4, pz), q, new THREE.Vector3(1, 1, 1)); poles.setMatrixAt(i, m);
      m.compose(new THREE.Vector3(smp.pos.x + smp.left.x * 1.6 * side, smp.pos.y + 6.2, smp.pos.z + smp.left.z * 1.6 * side), q, new THREE.Vector3(1, 1, 1)); arms.setMatrixAt(i, m);
    }
    for (let s = 0; s <= L; s += 10) { track.sample(s, smp); wirePts.push(smp.pos.x, smp.pos.y + 5.1, smp.pos.z); }
    poles.instanceMatrix.needsUpdate = true; arms.instanceMatrix.needsUpdate = true; poles.frustumCulled = false; arms.frustumCulled = false;
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
    const wire = new THREE.Line(wg, new THREE.LineBasicMaterial({ color: 0x3a3a3a })); wire.frustumCulled = false;
    this.sceneryGroup.add(poles, arms, wire);
  }

  private makeSignTexture(st: { name: string; nameEn: string; nameHira: string; code: string }): THREE.CanvasTexture {
    const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d')!;
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 1024, 256); g.fillStyle = '#B1CB39'; g.fillRect(0, 210, 1024, 46);
    g.fillStyle = '#111'; g.font = 'bold 120px "Noto Sans JP", "Yu Gothic", sans-serif'; g.textAlign = 'center'; g.fillText(st.name, 512, 130);
    g.font = '44px "Noto Sans JP", sans-serif'; g.fillText(st.nameHira ?? '', 512, 185);
    g.font = 'bold 40px sans-serif'; g.fillStyle = '#222'; g.textAlign = 'left'; g.fillText(st.nameEn, 30, 60);
    g.fillStyle = '#B1CB39'; g.beginPath(); g.roundRect(860, 20, 140, 70, 10); g.fill(); g.fillStyle = '#fff'; g.font = 'bold 44px sans-serif'; g.textAlign = 'center'; g.fillText(st.code ?? '', 930, 72);
    const t = new THREE.CanvasTexture(c); t.anisotropy = 4; return t;
  }

  private buildPlatforms() {
    // Island platform between the loops at every station: 225 m long (11 cars + margin), 1.1 m above rail head, roof at 4.5 m.
    const platMat = new THREE.MeshStandardMaterial({ color: 0xcfcbc2, roughness: 0.95, side: THREE.DoubleSide });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x8e9299, roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
    const doorMat = new THREE.MeshStandardMaterial({ color: 0xe8ebee, roughness: 0.4, metalness: 0.2, transparent: true, opacity: 0.85 });
    const smp = this.outer.sample(0);
    this.outer.stations.forEach((st, i) => {
      // platform lies to the right of outer-loop travel (towards the inner loop); width = gap between loops, clamped
      const inS = this.inner.stations.find(x => x.code === st.code)?.s ?? 0;
      const pIn = this.inner.sample(inS).pos; this.outer.sample(st.s, smp);
      const gap = Math.max(4.5, Math.min(12, new THREE.Vector3().subVectors(pIn, smp.pos).length() - 3.4));
      const width = gap; const offset = -(1.7 + width / 2); // negative left = right side
      const grp = new THREE.Group();
      const len = 225; const segs = 30;
      const deck = ribbon(this.outer, [[offset - width / 2, 0.9], [offset - width / 2, 1.1], [offset + width / 2, 1.1], [offset + width / 2, 0.9]], st.s - len / 2, st.s + len / 2, len / segs, 0xcfcbc2, false);
      deck.material = platMat; grp.add(deck);
      const roof = ribbon(this.outer, [[offset - width / 2 - 0.5, 4.6], [offset + width / 2 + 0.5, 4.6]], st.s - len / 2, st.s + len / 2, len / segs, 0x8e9299); roof.material = roofMat; grp.add(roof);
      // platform doors (Yamanote has full platform-door coverage): low glass fence 1.3 m at platform edge on the outer side
      const fence = ribbon(this.outer, [[offset + width / 2 - 0.05, 1.1], [offset + width / 2 - 0.05, 2.4]], st.s - len / 2, st.s + len / 2, len / segs, 0xffffff); fence.material = doorMat; grp.add(fence);
      // pillars every 15 m
      const pil = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.18, 0.18, 3.5, 8), roofMat, Math.floor(len / 15));
      const m = new THREE.Matrix4();
      for (let k = 0; k < pil.count; k++) { this.outer.sample(st.s - len / 2 + 7.5 + k * 15, smp); m.setPosition(smp.pos.x + smp.left.x * offset, smp.pos.y + 2.85, smp.pos.z + smp.left.z * offset); pil.setMatrixAt(k, m); }
      pil.instanceMatrix.needsUpdate = true; grp.add(pil);
      // hanging station signs every 45 m (double-sided)
      const tex = this.makeSignTexture(st); const signMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      for (let k = -2; k <= 2; k++) {
        this.outer.sample(st.s + k * 45, smp);
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), signMat);
        sign.position.set(smp.pos.x + smp.left.x * offset, smp.pos.y + 3.6, smp.pos.z + smp.left.z * offset);
        sign.lookAt(sign.position.clone().add(smp.left)); grp.add(sign);
      }
      // stop-position marker (停止位置目標) at the front of the train: yellow board on the pole beside the outer track
      this.outer.sample(st.s + 110, smp);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.7), new THREE.MeshBasicMaterial({ color: 0xffd400, side: THREE.DoubleSide }));
      board.position.set(smp.pos.x + smp.left.x * offset * 0.55, smp.pos.y + 2.3, smp.pos.z + smp.left.z * offset * 0.55);
      board.lookAt(board.position.clone().add(smp.tan)); grp.add(board);
      grp.userData.station = i;
      this.platformsGroup.add(grp);
    });
  }

  /** Extrude real building footprints; merged in spatial chunks for culling. */
  addBuildings(list: BuildingFootprint[]) {
    const chunkSize = 800; const chunks = new Map<string, THREE.BufferGeometry[]>();
    const palette = [0xd8d3c8, 0xc9c4bb, 0xe4e0d8, 0xb8b4ad, 0xdedad2, 0xcdc2b0, 0xa9a9a9, 0xe9e2d4];
    let count = 0;
    for (const b of list) {
      if (b.p.length < 4) continue;
      const shape = new THREE.Shape();
      b.p.forEach(([lon, lat], i) => { const [e, n] = this.proj.toLocal(lon, lat); if (i === 0) shape.moveTo(e, -n); else shape.lineTo(e, -n); });
      const h = Math.min(Math.max(b.h, 3), 200);
      const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
      g.rotateX(-Math.PI / 2); // extrude along +y
      // shape was drawn in (x, z) plane with z = -n ; after rotateX(-90°) y=depth, z = -(shape y) => flip back
      g.scale(1, 1, -1);
      const col = new THREE.Color(palette[count % palette.length]);
      const colors = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < colors.length; i += 3) { colors[i] = col.r; colors[i + 1] = col.g; colors[i + 2] = col.b; }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      const [e0, n0] = this.proj.toLocal(b.p[0][0], b.p[0][1]);
      const key = `${Math.floor(e0 / chunkSize)},${Math.floor(-n0 / chunkSize)}`;
      if (!chunks.has(key)) chunks.set(key, []); chunks.get(key)!.push(g); count++;
    }
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.05 });
    for (const geoms of chunks.values()) {
      const merged = mergeGeometries(geoms); if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat); mesh.position.y = -0.55; this.sceneryGroup.add(mesh);
      geoms.forEach(g => g.dispose());
    }
    return count;
  }

  setTimeOfDay(hours: number) {
    // sun elevation/azimuth from clock (Tokyo late September; approximate)
    const t = (hours - 6) / 12; const elev = Math.sin(Math.PI * Math.min(Math.max(t, 0), 1)) * 55 + (t < 0 || t > 1 ? -10 : 2);
    const az = 90 + 180 * t;
    const phi = THREE.MathUtils.degToRad(90 - elev), theta = THREE.MathUtils.degToRad(az);
    const p = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    this.sun.position.copy(p).multiplyScalar(2000); this.sky.material.uniforms.sunPosition.value.copy(p);
    const day = Math.max(0, Math.min(1, (elev + 5) / 20));
    this.sun.intensity = 0.2 + 2.2 * day; (this.scene.fog as THREE.Fog).color.setHSL(0.6, 0.25, 0.35 + 0.5 * day);
  }
}

// mergeGeometries without pulling in the whole utils module typing issues
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
