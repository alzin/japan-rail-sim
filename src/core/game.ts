import { Track } from './track';
import { TrainPhysics } from './physics';
import { Atc } from './atc';
import { E235, type RollingStock } from './rollingStock';
import { buildTimetable, type TimetableEntry } from './schedule';

export type DoorState = 'closed' | 'opening' | 'open' | 'closing';
export interface StopResult { station: string; errorM: number; delaySec: number; points: number; grade: string }

export interface AiTrain { s: number; v: number; lengthM: number; loop: 'outer' | 'inner'; nextStop: number; dwellLeft: number; id: string }

/** Game/session state: driver run on the outer loop, doors, timetable, scoring, AI traffic. */
export class Game {
  train: TrainPhysics; atc: Atc; timetable: TimetableEntry[]; ttIndex = 0;
  clock: number;                 // seconds since midnight
  doors: DoorState = 'closed'; doorTimer = 0; doorSide: 'left' | 'right' = 'right';
  atStation = false; stoppedAtIndex = -1; results: StopResult[] = []; score = 0;
  message = ''; messageTimer = 0;
  ai: AiTrain[] = [];
  paused = false; timeScale = 1;
  driverOverride = false; // set true while the driver holds a brake notch stronger than TASC
  readonly stopTolerance = 0.35;  // ±35 cm: JR platform-door stop tolerance
  onArrive?: (r: StopResult) => void; onDoors?: (state: DoorState) => void; onDepartReady?: () => void;

  constructor(public outer: Track, public inner: Track, public stock: RollingStock = E235, startStationIndex = 0, startClock = 7 * 3600) {
    this.train = new TrainPhysics(stock, outer);
    // passenger load by time of day (JR East Yamanote congestion: ~160 % at 08:00 peak, ~80 % midday, ~120 % evening)
    const h = startClock / 3600; this.train.setLoad(h < 6 ? 0.5 : h < 9.5 ? 1.5 : h < 16 ? 0.8 : h < 20 ? 1.2 : 0.7);
    this.atc = new Atc(outer, this.train);
    // spawn stopped at the platform stop mark of the start station
    const st = outer.stations[startStationIndex];
    this.train.s = st.s + this.train.lengthM / 2;
    this.clock = startClock;
    this.timetable = buildTimetable(outer, stock, startStationIndex, startClock);
    this.ttIndex = 0; this.atStation = true; this.stoppedAtIndex = startStationIndex;
    this.doors = 'open'; this.doorSide = this.platformSide(startStationIndex, 'outer');
    this.spawnAi();
  }

  /** Stop mark for the front of an 11-car train at station i = station centre + half train length. */
  stopMark(i: number, track: Track = this.outer): number { return track.wrap(track.stations[i].s + this.train.lengthM / 2); }
  platformSide(i: number, loop: 'outer' | 'inner'): 'left' | 'right' {
    const st = (loop === 'outer' ? this.outer : this.inner).stations[i];
    if (st.doorSide) return st.doorSide;
    return loop === 'outer' ? 'right' : 'left'; // island platforms between the two loops (majority of stations)
  }

  get nextStation() { return this.outer.stations[this.timetable[this.ttIndex + 1]?.stationIndex ?? 0]; }
  get nextEntry() { return this.timetable[Math.min(this.ttIndex + 1, this.timetable.length - 1)]; }
  distToNextStop(): number { return this.outer.distanceForward(this.train.s, this.stopMark(this.nextEntry.stationIndex)); }
  delaySec(): number { return this.clock - this.nextEntry.arrive; }

  spawnAi() {
    const headway = 240; // s (Yamanote peak ≈ 2.5–4 min)
    const speed = this.outer.length / (62 * 60); // average incl. stops ≈ 9.3 m/s
    for (const loop of ['outer', 'inner'] as const) {
      const track = loop === 'outer' ? this.outer : this.inner;
      const count = Math.floor(62 * 60 / headway);
      for (let k = 0; k < count; k++) {
        // preceding trains one headway apart (≈2.2 km); the first one is a full headway ahead so a punctual driver never catches it
        let s = this.train.s + speed * headway * (k + 1);
        if (loop === 'inner') s = this.inner.length - this.outer.wrap(this.train.s) * (this.inner.length / this.outer.length) + speed * headway * k + 800;
        s = track.wrap(s);
        const nextStop = track.nextStationIndex(s);
        this.ai.push({ s, v: 20, lengthM: this.train.lengthM, loop, nextStop, dwellLeft: 0, id: `${loop}-${k}` });
      }
    }
  }

