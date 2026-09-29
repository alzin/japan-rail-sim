import type { Game } from '../core/game';
import { fmtClock } from '../core/schedule';

/** Cab HUD: E235 TIMS-style glass cockpit rendered in canvas + DOM overlay. */
export class Hud {
  private speedo: HTMLCanvasElement; private ctx: CanvasRenderingContext2D;
  private el: Record<string, HTMLElement> = {};
  constructor(private game: Game, root: HTMLElement) {
    root.innerHTML = `
      <div id="cab-frame"></div>
      <div id="dash">
        <canvas id="speedo" width="420" height="420"></canvas>
        <div id="tims">
          <div class="row"><span class="lbl">次駅 NEXT</span><span id="next" class="big"></span></div>
          <div class="row"><span class="lbl">残距離 DIST</span><span id="dist" class="val"></span></div>
          <div class="row"><span class="lbl">着 ARR</span><span id="arr" class="val"></span><span class="lbl">遅延 DELAY</span><span id="delay" class="val"></span></div>
          <div class="row"><span class="lbl">時刻 TIME</span><span id="clock" class="val"></span></div>
          <div class="row"><span class="lbl">勾配 GRADE</span><span id="grade" class="val"></span><span class="lbl">曲線 R</span><span id="radius" class="val"></span></div>
          <div class="row"><span class="lbl">構造</span><span id="struct" class="val"></span><span class="lbl">SCORE</span><span id="score" class="val"></span></div>
          <div class="row"><span id="atc" class="badge">ATC 90</span><span id="tasc" class="badge off">TASC</span><span id="eb" class="badge off">EB</span><span id="doors" class="badge">DOORS</span></div>
        </div>
        <div id="notch"><div id="notch-label">N</div><div id="notch-bar"></div><div id="bc">BC 0 kPa</div></div>
      </div>
      <div id="msg"></div>
      <div id="result"></div>
      <div id="help">
        <b>山手線 外回り · E235系 · ワンハンドルマスコン</b><br>
        <kbd>↑</kbd>/<kbd>W</kbd> notch up (toward P5) · <kbd>↓</kbd>/<kbd>S</kbd> notch down (toward B8) · <kbd>Space</kbd> EB · <kbd>N</kbd> neutral<br>
        <kbd>Enter</kbd> open/close doors · <kbd>T</kbd> TASC auto-stop · <kbd>H</kbd> horn · <kbd>1</kbd>–<kbd>5</kbd> cameras · <kbd>P</kbd> pause · <kbd>F</kbd> ×4 time · <kbd>?</kbd> hide help
      </div>`;
    this.speedo = root.querySelector('#speedo')!; this.ctx = this.speedo.getContext('2d')!;
    for (const id of ['next', 'dist', 'arr', 'delay', 'clock', 'grade', 'radius', 'struct', 'score', 'atc', 'tasc', 'eb', 'doors', 'notch-label', 'notch-bar', 'bc', 'msg', 'result', 'help']) this.el[id] = root.querySelector('#' + id)!;
    game.onArrive = r => this.showResult(r);
  }

  toggleHelp() { this.el.help.classList.toggle('hidden'); }

  private showResult(r: { station: string; errorM: number; delaySec: number; points: number; grade: string }) {
    const e = this.el.result;
    const err = r.errorM; const errTxt = `${err > 0 ? '+' : ''}${(err * 100).toFixed(0)} cm ${err > 0 ? '過走 OVER' : '手前 SHORT'}`;
    e.innerHTML = `<div class="grade g${r.grade}">${r.grade}</div><div><b>${r.station}</b> 停止位置 ${Math.abs(err) <= 0.35 ? '<span class="ok">ピタリ ±35cm 以内</span>' : errTxt}<br>遅延 ${r.delaySec >= 0 ? '+' : ''}${Math.round(r.delaySec)} s · +${r.points} pts</div>`;
    e.classList.add('show'); setTimeout(() => e.classList.remove('show'), 5000);
  }

