class SoundEngine {
  constructor() {
    this.ctx = null;
    this.noiseBuffer = null;
    this.lastTickAt = 0;
    this.muted = localStorage.getItem('animeBattleMuted') === '1';
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  getNoiseBuffer(ctx) {
    if (this.noiseBuffer && this.noiseBuffer.sampleRate === ctx.sampleRate) {
      return this.noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 0.6);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buffer;
    return buffer;
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('animeBattleMuted', this.muted ? '1' : '0');
    return this.muted;
  }

  tone(freq, dur, type = 'sine', vol = 0.08, slideTo = null, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  noise(dur = 0.16, vol = 0.09, filterFreq = 1200, delay = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.getNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  tick(speedRatio = 1) {
    const nowMs = performance.now();
    if (nowMs - this.lastTickAt < 38) return;
    this.lastTickAt = nowMs;
    const f = 520 + Math.min(1, speedRatio) * 340;
    this.tone(f, 0.03, 'triangle', 0.04, f * 0.65);
  }

  land() {
    this.tone(523.25, 0.14, 'triangle', 0.09, null, 0);
    this.tone(659.25, 0.18, 'triangle', 0.09, null, 0.06);
    this.tone(1046.5, 0.34, 'sine', 0.10, null, 0.12);
  }

  pickLock() {
    this.tone(290, 0.09, 'sawtooth', 0.06, 580, 0);
    this.tone(740, 0.18, 'triangle', 0.09, 980, 0.05);
  }

  timerUrgent() {
    this.tone(860, 0.08, 'square', 0.032, 760);
  }

  clash(isCrit = false) {
    this.noise(isCrit ? 0.24 : 0.14, isCrit ? 0.14 : 0.09, isCrit ? 2200 : 1400);
    this.tone(isCrit ? 190 : 150, isCrit ? 0.26 : 0.16, 'sawtooth', isCrit ? 0.10 : 0.065, 45);
    if (isCrit) {
      this.tone(620, 0.22, 'triangle', 0.085, 1200, 0.02);
    }
  }

  followUp() {
    this.noise(0.09, 0.075, 2400);
    this.tone(420, 0.11, 'triangle', 0.065, 860);
  }

  dodge() {
    this.noise(0.11, 0.055, 2600);
    this.tone(760, 0.12, 'sine', 0.05, 360);
  }

  heal() {
    this.tone(520, 0.16, 'sine', 0.06, 780);
    this.tone(780, 0.22, 'sine', 0.055, 1040, 0.06);
  }

  abilityCutIn() {
    this.tone(110, 0.38, 'sawtooth', 0.09, 48);
    this.tone(440, 0.18, 'triangle', 0.075, 880, 0.05);
    this.tone(660, 0.28, 'sine', 0.085, 1320, 0.12);
    this.noise(0.16, 0.07, 2800);
  }

  koBoom() {
    this.noise(0.45, 0.16, 900);
    this.tone(125, 0.58, 'sawtooth', 0.13, 28);
    this.tone(240, 0.38, 'triangle', 0.085, 50, 0.06);
  }

  victory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((n, i) => {
      this.tone(n, 0.36, 'triangle', 0.10, null, i * 0.11);
    });
  }

  defeat() {
    const notes = [392, 349.23, 311.13, 261.63];
    notes.forEach((n, i) => {
      this.tone(n, 0.32, 'triangle', 0.08, null, i * 0.12);
    });
  }
}

export const sound = new SoundEngine();
