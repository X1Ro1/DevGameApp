// Modern studio SFX engine (Mixkit fighting/UI/action) backed by Web Audio buffer cache

const SFX_FILES = {
  tick: './audio/tick.mp3?v=1.4.2.2',
  land: './audio/land.mp3?v=1.4.2.3',
  pick: './audio/pick.mp3?v=1.4.2.3',
  urgent: './audio/urgent.mp3?v=1.4.2.3',
  clash: './audio/clash.mp3?v=1.4.2.3',
  crit: './audio/crit.mp3?v=1.4.2.3',
  followup: './audio/followup.mp3?v=1.4.2.3',
  dodge: './audio/dodge.mp3?v=1.4.2.3',
  heal: './audio/heal.mp3?v=1.4.2.3',
  cutin: './audio/cutin.mp3?v=1.4.2.3',
  ko: './audio/ko.mp3?v=1.4.2.3',
  victory: './audio/victory.mp3',
  defeat: './audio/defeat.mp3'
};

function readInitialVolume() {
  try {
    const raw = localStorage.getItem('animeBattleVolume');
    if (raw === null) return 0.7;
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0.7;
    return Math.max(0, Math.min(1, n));
  } catch {
    return 0.7;
  }
}

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.buffers = new Map();
    this.loading = new Map();
    this.preloadStarted = false;
    this.lastTickAt = 0;
    this.volume = readInitialVolume();
    this.muted = localStorage.getItem('animeBattleMuted') === '1' || this.volume === 0;
  }

  ensureContext() {
    if (this.muted || this.volume <= 0) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime);
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.preloadStarted) {
      this.preloadAll();
    }
    return this.ctx;
  }

  syncMasterGain() {
    if (this.masterGain && this.ctx) {
      const level = this.muted ? 0 : this.volume;
      this.masterGain.gain.setValueAtTime(level, this.ctx.currentTime);
    }
  }

  setVolume(nextVol) {
    const v = Math.max(0, Math.min(1, Number(nextVol)));
    this.volume = Number.isFinite(v) ? v : 0.7;
    this.muted = this.volume <= 0;
    try {
      localStorage.setItem('animeBattleVolume', String(this.volume.toFixed(2)));
      localStorage.setItem('animeBattleMuted', this.muted ? '1' : '0');
    } catch {}
    this.syncMasterGain();
    return this.volume;
  }

  getVolume() {
    return this.muted ? 0 : this.volume;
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
    if (this.muted || this.volume <= 0) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const trigger = (buf) => {
      if (!buf || this.muted || this.volume <= 0) return;
      try {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        if (rate !== 1) src.playbackRate.value = rate;
        const gain = ctx.createGain();
        const t0 = ctx.currentTime;
        gain.gain.setValueAtTime(volume, t0);
        if (maxDur && buf.duration > maxDur) {
          const endAt = t0 + maxDur;
          const fadeStart = Math.max(t0, endAt - 0.06);
          gain.gain.setValueAtTime(volume, fadeStart);
          gain.gain.linearRampToValueAtTime(0.0001, endAt);
        }
        src.connect(gain);
        gain.connect(this.masterGain || ctx.destination);
        src.start(t0, startOffset, maxDur || undefined);
      } catch {}
    };

    const cached = this.buffers.get(key);
    if (cached) {
      trigger(cached);
    } else {
      this.loadBuffer(key).then((buf) => {
        if (key !== 'tick') trigger(buf);
      });
    }
  }

  toggleMute() {
    if (this.muted && this.volume <= 0) {
      this.volume = 0.7;
      try { localStorage.setItem('animeBattleVolume', '0.70'); } catch {}
    }
    this.muted = !this.muted;
    try { localStorage.setItem('animeBattleMuted', this.muted ? '1' : '0'); } catch {}
    this.syncMasterGain();
    return this.muted;
  }

  tick(speedRatio = 1) {
    const nowMs = performance.now();
    if (nowMs - this.lastTickAt < 62) return;
    this.lastTickAt = nowMs;
    const rate = 0.90 + Math.min(1, speedRatio) * 0.18;
    this.play('tick', { volume: 0.30, rate, maxDur: 0.09 });
  }

  land() {
    this.play('land', { volume: 0.44, maxDur: 0.68 });
  }

  pickLock() {
    this.play('pick', { volume: 0.52, maxDur: 0.24 });
  }

  timerUrgent() {
    this.play('urgent', { volume: 0.18, maxDur: 0.22 });
  }

  clash(isCrit = false) {
    if (isCrit) {
      this.play('crit', { volume: 0.62, maxDur: 0.68 });
    } else {
      this.play('clash', { volume: 0.56, maxDur: 0.58 });
    }
  }

  followUp() {
    this.play('followup', { volume: 0.68, maxDur: 0.40 });
  }

  dodge() {
    this.play('dodge', { volume: 0.44, maxDur: 0.48 });
  }

  heal() {
    this.play('heal', { volume: 0.36, maxDur: 0.78 });
  }

  abilityCutIn() {
    this.play('cutin', { volume: 0.54, maxDur: 1.02 });
  }

  koBoom() {
    this.play('ko', { volume: 0.68, maxDur: 1.88 });
  }

  victory() {
    this.play('victory', { volume: 0.55, maxDur: 2.8 });
  }

  defeat() {
    this.play('defeat', { volume: 0.55, maxDur: 2.2 });
  }
}

export const sound = new SoundEngine();
