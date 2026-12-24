// Layered CC0 fighting-game SFX (Web Audio buffer cache) + lazy-loaded CC0 anime-style BGM

const SFX_FILES = {
  tick: './audio/tick.mp3?v=1.4.2.2',
  land: './audio/land.mp3?v=1.4.2.2',
  pick: './audio/pick.mp3?v=1.4.2.2',
  urgent: './audio/urgent.mp3?v=1.4.2.2',
  clash: './audio/clash.mp3?v=1.4.2.2',
  crit: './audio/crit.mp3?v=1.4.2.2',
  followup: './audio/followup.mp3?v=1.4.2.2',
  dodge: './audio/dodge.mp3?v=1.4.2.2',
  heal: './audio/heal.mp3?v=1.4.2.2',
  cutin: './audio/cutin.mp3?v=1.4.2.2',
  ko: './audio/ko.mp3?v=1.4.2.2',
  victory: './audio/victory.mp3',
  defeat: './audio/defeat.mp3'
};

const BGM_PLAYLISTS = {
  home: [
    './audio/bgm_home_1.mp3?v=1.4.2.2',
    './audio/bgm_home_2.mp3?v=1.4.2.2'
  ],
  draft: [
    './audio/bgm_draft.mp3?v=1.4.2.2'
  ],
  battle: [
    './audio/bgm_battle.mp3?v=1.4.2.2'
  ]
};

