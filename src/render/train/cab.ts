import * as THREE from 'three';
import { SLOT } from './materials';
import { CAVITY, DIM, cavityShape, windscreenShape, type PartBins } from './body';
import { box, boxMinMax, mergeAll, quad, shapeAtX } from './geom';

export interface CabInteriorParts { lever?: THREE.BufferGeometry; leverPivot: THREE.Vector3; anchor: THREE.Vector3; instruments?: THREE.BufferGeometry[] }

/**
 * E235 cab interior inside the hollow front-end bay (x 7.88..9.75). Japan drives on the left: the seat, the
 * one-handle master controller and the TIMS screens sit left of centre. Eye point: 2.15 m above rail,
 * 0.55 m left of centre, 1.0 m behind the windscreen (so the 2.48 m windscreen fills most of the view).
 * Raised display housings keep the lower instrument rows clear of the sloped desk fascia.
 * `full` adds the movable lever, screens, seat, visor and switches; the trailing cab gets the bare shell + desk.
 */
export function addCabInterior(b: PartBins, full: boolean): CabInteriorParts {
  const F = DIM.front, R = DIM.cabRear, fl = CAVITY.y0 + 0.01, ce = CAVITY.y1 - 0.01, hw = CAVITY.hw;
  const I = b.slots[SLOT.interior], D = b.slots[SLOT.dark], M = b.slots[SLOT.darkMetal], G = b.glass;
  // floor, ceiling, front wall with the windscreen opening (facing into the cab)
  I.push(quad(F - R, 2 * hw, (F + R) / 2, fl, 0, 'py'), quad(F - R, 2 * hw, (F + R) / 2, ce, 0, 'ny'));
  I.push(shapeAtX(cavityShape([windscreenShape()]), F - 0.012, -1));
  // side walls with window openings: driving-side window (left, x 8.85..9.60) and crew-door window (right, x 9.02..9.47)
  const sideWall = (s: 1 | -1, wx0: number, wx1: number) => {
    const z0 = s * (hw - 0.03), z1 = s * (hw - 0.01), za = Math.min(z0, z1), zb = Math.max(z0, z1);
    I.push(boxMinMax(R, fl, za, F - 0.01, 2.0, zb), boxMinMax(R, 2.9, za, F - 0.01, ce, zb), boxMinMax(R, 2.0, za, wx0, 2.9, zb), boxMinMax(wx1, 2.0, za, F - 0.01, 2.9, zb));
    G.push(quad(wx1 - wx0, 0.9, (wx0 + wx1) / 2, 2.45, s * (hw - 0.035), s > 0 ? 'nz' : 'pz'));
  };
  sideWall(-1, 8.85, 9.60); sideWall(1, 9.02, 9.47);
  // crew door (right): inner panel proud of the wall, with handle
  D.push(boxMinMax(8.90, fl, hw - 0.07, 9.02, 2.95, hw - 0.03), boxMinMax(9.47, fl, hw - 0.07, 9.60, 2.95, hw - 0.03), boxMinMax(9.02, fl, hw - 0.07, 9.47, 2.0, hw - 0.03), boxMinMax(9.02, 2.9, hw - 0.07, 9.47, 2.95, hw - 0.03));
  M.push(box(0.03, 0.12, 0.03, 8.96, 2.05, hw - 0.09));
  // rear cab wall with the saloon window (centre) and the cab door (right)
  I.push(boxMinMax(R, fl, -hw, R + 0.06, ce, -0.45), boxMinMax(R, fl, -0.45, R + 0.06, 2.0, 0.45), boxMinMax(R, 2.9, -0.45, R + 0.06, ce, 0.45), boxMinMax(R, fl, 0.45, R + 0.06, ce, hw));
  D.push(boxMinMax(R + 0.06, fl, 0.55, R + 0.08, 3.0, 1.22));
  M.push(box(0.03, 0.03, 0.12, R + 0.09, 2.05, 0.62));
  G.push(quad(0.9, 0.9, R + 0.03, 2.45, 0, 'px'));
  // windscreen A-pillars (0.12 m wide, at the body corners), header and sill
  for (const s of [1, -1]) D.push(boxMinMax(F - 0.10, 1.95, Math.min(s * hw, s * 1.24), F - 0.02, 3.18, Math.max(s * hw, s * 1.24)));
  D.push(boxMinMax(F - 0.10, 3.12, -hw, F - 0.02, ce, hw), boxMinMax(F - 0.10, 1.85, -hw, F - 0.02, 1.955, hw));
  // desk (full width, dark grey) with a sloped instrument panel rising toward the windscreen
  D.push(boxMinMax(9.20, fl, -1.20, F - 0.10, 1.84, 1.20));
  D.push(box(0.32, 0.03, 2.40).rotateZ(0.40).translate(9.42, 1.885, 0));
  const leverPivot = new THREE.Vector3(9.34, 1.905, -1.02), anchor = new THREE.Vector3(F - 1.0, 2.15, -0.55);
  if (!full) return { leverPivot, anchor };
  // TIMS: two 10-inch (0.215 x 0.135 m) monitors in front of the seat, tilted back 18 degrees
  const instruments: THREE.BufferGeometry[] = [];
  // Raise the complete instrument assembly above the sloped desk: the lower rows
  // carry ATC/notch/clock information and must remain in the driver's sightline.
  D.push(box(0.08, 0.16, 0.56).rotateZ(-0.32).translate(9.38, 1.955, -0.55));
  for (const z of [-0.67, -0.43]) instruments.push(quad(0.215, 0.135, 0, 0, 0, 'nx').rotateZ(-0.32).translate(9.328, 1.955, z));
  // ATC speed indicator bezel right of the screens
  D.push(new THREE.TorusGeometry(0.08, 0.011, 8, 32).rotateY(Math.PI / 2).translate(9.335, 1.945, -0.12));
  instruments.push(new THREE.CircleGeometry(0.075, 32).rotateY(-Math.PI / 2).translate(9.33, 1.945, -0.12));
  // one-handle master controller housing at the left end of the desk (lever is a separate movable mesh)
  D.push(boxMinMax(9.22, 1.84, -1.16, 9.46, 1.905, -0.88));
  const lever = mergeAll([new THREE.CylinderGeometry(0.014, 0.018, 0.17, 10).translate(0, 0.085, 0), box(0.045, 0.028, 0.16, 0, 0.18, 0)])!;
  // switches on the right of the desk, sun visor, seat (behind the eye point)
  for (const z of [0.25, 0.35, 0.45, 0.60]) M.push(box(0.03, 0.03, 0.03, 9.40, 1.90, z));
  D.push(boxMinMax(F - 0.14, 2.92, -1.00, F - 0.13, 3.12, -0.10));
  D.push(boxMinMax(8.50, 1.62, -0.78, 8.92, 1.70, -0.32), boxMinMax(8.40, 1.70, -0.78, 8.50, 2.25, -0.32));
  M.push(box(0.10, 0.27, 0.10, 8.71, 1.485, -0.55));
  return { lever, leverPivot, anchor, instruments };
}
