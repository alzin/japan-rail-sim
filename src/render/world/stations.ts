import * as THREE from 'three';
import type { RouteStation, Track } from '../../core/track';
import { canvasTexture, frameMatrix, InstanceBatch, mergedMesh, newSample, ribbon, type Section } from './geom';
import type { LoopPair } from './ground';
import type { TextureLibrary } from './textures';
import type { StationActivity } from './activity';
import { PLATFORM_SURFACE_HEIGHT as PLAT_H, RAIL_HEAD_HEIGHT } from './dimensions';

const PLATFORM_LEN = 230;      // 11 x 20 m cars + margin
const EDGE = 1.5;              // platform edge from track centre (JR narrow gauge: 1485 mm)
const CAR = 20, DOOR_W = 1.3, DOOR0 = 2.77, DOOR_PITCH = 4.82; // E235-0: 4 doors per side, 4.82 m pitch
const TRAIN_FRONT = 110;       // stop position: train front at station.s + 110 m
const DOOR_LINE = -(EDGE + 0.35); // platform-door centre line: 0.35 m behind the edge (clear of the 2.95 m car body)
const YAMANOTE_GREEN = '#80c241';

export interface StationMaterials {
  paving: THREE.MeshStandardMaterial; tactile: THREE.MeshStandardMaterial; roof: THREE.MeshStandardMaterial; steel: THREE.MeshStandardMaterial;
  panel: THREE.MeshStandardMaterial; glass: THREE.MeshPhysicalMaterial; light: THREE.MeshStandardMaterial; bench: THREE.MeshStandardMaterial; concrete: THREE.MeshStandardMaterial;
}

export function stationMaterials(tex: TextureLibrary): StationMaterials {
  return {
    paving: tex.standard('paving', { color: 0xd9d6cf, roughness: 0.9 }),
    tactile: new THREE.MeshStandardMaterial({ color: 0xf0c419, roughness: 0.55, emissive: 0x3a2c00, emissiveIntensity: 0.3 }),
    roof: new THREE.MeshStandardMaterial({ color: 0xb4b8bc, roughness: 0.5, metalness: 0.45, side: THREE.DoubleSide }),
    steel: new THREE.MeshStandardMaterial({ color: 0x8c9198, roughness: 0.5, metalness: 0.5 }),
    panel: new THREE.MeshStandardMaterial({ map: panelTexture(), roughness: 0.45, metalness: 0.25 }),
    glass: new THREE.MeshPhysicalMaterial({ color: 0xcfe3ee, roughness: 0.08, metalness: 0.05, transparent: true, opacity: 0.38, transmission: 0, side: THREE.DoubleSide, depthWrite: false }),
    light: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xf6f8ff, emissiveIntensity: 1.8, roughness: 0.3 }),
    bench: new THREE.MeshStandardMaterial({ color: 0x4a5d73, roughness: 0.6, metalness: 0.2 }),
    concrete: tex.standard('facade', { color: 0xd8cfc4, roughness: 0.9, normalScale: 0.6 }),
  };
}

/** JR East style hanging station name board. */
export function makeSignTexture(st: RouteStation): THREE.CanvasTexture {
  return canvasTexture(1024, 256, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    g.fillStyle = YAMANOTE_GREEN; g.fillRect(0, h - 40, w, 40);
    g.fillStyle = '#e8e8e8'; g.fillRect(0, h - 44, w, 4);
    // kanji
    g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.font = '700 118px "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif'; g.fillText(st.name, w / 2 + 40, 132);
    // hiragana
    g.font = '500 40px "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", "Meiryo", sans-serif'; g.fillStyle = '#222'; g.fillText(st.nameHira ?? '', w / 2 + 40, 182);
    // romaji
    g.font = '600 34px "Helvetica Neue", "Segoe UI", Arial, sans-serif'; g.fillStyle = '#333'; g.fillText(st.nameEn.toUpperCase(), w / 2 + 40, 28 + 8);
    // station number badge (line colour ring, JY code)
    const bx = 24, by = 40, bw = 150, bh = 150;
    g.fillStyle = YAMANOTE_GREEN; g.beginPath(); g.roundRect(bx, by, bw, bh, 22); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.roundRect(bx + 14, by + 14, bw - 28, bh - 28, 14); g.fill();
    g.fillStyle = '#111'; g.font = '700 42px "Helvetica Neue", Arial, sans-serif'; g.fillText('JY', bx + bw / 2, by + 62);
    g.font = '700 66px "Helvetica Neue", Arial, sans-serif'; g.fillText((st.code ?? '').replace('JY', ''), bx + bw / 2, by + 128);
    // small arrows hinting the line continues both ways
    g.fillStyle = '#666'; g.font = '30px Arial, sans-serif'; g.textAlign = 'left'; g.fillText('◀', 200, h - 60); g.textAlign = 'right'; g.fillText('▶', w - 20, h - 60);
  });
}

