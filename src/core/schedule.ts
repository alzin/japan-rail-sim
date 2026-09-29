import type { Track } from './track';
import type { RollingStock } from './rollingStock';

export interface TimetableEntry { stationIndex: number; arrive: number; depart: number; dwell: number }

/** Major stations get longer dwell times (real Yamanote practice: 30–60 s). */
const MAJOR = new Set(['JY01', 'JY05', 'JY13', 'JY17', 'JY20', 'JY25', 'JY03', 'JY21', 'JY29', 'JY30']);

/**
 * Generates a realistic timetable by kinematic simulation: accelerate at spec, cruise at the line limit,
 * brake at 3.0 km/h/s, plus driver margin. Full outer loop comes out at ~61–64 min like the real service.
 */
export function buildTimetable(track: Track, stock: RollingStock, startIndex: number, startTimeSec: number): TimetableEntry[] {
  const st = track.stations; const n = st.length; const out: TimetableEntry[] = [];
  let t = startTimeSec;
  const aAcc = stock.startAccelKmhs / 3.6 * 0.85, aDec = 3.0 / 3.6;
  for (let k = 0; k <= n; k++) {
    const i = (startIndex + k) % n;
    const dwell = MAJOR.has(st[i].code) ? 50 : 35;
    if (k === 0) { out.push({ stationIndex: i, arrive: t, depart: t + dwell, dwell }); t += dwell; continue; }
    const prev = (startIndex + k - 1) % n;
    const dist = track.distanceForward(st[prev].s, st[i].s);
    // representative limit: sample along the segment
    let vlim = 90; for (let d = 0; d < dist; d += 50) vlim = Math.min(vlim, track.speedLimit(st[prev].s + d) + 8);
    const vmax = Math.min(vlim, stock.maxSpeedKmh) / 3.6;
    const dAcc = vmax * vmax / (2 * aAcc), dDec = vmax * vmax / (2 * aDec);
    let run: number;
    if (dAcc + dDec >= dist) { const vp = Math.sqrt(2 * dist * aAcc * aDec / (aAcc + aDec)); run = vp / aAcc + vp / aDec; }
    else run = vmax / aAcc + vmax / aDec + (dist - dAcc - dDec) / vmax;
    run = Math.round((run * 1.08 + 6) / 5) * 5; // driver margin, rounded to 5 s like JR timetables
    t += run;
    out.push({ stationIndex: i, arrive: t, depart: t + dwell, dwell });
    t += dwell;
  }
  return out;
}

export function fmtClock(sec: number): string {
  sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600) % 24, m = Math.floor(sec / 60) % 60, s = sec % 60;
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}
