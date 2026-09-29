import { Track } from './track';
import { TrainPhysics } from './physics';
import { Atc } from './atc';
import { E235, type RollingStock } from './rollingStock';
import { buildTimetable, type TimetableEntry } from './schedule';

export type DoorState = 'closed' | 'opening' | 'open' | 'closing';
export interface StopResult { station: string; errorM: number; delaySec: number; points: number; grade: string }
export interface AiTrain { s: number; v: number; lengthM: number; loop: 'outer' | 'inner'; nextStop: number; dwellLeft: number; id: string }
interface Occupant { s: number; v: number; lengthM: number }

/** Driver run on the outer loop; all traffic uses the same occupied-length rules. */
export class Game {
  train: TrainPhysics; atc: Atc; timetable: TimetableEntry[]; ttIndex = 0;
  clock: number;
  doors: DoorState = 'closed'; doorTimer = 0; doorSide: 'left' | 'right' = 'right';
  atStation = false; stoppedAtIndex = -1; results: StopResult[] = []; score = 0;
  message = ''; messageTimer = 0;
  ai: AiTrain[] = [];
  paused = false; timeScale = 1;
  driverOverride = false;
  missedStop = false;
  readonly stopTolerance = 0.35;
  onArrive?: (r: StopResult) => void; onDoors?: (state: DoorState) => void; onDepartReady?: () => void;
  private _autoDrive = false;
  private departNotBefore = 0;
  private doorIncident = false;
  private missedWarning = false;
  private interlockWarning = false;
  private precisionStopping = false;
  private departureArmed = true;

  constructor(public outer: Track, public inner: Track, public stock: RollingStock = E235, startStationIndex = 0, startClock = 7 * 3600) {
    this.train = new TrainPhysics(stock, outer);
    const h = startClock / 3600;
    this.train.setLoad(h < 6 ? 0.5 : h < 9.5 ? 1.5 : h < 16 ? 0.8 : h < 20 ? 1.2 : 0.7);
    this.atc = new Atc(outer, this.train);
    this.train.s = this.stopMark(startStationIndex);
    this.train.holdingBrake = true;
    this.clock = startClock;
    this.timetable = buildTimetable(outer, stock, startStationIndex, startClock);
    this.atStation = true; this.stoppedAtIndex = startStationIndex;
    this.doors = 'open'; this.doorSide = this.platformSide(startStationIndex, 'outer');
    this.departNotBefore = this.timetable[0].depart;
    this.spawnAi();
  }

  get autoDrive(): boolean { return this._autoDrive; }
  set autoDrive(enabled: boolean) {
    this._autoDrive = enabled;
    this.train.automaticNotch = null;
    if (enabled) {
      // Enabling the observer's driver explicitly hands it the controller. EB is
      // still the driver's authority and must be acknowledged manually.
      if (!this.train.ebLatched) this.train.setNotch(0);
      this.atc.tascEnabled = true;
    }
  }

  stopMark(i: number, track: Track = this.outer): number { return track.wrap(track.stations[i].s + this.train.lengthM / 2); }
  platformSide(i: number, loop: 'outer' | 'inner'): 'left' | 'right' {
    const st = (loop === 'outer' ? this.outer : this.inner).stations[i];
    // The shared island lies on the right of both opposing travel directions.
    // A surveyed station override takes precedence over that scene approximation.
    return st.doorSide ?? 'right';
  }
  get nextStation() { return this.outer.stations[this.nextEntry.stationIndex]; }
  get nextEntry() { return this.timetable[Math.min(this.ttIndex + 1, this.timetable.length - 1)]; }
  private signedDistance(target: number): number {
    const d = this.outer.distanceForward(this.train.s, target);
    return d > this.outer.length / 2 ? d - this.outer.length : d;
  }
  /** Positive on approach, negative after the mark; never shows a false full lap after an overrun. */
  signedDistToNextStop(): number { return this.signedDistance(this.stopMark(this.nextEntry.stationIndex)); }
  distToNextStop(): number { return this.signedDistToNextStop(); }
  delaySec(): number { return this.clock - this.nextEntry.arrive; }
  get platformAligned(): boolean {
    return this.atStation && this.stoppedAtIndex >= 0 && Math.abs(this.signedDistance(this.stopMark(this.stoppedAtIndex))) <= this.stopTolerance;
  }

