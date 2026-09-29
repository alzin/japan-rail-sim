/** Procedural cab audio: SiC-VVVF inverter tone, rolling noise, brake air, door chime, horn. */
export class TrainAudio {
  private ctx?: AudioContext; private master?: GainNode;
  private vvvf?: OscillatorNode; private vvvfGain?: GainNode;
  private roll?: AudioBufferSourceNode; private rollGain?: GainNode; private rollFilter?: BiquadFilterNode;
  private airGain?: GainNode;
  enabled = false;

  start() {
    if (this.ctx) { this.ctx.resume(); this.enabled = true; return; }
    const ctx = new AudioContext(); this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = 0.6; this.master.connect(ctx.destination);
    // inverter tone
    this.vvvf = ctx.createOscillator(); this.vvvf.type = 'sawtooth'; this.vvvfGain = ctx.createGain(); this.vvvfGain.gain.value = 0;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2500;
    this.vvvf.connect(lp).connect(this.vvvfGain).connect(this.master); this.vvvf.start();
    // rolling noise: looping brown noise
    const len = ctx.sampleRate * 2; const buf = ctx.createBuffer(1, len, ctx.sampleRate); const d = buf.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    this.roll = ctx.createBufferSource(); this.roll.buffer = buf; this.roll.loop = true;
    this.rollFilter = ctx.createBiquadFilter(); this.rollFilter.type = 'lowpass'; this.rollFilter.frequency.value = 400;
    this.rollGain = ctx.createGain(); this.rollGain.gain.value = 0; this.roll.connect(this.rollFilter).connect(this.rollGain).connect(this.master); this.roll.start();
    // air (brake release hiss) uses same noise via highpass
    const air = ctx.createBufferSource(); air.buffer = buf; air.loop = true; const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3000;
    this.airGain = ctx.createGain(); this.airGain.gain.value = 0; air.connect(hp).connect(this.airGain).connect(this.master); air.start();
    this.enabled = true;
  }

  private lastBrake = 0;
  update(vKmh: number, tractionFrac: number, brakeFrac: number, dt: number) {
    if (!this.ctx || !this.enabled) return; const t = this.ctx.currentTime;
    // E235 SiC inverter: carrier-like tone rising with speed, audible mainly under traction / regen
    const f = 180 + vKmh * 14 + (vKmh > 45 ? (vKmh - 45) * 8 : 0);
    this.vvvf!.frequency.setTargetAtTime(f, t, 0.05);
    const eff = Math.max(tractionFrac, brakeFrac * (vKmh > 8 ? 0.7 : 0));
    this.vvvfGain!.gain.setTargetAtTime(0.045 * eff * Math.min(1, vKmh / 15 + 0.2), t, 0.1);
    this.rollGain!.gain.setTargetAtTime(Math.min(0.5, vKmh / 120) * 0.35, t, 0.1);
    this.rollFilter!.frequency.setTargetAtTime(300 + vKmh * 12, t, 0.1);
    // brake release hiss when brake reduces
    if (brakeFrac < this.lastBrake - 0.05) { this.airGain!.gain.setTargetAtTime(0.25, t, 0.02); this.airGain!.gain.setTargetAtTime(0, t + 0.3, 0.4); }
    this.lastBrake += (brakeFrac - this.lastBrake) * Math.min(1, dt * 4);
  }

  private tone(freq: number, dur: number, when = 0, type: OscillatorType = 'sine', gain = 0.25) {
    if (!this.ctx) return; const o = this.ctx.createOscillator(); const g = this.ctx.createGain(); o.type = type; o.frequency.value = freq;
    const t = this.ctx.currentTime + when; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + 0.02); g.gain.setTargetAtTime(0, t + dur, 0.08);
    o.connect(g).connect(this.master!); o.start(t); o.stop(t + dur + 0.5);
  }
  doorChime() { for (let i = 0; i < 4; i++) { this.tone(1046, 0.25, i * 0.55); this.tone(830, 0.25, i * 0.55 + 0.28); } }
  departureBell() { for (let i = 0; i < 6; i++) this.tone(1568, 0.12, i * 0.18, 'square', 0.06); }
  horn() { this.tone(370, 1.2, 0, 'sawtooth', 0.2); this.tone(466, 1.2, 0, 'sawtooth', 0.2); }
  atcBell() { this.tone(2000, 0.08, 0, 'square', 0.08); this.tone(2000, 0.08, 0.15, 'square', 0.08); }
  stopChime() { this.tone(880, 0.3); this.tone(1108, 0.3, 0.3); this.tone(1318, 0.5, 0.6); }
}