const BGM_BASE_MIX = {
  home: 0.19,
  draft: 0.21,
  battle: 0.19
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

    // Gentle 3-scene background music manager (lazy-loaded on first user gesture)
    this.bgmEnabled = localStorage.getItem('animeBattleBgm') !== '0';
    this.bgmUnlocked = false;
    this.bgmScene = 'home';
    this.bgmHomeIdx = Math.floor(Math.random() * BGM_PLAYLISTS.home.length);
    this.bgmAudio = null;
    this.bgmActiveSrc = '';
    this.bgmDuckFactor = 1.0;
    this.bgmDuckTimer = null;
    this.bgmFadeRaf = null;
    this.bgmTargetVol = 0;

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (!this.bgmAudio) return;
        if (document.hidden) {
          this.bgmAudio.pause();
        } else if (this.canPlayBgm()) {
          this.bgmAudio.play().catch(() => {});
          this.applyBgmVolume();
        }
      });
    }
  }

  canPlayBgm() {
    return this.bgmUnlocked && this.bgmEnabled && !this.muted && this.volume > 0 && (typeof document === 'undefined' || !document.hidden);
  }

  computeBgmVolume() {
    if (!this.bgmEnabled || this.muted || this.volume <= 0) return 0;
    const base = BGM_BASE_MIX[this.bgmScene] ?? 0.22;
    return Math.max(0, Math.min(1, this.volume * base * this.bgmDuckFactor));
  }

  applyBgmVolume(instant = false) {
    if (!this.bgmAudio) return;
    const target = this.computeBgmVolume();
    this.bgmTargetVol = target;
    if (instant) {
      if (this.bgmFadeRaf) {
        cancelAnimationFrame(this.bgmFadeRaf);
        this.bgmFadeRaf = null;
      }
      this.bgmAudio.volume = target;
      return;
    }
    if (this.bgmFadeRaf) return;
    const step = () => {
      if (!this.bgmAudio) {
        this.bgmFadeRaf = null;
        return;
      }
      const diff = this.bgmTargetVol - this.bgmAudio.volume;
      if (Math.abs(diff) < 0.008) {
        this.bgmAudio.volume = this.bgmTargetVol;
        this.bgmFadeRaf = null;
        return;
      }
      this.bgmAudio.volume = Math.max(0, Math.min(1, this.bgmAudio.volume + diff * 0.14));
      this.bgmFadeRaf = requestAnimationFrame(step);
    };
    this.bgmFadeRaf = requestAnimationFrame(step);
  }

  ensureBgmElement() {
    if (this.bgmAudio) return this.bgmAudio;
    const a = new Audio();
    a.preload = 'auto';
    a.volume = 0;
    a.addEventListener('ended', () => {
      if (this.bgmScene === 'home') {
        this.bgmHomeIdx = (this.bgmHomeIdx + 1) % BGM_PLAYLISTS.home.length;
        this.startBgmSrc(BGM_PLAYLISTS.home[this.bgmHomeIdx], false);
      } else {
        a.currentTime = 0;
        if (this.canPlayBgm()) a.play().catch(() => {});
      }
    });
    this.bgmAudio = a;
    return a;
  }

  startBgmSrc(src, loop) {
    const a = this.ensureBgmElement();
    const same = this.bgmActiveSrc === src;
    a.loop = loop;
    if (!same) {
      this.bgmActiveSrc = src;
      a.src = src;
      a.volume = 0;
    }
    if (this.canPlayBgm()) {
      a.play().catch(() => {});
      this.applyBgmVolume();
    } else {
      a.pause();
      a.volume = 0;
    }
  }

  unlockBgm() {
    if (!this.bgmUnlocked) {
      this.bgmUnlocked = true;
    }
    this.setScene(this.bgmScene);
  }

  setScene(scene) {
    const next = scene === 'battle' ? 'battle' : scene === 'draft' ? 'draft' : 'home';
    const changed = this.bgmScene !== next;
    this.bgmScene = next;
    if (!this.bgmUnlocked || !this.bgmEnabled || this.muted || this.volume <= 0) {
      if (this.bgmAudio) {
        this.bgmAudio.pause();
        this.bgmAudio.volume = 0;
      }
      return;
    }
    const desiredSrc = next === 'battle'
      ? BGM_PLAYLISTS.battle[0]
      : next === 'draft'
        ? BGM_PLAYLISTS.draft[0]
        : BGM_PLAYLISTS.home[this.bgmHomeIdx % BGM_PLAYLISTS.home.length];
    if (changed || !this.bgmActiveSrc || this.bgmActiveSrc !== desiredSrc) {
      this.startBgmSrc(desiredSrc, next !== 'home');
    } else if (this.bgmAudio && this.bgmAudio.paused && this.canPlayBgm()) {
      this.bgmAudio.play().catch(() => {});
      this.applyBgmVolume();
    } else {
      this.applyBgmVolume();
    }
  }

  toggleBgm() {
    this.bgmEnabled = !this.bgmEnabled;
    try {
      localStorage.setItem('animeBattleBgm', this.bgmEnabled ? '1' : '0');
    } catch {}
    if (this.bgmEnabled) {
      this.bgmUnlocked = true;
      this.setScene(this.bgmScene);
    } else if (this.bgmAudio) {
      this.bgmAudio.pause();
      this.applyBgmVolume(true);
    }
    return this.bgmEnabled;
  }

  isBgmEnabled() {
    return this.bgmEnabled;
  }

  duckBgm(ms = 3000) {
    if (!this.bgmAudio) return;
    this.bgmDuckFactor = 0.22;
    this.applyBgmVolume();
    if (this.bgmDuckTimer) clearTimeout(this.bgmDuckTimer);
    this.bgmDuckTimer = setTimeout(() => {
      this.bgmDuckFactor = 1.0;
      this.applyBgmVolume();
    }, ms);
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
    if (this.bgmAudio) {
      if (this.muted || this.volume <= 0 || !this.bgmEnabled) {
        this.bgmAudio.pause();
        this.applyBgmVolume(true);
      } else if (this.canPlayBgm()) {
        if (!this.bgmActiveSrc) this.setScene(this.bgmScene);
        else {
          this.bgmAudio.play().catch(() => {});
          this.applyBgmVolume();
        }
      }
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
    const rate = 0.90 + Math.min(1, speedRatio) * 0.18;
    this.play('tick', { volume: 0.30, rate, maxDur: 0.09 });
  }

  land() {
    this.play('land', { volume: 0.48, rate: 1.0, maxDur: 0.40 });
  }

  pickLock() {
    this.play('pick', { volume: 0.50, rate: 1.0, maxDur: 0.18 });
  }

  timerUrgent() {
    this.play('urgent', { volume: 0.26, rate: 0.96, maxDur: 0.14 });
  }

  clash(isCrit = false) {
    if (isCrit) {
      this.play('crit', { volume: 0.56, rate: 1.0, maxDur: 0.66 });
    } else {
      this.play('clash', { volume: 0.50, rate: 0.98, maxDur: 0.42 });
    }
  }

  followUp() {
    this.play('followup', { volume: 0.44, rate: 1.03, maxDur: 0.32 });
  }

  dodge() {
    this.play('dodge', { volume: 0.44, rate: 1.0, maxDur: 0.31 });
  }

  heal() {
    this.play('heal', { volume: 0.36, maxDur: 0.82 });
  }

  abilityCutIn() {
    this.play('cutin', { volume: 0.46, rate: 1.0, maxDur: 1.2 });
  }

  koBoom() {
    this.play('ko', { volume: 0.60, rate: 1.0, maxDur: 1.85 });
  }

  victory() {
    this.duckBgm(3200);
    this.play('victory', { volume: 0.55, maxDur: 2.8 });
  }

  defeat() {
    this.duckBgm(2600);
    this.play('defeat', { volume: 0.55, maxDur: 2.2 });
  }
}

export const sound = new SoundEngine();