  spawnAi() {
    this.ai.length = 0;
    const headway = 240, count = Math.floor(62 * 60 / headway);
    for (const loop of ['outer', 'inner'] as const) {
      const track = loop === 'outer' ? this.outer : this.inner;
      for (let k = 0; k < count; k++) {
        const spacing = track.length / (count + 1);
        const anchor = loop === 'outer' ? this.train.s : this.inner.length - this.outer.wrap(this.train.s) * this.inner.length / this.outer.length + 800;
        const s = track.wrap(anchor + spacing * (k + 1));
        // A stop mark is at the front of the train, not at station centre.
        let nextStop = 0, nearest = Infinity;
        for (let i = 0; i < track.stations.length; i++) {
          const d = track.distanceForward(s, this.stopMark(i, track));
          if (d < nearest) { nearest = d; nextStop = i; }
        }
        const v = Math.min(20, track.speedLimit(s) / 3.6, Math.sqrt(2 * 0.7 * Math.max(0, nearest - 1)));
        this.ai.push({ s, v, lengthM: this.train.lengthM, loop, nextStop, dwellLeft: 0, id: `${loop}-${k}` });
      }
    }
  }

  /** Select the next front, then subtract its full body length (including across the loop seam). */
  private gapAhead(subject: Occupant, occupants: Occupant[], track: Track): number {
    let frontDistance = Infinity, leader: Occupant | null = null;
    for (const other of occupants) if (other !== subject) {
      const d = track.distanceForward(subject.s, other.s);
      if (d < frontDistance) { frontDistance = d; leader = other; }
    }
    return leader ? frontDistance - leader.lengthM : Infinity;
  }
  private outerOccupants(): Occupant[] { return [this.train, ...this.ai.filter(t => t.loop === 'outer')]; }

  private stepAi(dt: number) {
    for (const loop of ['outer', 'inner'] as const) {
      const track = loop === 'outer' ? this.outer : this.inner;
      const trains = this.ai.filter(t => t.loop === loop);
      const occupants: Occupant[] = loop === 'outer' ? [this.train, ...trains] : trains;
      // Freeze every clearance before moving any train: array order must not let a
      // follower consume space that its leader has not actually cleared yet.
      const gaps = trains.map(t => this.gapAhead(t, occupants, track));
      trains.forEach((t, i) => {
        if (t.dwellLeft > 0) {
          t.dwellLeft = Math.max(0, t.dwellLeft - dt); t.v = 0;
          if (t.dwellLeft === 0) t.nextStop = (t.nextStop + 1) % track.stations.length;
          return;
        }
        const target = track.wrap(track.stations[t.nextStop].s + t.lengthM / 2);
        const d = track.distanceForward(t.s, target);
        const gap = gaps[i];
        const vlim = Math.min(track.speedLimit(t.s), track.speedLimit(t.s + 200)) / 3.6;
        const vStop = Math.sqrt(2 * 0.65 * Math.max(0, d - 0.25));
        const vSignal = Math.sqrt(2 * 0.65 * Math.max(0, gap - 50));
        const vTarget = Math.min(vlim, vStop, vSignal);
        t.v = Math.max(0, t.v + Math.max(-0.9 * dt, Math.min(0.8 * dt, vTarget - t.v)));
        let travel = t.v * dt;
        // Occupancy is an invariant even after an injected high-speed/close-gap
        // state. Normal services brake to the 50 m signal margin well beforehand.
        if (travel > Math.max(0, gap - 2)) { travel = Math.max(0, gap - 2); t.v = 0; }
        if (d < 0.3 && t.v < 0.8 && gap > d + 2) {
          t.v = 0; t.s = target; t.dwellLeft = 40; return;
        }
        t.s = track.wrap(t.s + travel);
      });
    }
  }

  trainAheadTail(): number | null {
    const gap = this.gapAhead(this.train, this.outerOccupants(), this.outer);
    return gap < 3000 ? this.outer.wrap(this.train.s + Math.max(0, gap)) : null;
  }

  setDoors(open: boolean) {
    if (Math.abs(this.train.v) > 0.05) { this.flash('停車中のみ操作可 / Doors: train must be stopped'); return; }
    if (open && !this.platformAligned) { this.flash('停止位置を確認 / Align with the platform stop mark before opening doors'); return; }
    if (open && this.doors === 'closed') { this.doors = 'opening'; this.doorTimer = 2.5; this.onDoors?.(this.doors); }
    if (!open && this.doors === 'open') { this.doors = 'closing'; this.doorTimer = 3.0; this.onDoors?.(this.doors); }
  }

