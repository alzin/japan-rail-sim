import type { Game } from '../core/game';
import { fmtClock } from '../core/schedule';
import { serviceTarget } from './serviceTarget';

/** Compact readable driving instruments; deeper service data stays on demand. */
export class Hud {
  private el: Record<string, HTMLElement> = {};
  private lastResultTime = 0;
  constructor(private game: Game, root: HTMLElement) {
    root.innerHTML = `
      <div id="journey"><span class="line-roundel">JY</span><div><small>山手線 外回り · YAMANOTE</small><strong id="next"></strong><span id="journey-state"></span></div></div>
      <div id="dash">
        <div id="speedo"><strong id="speed">0</strong><span>km/h</span><small id="atc">ATC 90</small></div>
        <div id="notch" title="Scroll here to adjust the master controller"><small>HANDLE</small><strong id="notch-label">N</strong><span id="applied"></span><small id="bc"></small></div>
        <div id="driving-status"><div class="status-row"><span id="doors" class="badge"></span><span id="tasc" class="badge"></span><span id="eb" class="badge" hidden>EMERGENCY</span></div><strong id="guidance"></strong><span id="dist"></span><button type="button" id="inline-recover" hidden>Recover missed stop</button></div>
      </div>
      <details id="service-details"><summary>Service details</summary><div class="service-grid"><span>Time</span><b id="clock"></b><span>Next arrival</span><b id="arr"></b><span>Schedule</span><b id="delay"></b><span>Grade</span><b id="grade"></b><span>Curve radius</span><b id="radius"></b><span>Score</span><b id="score"></b></div></details>
      <div id="msg" role="status"></div><div id="result" role="status"></div>
      <div id="help" class="hidden"><b>One-handle controller</b><p><kbd>W / ↑</kbd> power / release brake<br><kbd>S / ↓</kbd> brake / reduce power<br><kbd>N</kbd> neutral / release stopped EB<br><kbd>Space</kbd> emergency brake<br><kbd>Enter</kbd> doors · <kbd>T</kbd> TASC<br><kbd>1–5</kbd> cameras · <kbd>O</kbd> watch / drive<br><kbd>U</kbd> show / hide interface<br><kbd>P</kbd> pause · <kbd>F</kbd> ×4 time<br><kbd>H</kbd> horn · <kbd>?</kbd> close help</p><small>Orbit: drag to look, scroll to zoom.<br>Wheel notching only over HANDLE.</small></div>`;
    root.querySelectorAll<HTMLElement>('[id]').forEach(e => this.el[e.id] = e);
    game.onArrive = r => {
      const error = Math.abs(r.errorM) <= .35 ? 'Within ±35 cm' : `${r.errorM > 0 ? '+' : ''}${r.errorM.toFixed(2)} m`;
      this.el.result.textContent = `${r.grade} · ${r.station} · ${error} · ${r.points >= 0 ? '+' : ''}${r.points} points`;
      this.el.result.classList.add('show'); this.lastResultTime = game.clock;
    };
  }
  toggleHelp() { this.el.help.classList.toggle('hidden'); }
  update() {
    const g = this.game, t = g.train, speed = Math.max(0, t.v * 3.6);
    const { station, distanceM: d } = serviceTarget(g);
    this.el.speed.textContent = speed.toFixed(0); this.el.next.textContent = `${station.name} ${station.nameEn}`;
    this.el['journey-state'].textContent = `${g.autoDrive ? 'Automatic service' : 'Driver service'} · ${fmtClock(g.clock)}${t.ebLatched ? ' · EMERGENCY' : ''}${g.paused ? ' · PAUSED' : g.timeScale !== 1 ? ' · ×' + g.timeScale : ''}`;
    const distance = Math.abs(d) >= 1000 ? `${(Math.abs(d) / 1000).toFixed(2)} km` : `${Math.abs(d).toFixed(Math.abs(d) < 100 ? 1 : 0)} m`;
    this.el.dist.textContent = `${distance} ${d < 0 ? 'past stop mark' : 'to stop mark'} · arrival ${fmtClock(g.nextEntry.arrive)}`;
    this.el.clock.textContent = fmtClock(g.clock); this.el.arr.textContent = fmtClock(g.nextEntry.arrive);
    const delay = g.delaySec(); this.el.delay.textContent = delay > 0 ? `${Math.round(delay)} s late` : `${Math.round(-delay)} s until arrival`;
    this.el.grade.textContent = `${(g.outer.gradeAt(t.s) * 1000).toFixed(1)} ‰`;
    const radius = g.outer.radiusAt(t.s); this.el.radius.textContent = isFinite(radius) ? `${Math.round(radius)} m` : 'Straight'; this.el.score.textContent = String(g.score);
    this.el.atc.textContent = `ATC ${g.atc.state.pattern}`; this.el.atc.classList.toggle('warn', g.atc.state.braking);
    this.el.tasc.textContent = g.atc.tascEngaged ? 'TASC braking' : g.atc.tascEnabled ? 'TASC ready' : 'Manual stop'; this.el.eb.hidden = !t.ebLatched;
    this.el.doors.textContent = g.doors === 'closed' ? 'Doors locked' : g.doors === 'open' ? 'Doors open' : g.doors === 'closing' ? 'Closing doors' : 'Opening doors'; this.el.doors.classList.toggle('warn', g.doors !== 'closed');
    this.el['notch-label'].textContent = t.notchLabel(); this.el['notch-label'].className = t.notch > 0 ? 'power' : t.notch < 0 ? 'brake' : '';
    const applied = Math.round(t.appliedNotch); this.el.applied.textContent = applied !== t.notch ? `Applied ${applied === -9 ? 'EB' : applied < 0 ? 'B' + -applied : applied > 0 ? 'P' + applied : 'N'}` : ''; this.el.bc.textContent = `${Math.round(t.brakePressureKPa)} kPa`;
    this.el.guidance.textContent = g.paused ? 'Paused · P to resume' : g.missedStop ? (speed > .2 ? 'Missed stop · brake to a standstill' : 'Recover the missed platform stop') : t.ebLatched ? 'Emergency stop · select N when stopped' : g.atStation ? (g.doors === 'open' ? 'Enter to close doors when ready' : g.doors !== 'closed' ? 'Wait for the door interlock' : t.notch > 0 && t.appliedNotch < 0 ? 'Return handle to N, then apply power' : 'Doors locked · W / ↑ to depart') : g.atc.state.braking ? 'ATC enforcing a safe speed' : g.atc.tascEngaged ? 'TASC controlling the station approach' : d < 600 ? 'Station approach · prepare to brake' : 'Follow the permitted speed';
    this.el.msg.textContent = g.message; this.el.msg.classList.toggle('show', !!g.message); if (g.clock - this.lastResultTime > 7) this.el.result.classList.remove('show');
  }
}