/** Fixed platform-door panel: light grey housing, glazed upper window, Yamanote green band. */
function panelTexture(): THREE.CanvasTexture {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#e4e7ea'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#c9cdd1'; g.fillRect(0, h - 22, w, 22); g.fillRect(0, 0, w, 10);
    const grad = g.createLinearGradient(0, 30, 0, 130); grad.addColorStop(0, '#5b6b78'); grad.addColorStop(1, '#8ea3b3');
    g.fillStyle = '#b8bcc0'; g.fillRect(10, 24, w - 20, 116); g.fillStyle = grad; g.fillRect(16, 30, w - 32, 104);
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.fillRect(16, 30, w - 32, 22);
    g.fillStyle = YAMANOTE_GREEN; g.fillRect(0, 150, w, 26);
  }, true);
}

function stopMarkerTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 160, (g, w, h) => {
    g.fillStyle = '#f5c400'; g.fillRect(0, 0, w, h); g.strokeStyle = '#111'; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = '#111'; g.beginPath(); g.moveTo(w / 2, 30); g.lineTo(w / 2 - 34, 78); g.lineTo(w / 2 + 34, 78); g.closePath(); g.fill();
    g.font = 'bold 56px "Helvetica Neue", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('11', w / 2, 118);
  });
}

/** Door centre positions (arc length) for a train whose front is at `front`, running in +s direction. */
function doorPositions(front: number): number[] {
  const out: number[] = [];
  for (let car = 0; car < 11; car++) for (let k = 0; k < 4; k++) out.push(front - car * CAR - (DOOR0 + DOOR_PITCH * k));
  return out.sort((a, b) => a - b);
}

/**
 * Island platforms between the loops with paving, tactile strips, chest-height platform doors aligned to the E235 door
 * positions on both faces, canopy with columns and fluorescent strips, benches, stair/overpass boxes, name boards and
 * stop-position markers.
 */