  /** Recover a misaligned/missed stop explicitly; never teleport a moving train or into traffic. */
  recoverMissedStop(): boolean {
    if (!this.missedStop || Math.abs(this.train.v) >= 0.01) { this.flash('完全停車後に停止位置修正 / Stop completely before recovering'); return false; }
    const index = this.atStation ? this.stoppedAtIndex : this.nextEntry.stationIndex;
    const target = this.stopMark(index);
    const candidate = { s: target, v: 0, lengthM: this.train.lengthM };
    for (const t of this.ai) if (t.loop === 'outer') {
      if (this.outer.distanceForward(candidate.s, t.s) < t.lengthM + 2 || this.outer.distanceForward(t.s, candidate.s) < candidate.lengthM + 2) {
        this.flash('列車通過待ち / Recovery unavailable: platform is occupied'); return false;
      }
    }
    this.train.s = target; this.train.v = 0; this.train.a = 0; this.train.tractionForce = 0;
    this.train.setNotch(this.autoDrive ? 0 : -this.stock.brakeNotches); this.train.holdingBrake = true;
    this.atc.tascEngaged = false;
    this.score -= 25;
    if (!this.atStation) this.recordArrival(0, false);
    this.missedStop = false; this.missedWarning = false;
    this.flash('停止位置修正 −25 / Repositioned at platform • −25 points', 5);
    return true;
  }

  flash(msg: string, sec = 3) { this.message = msg; this.messageTimer = sec; }

  private recordArrival(errorM: number, award = true) {
    this.atStation = true;
    this.departureArmed = false;
    this.ttIndex = Math.min(this.ttIndex + 1, this.timetable.length - 1);
    const entry = this.timetable[this.ttIndex];
    this.stoppedAtIndex = entry.stationIndex;
    const delay = this.clock - entry.arrive;
    const absErr = Math.abs(errorM);
    const grade = absErr <= this.stopTolerance ? 'S' : absErr <= 1 ? 'A' : absErr <= 3 ? 'B' : absErr <= 10 ? 'C' : 'D';
    let points = award ? { S: 100, A: 80, B: 50, C: 20, D: 0 }[grade] : 0;
    points -= Math.min(points, Math.round(Math.max(0, delay) / 10));
    const result = { station: this.outer.stations[entry.stationIndex].nameEn, errorM, delaySec: delay, points, grade: award ? grade : 'R' };
    this.results.push(result); this.score += points; this.onArrive?.(result);
    this.doorSide = this.platformSide(entry.stationIndex, 'outer');
    this.departNotBefore = Math.max(entry.depart, this.clock + entry.dwell);
    this.missedStop = absErr > this.stopTolerance;
  }

  private automaticCommand(): number | null {
    this.precisionStopping = false;
    if (!this.autoDrive) return null;
    if (this.train.ebLatched || this.train.notch < 0 || this.missedStop) return -this.stock.brakeNotches;
    if (this.atStation) {
      if (!this.platformAligned && Math.abs(this.train.v) < 0.01) return -this.stock.brakeNotches;
      if (this.clock < this.departNotBefore - 3) {
        if (this.doors === 'closed') this.setDoors(true);
        return -this.stock.brakeNotches;
      }
      if (this.doors === 'open') this.setDoors(false);
      if (this.doors !== 'closed' || this.clock < this.departNotBefore) return -this.stock.brakeNotches;
    }
    const d = this.signedDistToNextStop();
    if (!this.atStation && d > 0 && d < 20 && this.train.v < 2) {
      // Low-speed positioning needs a small tractive effort on uphill platforms.
      // A brake-only controller can otherwise stop several metres short. Track a
      // decreasing crawl speed, including grade resistance, then charge the hold.
      this.precisionStopping = true;
      if (d <= 0.19 && this.train.v < 0.14) return -this.stock.brakeNotches;
      const targetV = Math.min(0.7, Math.max(0, d - 0.1) * 0.55);
      const desiredAcceleration = Math.max(-0.6, Math.min(0.3, (targetV - this.train.v) * 1.5));
      const gradeForce = this.train.massKg * 9.80665 * this.outer.gradeAt(this.train.s - this.train.lengthM / 2);
      const radius = this.outer.radiusAt(this.train.s - this.train.lengthM / 2);
      const resistance = gradeForce + this.train.runningResistance(this.train.v * 3.6) + (Number.isFinite(radius) ? 800 / radius * this.train.massKg / 1000 * 9.80665 : 0);
      const force = desiredAcceleration * this.train.massKg + resistance;
      return force > 0 ? Math.min(2, force / this.train.maxTraction * this.stock.powerNotches)
        : Math.max(-this.stock.brakeNotches, force / (this.train.massKg * this.stock.serviceBrakeKmhs / 3.6) * this.stock.brakeNotches);
    }
    if (this.atc.tascEngaged) return 0;
    const speed = this.train.v;
    const permitted = Math.max(0, (Math.min(this.atc.state.limit, this.atc.state.pattern) - 3) / 3.6);
    const diff = permitted - speed;
    if (diff < -0.35) return -Math.min(this.stock.brakeNotches, Math.max(1, -diff * 1.7));
    if (diff > 0.25) return Math.min(this.stock.powerNotches, Math.max(1, diff * 1.4));
    return 0;
  }

