import * as THREE from 'three';
import { SLOT, SLOT_COUNT } from './materials';
import { box, boxMinMax, discX, extrudeX, quad, ringShape, roundedRect, shapeAtX, shapeAtZ, shapeOf, tube, v3, type XY } from './geom';

/**
 * JR East E235-0 body dimensions (metres, from the J-TREC / JR East data sheet).
 * Car length 20.0 over couplers, body 19.5, width 2.95, roof 3.62 above rail (4.0 with equipment),
 * floor 1.13 above rail, 4 doors per side 1.3 m wide at a 4.82 m pitch, DT80 bogies 13.8 m apart.
 */
export const DIM = {
  carLength: 20.0, bodyLength: 19.5, halfBody: 9.75,
  width: 2.95, halfWidth: 1.475,
  bodyBottom: 0.92,       // lower edge of the side skin (sill)
  zBottom: 1.42,          // half-width at the sill: 55 mm tumblehome below the waist
  yWaist: 1.90,           // tumblehome ends here, side is vertical above
  yShoulder: 3.05,        // start of the rounded roof shoulder (r = 0.5 m)
  rShoulder: 0.50,
  yRoofEdge: 3.55, yRoof: 3.62, yEquip: 4.0,
  floor: 1.13,
  doorWidth: 1.30, leafWidth: 0.65, leafTravel: 0.65, doorTop: 2.98,   // 1.85 m clear door height
  doorCentres: [-7.23, -2.41, 2.41, 7.23],                             // 4.82 m pitch, symmetric
  winSill: 1.97, winHead: 2.85, winNotch: 0.06,                          // window band and glazing recess depth
  bogieCentre: 6.9, wheelbase: 2.1, wheelR: 0.43,                        // DT80: 13.8 m centres, 2.1 m wheelbase, 860 mm wheels
  gauge: 1.067,
  front: 9.75,            // x of the cab-end body face (cab cars are built with the cab at +x)
  cabRear: 7.88,          // x of the rear cab wall (= front edge of door 4 opening)
};

/** Geometry bins per material slot plus tinted glass; every builder pushes into these, the car assembler merges them. */
export interface PartBins { slots: THREE.BufferGeometry[][]; glass: THREE.BufferGeometry[] }
export function newBins(): PartBins { return { slots: Array.from({ length: SLOT_COUNT }, () => [] as THREE.BufferGeometry[]), glass: [] }; }

/** Half-width of the body skin at height y: tumblehome below the waist, vertical above. */
export function skinZ(y: number): number {
  if (y <= DIM.bodyBottom) return DIM.zBottom;
  if (y >= DIM.yWaist) return DIM.halfWidth;
  return DIM.zBottom + (DIM.halfWidth - DIM.zBottom) * (y - DIM.bodyBottom) / (DIM.yWaist - DIM.bodyBottom);
}

/** Right half of the cross-section from yStart up to the roof apex (apex included). */
function rightHalf(yStart: number, notch: boolean): XY[] {
  const pts: XY[] = [[skinZ(yStart), yStart]];
  if (yStart < DIM.yWaist) pts.push([DIM.halfWidth, DIM.yWaist]);
  if (notch && yStart < DIM.winSill) pts.push([DIM.halfWidth, DIM.winSill], [DIM.halfWidth - DIM.winNotch, DIM.winSill], [DIM.halfWidth - DIM.winNotch, DIM.winHead], [DIM.halfWidth, DIM.winHead]);
  pts.push([DIM.halfWidth, DIM.yShoulder]);
  const cx = DIM.halfWidth - DIM.rShoulder, cy = DIM.yShoulder;
  for (let i = 1; i <= 8; i++) { const a = (i / 8) * Math.PI / 2; pts.push([cx + DIM.rShoulder * Math.cos(a), cy + DIM.rShoulder * Math.sin(a)]); }
  for (let i = 1; i <= 4; i++) { const t = 1 - i / 4; pts.push([cx * t, DIM.yRoofEdge + (DIM.yRoof - DIM.yRoofEdge) * (1 - t * t)]); } // shallow roof arch to the apex
  return pts;
}

