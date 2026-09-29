import * as THREE from 'three';
import { SLOT } from './materials';
import { DIM, type PartBins } from './body';
import { box, boxMinMax, cylX, cylZ, mergeAll, tube, v3 } from './geom';

/** Axle x positions: DT80 bogies at +/-6.9 m (13.8 m centres) with a 2.1 m wheelbase. */
export const AXLE_X = [-DIM.bogieCentre - DIM.wheelbase / 2, -DIM.bogieCentre + DIM.wheelbase / 2, DIM.bogieCentre - DIM.wheelbase / 2, DIM.bogieCentre + DIM.wheelbase / 2];
/** Pantograph base position along the car (PS33H single-arm, one per motor-car pair). */
export const PANTO_X = -4.5;

/** Side skirts, underfloor equipment, reservoirs, rear gangway bellows and coupler. Bogies have their own track frames. */
export function addUnderframe(b: PartBins, gangway: boolean) {
  const D = b.slots[SLOT.dark], M = b.slots[SLOT.darkMetal];
  // side sill skirts (recessed 60 mm under the body sill at 0.92 m)
  for (const s of [1, -1]) D.push(boxMinMax(-9.6, 0.62, Math.min(s * 1.30, s * 1.37), 9.6, 0.94, Math.max(s * 1.30, s * 1.37)));
  // underfloor equipment: VVVF inverter / SIV, brake control, compressor, battery, main reservoirs
  D.push(box(2.4, 0.55, 2.5, -2.6, 0.66, 0), box(1.8, 0.50, 2.5, 0.3, 0.68, 0), box(1.3, 0.50, 2.3, 2.3, 0.68, 0), box(1.0, 0.50, 1.6, -4.7, 0.68, 0.3));
  for (const s of [1, -1]) M.push(cylX(0.24, 1.6, 4.3, 0.62, s * 0.6));
  if (gangway) D.push(box(0.5, 1.9, 1.3, -10.0, DIM.floor + 0.95, 0), box(0.5, 0.20, 0.26, -10.0, 0.90, 0));
}

/** DT80 bogie around its own origin; the two wheelsets are mounted separately. */
export function addBogieFrame(b: PartBins) {
  const D = b.slots[SLOT.dark], M = b.slots[SLOT.darkMetal], bx = 0;
    for (const s of [1, -1]) {
      D.push(boxMinMax(bx - 1.45, 0.60, s * 1.10 - 0.07, bx + 1.45, 0.86, s * 1.10 + 0.07));
      for (const wx of [-DIM.wheelbase / 2, DIM.wheelbase / 2]) D.push(box(0.30, 0.30, 0.18, bx + wx, DIM.wheelR, s * 1.10));
      M.push(new THREE.CylinderGeometry(0.27, 0.27, 0.22, 16).translate(bx, 1.02, s * 0.90));
      D.push(box(0.18, 0.22, 0.18, bx + s * 0.35, 0.55, -s * 0.85));
    }
    D.push(box(0.50, 0.30, 2.05, bx, 0.75, 0));
}

/** Roof: AU737 air-conditioner (one per car, top at 4.0 m), ventilators and the thin Yamanote-green band along the roof edge. */
export function addRoof(b: PartBins) {
  b.slots[SLOT.roofGrey].push(box(4.0, 0.36, 1.9, 0, 3.78, 0), box(0.6, 0.12, 0.5, -7.5, 3.66, 0.6), box(0.6, 0.12, 0.5, 7.5, 3.66, -0.6));
  for (const s of [1, -1]) b.slots[SLOT.green].push(box(DIM.bodyLength, 0.07, 0.02, 0, 3.085, s * 1.476));
}

/** One axle with two 860 mm wheels (on the 1067 mm gauge), built about the axle centre so the mesh can spin about z. */
export function axleGeometry(): THREE.BufferGeometry {
  const parts = [cylZ(0.075, 1.30, 0, 0, 0, 10)];
  for (const s of [1, -1]) {
    // Tread straddles the rail centre; the shallow flange is on the gauge side.
    parts.push(cylZ(DIM.wheelR, 0.12, 0, 0, s * (DIM.gauge / 2 + 0.025)), cylZ(DIM.wheelR + 0.022, 0.018, 0, 0, s * (DIM.gauge / 2 - 0.045)), cylZ(0.14, 0.16, 0, 0, s * 0.56, 12));
    // Visible bolt circles make wheel rotation legible in low speed trackside views.
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; parts.push(cylZ(0.022, 0.012, Math.cos(a) * 0.22, Math.sin(a) * 0.22, s * 0.625, 6)); }
  }
  return mergeAll(parts)!;
}

/** PS33H-type single-arm pantograph in the raised position (contact strips at ~5.06 m for the 5.1 m wire), origin on the car centre-line. */
export function pantographGeometry(): THREE.BufferGeometry {
  const P: THREE.BufferGeometry[] = [];
  P.push(box(1.6, 0.06, 1.7, 0, 3.66, 0));
  for (const dz of [-0.7, 0.7]) for (const dx of [-0.6, 0.6]) P.push(new THREE.CylinderGeometry(0.06, 0.06, 0.16, 10).translate(dx, 3.72, dz));
  const pivot = v3(-0.55, 3.82, 0), knee = v3(0.30, 4.70, 0), head = v3(-0.35, 5.00, 0);
  P.push(tube(pivot, knee, 0.05, 10), tube(v3(-0.55, 3.74, 0), v3(0.15, 4.35, 0), 0.02));
  for (const s of [1, -1]) P.push(tube(v3(knee.x, knee.y, s * 0.12), v3(head.x, head.y, s * 0.12), 0.025), tube(v3(head.x, 5.04, s * 0.65), v3(head.x, 4.90, s * 0.85), 0.02));
  P.push(box(0.10, 0.04, 1.30, head.x - 0.12, 5.06, 0), box(0.10, 0.04, 1.30, head.x + 0.12, 5.06, 0), box(0.36, 0.04, 0.10, head.x, 5.02, 0));
  return mergeAll(P)!;
}
