/**
 * Procedural cab audio (no samples yet): E235 SiC-VVVF inverter, rolling noise, rail joints, brake air,
 * compressor, door chime, departure bell, horn, ATC bell. All synthesised with WebAudio.
 *
 * The E235 (SC104 SiC hybrid inverter) is known for a fairly quiet, smooth tone that rises with speed, with a
 * carrier-frequency step change around 25 km/h. This models: a fundamental proportional to motor speed
 * (4-pole MT79 @ gear ratio 7.07, wheel 860 mm → f_motor ≈ v[km/h] × 2.9 Hz), two harmonics, and a step in the
 * PWM carrier tone.
 */
export class TrainAudio {
  private ctx?: AudioContext; private master?: GainNode;
  private motor: OscillatorNode[] = []; private motorGain?: GainNode; private motorFilter?: BiquadFilterNode;
  private carrier?: OscillatorNode; private carrierGain?: GainNode;
  private roll?: AudioBufferSourceNode; private rollGain?: GainNode; private rollFilter?: BiquadFilterNode;
  private airGain?: GainNode; private windGain?: GainNode; private windFilter?: BiquadFilterNode;
  private noise?: AudioBuffer;
  enabled = false;
  private lastBrake = 0; private nextJointDist = 25; private travelled = 0; private compressorTimer = 40;

