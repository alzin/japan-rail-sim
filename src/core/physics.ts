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
  appliedNotch = 0;    // resolved command; automatic systems never rewrite the driver's handle
  automaticNotch: number | null = null;
  automaticBrakeNotch = 0;
  tractionInterlocked = false;
  holdingBrake = false;
  tractionForce = 0;   // N (actual, after ramp)
  brakeForce = 0;      // N (actual, after build-up)
  brakePressureKPa = 0;// brake cylinder pressure indication
  regenForce = 0;      // N, electric (regenerative) share of the brake
  airForce = 0;        // N, pneumatic share of the brake
  loadFactor = 1.0;    // passenger load multiplier applied to stock.passengerMassT (1.0 = spec load)
  odometer = 0;        // m travelled (for wheel rotation / km display)
  resistance = 0;      // N
  massKg: number;
  readonly lengthM: number;
  /** Re-compute mass for a new passenger load (1.0 = spec load; rush hour on the Yamanote reaches ~1.6). */
  setLoad(factor: number) { this.loadFactor = factor; this.massKg = (this.stock.tareMassT + this.stock.passengerMassT * factor) * 1000; }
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
    let cmd = this.automaticNotch ?? this.notch;
    if (this.notch < 0) cmd = Math.min(cmd, this.notch);
    if (this.automaticBrakeNotch > 0) cmd = Math.min(cmd, -this.automaticBrakeNotch);
    if (this.tractionInterlocked) cmd = Math.min(cmd, 0);
    if (this.holdingBrake) cmd = Math.min(cmd, -st.brakeNotches);
    if (this.ebLatched) cmd = -9;
    if (this.atcBrake) cmd = Math.min(cmd, -Math.max(extraBrakeNotch, st.brakeNotches));
    this.appliedNotch = cmd;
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

    // ---- blended braking: regenerative first (fast, electric), air makes up the rest (slow, pneumatic) ----
    // Regeneration fades out below ~7 km/h (E235: 回生失効) and is replaced by air; above that regen covers up to regenMaxKmhs.
    const regenAvail = vKmh > 7 ? this.massKg * st.regenMaxKmhs * KMH * Math.min(1, (vKmh - 7) / 6) : 0;
    const regenTarget = Math.min(bTarget, regenAvail) * (cmd === -9 ? 0 : 1); // EB is pure air on the E235
    const airTarget = bTarget - regenTarget;
    const kRegen = 1 - Math.exp(-dt / 0.35);                                                        // inverter response
    const kAir = 1 - Math.exp(-dt / (cmd === -9 ? st.brakeTimeConstant * 0.6 : st.brakeTimeConstant)); // BC fill/release
    this.regenForce += (regenTarget - this.regenForce) * kRegen;
    this.airForce += (airTarget - this.airForce) * kAir;
    this.brakeForce = this.regenForce + this.airForce;
    // ---- traction with jerk limiting (E235: ≈ 0.8 m/s³ commanded jerk) ----
    const maxDF = st.jerkLimit * this.massKg * dt;
    const kt = 1 - Math.exp(-dt / st.tractionTimeConstant);
    let dF = (tTarget - this.tractionForce) * kt; dF = Math.max(-maxDF * 3, Math.min(maxDF, dF)); // cut-off may be faster than build-up
    this.tractionForce += dF;
    this.brakePressureKPa = 420 * (this.airForce / (this.massKg * st.serviceBrakeKmhs * KMH)); // BC ≈ 420 kPa at full service, air share only

    // ---- resistances ----
    const grade = this.track.gradeAt(this.s - this.lengthM / 2);
    const R = this.track.radiusAt(this.s - this.lengthM / 2);
    const rRun = this.runningResistance(vKmh);
    const rGrade = this.massKg * G * grade;
    const rCurve = isFinite(R) ? (800 / R) * (this.massKg / 1000) * G : 0;
    const vSign = this.v > 0.01 ? 1 : this.v < -0.01 ? -1 : 0;
    this.resistance = (rRun + rCurve) * vSign + rGrade;

    // ---- integrate ----
    // Door/ATC interlocks cut the inverter immediately, including residual tractive effort.
    if (this.tractionInterlocked || this.atcBrake || this.ebLatched) this.tractionForce = 0;
    let f = this.tractionForce - this.resistance;
    // brakes oppose motion; at rest they hold
    if (Math.abs(this.v) > 0.02) f -= this.brakeForce * Math.sign(this.v);
    else if (Math.abs(f) <= this.brakeForce) { f = 0; this.v = 0; }
    else f -= this.brakeForce * Math.sign(f);
    // A stationary holding brake is already charged; grade must not creep the train
    // while the pneumatic simulation catches up after spawn or a station stop.
    if (this.holdingBrake && Math.abs(this.v) < 0.02) { f = 0; this.v = 0; }
    this.a = f / this.massKg;
    const vNew = this.v + this.a * dt;
    if (this.v !== 0 && Math.sign(vNew) !== Math.sign(this.v) && cmd <= 0) { this.v = 0; this.a = 0; }
    else this.v = vNew;
    if (this.v < 0 && cmd <= 0) this.v = 0; // no roll-back on flat with brake (simplification)
    this.s = this.track.wrap(this.s + this.v * dt);
    this.odometer += Math.abs(this.v) * dt;
    if (this.ebLatched && Math.abs(this.v) < 0.01 && this.notch >= 0) this.ebLatched = false;
  }

  setNotch(n: number) { this.notch = Math.max(-9, Math.min(this.stock.powerNotches, n)); if (this.notch === -9) this.ebLatched = true; }
  notchLabel(): string { const n = this.notch; return n === -9 ? 'EB' : n < 0 ? `B${-n}` : n === 0 ? 'N' : `P${n}`; }
}