  update() {
    const g = this.game; const t = g.train; const v = t.v * 3.6;
    this.drawSpeedo(v, g.atc.state.pattern, g.atc.state.limit);
    const ns = g.nextStation; const d = g.distToNextStop();
    this.el.next.textContent = `${ns.name} ${ns.nameEn} (${ns.code})`;
    this.el.dist.textContent = d > 1000 ? `${(d / 1000).toFixed(2)} km` : `${d.toFixed(0)} m`;
    if (d < 300) this.el.dist.textContent = `${d.toFixed(1)} m`;
    this.el.arr.textContent = fmtClock(g.nextEntry.arrive);
    const delay = g.delaySec(); this.el.delay.textContent = `${delay >= 0 ? '+' : '−'}${fmtClock(Math.abs(delay)).slice(3)}`; this.el.delay.className = 'val ' + (delay > 60 ? 'warn' : '');
    this.el.clock.textContent = fmtClock(g.clock);
    const gr = g.outer.gradeAt(t.s) * 1000; this.el.grade.textContent = `${gr >= 0 ? '+' : ''}${gr.toFixed(1)} ‰`;
    const R = g.outer.radiusAt(t.s); this.el.radius.textContent = isFinite(R) ? `${R.toFixed(0)} m` : '直線';
    this.el.struct.textContent = { ground: '地平', bridge: '高架', embankment: '築堤', tunnel: 'トンネル' }[g.outer.sample(t.s).structure];
    this.el.score.textContent = `${g.score}`;
    const a = g.atc.state; this.el.atc.textContent = `ATC ${a.limit}${a.target ? ` ▼${a.target.speed} @${a.target.dist.toFixed(0)}m` : ''}${a.trainAheadDist !== null && a.trainAheadDist < 1500 ? ` · 先行 ${a.trainAheadDist.toFixed(0)}m` : ''}`;
    this.el.atc.className = 'badge ' + (a.braking ? 'alarm' : '');
    this.el.tasc.className = 'badge ' + (g.atc.tascEnabled ? 'on' : 'off');
    this.el.eb.className = 'badge ' + (t.ebLatched ? 'alarm' : 'off');
    this.el.doors.textContent = g.doors === 'closed' ? 'DOORS 閉' : `DOORS ${g.doorSide === 'left' ? '左' : '右'} ${g.doors === 'open' ? '開' : g.doors === 'opening' ? '開扉中' : '閉扉中'}`;
    this.el.doors.className = 'badge ' + (g.doors === 'closed' ? 'on' : 'alarm');
    this.el['notch-label'].textContent = t.notchLabel(); this.el['notch-label'].className = t.notch > 0 ? 'p' : t.notch < 0 ? 'b' : '';
    const frac = t.notch === -9 ? -1.1 : t.notch < 0 ? t.notch / 8 : t.notch / 5;
    this.el['notch-bar'].style.background = `linear-gradient(to top, ${frac < 0 ? '#ff7043' : '#66bb6a'} ${Math.abs(frac) * 50}%, #222 ${Math.abs(frac) * 50}%)`;
    this.el.bc.textContent = `BC ${t.brakePressureKPa.toFixed(0)} kPa${t.wheelSlip ? ' 滑走!' : ''}`;
    this.el.msg.textContent = g.message; this.el.msg.style.opacity = g.message ? '1' : '0';
  }

  private drawSpeedo(v: number, pattern: number, limit: number) {
    const c = this.ctx; const W = 420, cx = 210, cy = 210, r = 180; c.clearRect(0, 0, W, W);
    c.fillStyle = '#0b0e12'; c.beginPath(); c.arc(cx, cy, 205, 0, 7); c.fill();
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25, maxV = 140;
    const ang = (kmh: number) => a0 + (a1 - a0) * Math.min(kmh, maxV) / maxV;
    // ATC pattern arc (green permitted, red beyond)
    c.lineWidth = 14; c.strokeStyle = '#1e7d3a'; c.beginPath(); c.arc(cx, cy, r + 10, a0, ang(pattern)); c.stroke();
    c.strokeStyle = '#7a1c1c'; c.beginPath(); c.arc(cx, cy, r + 10, ang(pattern), a1); c.stroke();
    c.strokeStyle = '#ffd400'; c.lineWidth = 4; c.beginPath(); c.arc(cx, cy, r + 20, ang(limit) - 0.02, ang(limit) + 0.02); c.stroke();
    // ticks
    for (let k = 0; k <= maxV; k += 5) { const a = ang(k); const big = k % 20 === 0; c.strokeStyle = big ? '#eee' : '#777'; c.lineWidth = big ? 3 : 1.5; c.beginPath(); c.moveTo(cx + Math.cos(a) * (r - (big ? 22 : 12)), cy + Math.sin(a) * (r - (big ? 22 : 12))); c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); c.stroke(); if (big) { c.fillStyle = '#eee'; c.font = 'bold 20px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(k), cx + Math.cos(a) * (r - 44), cy + Math.sin(a) * (r - 44)); } }
    // needle
    const a = ang(v); c.strokeStyle = '#ff3b30'; c.lineWidth = 5; c.beginPath(); c.moveTo(cx - Math.cos(a) * 20, cy - Math.sin(a) * 20); c.lineTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8)); c.stroke();
    c.fillStyle = '#ddd'; c.beginPath(); c.arc(cx, cy, 10, 0, 7); c.fill();
    // digital
    c.fillStyle = '#fff'; c.font = 'bold 64px "Roboto Mono", monospace'; c.textAlign = 'center'; c.fillText(v.toFixed(0), cx, cy + 90); c.font = '18px sans-serif'; c.fillStyle = '#aaa'; c.fillText('km/h', cx, cy + 125);
    c.fillStyle = '#7fe08a'; c.font = 'bold 22px sans-serif'; c.fillText(`ATC ${pattern}`, cx, cy + 155);
  }
}