export function buildStations(outer: Track, inner: Track, pair: LoopPair, mats: StationMaterials, group: THREE.Group, activity?: StationActivity) {
  const smp = newSample(); const m = new THREE.Matrix4();
  const stopTex = stopMarkerTexture(); const stopMat = new THREE.MeshBasicMaterial({ map: stopTex, side: THREE.DoubleSide });
  const panelGeom = new THREE.BoxGeometry(0.2, 1.3, 1); panelGeom.translate(0, 0.65, 0);
  const leafGeom = new THREE.BoxGeometry(0.06, 1.12, DOOR_W / 2 - 0.04); leafGeom.translate(0, 0.66, 0);
  const railGeom = mergedMesh([new THREE.BoxGeometry(0.1, 0.08, 0.65).translate(0, 1.24, 0), new THREE.BoxGeometry(0.1, 0.1, 0.65).translate(0, 0.05, 0), new THREE.BoxGeometry(0.1, 1.3, 0.035).translate(0, 0.65, -0.305)], mats.panel)!.geometry;
  const colGeom = new THREE.CylinderGeometry(0.16, 0.16, 3.8, 12); colGeom.translate(0, 1.9, 0);
  const lightGeom = new THREE.BoxGeometry(0.25, 0.1, 1.25);
  const benchGeom = mergedMesh([new THREE.BoxGeometry(0.45, 0.08, 1.8).translate(0, 0.45, 0), new THREE.BoxGeometry(0.08, 0.5, 1.8).translate(-0.2, 0.7, 0), new THREE.BoxGeometry(0.06, 0.45, 0.06).translate(0.15, 0.22, 0.8), new THREE.BoxGeometry(0.06, 0.45, 0.06).translate(0.15, 0.22, -0.8), new THREE.BoxGeometry(0.06, 0.45, 0.06).translate(-0.15, 0.22, 0.8), new THREE.BoxGeometry(0.06, 0.45, 0.06).translate(-0.15, 0.22, -0.8)], mats.bench)!.geometry;
  const postGeom = new THREE.CylinderGeometry(0.04, 0.04, 2.0, 8); postGeom.translate(0, 1.0, 0);

  outer.stations.forEach((st, i) => {
    const focus = st.code === 'JY25' || st.code === 'JY24';
    const grp = new THREE.Group(); grp.userData.station = i; grp.userData.lod = 4000; grp.userData.center = outer.sample(st.s, smp).pos.clone();
    const so = st.s; const inSt = inner.stations.find(x => x.code === st.code); const si = inSt?.s ?? pair.innerS(so);
    const from = so - PLATFORM_LEN / 2, to = so + PLATFORM_LEN / 2;
    const gapAt = (s: number) => Math.max(6.5, Math.abs(pair.gap(s)));
    const innerEdge = (s: number) => -(gapAt(s) - EDGE);
    const yo = (s: number) => outer.sample(s, smp).pos.y; const yi = (s: number) => pair.innerY(s);
    const gMid = gapAt(so); const centre = -gMid / 2;

    // deck with both faces
    const deck = ribbon(outer, { from, to, step: 5, absoluteY: true, uScale: 1.6, vScale: 1.6, section: s => { const e = innerEdge(s), a = yo(s), b = yi(s); return [[[e, b - 0.3], [e, b + PLAT_H], [-EDGE, a + PLAT_H], [-EDGE, a - 0.3]]]; } });
    grp.add(mergedMesh([deck], mats.paving, 'both')!);
    // tactile warning strips 0.6 m from each edge
    const tact = ribbon(outer, { from, to, step: 5, absoluteY: true, uScale: 0.3, vScale: 0.3, section: s => { const e = innerEdge(s), a = yo(s) + PLAT_H + 0.006, b = yi(s) + PLAT_H + 0.006; return [[[-EDGE - 0.9, a], [-EDGE - 0.6, a]], [[e + 0.6, b], [e + 0.9, b]]] as Section; } });
    grp.add(mergedMesh([tact], mats.tactile, 'none')!);
    // canopy (gently arched) with fascia boards on both edges
    const roofFrom = from + 10, roofTo = to - 10;
    const roof = ribbon(outer, { from: roofFrom, to: roofTo, step: 6, absoluteY: true, uScale: 4, vScale: 4, section: s => {
      const a = yo(s) + RAIL_HEAD_HEIGHT + 4.55, e = innerEdge(s) + 0.3, o = -EDGE - 0.3; const w = o - e;
      // Distinct roof silhouettes for the first corridor. Dimensions remain procedural, not surveyed.
      const rise = st.code === 'JY25' ? 0.08 : st.code === 'JY24' ? 0.62 : 0.42;
      return [[[e, a], [e + w * 0.25, a + rise * 0.7], [e + w * 0.5, a + rise], [e + w * 0.75, a + rise * 0.7], [o, a]], [[o, a], [o, a - 0.32]], [[e, a - 0.32], [e, a]]] as Section;
    } });
    grp.add(mergedMesh([roof], mats.roof, 'cast')!);
    // columns every 10 m along the centre line, lights every 6 m in two rows, benches every 20 m
    const cols = new InstanceBatch(colGeom, mats.steel, 1e9), lights = new InstanceBatch(lightGeom, mats.light, 1e9), benches = new InstanceBatch(benchGeom, mats.bench, 1e9);
    for (let s = roofFrom + 5; s < roofTo; s += 10) { outer.sample(s, smp); cols.add(frameMatrix(smp, -gapAt(s) / 2, PLAT_H, 1, 1, 1, m), s); }
    for (let s = roofFrom + 3; s < roofTo; s += 6) { outer.sample(s, smp); const e = innerEdge(s); lights.add(frameMatrix(smp, -EDGE - 1.4, 4.28 + RAIL_HEAD_HEIGHT, 1, 1, 1, m), s); lights.add(frameMatrix(smp, e + 1.4, 4.28 + RAIL_HEAD_HEIGHT, 1, 1, 1, m), s); }
    for (let s = from + 25; s < to - 25; s += 20) { if (Math.abs(s - so) < 8) continue; outer.sample(s, smp); benches.add(frameMatrix(smp, -gapAt(s) / 2 + 1.1, PLAT_H, 1, 1, 1, m), s); }
    [...cols.build('cast'), ...lights.build('none'), ...benches.build('cast')].forEach(o => grp.add(o));

    // platform doors on both faces
    const panels = new InstanceBatch(panelGeom, mats.panel, 1e9);
    const face = (track: Track, sMid: number, loop: 'outer' | 'inner') => {
      const doors = doorPositions(sMid + TRAIN_FRONT); const a = sMid - PLATFORM_LEN / 2 + 0.3, b = sMid + PLATFORM_LEN / 2 - 0.3;
      const leaves = new THREE.InstancedMesh(leafGeom, mats.glass, doors.length * 2);
      const frames = new THREE.InstancedMesh(railGeom, mats.panel, doors.length * 2);
      for (const mesh of [leaves, frames]) {
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.boundingSphere = new THREE.Sphere(track.sample(sMid).pos, 125);
        mesh.receiveShadow = true; grp.add(mesh);
      }
      let cursor = a;
      for (const [di, d] of doors.entries()) {
        const len = (d - DOOR_W / 2) - cursor; if (len > 0.05) { track.sample(cursor + len / 2, smp); panels.add(frameMatrix(smp, DOOR_LINE, PLAT_H, 1, 1, len, m), 0); }
        for (let side = 0; side < 2; side++) {
          track.sample(d + (side === 0 ? -0.325 : 0.325), smp);
          frameMatrix(smp, DOOR_LINE, PLAT_H, 1, 1, 1, m);
          leaves.setMatrixAt(di * 2 + side, m); frames.setMatrixAt(di * 2 + side, m);
        }
        cursor = d + DOOR_W / 2;
      }
      const len = b - cursor; if (len > 0.05) { track.sample(cursor + len / 2, smp); panels.add(frameMatrix(smp, DOOR_LINE, PLAT_H, 1, 1, len, m), 0); }
      // stop-position marker at the train front, facing the driver
      track.sample(sMid + TRAIN_FRONT + 0.6, smp);
      const board = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.5), stopMat);
      board.position.set(smp.pos.x + smp.left.x * (-EDGE - 1.15), smp.pos.y + PLAT_H + 2.15, smp.pos.z + smp.left.z * (-EDGE - 1.15));
      board.lookAt(board.position.clone().sub(smp.tan)); grp.add(board);
      const post = new THREE.Mesh(postGeom, mats.steel); post.position.set(board.position.x, smp.pos.y + PLAT_H, board.position.z); grp.add(post);
      activity?.addFace(track, loop, track.stations.findIndex(x => x.code === st.code), sMid, doors, [leaves, frames], grp);
    };
    face(outer, so, 'outer'); face(inner, si, 'inner');
    panels.build('cast').forEach(o => grp.add(o));

    // stairway enclosure mid-platform and an overpass box across both tracks
    outer.sample(so, smp);
    const stair = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mats.concrete); stair.applyMatrix4(frameMatrix(smp, centre, PLAT_H + 1.75, Math.max(2.5, gMid - 3 - 1.8), 3.5, 10, m)); stair.castShadow = true; grp.add(stair);
    const over = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mats.concrete); over.applyMatrix4(frameMatrix(smp, centre, 7.6 + RAIL_HEAD_HEIGHT, gMid + 12, 3.0, 8, m)); over.castShadow = true; grp.add(over);
    // glazing band on the overpass
    const glaze = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mats.glass); glaze.applyMatrix4(frameMatrix(smp, centre, 7.9 + RAIL_HEAD_HEIGHT, gMid + 12.05, 1.2, 8.05, m)); grp.add(glaze);

    if (focus) {
      // JR East maps show separate north/south circulation at Osaki, and a wide concourse at Shinagawa.
      // Model only that architectural rhythm; the bundled OSM alignment is not a surveyed station model.
      const detail = new THREE.Group(); detail.userData.lod = 1100; detail.userData.center = grp.userData.center;
      const beams = new InstanceBatch(new THREE.BoxGeometry(1, 1, 1), mats.steel, 1e9);
      for (let s = roofFrom; s < roofTo; s += 6) {
        outer.sample(s, smp); beams.add(frameMatrix(smp, -gapAt(s) / 2, 4.35 + RAIL_HEAD_HEIGHT, Math.max(2, gapAt(s) - 3.6), 0.16, 0.14, m), s);
        for (const lateral of [-2.2, innerEdge(s) + 0.7]) beams.add(frameMatrix(smp, lateral, 3.0 + RAIL_HEAD_HEIGHT, 0.085, 2.4, 0.085, m), s);
      }
      // Roof seam, rain gutter and downpipe geometry reads clearly in trackside views.
      for (const lateral of [-1.83, innerEdge(so) + 0.33]) {
        detail.add(mergedMesh([ribbon(outer, { from: roofFrom, to: roofTo, step: 5, section: [[[lateral - 0.08, 4.52 + RAIL_HEAD_HEIGHT], [lateral + 0.08, 4.52 + RAIL_HEAD_HEIGHT]]], uScale: 3, vScale: 0.2 })], mats.steel, 'both')!);
      }
      beams.build('both').forEach(o => detail.add(o));
      const concourseOffsets = st.code === 'JY24' ? [-65, 65] : [-35];
      for (const offset of concourseOffsets) {
        outer.sample(so + offset, smp);
        const bridge = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mats.concrete);
        bridge.applyMatrix4(frameMatrix(smp, centre, 7.3 + RAIL_HEAD_HEIGHT, gMid + (st.code === 'JY25' ? 38 : 22), 2.4, st.code === 'JY25' ? 20 : 11, m));
        bridge.castShadow = true; bridge.receiveShadow = true; detail.add(bridge);
        const band = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mats.glass);
        band.applyMatrix4(frameMatrix(smp, centre, 7.65 + RAIL_HEAD_HEIGHT, gMid + (st.code === 'JY25' ? 38.1 : 22.1), 1.1, st.code === 'JY25' ? 20.1 : 11.1, m)); detail.add(band);
      }
      const platformNumber = canvasTexture(256, 128, g => {
        g.fillStyle = '#242e32'; g.fillRect(0, 0, 256, 128); g.fillStyle = YAMANOTE_GREEN; g.fillRect(0, 112, 256, 16);
        g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '700 70px sans-serif'; g.fillText(st.code === 'JY25' ? '3' : '3・4', 128, 79);
        g.font = '15px sans-serif'; g.fillText('山手線  YAMANOTE LINE', 128, 102);
      });
      const numberMat = new THREE.MeshBasicMaterial({ map: platformNumber, side: THREE.DoubleSide });
      for (const offset of [-80, 35, 80]) {
        outer.sample(so + offset, smp);
        const board = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.9), numberMat);
        board.applyMatrix4(frameMatrix(smp, centre, 3.5 + RAIL_HEAD_HEIGHT, 1, 1, 1, m)); detail.add(board);
      }
      grp.add(detail);
    }

    // hanging name boards every 45 m, merged into one mesh
    const signMat = new THREE.MeshBasicMaterial({ map: makeSignTexture(st), side: THREE.DoubleSide });
    const signs: THREE.BufferGeometry[] = [];
    for (let k = -2; k <= 2; k++) {
      const s = so + k * 45; outer.sample(s, smp);
      const g = new THREE.PlaneGeometry(3.2, 0.8);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), smp.left.clone());
      g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(smp.pos.x + smp.left.x * (-gapAt(s) / 2), smp.pos.y + 3.75 + RAIL_HEAD_HEIGHT, smp.pos.z + smp.left.z * (-gapAt(s) / 2)), q, new THREE.Vector3(1, 1, 1)));
      signs.push(g);
    }
    grp.add(mergedMesh(signs, signMat, 'none')!);
    group.add(grp);
  });
}
