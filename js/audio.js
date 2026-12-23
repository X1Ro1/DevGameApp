// Real downloaded SFX engine backed by Web Audio buffer cache (zero synth beeps)

const SFX_FILES = {
  tick: './audio/tick.mp3',
  land: './audio/land.mp3',
  pick: './audio/pick.mp3',
  urgent: './audio/urgent.mp3',
  clash: './audio/clash.mp3',
  crit: './audio/crit.mp3',
  followup: './audio/followup.mp3',
  dodge: './audio/dodge.mp3',
  heal: './audio/heal.mp3',
  cutin: './audio/cutin.mp3',
  ko: './audio/ko.mp3',
  victory: './audio/victory.mp3',
  defeat: './audio/defeat.mp3'
};

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.buffers = new Map();
    this.loading = new Map();
    this.preloadStarted = false;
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
    if (!this.preloadStarted) {
      this.preloadAll();
    }
    return this.ctx;
  }

  preloadAll() {
    if (this.preloadStarted) return;
    this.preloadStarted = true;
    for (const key of Object.keys(SFX_FILES)) {
      this.loadBuffer(key);
    }
  }

  loadBuffer(key) {
    if (this.buffers.has(key)) return Promise.resolve(this.buffers.get(key));
    if (this.loading.has(key)) return this.loading.get(key);
    const url = SFX_FILES[key];
    if (!url || !this.ctx) return Promise.resolve(null);

    const p = fetch(url)
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((ab) => (ab && this.ctx ? this.ctx.decodeAudioData(ab) : null))
      .then((buf) => {
        if (buf) this.buffers.set(key, buf);
        this.loading.delete(key);
        return buf;
      })
      .catch(() => {
        this.loading.delete(key);
        return null;
      });
    this.loading.set(key, p);
    return p;
  }

  play(key, { volume = 0.55, rate = 1, maxDur = null, startOffset = 0 } = {}) {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const trigger = (buf) => {
      if (!buf || this.muted) return;
      try {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        if (rate !== 1) src.playbackRate.value = rate;
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(volume, ctx.currentTime);
        if (maxDur && buf.duration > maxDur) {
          const endAt = ctx.currentTime + maxDur;
          gain.gain.setValueAtTime(volume, Math.max(ctx.currentTime, endAt - 0.06));
          gain.gain.linearRampToValueAtTime(0.0001, endAt);
        }
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(ctx.currentTime, startOffset, maxDur || undefined);
      } catch {}
    };

    const cached = this.buffers.get(key);
    if (cached) {
      trigger(cached);
    } else {
      this.loadBuffer(key).then((buf) => {
        // Avoid delayed overlapping ticks
        if (key !== 'tick') trigger(buf);
      });
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('animeBattleMuted', this.muted ? '1' : '0');
    return this.muted;
  }

  tick(speedRatio = 1) {
    const nowMs = performance.now();
    if (nowMs - this.lastTickAt < 44) return;
    this.lastTickAt = nowMs;
    const rate = 0.96 + Math.min(1, speedRatio) * 0.28;
    this.play('tick', { volume: 0.22, rate, maxDur: 0.14 });
  }

  land() {
    this.play('land', { volume: 0.42, maxDur: 1.1 });
  }

  pickLock() {
    this.play('pick', { volume: 0.45, maxDur: 0.55 });
  }

  timerUrgent() {
    this.play('urgent', { volume: 0.28, rate: 1.12, maxDur: 0.2 });
  }

  clash(isCrit = false) {
    if (isCrit) {
      this.play('crit', { volume: 0.58, maxDur: 1.15 });
    } else {
      this.play('clash', { volume: 0.48, maxDur: 0.85 });
    }
  }

  followUp() {
    this.play('followup', { volume: 0.45, rate: 1.08, maxDur: 0.65 });
  }

  dodge() {
    this.play('dodge', { volume: 0.42, rate: 1.15, maxDur: 0.55 });
  }

  heal() {
    this.play('heal', { volume: 0.36, maxDur: 1.0 });
  }

  abilityCutIn() {
    this.play('cutin', { volume: 0.55, maxDur: 1.25 });
  }

  koBoom() {
    this.play('ko', { volume: 0.7, maxDur: 2.0 });
  }

  victory() {
    this.play('victory', { volume: 0.55, maxDur: 2.8 });
  }

  defeat() {
    this.play('defeat', { volume: 0.55, maxDur: 2.2 });
  }
}

export const sound = new SoundEngine();