  private stepAi(dt: number) {
    for (const t of this.ai) {
      const track = t.loop === 'outer' ? this.outer : this.inner;
      if (t.dwellLeft > 0) { t.dwellLeft -= dt; t.v = 0; if (t.dwellLeft <= 0) t.nextStop = (t.nextStop + 1) % track.stations.length; continue; }
      const target = track.wrap(track.stations[t.nextStop].s + t.lengthM / 2);
      const d = track.distanceForward(t.s, target);
      const vlim = Math.min(track.speedLimit(t.s), track.speedLimit(t.s + 200)) / 3.6;
      const vStop = Math.max(0.4, Math.sqrt(2 * 0.75 * Math.max(0, d - 0.5)));
      const vTarget = Math.min(vlim, vStop);
      const acc = t.v < vTarget ? 0.8 : -0.9;
      t.v = Math.max(0, Math.min(vTarget + 0.01, t.v + acc * dt));
      if (d < 1.5 && t.v <= 0.45) { t.v = 0; t.s = target; t.dwellLeft = 40; continue; }
      t.s = track.wrap(t.s + t.v * dt);
    }
  }

  /** The tail position of the nearest AI train ahead on the outer loop (for D-ATC). */
  trainAheadTail(): number | null {
    let best: number | null = null, bd = Infinity;
    for (const t of this.ai) if (t.loop === 'outer') { const tail = this.outer.wrap(t.s - t.lengthM); const d = this.outer.distanceForward(this.train.s, tail); if (d < bd && d < 3000) { bd = d; best = tail; } }
    return best;
  }

  setDoors(open: boolean) {
    if (Math.abs(this.train.v) > 0.05) { this.flash('停車中のみ操作可 / Doors: train must be stopped'); return; }
    if (open && this.doors === 'closed') { this.doors = 'opening'; this.doorTimer = 2.5; this.onDoors?.(this.doors); }
    if (!open && this.doors === 'open') { this.doors = 'closing'; this.doorTimer = 3.0; this.onDoors?.(this.doors); }
  }

  flash(msg: string, sec = 3) { this.message = msg; this.messageTimer = sec; }

  step(dt: number) {
    if (this.paused) return;
    dt *= this.timeScale;
    this.clock += dt;
    if (this.messageTimer > 0) { this.messageTimer -= dt; if (this.messageTimer <= 0) this.message = ''; }
    // doors interlock: no traction while doors not closed
    if (this.doors !== 'closed' && this.train.notch > 0) { this.train.notch = 0; this.flash('ドア閉扉前 力行不可 / Traction inhibited: doors not closed'); }
    if (this.doors === 'opening' || this.doors === 'closing') { this.doorTimer -= dt; if (this.doorTimer <= 0) { this.doors = this.doors === 'opening' ? 'open' : 'closed'; this.onDoors?.(this.doors); if (this.doors === 'closed') this.onDepartReady?.(); } }

    const stopTarget = this.stopMark(this.nextEntry.stationIndex);
    const { tascNotch } = this.atc.update(this.trainAheadTail(), stopTarget);
    // TASC has authority over the brake while engaged; the driver keeps EB and can hold a stronger brake.
    if (this.atc.tascEnabled && this.atc.tascEngaged && this.train.notch !== -9 && !this.driverOverride) this.train.notch = -tascNotch;
    this.train.step(dt);
    this.stepAi(dt);

    // arrival detection
    const d = this.outer.distanceForward(this.train.s, stopTarget);
    const overshoot = this.outer.length - d; // if we passed the mark, distanceForward wraps near length
    const err = d < 100 ? -d : overshoot < 100 ? overshoot : null; // negative = short, positive = overrun
    if (!this.atStation && Math.abs(this.train.v) < 0.01 && err !== null && Math.abs(err) < 60) {
      this.atStation = true; this.ttIndex++; this.stoppedAtIndex = this.nextEntry.stationIndex;
      const entry = this.timetable[this.ttIndex];
      const delay = this.clock - entry.arrive;
      const st = this.outer.stations[entry.stationIndex];
      const absErr = Math.abs(err);
      const gradeS = absErr <= this.stopTolerance ? 'S' : absErr <= 1 ? 'A' : absErr <= 3 ? 'B' : absErr <= 10 ? 'C' : 'D';
      let pts = { S: 100, A: 80, B: 50, C: 20, D: 0 }[gradeS]!;
      pts -= Math.min(pts, Math.round(Math.max(0, delay) / 10));   // 1 pt per 10 s late (early arrival is not penalised)
      const r: StopResult = { station: st.nameEn, errorM: err, delaySec: delay, points: pts, grade: gradeS };
      this.results.push(r); this.score += pts; this.onArrive?.(r);
      this.doorSide = this.platformSide(entry.stationIndex, 'outer');
    }
    if (this.atStation && Math.abs(this.train.v) > 0.5 && this.doors === 'closed') {
      // departed
      const depDelay = this.clock - this.timetable[this.ttIndex].depart;
      this.atStation = false;
      if (depDelay < -5) this.flash(`早発 / Early departure ${Math.round(-depDelay)} s`, 4);
      if (this.ttIndex >= this.timetable.length - 1) { this.ttIndex = 0; this.timetable = buildTimetable(this.outer, this.stock, this.timetable[this.timetable.length - 1].stationIndex, this.clock - 40); }
    }
    if (this.atStation && Math.abs(this.train.v) > 0.5 && this.doors !== 'closed') { this.train.setNotch(-9); this.flash('ドア開扉中に走行！ 非常ブレーキ / Moving with doors open: EMERGENCY BRAKE', 5); this.score -= 50; }
  }
}
