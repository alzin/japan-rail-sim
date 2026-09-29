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
  private lookaheadS = NaN;
  private limits: { limit: number; at: number }[] = [];
  readonly patternDecel = 2.6 / 3.6; // m/s² — D-ATC one-step pattern (~2.6 km/h/s)
  readonly margin = 3;               // km/h above pattern before brake applies

  constructor(private track: Track, private train: TrainPhysics) {}

  /** trainAheadTail: track position of the tail of the preceding train, or null. stopTarget: TASC stop mark, or null. */
  update(trainAheadTail: number | null, stopTarget: number | null): { tascNotch: number } {
    const s = this.train.s; const vKmh = this.train.v * 3.6;
    let pattern = this.track.speedLimit(s); let limit = pattern; let target: AtcState['target'] = null;
    // Cache the route scan between two-metre track samples. This controller runs
    // at 240 Hz; rescanning 750 samples on every stationary tick wastes CPU.
    let advanced = this.track.distanceForward(this.lookaheadS, s);
    if (!Number.isFinite(this.lookaheadS) || advanced >= 2) {
      this.lookaheadS = s; this.limits = this.track.limitAhead(s, 1502); advanced = 0;
    }
    for (const l of this.limits) {
      const dist = Math.max(0, l.at - advanced);
      const p = this.patternSpeed(l.limit, dist);
      if (p < pattern) { pattern = p; target = { speed: l.limit, dist }; }
    }
    // train ahead: stop pattern to 50 m short of its tail
    let aheadDist: number | null = null;
    if (trainAheadTail !== null) {
      aheadDist = this.track.distanceForward(s, trainAheadTail) - 50;
      const p = this.patternSpeed(0, Math.max(aheadDist, 0));
      if (p < pattern) { pattern = p; target = { speed: 0, dist: Math.max(aheadDist, 0) }; }
    }
    // intervention with hysteresis
    if (vKmh > pattern + this.margin || (aheadDist !== null && aheadDist <= 5)) this.train.atcBrake = true;
    else if (vKmh < pattern - 2) this.train.atcBrake = false;
    this.state = { limit: Math.round(limit), pattern: Math.round(pattern), target, braking: this.train.atcBrake, trainAheadDist: aheadDist };

    // TASC: brake-notch controller. Engages when the deceleration needed to stop at the mark exceeds ~1.6 km/h/s,
    // then continuously re-computes the notch (0.525 km/h/s per notch on the E235) with hysteresis, easing off for the final metres.
    let tascNotch = 0;
    if (this.tascEnabled && stopTarget !== null) {
      const forward = this.track.distanceForward(s, stopTarget);
      const d = forward > this.track.length / 2 ? forward - this.track.length : forward;
      const v = this.train.v;
      if (d < 700 && d > 0.02 && d < this.track.length - 50) {
        const need = (v * v) / (2 * Math.max(d - 0.25, 0.05));      // m/s² required to stop exactly at the mark
        const notchDecel = this.train.stock.serviceBrakeKmhs / this.train.stock.brakeNotches / 3.6;
        if (!this.tascEngaged && need > 1.6 / 3.6) this.tascEngaged = true;
        if (this.tascEngaged) {
          // compensate for the brake build-up lag: aim slightly above the required rate
          const passiveDecel = this.train.resistance / this.train.massKg;
          let n = Math.round((need + 0.012 - passiveDecel) / notchDecel); // compensate uphill/downhill grade
          if (d < 0.6 && v < 0.8) n = 5;                                // arrived at the mark: hold
          tascNotch = Math.max(0, Math.min(this.train.stock.brakeNotches, n));
        }
      }
      // Do not release a brake into residual traction at the stop mark, or let a
      // tiny overrun turn the target into a full-loop distance and cancel TASC.
      if (d <= 0.02 && d > -100 && this.tascEngaged) tascNotch = this.train.stock.brakeNotches;
      if (v < 0.01 && d > 20) this.tascEngaged = false;
      if (d >= 700 || d <= -100) this.tascEngaged = false;
    } else this.tascEngaged = false;
    return { tascNotch: this.tascEngaged ? tascNotch : 0 };
  }

  private patternSpeed(targetKmh: number, dist: number): number {
    const vt = targetKmh / 3.6;
    const v = Math.sqrt(Math.max(0, vt * vt + 2 * this.patternDecel * Math.max(0, dist - 10)));
    return v * 3.6;
  }
}