/** Closed body cross-section (lateral X, height Y) from yStart to the roof. `notch` cuts the 60 mm glazing recess in the window band. */
export function bodyShape(yStart: number, notch: boolean, holes: THREE.Path[] = []): THREE.Shape {
  const r = rightHalf(yStart, notch);
  const l = r.slice(0, -1).reverse().map(([x, y]) => [-x, y] as XY);
  return shapeOf([...r, ...l], holes);
}
/** Thin slab between the sill and the floor used under the door openings. */
export function floorSlabShape(): THREE.Shape {
  return shapeOf([[DIM.zBottom, DIM.bodyBottom], [skinZ(DIM.floor), DIM.floor], [-skinZ(DIM.floor), DIM.floor], [-DIM.zBottom, DIM.bodyBottom]]);
}

/** Cab compartment cavity cut through the front-end bay (kept inside the black face panel so no gap shows). */
export const CAVITY = { hw: 1.36, y0: 1.34, y1: 3.22 };
export function cavityShape(holes: THREE.Path[] = []): THREE.Shape { const s = roundedRect(-CAVITY.hw, CAVITY.y0, CAVITY.hw, CAVITY.y1, 0.40, 0.04); s.holes.push(...holes); return s; }
/** Windscreen outline: 2.48 m wide (pillars only 0.12 m inside the body corners), 1.95 to 3.18 m above rail, rounded top. */
export function windscreenShape(): THREE.Shape { return roundedRect(-1.24, 1.95, 1.24, 3.18, 0.12, 0.06); }

// ---------------------------------------------------------------------------------------------------------------
// Side windows, pillars and door pockets

