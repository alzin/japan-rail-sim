import type { RollingStock } from './rollingStock';
import type { Track } from './track';

const G = 9.80665;
const KMH = 1 / 3.6;

/**
 * Longitudinal train dynamics.
 * - Traction: constant torque -> constant power -> characteristic (1/v²) region, notch-proportional.
 * - Brake: blended regenerative + electro-pneumatic, first-order build-up, notch-proportional deceleration.
 * - Resistance: JR EMU running-resistance formula (kgf): (1.65+0.0247V)Wm + (0.78+0.0028V)Wt + (0.028+0.0078(n-1))V²
 * - Gradient: W g i ; Curve: 800/R kgf/t (JIS practice for 1067 mm gauge)
 */
export class TrainPhysics {
  s = 0;               // position of the front of the train along the track (m)
  v = 0;               // m/s
  a = 0;               // m/s²
  notch = 0;           // -9 = EB, -8..-1 brakes, 0 neutral, 1..5 power
  tractionForce = 0;   // N (actual, after ramp)
  brakeForce = 0;      // N (actual, after build-up)
  brakePressureKPa = 0;// brake cylinder pressure indication
  resistance = 0;      // N
  readonly massKg: number;
  readonly lengthM: number;
  atcBrake = false;    // ATC intervention active
  ebLatched = false;   // emergency brake latched until stopped and lever returned
  wheelSlip = false;

  constructor(public stock: RollingStock, public track: Track) {
    this.massKg = (stock.tareMassT + stock.passengerMassT) * 1000;
    this.lengthM = stock.cars * stock.carLength;
  }

  get maxTraction(): number { return this.massKg * this.stock.startAccelKmhs * KMH; }

  /** Tractive-effort curve for full notch at speed v (m/s). */
  tractionCurve(v: number): number {
    const fMax = this.maxTraction;
    const v1 = this.stock.constantTorqueUntilKmh * KMH;
    if (v <= v1) return fMax;
    const p = fMax * v1;                     // effective power at knee (≈ rated power / efficiency)
    const v2 = v1 * 1.9;                     // start of characteristic region (~72 km/h)
    if (v <= v2) return p / v;
    return (p / v2) * (v2 * v2) / (v * v);
  }

  runningResistance(vKmh: number): number {
    const st = this.stock;
    const mPerCar = this.massKg / 1000 / st.cars;
    const wm = mPerCar * st.motorCars * 1.05, wt = mPerCar * (st.cars - st.motorCars) * 0.95;
    const r = (1.65 + 0.0247 * vKmh) * wm + (0.78 + 0.0028 * vKmh) * wt + (0.028 + 0.0078 * (st.cars - 1)) * vKmh * vKmh;
    return r * G; // kgf -> N
  }

  step(dt: number, extraBrakeNotch = 0) {
    const st = this.stock;
    // ---- command resolution ----
    let cmd = this.notch;
    if (this.ebLatched) cmd = -9;
    if (this.atcBrake) cmd = Math.min(cmd, -Math.max(extraBrakeNotch, st.brakeNotches));
    const vKmh = this.v * 3.6;

    // ---- traction target ----
    let tTarget = 0;
    if (cmd > 0 && !this.ebLatched) {
      const frac = cmd / st.powerNotches;
      tTarget = this.tractionCurve(this.v) * frac;
      if (vKmh >= st.maxSpeedKmh) tTarget = 0;
    }
    // ---- brake target (deceleration-based EP/regen blending) ----
    let bDecel = 0;
    if (cmd < 0) bDecel = cmd === -9 ? st.emergencyBrakeKmhs : st.serviceBrakeKmhs * (-cmd / st.brakeNotches);
    let bTarget = this.massKg * bDecel * KMH;
    // adhesion limit (dry rail μ≈0.25 at low speed, Curtius-Kniffler style drop with speed)
    const mu = 0.25 / (1 + 0.011 * vKmh) + 0.06;
    const adhesionLimit = this.massKg * G * mu * (st.motorCars / st.cars) * 1.6; // braking on all axles ≈ 1.6× motor share
    this.wheelSlip = false;
    if (bTarget > adhesionLimit) { bTarget = adhesionLimit; this.wheelSlip = true; }
    if (tTarget > adhesionLimit * 0.8) { tTarget = adhesionLimit * 0.8; this.wheelSlip = true; }

    // ---- first-order response (jerk limiting / air build-up) ----
    const kt = 1 - Math.exp(-dt / st.tractionTimeConstant);
    const kb = 1 - Math.exp(-dt / (cmd === -9 ? st.brakeTimeConstant * 0.6 : st.brakeTimeConstant));
    this.tractionForce += (tTarget - this.tractionForce) * kt;
    this.brakeForce += (bTarget - this.brakeForce) * kb;
    this.brakePressureKPa = 420 * (this.brakeForce / (this.massKg * st.serviceBrakeKmhs * KMH)); // BC ≈ 420 kPa at full service

    // ---- resistances ----
    const grade = this.track.gradeAt(this.s - this.lengthM / 2);
    const R = this.track.radiusAt(this.s - this.lengthM / 2);
    const rRun = this.runningResistance(vKmh);
    const rGrade = this.massKg * G * grade;
    const rCurve = isFinite(R) ? (800 / R) * (this.massKg / 1000) * G : 0;
    const vSign = this.v > 0.01 ? 1 : this.v < -0.01 ? -1 : 0;
    this.resistance = (rRun + rCurve) * vSign + rGrade;

    // ---- integrate ----
    let f = this.tractionForce - this.resistance;
    // brakes oppose motion; at rest they hold
    if (Math.abs(this.v) > 0.02) f -= this.brakeForce * Math.sign(this.v);
    else if (Math.abs(f) <= this.brakeForce) { f = 0; this.v = 0; }
    else f -= this.brakeForce * Math.sign(f);
    this.a = f / this.massKg;
    const vNew = this.v + this.a * dt;
    if (this.v !== 0 && Math.sign(vNew) !== Math.sign(this.v) && cmd <= 0) { this.v = 0; this.a = 0; }
    else this.v = vNew;
    if (this.v < 0 && cmd <= 0) this.v = 0; // no roll-back on flat with brake (simplification)
    this.s = this.track.wrap(this.s + this.v * dt);
    if (this.ebLatched && Math.abs(this.v) < 0.01 && this.notch >= 0) this.ebLatched = false;
  }

  setNotch(n: number) { this.notch = Math.max(-9, Math.min(this.stock.powerNotches, n)); if (this.notch === -9) this.ebLatched = true; }
  notchLabel(): string { const n = this.notch; return n === -9 ? 'EB' : n < 0 ? `B${-n}` : n === 0 ? 'N' : `P${n}`; }
}