  start() {
    if (this.ctx) { this.ctx.resume(); this.enabled = true; return; }
    const ctx = new AudioContext(); this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = 0.55;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -12; comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);
    // motor: fundamental + 2 harmonics through a band-pass that follows speed
    this.motorGain = ctx.createGain(); this.motorGain.gain.value = 0;
    this.motorFilter = ctx.createBiquadFilter(); this.motorFilter.type = 'bandpass'; this.motorFilter.Q.value = 1.2; this.motorFilter.frequency.value = 400;
    for (const [mult, type] of [[1, 'sawtooth'], [2, 'triangle'], [3.02, 'sine']] as [number, OscillatorType][]) {
      const o = ctx.createOscillator(); o.type = type; const g = ctx.createGain(); g.gain.value = mult === 1 ? 0.5 : mult === 2 ? 0.3 : 0.15;
      o.connect(g).connect(this.motorFilter); o.start(); this.motor.push(o); (o as any).__mult = mult;
    }
    this.motorFilter.connect(this.motorGain).connect(this.master);
    // PWM carrier tone (the "inverter whine"), quiet
    this.carrier = ctx.createOscillator(); this.carrier.type = 'sine'; this.carrierGain = ctx.createGain(); this.carrierGain.gain.value = 0;
    this.carrier.connect(this.carrierGain).connect(this.master); this.carrier.start();
    // noise buffer (brown-ish)
    const len = ctx.sampleRate * 3; const buf = ctx.createBuffer(1, len, ctx.sampleRate); const d = buf.getChannelData(0); let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
    this.noise = buf;
    this.roll = ctx.createBufferSource(); this.roll.buffer = buf; this.roll.loop = true;
    this.rollFilter = ctx.createBiquadFilter(); this.rollFilter.type = 'lowpass'; this.rollFilter.frequency.value = 400;
    this.rollGain = ctx.createGain(); this.rollGain.gain.value = 0; this.roll.connect(this.rollFilter).connect(this.rollGain).connect(this.master); this.roll.start();
    // wind / aerodynamic hiss at speed
    const wind = ctx.createBufferSource(); wind.buffer = buf; wind.loop = true; this.windFilter = ctx.createBiquadFilter(); this.windFilter.type = 'bandpass'; this.windFilter.frequency.value = 1200; this.windFilter.Q.value = 0.5;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0; wind.connect(this.windFilter).connect(this.windGain).connect(this.master); wind.start();
    // air (brake release hiss)
    const air = ctx.createBufferSource(); air.buffer = buf; air.loop = true; const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
    this.airGain = ctx.createGain(); this.airGain.gain.value = 0; air.connect(hp).connect(this.airGain).connect(this.master); air.start();
    this.enabled = true;
  }

  /** vKmh, traction fraction 0..1, brake fraction 0..1 (regen+air), regen fraction, frame dt, curvature (1/m) for flange squeal. */
  update(vKmh: number, tractionFrac: number, brakeFrac: number, dt: number, regenFrac = 0, curvature = 0) {
    if (!this.ctx || !this.enabled) return; const t = this.ctx.currentTime;
    // motor electrical frequency (Hz) ~ 2.9 × km/h; audible fundamental is that × 2 (magnetic noise)
    const fe = Math.max(4, vKmh * 2.9);
    for (const o of this.motor) o.frequency.setTargetAtTime(fe * 2 * (o as any).__mult, t, 0.04);
    this.motorFilter!.frequency.setTargetAtTime(300 + fe * 4, t, 0.05);
    const eff = Math.max(tractionFrac, regenFrac * 0.8);
    this.motorGain!.gain.setTargetAtTime(0.09 * eff * Math.min(1, vKmh / 12 + 0.15), t, 0.08);
    // carrier: asynchronous 1.1 kHz at low speed, synchronous multi-pulse above ~25 km/h (rises with fe)
    const carrierF = vKmh < 25 ? 1100 : Math.min(3200, fe * 27);
    this.carrier!.frequency.setTargetAtTime(carrierF, t, 0.03);
    this.carrierGain!.gain.setTargetAtTime(0.012 * eff, t, 0.08);
    // rolling noise & wind
    this.rollGain!.gain.setTargetAtTime(Math.min(0.55, vKmh / 110) * 0.4, t, 0.1);
    this.rollFilter!.frequency.setTargetAtTime(250 + vKmh * 14, t, 0.1);
    this.windGain!.gain.setTargetAtTime(Math.pow(Math.min(1, vKmh / 120), 2) * 0.12, t, 0.2);
    // rail joints: Yamanote is mostly long welded rail; expansion joints / turnouts every ~200 m give a "ta-tan"
    this.travelled += vKmh / 3.6 * dt;
    if (this.travelled >= this.nextJointDist && vKmh > 3) { this.jointClack(vKmh); this.nextJointDist = this.travelled + 120 + Math.random() * 200; }
    // flange squeal on tight curves at speed
    if (Math.abs(curvature) > 1 / 320 && vKmh > 20 && Math.random() < dt * 0.6) this.tone(2800 + Math.random() * 600, 0.25, 0, 'sine', 0.012);
    // brake release hiss when the air brake reduces
    if (brakeFrac < this.lastBrake - 0.05) { this.airGain!.gain.setTargetAtTime(0.22, t, 0.02); this.airGain!.gain.setTargetAtTime(0, t + 0.35, 0.4); }
    this.lastBrake += (brakeFrac - this.lastBrake) * Math.min(1, dt * 4);
    // compressor cycles at standstill / low speed
    this.compressorTimer -= dt; if (this.compressorTimer <= 0 && vKmh < 30) { this.compressor(); this.compressorTimer = 60 + Math.random() * 60; }
  }

  private jointClack(vKmh: number) {
    if (!this.ctx || !this.noise) return; const ctx = this.ctx;
    for (const dly of [0, 0.13 * (60 / Math.max(vKmh, 10)), 0.6 * (60 / Math.max(vKmh, 10)), 0.73 * (60 / Math.max(vKmh, 10))]) { // two bogies × two axles
      const s = ctx.createBufferSource(); s.buffer = this.noise; const g = ctx.createGain(); const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 180; f.Q.value = 2;
      const t = ctx.currentTime + dly; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.35 * Math.min(1, vKmh / 60), t + 0.005); g.gain.setTargetAtTime(0, t + 0.02, 0.03);
      s.connect(f).connect(g).connect(this.master!); s.start(t, Math.random() * 2); s.stop(t + 0.3);
    }
  }
  private compressor() {
    if (!this.ctx || !this.noise) return; const ctx = this.ctx; const s = ctx.createBufferSource(); s.buffer = this.noise; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 220; const g = ctx.createGain(); const t = ctx.currentTime;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 1); g.gain.setValueAtTime(0.08, t + 18); g.gain.linearRampToValueAtTime(0, t + 20);
    s.connect(f).connect(g).connect(this.master!); s.start(t); s.stop(t + 21);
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