  step(dt: number) {
    if (this.paused || !Number.isFinite(dt) || dt <= 0) return;
    // Keep ×4 simulation on the same integration grid as normal driving.
    let remaining = Math.min(dt * this.timeScale, 1);
    while (remaining > 1e-9) { const step = Math.min(remaining, 1 / 240); this.stepFixed(step); remaining -= step; }
  }

  private stepFixed(dt: number) {
    this.clock += dt;
    if (this.messageTimer > 0) { this.messageTimer -= dt; if (this.messageTimer <= 0) this.message = ''; }
    if (this.doors !== 'closed' && this.train.notch > 0 && !this.interlockWarning) {
      this.flash('ドア閉扉前 力行不可 / Traction inhibited: doors not closed'); this.interlockWarning = true;
    }
    if (this.train.notch <= 0 || this.doors === 'closed') this.interlockWarning = false;
    if (this.doors === 'opening' || this.doors === 'closing') {
      this.doorTimer -= dt;
      if (this.doorTimer <= 0) {
        this.doors = this.doors === 'opening' ? 'open' : 'closed'; this.onDoors?.(this.doors);
        if (this.doors === 'closed') this.onDepartReady?.();
      }
    }
    const stopTarget = this.atStation ? null : this.stopMark(this.nextEntry.stationIndex);
    const { tascNotch } = this.atc.update(this.trainAheadTail(), stopTarget);
    this.train.automaticNotch = this.automaticCommand();
    if (!this.autoDrive && this.atc.tascEngaged) this.train.automaticNotch = 0;
    this.train.automaticBrakeNotch = this.precisionStopping ? 0 : tascNotch;
    this.driverOverride = this.train.notch < -tascNotch;
    this.train.tractionInterlocked = this.doors !== 'closed';
    const command = this.train.automaticNotch ?? this.train.notch;
    if (this.atStation && this.train.notch <= 0) this.departureArmed = true;
    this.train.holdingBrake = this.doors !== 'closed' || (this.atStation && (command <= 0 || (!this.autoDrive && !this.departureArmed)));
    const before = this.train.s;
    const gap = this.gapAhead(this.train, this.outerOccupants(), this.outer);
    this.train.step(dt);
    const travel = this.outer.distanceForward(before, this.train.s);
    if (travel > Math.max(0, gap - 2) && travel < this.outer.length / 2) {
      this.train.s = this.outer.wrap(before + Math.max(0, gap - 2)); this.train.v = 0; this.train.a = 0; this.train.tractionForce = 0;
      this.train.atcBrake = true;
    }
    this.stepAi(dt);

    if (!this.atStation) {
      const d = this.signedDistToNextStop();
      if (Math.abs(this.train.v) < 0.01 && Math.abs(d) < (this.autoDrive ? this.stopTolerance : 60)) this.recordArrival(-d);
      else this.missedStop = d < -this.stopTolerance;
      if (this.missedStop && !this.missedWarning) {
        this.flash('停止位置超過 / Missed stop: brake to a standstill, then recover', 7); this.missedWarning = true;
      }
    }
    if (this.atStation && Math.abs(this.train.v) > 0.5 && this.doors === 'closed') {
      const depDelay = this.clock - this.timetable[this.ttIndex].depart;
      this.atStation = false; this.missedStop = false; this.missedWarning = false;
      if (depDelay < -5) this.flash(`早発 / Early departure ${Math.round(-depDelay)} s`, 4);
      if (this.ttIndex >= this.timetable.length - 1) {
        this.timetable = buildTimetable(this.outer, this.stock, this.stoppedAtIndex, this.clock - 40); this.ttIndex = 0;
      }
    }
    if (Math.abs(this.train.v) > 0.5 && this.doors !== 'closed') {
      this.train.setNotch(-9);
      if (!this.doorIncident) {
        this.flash('ドア開扉中に走行！ 非常ブレーキ / Moving with doors open: EMERGENCY BRAKE', 5);
        this.score -= 50; this.doorIncident = true;
      }
    }
    if (this.doors === 'closed' && Math.abs(this.train.v) < 0.01) this.doorIncident = false;
  }
}