/** Fill the glazing recess back to flush skin (pillar, mullion or door-pocket panel). */
function notchFill(b: PartBins, x0: number, x1: number, side: 1 | -1) {
  const zIn = DIM.halfWidth - DIM.winNotch - 0.005, zOut = DIM.halfWidth;
  b.slots[SLOT.stainless].push(boxMinMax(x0, DIM.winSill - 0.01, Math.min(side * zIn, side * zOut), x1, DIM.winHead + 0.01, Math.max(side * zIn, side * zOut)));
}
/** One glazing unit: black rubber frame 4 mm inside the skin, tinted glass 15 mm inside (inset like the real bonded units). */
function pane(b: PartBins, x0: number, x1: number, side: 1 | -1) {
  const y0 = DIM.winSill + 0.02, y1 = DIM.winHead - 0.02, w = x1 - x0, h = y1 - y0, xc = (x0 + x1) / 2, yc = (y0 + y1) / 2;
  b.slots[SLOT.rubber].push(shapeAtZ(ringShape(w, h, 0.035), xc, yc, side * (DIM.halfWidth - 0.004), side));
  b.glass.push(quad(w - 0.07, h - 0.07, xc, yc, side * (DIM.halfWidth - 0.015), side > 0 ? 'pz' : 'nz'));
}
/** Bay between two doors (3.52 m): 0.65 m door pocket | 2.22 m window split by a 0.16 m mullion | 0.65 m pocket. */
export function windowBay(b: PartBins, x0: number, x1: number, side: 1 | -1) {
  const p = DIM.leafTravel;
  notchFill(b, x0, x0 + p, side); notchFill(b, x1 - p, x1, side);
  const wx0 = x0 + p, wx1 = x1 - p, mull = 0.16, pw = (wx1 - wx0 - mull) / 2;
  pane(b, wx0, wx0 + pw, side); notchFill(b, wx0 + pw, wx1 - pw, side); pane(b, wx1 - pw, wx1, side);
}
/** End bay (1.87 m) of a non-cab end: pocket next to the door | 0.92 m window | 0.30 m corner pillar. */
export function endBay(b: PartBins, x0: number, x1: number, side: 1 | -1, doorAt: 'x0' | 'x1') {
  const p = DIM.leafTravel, win = 0.92;
  if (doorAt === 'x1') { notchFill(b, x1 - p, x1, side); pane(b, x1 - p - win, x1 - p, side); notchFill(b, x0, x1 - p - win, side); }
  else { notchFill(b, x0, x0 + p, side); pane(b, x0 + p, x0 + p + win, side); notchFill(b, x0 + p + win, x1, side); }
}
/** Front-end bay of a cab car (x 7.88..9.75): sliding window for the driver on the left, crew door with window on the right. */
export function cabBay(b: PartBins, side: 1 | -1) {
  const x0 = DIM.cabRear, x1 = DIM.front, p = DIM.leafTravel;
  notchFill(b, x0, x0 + p, side);
  if (side < 0) { notchFill(b, x0 + p, 8.85, side); pane(b, 8.85, 9.60, side); notchFill(b, 9.60, x1, side); }
  else {
    notchFill(b, x0 + p, 9.02, side); pane(b, 9.02, 9.47, side); notchFill(b, 9.47, x1, side);
    // crew door outline (8.90..9.60, 0.7 m wide) as thin rubber seals following the skin
    const z = (y: number) => skinZ(y) + 0.006, r = 0.012, R = b.slots[SLOT.rubber];
    for (const x of [8.90, 9.60]) R.push(tube(v3(x, 1.15, z(1.15)), v3(x, DIM.yWaist, z(DIM.yWaist)), r), tube(v3(x, DIM.yWaist, z(DIM.yWaist)), v3(x, 2.95, z(2.95)), r));
    R.push(tube(v3(8.90, 2.95, z(2.95)), v3(9.60, 2.95, z(2.95)), r));
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sliding doors: each leaf follows the tumblehome, 12 mm inside the skin, 38 mm thick, with a tall window

function leafShape(y0: number, y1: number, side: 1 | -1, o = 0.012, t = 0.05): THREE.Shape {
  const cross = y0 < DIM.yWaist && y1 > DIM.yWaist;
  const pts: XY[] = [[skinZ(y0) - t, y0], [skinZ(y0) - o, y0]];
  if (cross) pts.push([DIM.halfWidth - o, DIM.yWaist]);
  pts.push([skinZ(y1) - o, y1], [skinZ(y1) - t, y1]);
  if (cross) pts.push([DIM.halfWidth - t, DIM.yWaist]);
  return shapeOf(pts.map(([x, y]) => [side * x, y] as XY));
}
export interface LeafBins { green: THREE.BufferGeometry[]; glass: THREE.BufferGeometry[]; rubber: THREE.BufferGeometry[] }
/** One 0.65 m leaf spanning x in [xl, xl+0.65] on `side`; `meetAt` is the edge that meets the other leaf (gets the rubber seal). */
export function leafParts(lb: LeafBins, xl: number, side: 1 | -1, meetAt: 'x0' | 'x1') {
  const xr = xl + DIM.leafWidth, seal = 0.016;
  const gx0 = meetAt === 'x0' ? xl + seal : xl, gx1 = meetAt === 'x1' ? xr - seal : xr;
  const wy0 = 1.90, wy1 = 2.85, wx0 = xl + 0.17, wx1 = xr - 0.17;   // door window 0.31 x 0.95 m
  lb.green.push(extrudeX(leafShape(1.14, wy0, side), gx0, gx1), extrudeX(leafShape(wy1, 2.97, side), gx0, gx1),
    extrudeX(leafShape(wy0, wy1, side), gx0, wx0), extrudeX(leafShape(wy0, wy1, side), wx1, gx1));
  lb.glass.push(quad(wx1 - wx0, wy1 - wy0, (wx0 + wx1) / 2, (wy0 + wy1) / 2, side * (DIM.halfWidth - 0.031), side > 0 ? 'pz' : 'nz'));
  lb.rubber.push(meetAt === 'x0' ? extrudeX(leafShape(1.14, 2.97, side, 0.010), xl, xl + seal) : extrudeX(leafShape(1.14, 2.97, side, 0.010), xr - seal, xr));
}

// ---------------------------------------------------------------------------------------------------------------
// Body shell segments and saloon interior

/** Extruded body: 5 solid bays with the glazing recess, 4 door bays split into roof cap + floor slab (real openings). */
export function addBodySegments(b: PartBins, hollowCab: boolean, cabFront = true) {
  const st = b.slots[SLOT.stainless];
  const bays: [number, number][] = [[-9.75, -7.88], [-6.58, -3.06], [-1.76, 1.76], [3.06, 6.58]];
  if (!cabFront) bays.push([DIM.cabRear, DIM.front]);
  // The saloon is a shell, with actual side-window openings. A solid extrusion behind
  // transparent glazing hides all interior depth and makes windows look painted on.
  const r = rightHalf(DIM.winHead, false);
  const outer = [...r, ...r.slice(0, -1).reverse().map(([x, y]) => [-x, y] as XY)];
  const roof = shapeOf([...outer, ...outer.slice().reverse().map(([x, y]) => [x * 0.96, y - 0.06] as XY)]);
  for (const [x0, x1] of bays) {
    st.push(extrudeX(roof, x0, x1), extrudeX(floorSlabShape(), x0, x1));
    for (const s of [-1, 1] as const) st.push(extrudeX(leafShape(DIM.bodyBottom, DIM.winSill, s, 0, 0.07), x0, x1));
  }
  if (cabFront) st.push(extrudeX(bodyShape(DIM.bodyBottom, true, hollowCab ? [cavityShape()] : []), DIM.cabRear, DIM.front));
  for (const xc of DIM.doorCentres) {
    st.push(extrudeX(bodyShape(DIM.doorTop, false), xc - DIM.leafWidth, xc + DIM.leafWidth));
    st.push(extrudeX(floorSlabShape(), xc - DIM.leafWidth, xc + DIM.leafWidth));
  }
}

/** Interior lining visible through open doors: floor, ceiling, end walls, side walls between the door openings, bench seats. */
export function addSaloonInterior(b: PartBins, cabFront: boolean) {
  const x0 = -9.70, x1 = cabFront ? DIM.cabRear - 0.02 : 9.70, yF = DIM.floor + 0.005, yC = 3.30, hw = 1.40, yc = (yF + yC) / 2;
  const it = b.slots[SLOT.interior];
  it.push(quad(x1 - x0, 2 * hw, (x0 + x1) / 2, yF, 0, 'py'), quad(x1 - x0, 2 * hw, (x0 + x1) / 2, yC, 0, 'ny'),
    quad(2 * hw, yC - yF, x0, yc, 0, 'px'), quad(2 * hw, yC - yF, x1, yc, 0, 'nx'));
  const walls: [number, number][] = [[x0, -7.88], [-6.58, -3.06], [-1.76, 1.76], [3.06, 6.58], [7.88, x1]];
  for (const [a, c] of walls) if (c > a + 0.01) for (const s of [1, -1] as const) {
    it.push(quad(c - a, DIM.winSill - yF, (a + c) / 2, (DIM.winSill + yF) / 2, s * hw, s > 0 ? 'nz' : 'pz'));
    it.push(quad(c - a, yC - DIM.winHead, (a + c) / 2, (yC + DIM.winHead) / 2, s * hw, s > 0 ? 'nz' : 'pz'));
  }
  const seat = b.slots[SLOT.seat];
  for (const [a, c] of [[-6.58, -3.06], [-1.76, 1.76], [3.06, 6.58]]) for (const s of [1, -1]) seat.push(box(2.2, 0.44, 0.46, (a + c) / 2, DIM.floor + 0.22, s * 1.15));
  for (const s of [1, -1]) { seat.push(box(1.1, 0.44, 0.46, -8.65, DIM.floor + 0.22, s * 1.15)); if (!cabFront) seat.push(box(1.1, 0.44, 0.46, 8.65, DIM.floor + 0.22, s * 1.15)); }
  // Handrails, seat backs and sparse seated commuters establish human scale through
  // the recessed windows without adding per-passenger objects or runtime animations.
  const metal = b.slots[SLOT.darkMetal], people = b.slots[SLOT.dark];
  for (const s of [-1, 1]) {
    for (const x of [-5.55, -4.7, 0.55, 4.7]) {
      const z = s * 1.03;
      people.push(box(0.37, 0.52, 0.25, x, 1.81, z));
      people.push(new THREE.SphereGeometry(0.115, 10, 7).scale(0.9, 1.15, 0.9).translate(x, 2.17, z));
      people.push(box(0.30, 0.12, 0.38, x, 1.57, s * 0.89), box(0.11, 0.37, 0.12, x - 0.09, 1.33, s * 0.75), box(0.11, 0.37, 0.12, x + 0.09, 1.33, s * 0.75));
    }
    for (const x of [-6.1, -3.5, -1.3, 1.3, 3.5, 6.1]) metal.push(tube(v3(x, 1.57, s * 0.86), v3(x, 3.12, s * 0.86), 0.015));
    metal.push(tube(v3(-9.1, 2.94, s * 0.78), v3(7.65, 2.94, s * 0.78), 0.016));
    for (const x of [-4.82, 0, 4.82]) seat.push(box(2.2, 0.43, 0.09, x, 1.74, s * 1.34));
  }
}

/** Body UVs for the corrugation normal map: u = height / 4 m, v = length / 10 m (see materials.ts). */
export function bodyUVs(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'); const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getY(i) * 0.25, p.getX(i) * 0.1);
  uv.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------------------------------
// Cab face (built at x = +9.75)

export interface CabFaceParts { windscreen?: THREE.BufferGeometry; head: THREE.BufferGeometry[]; tail: THREE.BufferGeometry[] }
/**
 * E235 front: glossy black panel with a rounded top (1.30 to 3.50 m) holding the windscreen, the amber LED destination
 * display above it, a Yamanote-green band under the windscreen, light clusters low in the corners, a three-rib
 * anti-climber on the end beam, a stainless skirt with coupler cut-out and the tight-lock coupler.
 */
export function addCabFace(b: PartBins, hole: boolean): CabFaceParts {
  const F = DIM.front, S = b.slots;
  const win = windscreenShape();
  const panel = roundedRect(-1.38, 1.30, 1.38, 3.50, 0.45, 0.08); if (hole) panel.holes.push(win);
  S[SLOT.gloss].push(shapeAtX(panel, F + 0.006, 1));
  S[SLOT.led].push(quad(1.30, 0.16, F + 0.012, 3.35, 0, 'px'));
  S[SLOT.green].push(box(0.012, 0.30, 2.50, F + 0.012, 1.68, 0));
  const head: THREE.BufferGeometry[] = [], tail: THREE.BufferGeometry[] = [];
  for (const s of [1, -1]) { head.push(discX(0.085, F + 0.014, 1.41, s * 1.02), discX(0.085, F + 0.014, 1.41, s * 0.80)); tail.push(discX(0.05, F + 0.014, 1.41, s * 0.60)); }
  for (const y of [1.00, 1.09, 1.18]) S[SLOT.dark].push(box(0.10, 0.05, 2.40, F + 0.03, y, 0));
  S[SLOT.stainless].push(boxMinMax(F - 0.10, 0.36, -1.35, F + 0.02, 0.86, -0.45), boxMinMax(F - 0.10, 0.36, 0.45, F + 0.02, 0.86, 1.35), boxMinMax(F - 0.10, 0.70, -0.45, F + 0.02, 0.86, 0.45));
  S[SLOT.dark].push(box(0.55, 0.20, 0.26, F + 0.15, 0.90, 0));
  // single pantograph-type wiper (0.7 m arm, 40 mm tube) parked horizontally on the sill, below the eye sightline
  S[SLOT.rubber].push(tube(v3(F + 0.04, 1.93, -1.00), v3(F + 0.04, 1.93, -0.30), 0.016), tube(v3(F + 0.02, 1.952, -0.98), v3(F + 0.02, 1.952, -0.32), 0.010));
  return { windscreen: hole ? shapeAtX(win, F + 0.003, 1) : undefined, head, tail };
}
