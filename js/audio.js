// Real downloaded SFX engine backed by Web Audio buffer cache with master volume control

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

  play(key, { volume = 0.55, rate = 1, maxDur = null, startOffset = 0, lowpassHz = 0, softAttack = false } = {}) {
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
        if (softAttack) {
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.linearRampToValueAtTime(volume, t0 + 0.008);
        } else {
          gain.gain.setValueAtTime(volume, t0);
        }
        if (maxDur && buf.duration > maxDur) {
          const endAt = t0 + maxDur;
          const fadeStart = Math.max(t0 + (softAttack ? 0.012 : 0), endAt - 0.07);
          gain.gain.setValueAtTime(volume, fadeStart);
          gain.gain.linearRampToValueAtTime(0.0001, endAt);
        }
        if (lowpassHz > 0 && ctx.createBiquadFilter) {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(lowpassHz, t0);
          lp.Q.setValueAtTime(0.65, t0);
          src.connect(lp);
          lp.connect(gain);
        } else {
          src.connect(gain);
        }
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
    const rate = 0.86 + Math.min(1, speedRatio) * 0.16;
    this.play('tick', { volume: 0.11, rate, maxDur: 0.09, lowpassHz: 2200, softAttack: true });
  }

  land() {
    this.play('land', { volume: 0.28, rate: 0.96, maxDur: 0.95, lowpassHz: 3200, softAttack: true });
  }

  pickLock() {
    this.play('pick', { volume: 0.26, rate: 0.92, maxDur: 0.42, lowpassHz: 2900, softAttack: true });
  }

  timerUrgent() {
    this.play('urgent', { volume: 0.14, rate: 0.88, maxDur: 0.16, lowpassHz: 1850, softAttack: true });
  }

  clash(isCrit = false) {
    if (isCrit) {
      this.play('crit', { volume: 0.36, rate: 0.96, maxDur: 1.0, lowpassHz: 3600, softAttack: true });
    } else {
      this.play('clash', { volume: 0.3, rate: 0.95, maxDur: 0.75, lowpassHz: 3300, softAttack: true });
    }
  }

  followUp() {
    this.play('followup', { volume: 0.26, rate: 0.96, maxDur: 0.55, lowpassHz: 3100, softAttack: true });
  }

  dodge() {
    this.play('dodge', { volume: 0.23, rate: 0.96, maxDur: 0.45, lowpassHz: 3000, softAttack: true });
  }

  heal() {
    this.play('heal', { volume: 0.24, maxDur: 0.9, lowpassHz: 3800, softAttack: true });
  }

  abilityCutIn() {
    this.play('cutin', { volume: 0.33, rate: 0.96, maxDur: 1.1, lowpassHz: 3300, softAttack: true });
  }

  koBoom() {
    this.play('ko', { volume: 0.46, rate: 0.95, maxDur: 1.85, lowpassHz: 3500, softAttack: true });
  }

  victory() {
    this.play('victory', { volume: 0.55, maxDur: 2.8 });
  }

  defeat() {
    this.play('defeat', { volume: 0.55, maxDur: 2.2 });
  }
}

export const sound = new SoundEngine();
