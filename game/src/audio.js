// audio.js — all sound is synthesized live with the Web Audio API.
// No audio files, no network: an engine voice that follows speed, a
// look-ahead step sequencer for the music loop, and one-shot SFX.
// AudioContext is created on the first user gesture (autoplay policy).

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.musicTimer = null;
    this.musicStep = 0;
    this.nextNoteTime = 0;
    this.engineOsc = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.skidSrc = null;
    this.skidGain = null;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(this.ctx.destination);
    this.startEngineVoice();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
  }

  // --- engine voice: two detuned saws through a lowpass, pitch follows speed ---
  startEngineVoice() {
    const ctx = this.ctx;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    const sub = ctx.createOscillator();
    sub.type = 'square';
    sub.frequency.value = 28;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;
    this.engineOsc.connect(this.engineFilter);
    sub.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    sub.start();
    this._engineSub = sub;
  }

  setEngine(speedNorm, drifting, boosting) {
    if (!this.ctx || !this.engineOsc) return;
    const t = this.ctx.currentTime;
    const f = 55 + speedNorm * 165 + (boosting ? 45 : 0);
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.06);
    this._engineSub.frequency.setTargetAtTime(f / 2, t, 0.06);
    this.engineFilter.frequency.setTargetAtTime(320 + speedNorm * 1400, t, 0.1);
    this.engineGain.gain.setTargetAtTime(0.05 + speedNorm * 0.075 + (drifting ? 0.02 : 0), t, 0.08);
  }

  // --- one-shot tone helper ---
  tone(freq, dur, type = 'sine', vol = 0.2, when = 0, slideTo = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noise(dur, vol = 0.2, filterFreq = 1200, type = 'bandpass', when = 0, slideTo = null) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = type;
    flt.frequency.setValueAtTime(filterFreq, t);
    if (slideTo) flt.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  // --- named SFX ---
  beep() { this.tone(660, 0.14, 'square', 0.16); }
  go() { this.tone(880, 0.4, 'square', 0.2, 0, 1320); this.noise(0.25, 0.1, 3000, 'highpass'); }
  click() { this.tone(1200, 0.05, 'square', 0.1); }
  lap() { this.tone(523, 0.12, 'triangle', 0.2); this.tone(784, 0.2, 'triangle', 0.2, 0.1); }
  finish() {
    [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.22, i * 0.13));
  }
  bump() { this.noise(0.12, 0.25, 300, 'lowpass'); this.tone(90, 0.12, 'sine', 0.3, 0, 55); }
  offroad() { this.noise(0.2, 0.1, 500, 'lowpass'); }
  driftTick() { this.noise(0.3, 0.07, 2400, 'bandpass'); }
  boost() { this.noise(0.7, 0.22, 600, 'bandpass', 0, 4200); this.tone(220, 0.6, 'sawtooth', 0.08, 0, 660); }
  slipstream() { this.tone(990, 0.1, 'sine', 0.14); this.tone(1320, 0.14, 'sine', 0.14, 0.09); }

  // --- music: 8th-note look-ahead sequencer, 126 BPM, A-minor drive ---
  startMusic() {
    if (!this.ctx || this.musicTimer) return;
    this.musicStep = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.05;
    const stepDur = 60 / 126 / 2;
    // Bass riff (A minor): roots per bar; lead plucks on the off-beats.
    const bass = [55, 0, 55, 0, 65.41, 0, 55, 0, 49, 0, 49, 0, 58.27, 0, 65.41, 0];
    const lead = [220, 261.63, 329.63, 440, 329.63, 261.63, 220, 196, 220, 261.63, 329.63, 392, 329.63, 261.63, 246.94, 220];
    this.musicTimer = setInterval(() => {
      if (!this.ctx) return;
      while (this.nextNoteTime < this.ctx.currentTime + 0.12) {
        const i = this.musicStep % 16;
        const when = this.nextNoteTime - this.ctx.currentTime;
        if (bass[i]) this.toneAt(bass[i], stepDur * 0.9, 'triangle', 0.16, when);
        if (this.musicStep % 2 === 0) this.toneAt(lead[i], stepDur * 0.5, 'square', 0.045, when);
        if (this.musicStep % 4 === 2) this.noiseAt(0.03, 0.05, 6000, 'highpass', when);
        this.musicStep++;
        this.nextNoteTime += stepDur;
      }
    }, 25);
  }

  toneAt(freq, dur, type, vol, when) {
    const t = this.ctx.currentTime + when;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noiseAt(dur, vol, freq, type, when) {
    const t = this.ctx.currentTime + when;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const flt = this.ctx.createBiquadFilter();
    flt.type = type;
    flt.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  stopMusic() {
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }
}
