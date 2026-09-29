import type { Track } from './track';
import type { TrainPhysics } from './physics';

/**
 * D-ATC (Digital Automatic Train Control) as used on the Yamanote Line since 2006.
 * The wayside sends the position of the next obstruction (train ahead / limit); the on-board computer
 * draws a one-step brake pattern and applies the service brake when the train exceeds it.
 * Also implements TASC (Train Automatic Stop Control) which the Yamanote E235 uses to stop at platform doors.
 */
export interface AtcState {
  limit: number;          // current permitted speed (km/h) displayed in cab
  pattern: number;        // pattern speed (km/h) at current position
  target: { speed: number; dist: number } | null;
  braking: boolean;
  trainAheadDist: number | null;
}

export class Atc {
  state: AtcState = { limit: 90, pattern: 90, target: null, braking: false, trainAheadDist: null };
  tascEnabled = false;
  tascEngaged = false;
  private release = false;
  readonly patternDecel = 2.6 / 3.6; // m/s² — D-ATC one-step pattern (~2.6 km/h/s)
  readonly margin = 3;               // km/h above pattern before brake applies

  constructor(private track: Track, private train: TrainPhysics) {}

  /** trainAheadTail: track position of the tail of the preceding train, or null. stopTarget: TASC stop mark, or null. */
  update(trainAheadTail: number | null, stopTarget: number | null): { tascNotch: number } {
    const s = this.train.s; const vKmh = this.train.v * 3.6;
    let pattern = this.track.speedLimit(s); let limit = pattern; let target: AtcState['target'] = null;
    // limits ahead (lookahead 1500 m)
    for (const l of this.track.limitAhead(s, 1500)) {
      const p = this.patternSpeed(l.limit, l.at);
      if (p < pattern) { pattern = p; target = { speed: l.limit, dist: l.at }; }
    }
    // train ahead: stop pattern to 50 m short of its tail
    let aheadDist: number | null = null;
    if (trainAheadTail !== null) {
      aheadDist = this.track.distanceForward(s, trainAheadTail) - 50;
      const p = this.patternSpeed(0, Math.max(aheadDist, 0));
      if (p < pattern) { pattern = p; target = { speed: 0, dist: Math.max(aheadDist, 0) }; }
    }
    // intervention with hysteresis
    if (vKmh > pattern + this.margin) { this.release = false; this.train.atcBrake = true; }
    else if (vKmh < pattern - 2) { this.release = true; this.train.atcBrake = false; }
    this.state = { limit: Math.round(limit), pattern: Math.round(pattern), target, braking: this.train.atcBrake, trainAheadDist: aheadDist };

    // TASC: brake-notch controller. Engages when the deceleration needed to stop at the mark exceeds ~1.6 km/h/s,
    // then continuously re-computes the notch (0.525 km/h/s per notch on the E235) with hysteresis, easing off for the final metres.
    let tascNotch = 0;
    if (this.tascEnabled && stopTarget !== null) {
      const d = this.track.distanceForward(s, stopTarget);
      const v = this.train.v;
      if (d < 700 && d > 0.02 && d < this.track.length - 50) {
        const need = (v * v) / (2 * Math.max(d - 0.25, 0.05));      // m/s² required to stop exactly at the mark
        const notchDecel = this.train.stock.serviceBrakeKmhs / this.train.stock.brakeNotches / 3.6;
        if (!this.tascEngaged && need > 1.6 / 3.6) this.tascEngaged = true;
        if (this.tascEngaged) {
          // compensate for the brake build-up lag: aim slightly above the required rate
          let n = Math.round((need * 1.04 + 0.02) / notchDecel);      // may be 0 = coast the last metres
          if (d < 0.6 && v < 0.8) n = 5;                                // arrived at the mark: hold
          tascNotch = Math.max(0, Math.min(this.train.stock.brakeNotches, n));
        }
      }
      if (v < 0.01 && this.tascEngaged && d < 5) this.tascEngaged = false;
      if (d >= 700) this.tascEngaged = false;
    } else this.tascEngaged = false;
    return { tascNotch: this.tascEngaged ? tascNotch : 0 };
  }

  private patternSpeed(targetKmh: number, dist: number): number {
    const vt = targetKmh / 3.6;
    const v = Math.sqrt(Math.max(0, vt * vt + 2 * this.patternDecel * Math.max(0, dist - 10)));
    return v * 3.6;
  }
}
