import { getAbilityTag } from '../shared/abilities.js';
import { ABILITY_TYPE_LABELS, CATEGORIES, getTier } from '../shared/battleEngine.js';
import { sound } from './audio.js';
import { ICON_PATHS, iconSvg } from './icons.js';
import { attachImgFallback, charImgSrc } from './roulette.js';

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function drawHexRadar(canvas, raw1, raw2) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.34;
  const count = CATEGORIES.length;
  const angleAt = (i) => -Math.PI / 2 + (i * Math.PI * 2) / count;

  const paint = (progress) => {
    ctx.clearRect(0, 0, w, h);

    // Grid rings
    for (let ring = 1; ring <= 4; ring++) {
      const r = (radius * ring) / 4;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const a = angleAt(i);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = ring === 4 ? 'rgba(242,237,228,0.28)' : 'rgba(242,237,228,0.1)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Spokes & labels
    ctx.font = '700 11px Montserrat, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < count; i++) {
      const a = angleAt(i);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.strokeStyle = 'rgba(242,237,228,0.12)';
      ctx.stroke();

      const lx = cx + Math.cos(a) * (radius + 24);
      const ly = cy + Math.sin(a) * (radius + 22);
      const svgBody = ICON_PATHS[CATEGORIES[i].icon] || '';
      const pathMatches = [...svgBody.matchAll(/<(path|polygon|rect)\s+([^>]+)\/>/g)];
      if (pathMatches.length && typeof Path2D !== 'undefined') {
        ctx.save();
        ctx.translate(lx - 8, ly - 8);
        ctx.scale(16 / 24, 16 / 24);
        ctx.strokeStyle = CATEGORIES[i].color;
        ctx.fillStyle = CATEGORIES[i].color;
        ctx.lineWidth = 2;
        ctx.lineCap = 'square';
        ctx.lineJoin = 'miter';
        for (const m of pathMatches) {
          const tag = m[1];
          const attrs = m[2];
          const getAttr = (k) => (attrs.match(new RegExp(`${k}="([^"]+)"`)) || [])[1];
          const p = new Path2D();
          if (tag === 'path') {
            const d = getAttr('d');
            if (d) {
              const p2 = new Path2D(d);
              if (attrs.includes('fill="currentColor"')) ctx.fill(p2);
              else ctx.stroke(p2);
            }
          } else if (tag === 'polygon') {
            const pts = (getAttr('points') || '').trim().split(/\s+/).map((pt) => pt.split(',').map(Number));
            if (pts.length >= 3) {
              p.moveTo(pts[0][0], pts[0][1]);
              for (let j = 1; j < pts.length; j++) p.lineTo(pts[j][0], pts[j][1]);
              p.closePath();
              if (attrs.includes('fill="currentColor"')) ctx.fill(p);
              else ctx.stroke(p);
            }
          } else if (tag === 'rect') {
            const rx = Number(getAttr('x') || 0);
            const ry = Number(getAttr('y') || 0);
            const rw = Number(getAttr('width') || 0);
            const rh = Number(getAttr('height') || 0);
            p.rect(rx, ry, rw, rh);
            if (attrs.includes('fill="currentColor"')) ctx.fill(p);
            else ctx.stroke(p);
          }
        }
        ctx.restore();
      } else {
        ctx.fillStyle = CATEGORIES[i].color;
        ctx.fillText(CATEGORIES[i].short, lx, ly);
      }
    }

    const drawPoly = (raw, stroke, fill) => {
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const val = Math.max(8, Math.min(100, raw[CATEGORIES[i].key] || 0));
        const r = (val / 100) * radius * progress;
        const a = angleAt(i);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.stroke();
    };

    drawPoly(raw1, '#f4d000', 'rgba(244, 208, 0, 0.28)');
    drawPoly(raw2, '#ff4c1f', 'rgba(255, 76, 31, 0.26)');
  };

  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) {
    paint(1);
    return;
  }

  const start = performance.now();
  const dur = 480;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / dur);
    paint(easeOutCubic(t));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function makeFighter(homeX, homeY, color) {
  return {
    char: null,
    color,
    homeX,
    homeY,
    x: homeX,
    y: homeY,
    vx: 0,
    vy: 0,
    lean: 0,
    scale: 1,
    targetScale: 1,
    hurt: 0,
    shield: 0,
    immortal: 0,
    silenced: 0,
    rage: 0,
    koDim: 0,
    chargeGlow: 0,
    reticle: 0,
    ghostTimer: 0
  };
}

class ArenaAnimator {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = canvas.width;
    this.H = canvas.height;
    this.imgCache = new Map();
    this.portraitCache = new Map();
    this.glowCache = new Map();

    this.rafId = null;
    this.running = false;
    this.lastTime = 0;

    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.bolts = [];
    this.slashes = [];
    this.ghosts = [];
    this.activeMotion = null;

    this.state = {
      left: makeFighter(275, 205, '#f4d000'),
      right: makeFighter(925, 205, '#ff4c1f'),
      shakeAmp: 0,
      shakePhase: 0,
      shakeDirX: 1,
      shakeDirY: 0.35,
      flash: 0,
      flashColor: '#f3f1ea',
      impactFrame: 0,
      impactColor: '#f4d000',
      camZoom: 1,
      camTargetZoom: 1,
      stamp: null,
      speedlines: 0,
      beam: null,
      hitstop: 0,
      t: 0,
      emberTimer: 0,
      moodColor: '#f4d000',
      moodAlpha: 0
    };

    // Pre-build reusable soft glow sprites (zero shadowBlur & zero per-frame gradient alloc!)
    this.getGlowSprite('#f4d000');
    this.getGlowSprite('#ff4c1f');
    this.getGlowSprite('#a8e024');
    this.getGlowSprite('#f3f1ea');
  }

  getGlowSprite(color) {
    if (this.glowCache.has(color)) return this.glowCache.get(color);
    const size = 240;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    const c = size / 2;
    const g = octx.createRadialGradient(c, c, c * 0.25, c, c, c);
    g.addColorStop(0, `${color}aa`);
    g.addColorStop(0.55, `${color}3a`);
    g.addColorStop(1, `${color}00`);
    octx.fillStyle = g;
    octx.fillRect(0, 0, size, size);
    this.glowCache.set(color, off);
    return off;
  }

  getPortraitCanvas(char) {
    if (!char) return null;
    const src = charImgSrc(char);
    const cached = this.portraitCache.get(src);
    if (cached) return cached;

    this.loadImage(char);
    return null;
  }

  loadImage(char) {
    if (!char) return null;
    const src = charImgSrc(char);
    if (this.imgCache.has(src)) return this.imgCache.get(src);

    const img = new Image();
    img.decoding = 'async';
    const buildPortrait = () => {
      if (!img.naturalWidth || !img.naturalHeight) return;
      const size = 160;
      const off = document.createElement('canvas');
      off.width = size;
      off.height = size;
      const octx = off.getContext('2d');
      octx.beginPath();
      octx.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2);
      octx.closePath();
      octx.clip();

      octx.fillStyle = '#12141a';
      octx.fillRect(0, 0, size, size);

      const aspect = img.naturalWidth / img.naturalHeight;
      let dw = size;
      let dh = dw / aspect;
      if (dh < size) {
        dh = size;
        dw = dh * aspect;
      }
      octx.drawImage(img, (size - dw) / 2, 0, dw, dh);
      this.portraitCache.set(src, off);
    };

    img.onload = buildPortrait;
    img.onerror = () => {
      if (char.remoteImage && img.src !== char.remoteImage) {
        img.src = char.remoteImage;
      }
    };
    img.src = src;
    this.imgCache.set(src, img);
    return img;
  }

  preloadBuild(slots) {
    for (const cat of CATEGORIES) {
      if (slots?.[cat.key]) this.loadImage(slots[cat.key]);
    }
  }

  setChars(c1, c2, c1b = null, c2b = null) {
    this.state.left.char = c1;
    this.state.left.partnerChar = c1b;
    this.state.right.char = c2;
    this.state.right.partnerChar = c2b;
    this.loadImage(c1);
    this.loadImage(c2);
    if (c1b) this.loadImage(c1b);
    if (c2b) this.loadImage(c2b);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    const loop = (now) => {
      if (!this.running) return;
      const rawDt = (now - this.lastTime) / 16.6667;
      this.lastTime = now;
      if (!document.hidden) {
        const dt = Math.min(2.4, Math.max(0.25, rawDt));
        this.update(dt);
        this.render();
      }
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  clearEffects() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.rings.length = 0;
    this.bolts.length = 0;
    this.slashes.length = 0;
    this.ghosts.length = 0;
    this.activeMotion = null;
    const s = this.state;
    s.beam = null;
    s.shakeAmp = 0;
    s.flash = 0;
    s.impactFrame = 0;
    s.camZoom = 1;
    s.camTargetZoom = 1;
    s.stamp = null;
    s.speedlines = 0;
    s.hitstop = 0;
    s.moodAlpha = 0;
    for (const f of [s.left, s.right]) {
      f.x = f.homeX;
      f.y = f.homeY;
      f.vx = 0;
      f.vy = 0;
      f.lean = 0;
      f.scale = 1;
      f.targetScale = 1;
      f.hurt = 0;
      f.shield = 0;
      f.immortal = 0;
      f.silenced = 0;
      f.rage = 0;
      f.koDim = 0;
      f.chargeGlow = 0;
      f.reticle = 0;
    }
  }

  addShake(amp, dirX = 1, dirY = 0.35) {
    const s = this.state;
    s.shakeAmp = Math.max(s.shakeAmp, amp);
    s.shakeDirX = dirX;
    s.shakeDirY = dirY;
  }

  spawnBurst(x, y, color, count = 24, speed = 7.5, spreadY = 1) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 165) break;
      const a = Math.random() * Math.PI * 2;
      const v = (0.35 + Math.random()) * speed;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v * spreadY - 1.1,
        r: 2 + Math.random() * 4.5,
        life: 1,
        decay: 0.022 + Math.random() * 0.026,
        color,
        gravity: 0.14
      });
    }
  }

  spawnEmber(x, y, color) {
    if (this.particles.length >= 165) return;
    this.particles.push({
      x: x + (Math.random() - 0.5) * 110,
      y: y + 40 + (Math.random() - 0.5) * 40,
      vx: (Math.random() - 0.5) * 1.4,
      vy: -1.6 - Math.random() * 2.2,
      r: 2 + Math.random() * 2.8,
      life: 0.9,
      decay: 0.026 + Math.random() * 0.018,
      color,
      gravity: -0.02
    });
  }

  spawnPopup(x, y, text, color = '#fff', size = 34) {
    // Prevent overlapping popups near the same spot
    let py = y;
    for (const pp of this.popups) {
      if (Math.abs(pp.x - x) < 120 && Math.abs(pp.y - py) < 34) {
        py -= 34;
      }
    }
    this.popups.push({
      x,
      y: Math.max(46, py),
      vy: -1.55,
      text,
      color,
      size,
      life: 1,
      decay: 0.0145,
      age: 0
    });
  }

  spawnLightning(x1, y1, x2, y2, color = '#7aaac4') {
    const pts = [{ x: x1, y: y1 }];
    const steps = 11;
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      pts.push({
        x: x1 + (x2 - x1) * f + (Math.random() - 0.5) * 42,
        y: y1 + (y2 - y1) * f + (Math.random() - 0.5) * 52
      });
    }
    pts.push({ x: x2, y: y2 });
    this.bolts.push({ pts, color, life: 1 });
  }

  spawnSlashes(x, y, color = '#5fa084', count = 4) {
    for (let i = 0; i < count; i++) {
      this.slashes.push({
        x: x + (Math.random() - 0.5) * 55,
        y: y + (Math.random() - 0.5) * 55,
        angle: -0.95 + Math.random() * 1.9,
        len: 130 + Math.random() * 85,
        color,
        life: 1
      });
    }
  }

  pushGhost(f, alpha = 0.38, color = null) {
    if (this.ghosts.length >= 16) this.ghosts.shift();
    this.ghosts.push({
      x: f.x,
      y: f.y,
      color: color || f.color,
      char: f.char,
      life: alpha
    });
  }

  prepareWindup(category, comeback1, comeback2) {
    const s = this.state;
    const isClimax = category === 'wil' || category === 'abl' || category === 'overtime';
    s.left.rage = (comeback1 || category === 'wil') ? 1 : 0;
    s.right.rage = (comeback2 || category === 'wil') ? 1 : 0;
    s.left.chargeGlow = isClimax ? 1.1 : 0.85;
    s.right.chargeGlow = isClimax ? 1.1 : 0.85;
    s.left.targetScale = 1.06;
    s.right.targetScale = 1.06;
    s.left.reticle = category === 'iq' ? 1 : 0;
    s.right.reticle = category === 'iq' ? 1 : 0;
    s.camTargetZoom = isClimax ? 1.05 : 1.02;

    this.activeMotion = {
      type: 'windup',
      elapsed: 0,
      dur: 15,
      lStart: s.left.x,
      rStart: s.right.x,
      lEnd: s.left.homeX - 46,
      rEnd: s.right.homeX + 46
    };
  }

  startDashClash(winner, category, dodge1, dodge2) {
    const s = this.state;
    const isSpd = category === 'spd';
    const isSta = category === 'sta';
    // Cross-over flash dash on speed rounds!
    const lTarget = isSpd ? 625 : winner === 1 ? 550 : winner === 2 ? 500 : 535;
    const rTarget = isSpd ? 575 : winner === 2 ? 650 : winner === 1 ? 700 : 665;
    s.speedlines = isSpd ? 0.95 : 0.55;
    s.camTargetZoom = (category === 'wil' || category === 'abl' || isSpd) ? 1.07 : 1.045;
    this.activeMotion = {
      type: 'dash',
      elapsed: 0,
      dur: isSpd ? 12 : isSta ? 18 : 15,
      lStart: s.left.x,
      rStart: s.right.x,
      lEnd: lTarget,
      rEnd: rTarget,
      lArc: dodge1 ? -82 : 0,
      rArc: dodge2 ? -82 : 0,
      jitter: isSta
    };
  }

  showStamp(text, color = '#f4d000') {
    this.state.stamp = { text, color, life: 1, age: 0 };
  }

  triggerImpact(round) {
    const s = this.state;
    const midX = this.W / 2;
    const midY = 205;
    const winSide = round.winner;
    const isKo = round.vfx === 'ko';
    const isWil = round.vfx === 'resolve';
    const isClash = Boolean(round.clash);
    const isSyn = Boolean(round.synergySide);
    const isBig = isKo || isWil || isSyn || round.crit1 || round.crit2 || round.category === 'abl';
    const color = winSide === 1 ? '#f4d000' : winSide === 2 ? '#ff4c1f' : '#f3f1ea';

    s.moodColor = round.categoryColor || color;
    s.moodAlpha = isKo ? 0.24 : isBig ? 0.16 : 0.09;

    this.activeMotion = null;
    this.addShake(isKo ? 26 : isBig ? 16 : isClash ? 12 : 9, winSide === 2 ? -1 : 1, 0.36);
    s.flash = isKo ? 0.45 : isBig ? 0.22 : isClash ? 0.16 : 0.12;
    s.flashColor = isKo ? '#f4d000' : '#f3f1ea';
    if (isBig || isClash) {
      s.impactFrame = isKo ? 4.4 : isBig ? 2.4 : 1.7;
      s.impactColor = isSyn ? '#a8e024' : (winSide === 2 ? '#ff4c1f' : '#f4d000');
      s.camZoom = isKo ? 1.11 : isBig ? 1.08 : 1.055;
    }
    s.camTargetZoom = 1.0;
    s.speedlines = isBig || isClash ? 1 : 0.55;
    s.hitstop = isKo ? 7.5 : isBig ? 4.2 : isClash ? 2.8 : 1.8;

    if (isKo) this.showStamp('K.O.!!', '#ff4c1f');
    else if (isSyn) this.showStamp('RESONANCE!', '#a8e024');
    else if (round.crit1 || round.crit2) this.showStamp('CRIT HIT', '#f4d000');
    else if (isClash) this.showStamp('CLASH!', '#f3f1ea');
    else if (isWil) this.showStamp('RESOLVE', '#f4d000');
    else if (round.category === 'abl') this.showStamp('EX SKILL', color);
    else if (round.parry1 || round.parry2) this.showStamp('PARRY', '#a8e024');
    else if (round.dodge1 || round.dodge2) this.showStamp('EVADE', '#a8e024');

    // Directional recoil impulse (smoothly damped back to homeX!)
    if (winSide === 1) {
      s.left.vx = -4.8;
      s.right.vx = isKo ? 20 : 12;
      s.right.lean = 0.25;
      s.left.lean = -0.15;
      s.left.targetScale = 1.09;
      s.right.targetScale = 0.93;
      if (isKo) s.right.koDim = 1;
    } else if (winSide === 2) {
      s.right.vx = 4.8;
      s.left.vx = isKo ? -20 : -12;
      s.left.lean = -0.25;
      s.right.lean = 0.15;
      s.right.targetScale = 1.09;
      s.left.targetScale = 0.93;
      if (isKo) s.left.koDim = 1;
    } else {
      s.left.vx = -10;
      s.right.vx = 10;
    }

    // Impact rings & sparks
    this.rings.push({ x: midX, y: midY, r: 24, maxR: isKo ? 450 : isBig ? 300 : 220, color, life: 1 });
    if (isKo || isWil) {
      this.rings.push({ x: midX, y: midY, r: 10, maxR: 540, color: '#f4d000', life: 0.95 });
    }
    this.spawnBurst(midX, midY, color, isKo ? 72 : isClash ? 44 : 34, isKo ? 14.5 : 9.5);
    this.spawnBurst(midX, midY, '#f3f1ea', isKo ? 32 : isClash ? 20 : 12, 11.5);
    if (isClash) {
      this.rings.push({ x: midX, y: midY, r: 12, maxR: 290, color: '#f3f1ea', life: 0.95 });
      this.spawnSlashes(midX, midY, '#f4d000', 4);
    }
    if (isSyn) {
      const sx = round.synergySide === 1 ? s.left.x : s.right.x;
      this.rings.push({ x: sx, y: midY, r: 18, maxR: 260, color: '#a8e024', life: 1 });
      this.spawnBurst(sx, midY, '#a8e024', 24, 9);
    }
    if (round.vfx === 'impact' || isKo || round.category === 'str') {
      // Heavy anime ground shock debris spray
      this.spawnBurst(midX, 318, '#d9d5c5', isKo ? 26 : 14, 7.2, 0.35);
    }

    if (round.vfx === 'lightning') {
      this.spawnLightning(winSide === 2 ? 900 : 300, midY, winSide === 2 ? 300 : 900, midY, '#f4d000');
      this.spawnLightning(winSide === 2 ? 900 : 300, midY - 26, winSide === 2 ? 300 : 900, midY + 24, '#f3f1ea');
    } else if (round.vfx === 'slash' || isWil) {
      this.spawnSlashes(winSide === 1 ? 760 : winSide === 2 ? 440 : midX, midY, color, isWil ? 6 : 5);
    } else if (round.vfx === 'beam') {
      s.beam = { fromLeft: winSide !== 2, color, life: 1 };
    } else if (round.vfx === 'shield') {
      if (winSide === 1) s.left.shield = 1;
      else s.right.shield = 1;
    } else if (round.vfx === 'mind') {
      this.rings.push({ x: winSide === 1 ? s.right.x : s.left.x, y: midY, r: 16, maxR: 220, color: '#f4d000', life: 1 });
      if (winSide === 1) s.right.reticle = 1;
      else s.left.reticle = 1;
    } else if (round.vfx === 'aura') {
      this.rings.push({ x: winSide === 1 ? 360 : 840, y: midY, r: 22, maxR: 230, color: '#e68c2e', life: 0.9 });
    }

    if (round.blocked1 >= 24) s.left.shield = Math.max(s.left.shield, 0.72);
    if (round.blocked2 >= 24) s.right.shield = Math.max(s.right.shield, 0.72);

    if (round.dodge1) {
      this.pushGhost(s.left, 0.58, '#a8e024');
      this.spawnPopup(330, 86, 'УКЛОНЕНИЕ', '#a8e024', 26);
      sound.dodge();
    }
    if (round.dodge2) {
      this.pushGhost(s.right, 0.58, '#a8e024');
      this.spawnPopup(870, 86, 'УКЛОНЕНИЕ', '#a8e024', 26);
      sound.dodge();
    }

    if (round.damageToP2 > 0) {
      s.right.hurt = 1;
      const lbl = round.crit1 ? `КРИТ -${round.damageToP2}` : `-${round.damageToP2}`;
      this.spawnPopup(810, 126, lbl, round.crit1 ? '#f4d000' : '#ff4c1f', round.crit1 ? 38 : 30);
    }
    if (round.damageToP1 > 0) {
      s.left.hurt = 1;
      const lbl = round.crit2 ? `КРИТ -${round.damageToP1}` : `-${round.damageToP1}`;
      this.spawnPopup(390, 126, lbl, round.crit2 ? '#f4d000' : '#ff4c1f', round.crit2 ? 38 : 30);
    }
    if (round.healP1 > 0) {
      this.spawnPopup(290, 90, `+${round.healP1} HP`, '#a8e024', 26);
      this.spawnBurst(290, midY, '#a8e024', 18, 5.2, 0.8);
      sound.heal();
    }
    if (round.healP2 > 0) {
      this.spawnPopup(910, 90, `+${round.healP2} HP`, '#a8e024', 26);
      this.spawnBurst(910, midY, '#a8e024', 18, 5.2, 0.8);
      sound.heal();
    }
    if (isKo) {
      this.spawnPopup(midX, 128, 'K.O.', '#f4d000', 68);
    }
  }

  triggerFollowUp(sub) {
    const s = this.state;
    const isLeftAtk = sub.side === 1;
    const atk = isLeftAtk ? s.left : s.right;
    const def = sub.targetSide === 1 ? s.left : s.right;

    if (sub.kind === 'blitz' || sub.kind === 'counter' || sub.kind === 'parry' || sub.kind === 'summon' || sub.kind === 'burst') {
      atk.vx = isLeftAtk ? 12 : -12;
      def.vx = sub.targetSide === 1 ? -8 : 8;
      def.hurt = Math.max(def.hurt, 0.85);
      this.addShake(7.5, isLeftAtk ? 1 : -1, 0.25);
      this.pushGhost(atk, 0.5);
      const col = sub.kind === 'parry' || sub.kind === 'counter' ? '#f4d000' : sub.kind === 'summon' ? '#f3f1ea' : '#ff4c1f';
      this.spawnSlashes(def.x, def.y, col, 3);
      this.spawnBurst(def.x, def.y, col, 16, 7);
      this.rings.push({ x: def.x, y: def.y, r: 16, maxR: 150, color: col, life: 0.9 });
      this.spawnPopup(def.x, 118, sub.label, col, 26);
      this.showStamp(sub.kind === 'counter' ? 'COUNTER' : sub.kind === 'parry' ? 'PARRY' : 'HIT x2', col);
      sound.followUp();
    } else if (sub.kind === 'shield') {
      def.shield = 0.95;
      this.spawnPopup(def.x, 96, sub.label, '#f3f1ea', 22);
    } else if (sub.kind === 'immortal') {
      def.immortal = 1;
      this.rings.push({ x: def.x, y: def.y, r: 22, maxR: 205, color: '#f4d000', life: 1 });
      this.spawnBurst(def.x, def.y, '#f4d000', 22, 8);
      this.spawnPopup(def.x, 92, sub.label || 'БЕССМЕРТИЕ', '#f4d000', 28);
      this.showStamp('IMMORTAL', '#f4d000');
    } else if (sub.kind === 'silence') {
      def.silenced = 1;
      this.spawnPopup(def.x, 98, sub.label || 'БЛОК', '#ff4c7b', 24);
      this.showStamp('SEALED', '#ff4c7b');
    } else if (sub.kind === 'dot') {
      this.spawnBurst(def.x, def.y, '#ff4c1f', 12, 5.5);
      this.spawnPopup(def.x, 112, sub.label, '#ff7d54', 22);
    } else if (sub.kind === 'luck') {
      this.rings.push({ x: atk.x, y: atk.y, r: 18, maxR: 220, color: '#5ce1b8', life: 1 });
      this.spawnBurst(atk.x, atk.y, '#5ce1b8', 24, 8.5);
      this.spawnPopup(def.x, 96, sub.label, '#5ce1b8', 28);
      this.showStamp('JACKPOT!', '#5ce1b8');
    } else if (sub.kind === 'jinx') {
      this.spawnPopup(def.x, 116, sub.label, '#ff7d54', 24);
      this.showStamp('JINXED', '#ff4c1f');
    } else if (sub.kind === 'hax') {
      this.rings.push({ x: atk.x, y: atk.y, r: 22, maxR: 175, color: '#f3f1ea', life: 0.95 });
      this.spawnBurst(atk.x, atk.y, '#f3f1ea', 16, 6);
      this.spawnPopup(atk.x, 96, sub.label, '#f3f1ea', 24);
    } else if (sub.kind === 'synergy') {
      this.rings.push({ x: atk.x, y: atk.y, r: 18, maxR: 240, color: '#a8e024', life: 1 });
      this.spawnBurst(atk.x, atk.y, '#a8e024', 26, 8.8);
      this.spawnPopup(atk.x, 86, sub.label, '#a8e024', 28);
      this.showStamp('OVERDRIVE', '#a8e024');
      sound.followUp();
    } else if (sub.kind === 'clash') {
      this.rings.push({ x: this.W / 2, y: 205, r: 16, maxR: 230, color: '#f3f1ea', life: 0.9 });
      this.spawnBurst(this.W / 2, 205, '#f4d000', 18, 8);
      this.spawnPopup(this.W / 2, 92, 'РАЗМЕН!', '#f3f1ea', 26);
      sound.clash(false);
    } else if (sub.kind === 'will') {
      atk.rage = 1;
      this.rings.push({ x: atk.x, y: atk.y, r: 24, maxR: 280, color: '#f4d000', life: 1 });
      this.spawnBurst(atk.x, atk.y, '#f4d000', 34, 10);
      this.spawnPopup(atk.x, 110, 'ВТОРОЕ ДЫХАНИЕ', '#f4d000', 30);
      this.showStamp('SECOND WIND', '#f4d000');
    }
  }

  update(dt) {
    const s = this.state;
    s.t += 0.048 * dt;

    s.camZoom += (s.camTargetZoom - s.camZoom) * Math.min(1, 0.14 * dt);
    if (s.impactFrame > 0) s.impactFrame = Math.max(0, s.impactFrame - dt);
    if (s.stamp) {
      s.stamp.age += dt;
      s.stamp.life -= 0.024 * dt;
      if (s.stamp.life <= 0) s.stamp = null;
    }

    // Brief crisp hitstop freeze-frame
    if (s.hitstop > 0) {
      s.hitstop -= dt;
      s.flash *= Math.pow(0.92, dt);
      s.shakeAmp *= Math.pow(0.93, dt);
      s.shakePhase += 2.4 * dt;
      return;
    }

    // Smooth choreographed motion (windup / dash)
    if (this.activeMotion) {
      const m = this.activeMotion;
      m.elapsed += dt;
      const p = Math.min(1, m.elapsed / m.dur);
      if (m.type === 'windup') {
        const e = easeOutCubic(p);
        s.left.x = m.lStart + (m.lEnd - m.lStart) * e;
        s.right.x = m.rStart + (m.rEnd - m.rStart) * e;
        s.left.lean = -0.14 * e;
        s.right.lean = 0.14 * e;
      } else if (m.type === 'dash') {
        const e = easeInOutCubic(p);
        const prevLx = s.left.x;
        const jit = m.jitter && p > 0.65 ? Math.sin(m.elapsed * 3.4) * 5.5 : 0;
        s.left.x = m.lStart + (m.lEnd - m.lStart) * e + jit;
        s.right.x = m.rStart + (m.rEnd - m.rStart) * e - jit;
        const arc = Math.sin(p * Math.PI);
        s.left.y = s.left.homeY + m.lArc * arc;
        s.right.y = s.right.homeY + m.rArc * arc;
        s.left.lean = 0.22 * e;
        s.right.lean = -0.22 * e;
        if (Math.abs(s.left.x - prevLx) > 5.5 && p < 0.92) {
          this.pushGhost(s.left, 0.36);
          this.pushGhost(s.right, 0.36);
        }
      }
      if (p >= 1) this.activeMotion = null;
    } else {
      // Smooth spring-damped return to neutral stance
      for (const f of [s.left, s.right]) {
        const dx = f.homeX - f.x;
        const dy = f.homeY - f.y;
        f.vx += dx * 0.018 * dt;
        f.vy += dy * 0.025 * dt;
        const damp = Math.pow(0.84, dt);
        f.vx *= damp;
        f.vy *= damp;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.lean *= Math.pow(0.86, dt);

        if (Math.abs(f.vx) > 9.5) {
          f.ghostTimer += dt;
          if (f.ghostTimer >= 1.6) {
            f.ghostTimer = 0;
            this.pushGhost(f, 0.28);
          }
        }
      }
    }

    for (const f of [s.left, s.right]) {
      f.scale += (f.targetScale - f.scale) * Math.min(1, 0.14 * dt);
      f.targetScale += (1 - f.targetScale) * Math.min(1, 0.08 * dt);
      f.hurt *= Math.pow(0.89, dt);
      f.shield *= Math.pow(0.955, dt);
      f.immortal *= Math.pow(0.968, dt);
      f.silenced *= Math.pow(0.968, dt);
      f.chargeGlow *= Math.pow(0.93, dt);
      f.reticle *= Math.pow(0.955, dt);
    }

    // Ambient comeback rage embers
    s.emberTimer += dt;
    if (s.emberTimer >= 3.0) {
      s.emberTimer = 0;
      if (s.left.rage > 0) this.spawnEmber(s.left.x, s.left.y, '#f4d000');
      if (s.right.rage > 0) this.spawnEmber(s.right.x, s.right.y, '#ff4c1f');
    }

    // Damped directional sinusoidal camera shake (smooth, never jagged random jitter!)
    s.shakePhase += 1.65 * dt;
    s.shakeAmp *= Math.pow(0.85, dt);
    if (s.shakeAmp < 0.25) s.shakeAmp = 0;

    s.flash *= Math.pow(0.84, dt);
    s.speedlines *= Math.pow(0.93, dt);
    s.moodAlpha *= Math.pow(0.975, dt);

    if (s.beam) {
      s.beam.life -= 0.032 * dt;
      if (s.beam.life <= 0) s.beam = null;
    }

    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      this.ghosts[i].life -= 0.045 * dt;
      if (this.ghosts[i].life <= 0) {
        this.ghosts[i] = this.ghosts[this.ghosts.length - 1];
        this.ghosts.pop();
      }
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;
      p.vx *= Math.pow(0.985, dt);
      p.life -= p.decay * dt;
      if (p.life <= 0) {
        this.particles[i] = this.particles[this.particles.length - 1];
        this.particles.pop();
      }
    }

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += (r.maxR - r.r) * Math.min(1, 0.17 * dt);
      r.life -= 0.038 * dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }

    for (let i = this.bolts.length - 1; i >= 0; i--) {
      this.bolts[i].life -= 0.056 * dt;
      if (this.bolts[i].life <= 0) this.bolts.splice(i, 1);
    }

    for (let i = this.slashes.length - 1; i >= 0; i--) {
      this.slashes[i].life -= 0.052 * dt;
      if (this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pp = this.popups[i];
      pp.age += dt;
      pp.y += pp.vy * dt;
      pp.vy *= Math.pow(0.955, dt);
      pp.life -= pp.decay * dt;
      if (pp.life <= 0) this.popups.splice(i, 1);
    }
  }

  drawFighterToken(f, bobY) {
    const ctx = this.ctx;
    const r = 74;
    const x = f.x;
    const y = f.y + bobY;

    ctx.save();
    ctx.translate(x, y);
    if (Math.abs(f.lean) > 0.005) ctx.rotate(f.lean);
    if (Math.abs(f.scale - 1) > 0.005) ctx.scale(f.scale, f.scale);

    // Floor aura glow (pre-rendered sprite, squashed into ellipse)
    const floorGlow = this.getGlowSprite(f.color);
    ctx.globalAlpha = 0.52;
    ctx.drawImage(floorGlow, -104, r + 4, 208, 42);

    // Outer pulsing energy halo (zero gradient alloc!)
    const pulse = 1 + Math.sin(this.state.t * 2.1) * 0.045 + f.chargeGlow * 0.22;
    const haloColor = f.rage > 0 ? '#f4d000' : f.color;
    const haloSprite = this.getGlowSprite(haloColor);
    const hs = r * 3.15 * pulse;
    ctx.globalAlpha = 0.56 + f.chargeGlow * 0.22;
    ctx.drawImage(haloSprite, -hs / 2, -hs / 2, hs, hs);
    ctx.globalAlpha = 1;

    // Optional 2v2 SUM partner token floating behind lead fighter
    if (f.partnerChar) {
      const pCanvas = this.getPortraitCanvas(f.partnerChar);
      const px = f.homeX < 600 ? -62 : 62;
      const py = -44;
      const pr = 42;
      ctx.save();
      ctx.translate(px, py);
      ctx.globalAlpha = 0.94;
      if (pCanvas) {
        ctx.drawImage(pCanvas, -pr, -pr, pr * 2, pr * 2);
      } else {
        ctx.fillStyle = '#18181f';
        ctx.beginPath();
        ctx.arc(0, 0, pr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, pr + 1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Pre-clipped circular portrait canvas (instant blit!)
    const portrait = this.getPortraitCanvas(f.char);
    if (portrait) {
      ctx.drawImage(portrait, -r, -r, r * 2, r * 2);
    } else {
      ctx.fillStyle = '#141418';
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hurt / KO overlay
    if (f.hurt > 0.05) {
      ctx.fillStyle = `rgba(255, 76, 31, ${f.hurt * 0.55})`;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }
    if (f.koDim > 0.05) {
      ctx.fillStyle = `rgba(9, 9, 11, ${f.koDim * 0.62})`;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Layered crisp ring (ZERO shadowBlur!)
    ctx.strokeStyle = f.rage > 0 ? '#f4d000' : f.color;
    ctx.globalAlpha = 0.3;
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.strokeStyle = f.hurt > 0.25 ? '#f3f1ea' : (f.rage > 0 ? '#f4d000' : f.color);
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
    ctx.stroke();

    // Tactical IQ reticle
    if (f.reticle > 0.05) {
      ctx.save();
      ctx.rotate(this.state.t * 0.8);
      ctx.globalAlpha = f.reticle * 0.85;
      ctx.strokeStyle = '#f4d000';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([12, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, r + 22, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Energy shield dome
    if (f.shield > 0.05) {
      const startA = f.homeX < 600 ? -Math.PI * 0.45 : Math.PI * 0.55;
      const endA = f.homeX < 600 ? Math.PI * 0.45 : Math.PI * 1.45;
      ctx.globalAlpha = f.shield * 0.36;
      ctx.strokeStyle = '#f4d000';
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.arc(0, 0, r + 24, startA, endA);
      ctx.stroke();
      ctx.globalAlpha = f.shield;
      ctx.strokeStyle = '#f3f1ea';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, r + 24, startA, endA);
      ctx.stroke();
    }

    // Golden Absolute Defense / Immortality Sphere (Koro-sensei, Obito, Rei, Boros...)
    if (f.immortal > 0.05) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.95, f.immortal * 0.85);
      ctx.strokeStyle = '#f4d000';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, r + 15, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = f.immortal * 0.2;
      ctx.fillStyle = '#f4d000';
      ctx.beginPath();
      ctx.arc(0, 0, r + 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Silenced / Ability-Sealed Crimson X Overlay
    if (f.silenced > 0.05) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.9, f.silenced * 0.85);
      ctx.strokeStyle = '#ff4c7b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-26, -26);
      ctx.lineTo(26, 26);
      ctx.moveTo(26, -26);
      ctx.lineTo(-26, 26);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  render() {
    const ctx = this.ctx;
    const s = this.state;
    ctx.clearRect(0, 0, this.W, this.H);

    ctx.save();
    // Dynamic clash camera zoom + damped directional shake
    if (s.camZoom > 1.002) {
      ctx.translate(this.W / 2, this.H / 2);
      ctx.scale(s.camZoom, s.camZoom);
      ctx.translate(-this.W / 2, -this.H / 2);
    }
    if (s.shakeAmp > 0.25) {
      const wave = Math.sin(s.shakePhase);
      ctx.translate(wave * s.shakeAmp * s.shakeDirX, Math.cos(s.shakePhase * 1.3) * s.shakeAmp * s.shakeDirY);
    }

    // High-contrast comic impact frame!
    if (s.impactFrame > 0) {
      ctx.fillStyle = s.impactFrame > 1.6 ? s.impactColor : '#09090b';
      ctx.globalAlpha = 0.28;
      ctx.fillRect(-60, -60, this.W + 120, this.H + 120);
      ctx.globalAlpha = 1;
    }

    // Subtle round mood radial glow (pre-rendered sprite, zero shadowBlur!)
    if (s.moodAlpha > 0.01) {
      const mSprite = this.getGlowSprite(s.moodColor || '#f4d000');
      ctx.globalAlpha = Math.min(0.42, s.moodAlpha * 1.9);
      ctx.drawImage(mSprite, this.W / 2 - 420, -120, 840, 660);
      ctx.globalAlpha = 1;
    }

    // Speedlines
    if (s.speedlines > 0.04) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${s.speedlines * 0.22})`;
      ctx.lineWidth = 2;
      const cx = this.W / 2;
      const cy = 205;
      ctx.beginPath();
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2 + s.t * 0.35;
        ctx.moveTo(cx + Math.cos(a) * 195, cy + Math.sin(a) * 135);
        ctx.lineTo(cx + Math.cos(a) * 760, cy + Math.sin(a) * 410);
      }
      ctx.stroke();
    }

    // Afterimage ghosts
    for (const g of this.ghosts) {
      const sprite = this.getGlowSprite(g.color);
      ctx.globalAlpha = Math.max(0, g.life * 0.65);
      ctx.drawImage(sprite, g.x - 105, g.y - 105, 210, 210);
      ctx.strokeStyle = g.color;
      ctx.globalAlpha = Math.max(0, g.life);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(g.x, g.y, 70, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Energy Beam (layered, zero shadowBlur)
    if (s.beam) {
      const b = s.beam;
      const y = 205;
      const xStart = b.fromLeft ? s.left.x + 40 : s.right.x - 40;
      const xEnd = b.fromLeft ? 980 : 220;
      const grad = ctx.createLinearGradient(xStart, y, xEnd, y);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.55, b.color);
      grad.addColorStop(1, 'transparent');

      ctx.globalAlpha = Math.max(0, b.life * 0.45);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 84 * b.life;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();

      ctx.globalAlpha = Math.max(0, b.life);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 46 * b.life;
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 14 * b.life;
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Fighters
    const bob1 = Math.sin(s.t * 1.35) * 6;
    const bob2 = Math.cos(s.t * 1.35) * 6;
    this.drawFighterToken(s.left, bob1);
    this.drawFighterToken(s.right, bob2);

    // Shockwave rings
    for (const r of this.rings) {
      ctx.globalAlpha = Math.max(0, r.life);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = Math.max(1, 6.5 * r.life);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Lightning bolts (layered glow, zero shadowBlur!)
    for (const b of this.bolts) {
      const a = Math.max(0, b.life);
      ctx.beginPath();
      for (let idx = 0; idx < b.pts.length; idx++) {
        const pt = b.pts[idx];
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.globalAlpha = a * 0.42;
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 13 * a;
      ctx.stroke();
      ctx.globalAlpha = a;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.5 * a;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Slashes (layered glow, zero shadowBlur!)
    for (const sl of this.slashes) {
      const a = Math.max(0, sl.life);
      ctx.save();
      ctx.translate(sl.x, sl.y);
      ctx.rotate(sl.angle);
      ctx.globalAlpha = a * 0.45;
      ctx.strokeStyle = sl.color;
      ctx.lineWidth = 18 * a;
      ctx.beginPath();
      ctx.moveTo(-sl.len / 2, 0);
      ctx.lineTo(sl.len / 2, 0);
      ctx.stroke();
      ctx.globalAlpha = a;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 4.5 * a;
      ctx.beginPath();
      ctx.moveTo(-sl.len / 2, 0);
      ctx.lineTo(sl.len / 2, 0);
      ctx.stroke();
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    // Particles (NO per-particle save/restore!)
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Floating Damage / CRIT / Reaction popups with smooth punch-in scale
    ctx.textAlign = 'center';
    for (const pp of this.popups) {
      const a = Math.max(0, pp.life);
      const popScale = pp.age < 7 ? 1 + (1 - pp.age / 7) * 0.34 : 1;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(pp.x, pp.y);
      if (popScale > 1.01) ctx.scale(popScale, popScale);
      ctx.font = `700 ${pp.size}px "Oswald", sans-serif`;
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#0b0c0f';
      ctx.strokeText(pp.text, 0, 0);
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, 0, 0);
      ctx.restore();
    }

    // Impact flash
    if (s.flash > 0.02) {
      ctx.fillStyle = s.flashColor;
      ctx.globalAlpha = s.flash;
      ctx.fillRect(0, 0, this.W, this.H);
      ctx.globalAlpha = 1;
    }

    ctx.restore();

    // Angled Arcade Action Stamp (screen-space top center)
    if (s.stamp) {
      const st = s.stamp;
      const sc = st.age < 6 ? 1 + (1 - st.age / 6) * 0.45 : 1;
      ctx.save();
      ctx.translate(this.W / 2, 46);
      ctx.rotate(-0.08);
      ctx.scale(sc, sc);
      ctx.globalAlpha = Math.max(0, Math.min(1, st.life * 1.6));
      ctx.font = '700 28px "Oswald", sans-serif';
      const tw = ctx.measureText(st.text).width;
      ctx.fillStyle = '#09090b';
      ctx.fillRect(-tw / 2 - 16, -20, tw + 32, 34);
      ctx.fillStyle = st.color;
      ctx.fillRect(-tw / 2 - 18, -22, tw + 32, 34);
      ctx.fillStyle = st.color === '#f4d000' || st.color === '#a8e024' ? '#09090b' : '#f3f1ea';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.text, -2, -4);
      ctx.restore();
    }
  }
}

class ConfettiOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rafId = null;
    this.lastTime = 0;
    this.pieces = [];
  }

  start() {
    this.stop();
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = w;
    this.canvas.height = h;
    const colors = ['#f4d000', '#ff4c1f', '#f3f1ea', '#a8e024', '#2c2c34'];
    this.pieces = Array.from({ length: 84 }, () => ({
      x: Math.random() * w,
      y: -Math.random() * h * 0.5,
      vx: (Math.random() - 0.5) * 2.8,
      vy: 2.2 + Math.random() * 3.8,
      size: 6 + Math.random() * 7,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.14,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    this.lastTime = performance.now();
    const tick = (now) => {
      const dt = Math.min(2.4, Math.max(0.25, (now - this.lastTime) / 16.6667));
      this.lastTime = now;
      if (!document.hidden) {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        for (const p of this.pieces) {
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.rot += p.vr * dt;
          if (p.y > this.canvas.height + 20) {
            p.y = -20;
            p.x = Math.random() * this.canvas.width;
          }
          const c = Math.cos(p.rot);
          const sn = Math.sin(p.rot);
          this.ctx.setTransform(c, sn, -sn, c, p.x, p.y);
          this.ctx.fillStyle = p.color;
          this.ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        }
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  stop() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}

export class BattleViewController {
  constructor() {
    this.versusPhase = document.getElementById('battle-versus-phase');
    this.fightPhase = document.getElementById('battle-fight-phase');
    this.resultPhase = document.getElementById('battle-result-phase');
    this.cutinEl = document.getElementById('ability-cutin');
    this.triggerLayer = document.getElementById('trigger-toast-layer');
    this.subtitleEl = document.getElementById('dialogue-subtitle');
    this.dlgSpeakerEl = document.getElementById('dlg-speaker');
    this.dlgTextEl = document.getElementById('dlg-text');

    this.animator = new ArenaAnimator(document.getElementById('arena-canvas'));
    this.confetti = new ConfettiOverlay(document.getElementById('confetti-canvas'));

    this.currentBattle = null;
    this.aborted = false;
    this.paused = false;
    this.speed = 1;
    this.skipped = false;
    this.mySeat = 1;
    this.versusTimer = null;
    this.onResult = null;
    this.teamMeta = null;

    document.getElementById('btn-battle-speed').addEventListener('click', (e) => {
      this.speed = this.speed === 1 ? 2 : 1;
      e.currentTarget.innerHTML = `${iconSvg('bolt')}<span>${this.speed}× скорость</span>`;
    });

    document.getElementById('btn-battle-pause').addEventListener('click', (e) => {
      this.paused = !this.paused;
      e.currentTarget.innerHTML = this.paused
        ? `${iconSvg('play')}<span>Продолжить</span>`
        : `${iconSvg('pause')}<span>Пауза</span>`;
    });

    document.getElementById('btn-battle-skip').addEventListener('click', () => {
      this.skipped = true;
      if (this.currentBattle) {
        this.showResult(this.currentBattle);
      }
    });

    document.getElementById('btn-start-fight-now').addEventListener('click', () => {
      if (this.versusTimer) {
        clearTimeout(this.versusTimer);
        this.versusTimer = null;
      }
      if (this.currentBattle && !this.aborted) {
        this.playFightSequence(this.currentBattle);
      }
    });
  }

  destroy() {
    this.aborted = true;
    this.skipped = true;
    if (this.versusTimer) {
      clearTimeout(this.versusTimer);
      this.versusTimer = null;
    }
    this.animator.stop();
    this.confetti.stop();
    this.cutinEl.classList.add('hidden');
    this.hideDialogue();
    if (this.triggerLayer) this.triggerLayer.innerHTML = '';
  }

  showDialogue(entry) {
    if (!this.subtitleEl || !entry?.text) return;
    this.dlgSpeakerEl.textContent = entry.speaker || 'БОЕЦ';
    this.dlgTextEl.textContent = `«${entry.text}»`;
    this.subtitleEl.className = `dialogue-subtitle ${entry.side === 2 ? 'p2-dlg' : 'p1-dlg'}`;
    void this.subtitleEl.offsetWidth;
  }

  hideDialogue() {
    if (this.subtitleEl) this.subtitleEl.className = 'dialogue-subtitle hidden';
  }

  sleep(ms) {
    return new Promise((resolve) => {
      let waited = 0;
      let last = performance.now();
      const tick = (now) => {
        if (this.aborted || this.skipped) {
          resolve(false);
          return;
        }
        const dt = Math.min(80, now - last);
        last = now;
        if (!this.paused && !document.hidden) {
          waited += dt * this.speed;
        }
        if (waited >= ms) {
          resolve(true);
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    });
  }

  present(battle, mySeat = 1, teamMeta = null) {
    this.destroy();
    this.aborted = false;
    this.skipped = false;
    this.paused = false;
    this.speed = 1;
    this.mySeat = mySeat;
    this.teamMeta = teamMeta;
    this.currentBattle = battle;

    document.getElementById('btn-battle-speed').innerHTML = `${iconSvg('bolt')}<span>1× скорость</span>`;
    document.getElementById('btn-battle-pause').innerHTML = `${iconSvg('pause')}<span>Пауза</span>`;

    this.fightPhase.classList.add('hidden');
    this.resultPhase.classList.add('hidden');
    this.versusPhase.classList.remove('hidden');

    this.animator.preloadBuild(battle.p1.slots);
    this.animator.preloadBuild(battle.p2.slots);
    if (battle.p1.partnerSlots) this.animator.preloadBuild(battle.p1.partnerSlots);
    if (battle.p2.partnerSlots) this.animator.preloadBuild(battle.p2.partnerSlots);
    this.renderVersus(battle);

    this.versusTimer = setTimeout(() => {
      this.versusTimer = null;
      if (!this.aborted && !this.skipped) {
        this.playFightSequence(battle);
      }
    }, 3900);
  }

  renderVersus(battle) {
    const fillSide = (prefix, p) => {
      document.getElementById(`${prefix}-name`).textContent = p.name;
      document.getElementById(`${prefix}-rating`).textContent = p.rating;
      const synEl = document.getElementById(`${prefix}-synergy`);
      synEl.innerHTML = '';
      if (p.synergy?.groups?.length) {
        for (const g of p.synergy.groups) {
          const pill = document.createElement('span');
          pill.className = 'syn-pill';
          pill.textContent = `${g.count}× ${g.name} (+${g.bonusPct}%)`;
          synEl.appendChild(pill);
        }
      }
      const mosaic = document.getElementById(`${prefix}-mosaic`);
      mosaic.innerHTML = '';
      for (const cat of CATEGORIES) {
        const ch = p.slots[cat.key];
        const tile = document.createElement('div');
        tile.className = 'mosaic-tile';
        tile.dataset.cat = cat.key;
        const img = document.createElement('img');
        img.src = charImgSrc(ch);
        img.alt = ch?.nameRu || '';
        img.decoding = 'async';
        attachImgFallback(img, ch);
        const cap = document.createElement('span');
        cap.innerHTML = `${iconSvg(cat.icon, 'ico-xs')}<span></span>`;
        cap.querySelector('span').textContent = ch?.nameRu?.split(' ')[0] || '—';
        tile.append(img, cap);
        mosaic.appendChild(tile);
      }
    };

    fillSide('vs-p1', battle.p1);
    fillSide('vs-p2', battle.p2);
    const modeBadge = document.getElementById('vs-mode-badge');
    if (modeBadge) modeBadge.classList.toggle('hidden', battle.mode !== '2v2_sum');
    const modBadge = document.getElementById('vs-modifier-badge');
    if (modBadge) {
      const mod = battle.modifier;
      if (mod && mod.id && mod.id !== 'standard') {
        modBadge.classList.remove('hidden');
        modBadge.style.borderColor = mod.color || '#f4d000';
        modBadge.style.color = mod.color || '#f4d000';
        modBadge.textContent = `${mod.label} • ${mod.desc}`;
      } else {
        modBadge.classList.add('hidden');
      }
    }
    drawHexRadar(
      document.getElementById('radar-canvas'),
      battle.p1.radarStats || battle.p1.rawStats,
      battle.p2.radarStats || battle.p2.rawStats
    );
  }

  updateHp(p1Hp, max1, p2Hp, max2, opts = {}) {
    const r1 = Math.max(0, Math.min(1, p1Hp / max1));
    const r2 = Math.max(0, Math.min(1, p2Hp / max2));
    document.getElementById('hp-p1-fill').style.transform = `scaleX(${r1.toFixed(4)})`;
    document.getElementById('hp-p1-trail').style.transform = `scaleX(${r1.toFixed(4)})`;
    const s1 = opts.shield1 || 0;
    const s2 = opts.shield2 || 0;
    const sh1El = document.getElementById('hp-p1-shield');
    const sh2El = document.getElementById('hp-p2-shield');
    if (sh1El) sh1El.style.transform = `scaleX(${Math.max(0, Math.min(1, s1 / max1)).toFixed(4)})`;
    if (sh2El) sh2El.style.transform = `scaleX(${Math.max(0, Math.min(1, s2 / max2)).toFixed(4)})`;
    document.getElementById('hp-p1-num').textContent = s1 > 0
      ? `${Math.round(p1Hp)} (+${Math.round(s1)}) / ${max1}`
      : `${Math.round(p1Hp)} / ${max1}`;
    document.getElementById('hp-p2-fill').style.transform = `scaleX(${r2.toFixed(4)})`;
    document.getElementById('hp-p2-trail').style.transform = `scaleX(${r2.toFixed(4)})`;
    document.getElementById('hp-p2-num').textContent = s2 > 0
      ? `${Math.round(p2Hp)} (+${Math.round(s2)}) / ${max2}`
      : `${Math.round(p2Hp)} / ${max2}`;

    const p1Panel = document.getElementById('hp-p1-panel');
    const p2Panel = document.getElementById('hp-p2-panel');
    if (opts.shake1 && p1Panel) {
      p1Panel.classList.remove('hit-shake');
      void p1Panel.offsetWidth;
      p1Panel.classList.add('hit-shake');
    }
    if (opts.shake2 && p2Panel) {
      p2Panel.classList.remove('hit-shake');
      void p2Panel.offsetWidth;
      p2Panel.classList.add('hit-shake');
    }
    if (opts.heal1 && p1Panel) {
      p1Panel.classList.add('heal-flash');
      setTimeout(() => p1Panel.classList.remove('heal-flash'), 420);
    }
    if (opts.heal2 && p2Panel) {
      p2Panel.classList.add('heal-flash');
      setTimeout(() => p2Panel.classList.remove('heal-flash'), 420);
    }
  }

  updateStatusBadges(streak1, streak2, comeback1, comeback2, st1 = {}, st2 = {}) {
    const render = (id, streak, comeback, st) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.innerHTML = '';
      if (st.immortal > 0) {
        const b = document.createElement('span');
        b.className = 'hp-badge immortal';
        b.textContent = 'БЕССМЕРТ.';
        el.appendChild(b);
      }
      if (st.shieldHp > 0) {
        const b = document.createElement('span');
        b.className = 'hp-badge shield';
        b.innerHTML = `${iconSvg('shield', 'ico-xs')}<span>${Math.round(st.shieldHp)}</span>`;
        el.appendChild(b);
      } else if (st.hasBarrier) {
        const b = document.createElement('span');
        b.className = 'hp-badge shield';
        b.innerHTML = iconSvg('shield', 'ico-xs');
        el.appendChild(b);
      }
      if (st.silence > 0) {
        const b = document.createElement('span');
        b.className = 'hp-badge silence';
        b.textContent = 'БЛОК';
        el.appendChild(b);
      }
      if (st.weaken > 0) {
        const b = document.createElement('span');
        b.className = 'hp-badge weak';
        b.textContent = `-${st.weaken}%`;
        el.appendChild(b);
      }
      if (st.dots?.length) {
        const b = document.createElement('span');
        b.className = 'hp-badge dot';
        b.textContent = st.dots[0].label;
        el.appendChild(b);
      }
      if (streak >= 2) {
        const b = document.createElement('span');
        b.className = 'hp-badge streak';
        b.innerHTML = `${iconSvg('fire', 'ico-xs')}<span>×${streak}</span>`;
        el.appendChild(b);
      }
      if (comeback) {
        const b = document.createElement('span');
        b.className = 'hp-badge comeback';
        b.innerHTML = `${iconSvg('alert', 'ico-xs')}<span>ПРЕДЕЛ</span>`;
        el.appendChild(b);
      }
    };
    render('hp-p1-badges', streak1, comeback1, st1);
    render('hp-p2-badges', streak2, comeback2, st2);
  }

  spawnTriggerPills(events) {
    if (!this.triggerLayer || !events?.length) return;
    let left = this.triggerLayer.querySelector('.trigger-side.p1');
    let right = this.triggerLayer.querySelector('.trigger-side.p2');
    if (!left) {
      left = document.createElement('div');
      left.className = 'trigger-side p1';
      right = document.createElement('div');
      right.className = 'trigger-side p2';
      this.triggerLayer.append(left, right);
    }
    for (const ev of events) {
      const pill = document.createElement('div');
      pill.className = `trigger-pill ${ev.kind || ''}`;
      pill.textContent = ev.label;
      const target = ev.side === 2 ? right : left;
      target.appendChild(pill);
      setTimeout(() => pill.remove(), 1800);
    }
  }

  pushCommentary(lines) {
    const box = document.getElementById('battle-commentary');
    box.innerHTML = '';
    for (const line of lines) {
      const div = document.createElement('div');
      div.className = 'comm-line';
      div.textContent = line;
      box.appendChild(div);
    }
  }

  async showCutIn(side, char, kicker = 'КОЗЫРНАЯ СПОСОБНОСТЬ!', holdMs = 950) {
    const el = this.cutinEl;
    el.classList.add('hidden');
    el.className = 'ability-cutin hidden';
    const img = document.getElementById('cutin-img');
    img.src = charImgSrc(char);
    attachImgFallback(img, char);
    document.getElementById('cutin-kicker').textContent = kicker;
    document.getElementById('cutin-title').textContent = char?.ability?.name || 'Техника';
    const typeLabel = getAbilityTag(char) || ABILITY_TYPE_LABELS[char?.ability?.type] || 'Эффект';
    const animeTxt = char?.animeRu ? `${char.animeRu}, ` : '';
    document.getElementById('cutin-sub').textContent = `${char?.nameRu || ''}, ${animeTxt}${typeLabel}`;

    void el.offsetWidth;
    el.className = `ability-cutin ${side === 1 ? 'p1-cut' : 'p2-cut'}`;
    sound.abilityCutIn();

    if (!(await this.sleep(holdMs))) return false;
    el.classList.add('cutin-exit');
    if (!(await this.sleep(190))) return false;
    el.className = 'ability-cutin hidden';
    return true;
  }

  hideCutIn() {
    this.cutinEl.className = 'ability-cutin hidden';
  }

  async playFightSequence(battle) {
    this.versusPhase.classList.add('hidden');
    this.resultPhase.classList.add('hidden');
    this.fightPhase.classList.remove('hidden');

    if (this.triggerLayer) this.triggerLayer.innerHTML = '';
    this.animator.clearEffects();

    document.getElementById('hp-p1-name').textContent = battle.p1.name;
    document.getElementById('hp-p2-name').textContent = battle.p2.name;
    const startSh1 = battle.p1.startShield || 0;
    const startSh2 = battle.p2.startShield || 0;
    this.updateHp(battle.p1.maxHp, battle.p1.maxHp, battle.p2.maxHp, battle.p2.maxHp, {
      shield1: startSh1,
      shield2: startSh2
    });
    const hasBarrier1 = (battle.p1.slots.abl?.ability?.fx?.shieldStart || 0) > 0 || battle.p1.slots.abl?.ability?.type === 'shield';
    const hasBarrier2 = (battle.p2.slots.abl?.ability?.fx?.shieldStart || 0) > 0 || battle.p2.slots.abl?.ability?.type === 'shield';
    this.updateStatusBadges(
      0, 0, false, false,
      { shieldHp: startSh1, hasBarrier: hasBarrier1 },
      { shieldHp: startSh2, hasBarrier: hasBarrier2 }
    );

    const isSum = battle.mode === '2v2_sum';
    this.animator.setChars(
      battle.p1.slots.spd,
      battle.p2.slots.spd,
      isSum ? battle.p1.partnerSlots?.spd : null,
      isSum ? battle.p2.partnerSlots?.spd : null
    );
    this.animator.start();

    this.pushCommentary(['Бойцы занимают позиции на арене...']);
    if (!(await this.sleep(720))) return;

    for (const rd of battle.rounds) {
      if (this.aborted || this.skipped) return;

      document.getElementById('fight-round-badge').textContent =
        rd.category === 'overtime'
          ? 'ФИНАЛЬНЫЙ УДАР'
          : rd.category === 'wil'
            ? 'РАУНД 8 / 8 ФИНАЛ'
            : `РАУНД ${rd.roundNum} / 8`;
      document.getElementById('fight-cat-badge').innerHTML =
        `${iconSvg(rd.categoryIcon, 'ico-sm')}<span>${rd.categoryLabel.toUpperCase()}</span>`;
      const arenaWrap = document.querySelector('.arena-canvas-wrap');
      if (arenaWrap) {
        arenaWrap.dataset.mood = rd.arenaMood || rd.category || 'default';
      }

      this.animator.setChars(rd.p1Char, rd.p2Char, rd.p1PartnerChar || null, rd.p2PartnerChar || null);

      const c1El = document.getElementById('clash-p1');
      const c2El = document.getElementById('clash-p2');
      c1El.classList.remove('round-win', 'round-lose');
      c2El.classList.remove('round-win', 'round-lose');

      const i1 = document.getElementById('clash-p1-img');
      const i2 = document.getElementById('clash-p2-img');
      const i1b = document.getElementById('clash-p1b-img');
      const i2b = document.getElementById('clash-p2b-img');
      i1.src = charImgSrc(rd.p1Char);
      i2.src = charImgSrc(rd.p2Char);
      attachImgFallback(i1, rd.p1Char);
      attachImgFallback(i2, rd.p2Char);
      if (i1b) {
        if (rd.p1PartnerChar) {
          i1b.classList.remove('hidden');
          i1b.src = charImgSrc(rd.p1PartnerChar);
          attachImgFallback(i1b, rd.p1PartnerChar);
        } else {
          i1b.classList.add('hidden');
        }
      }
      if (i2b) {
        if (rd.p2PartnerChar) {
          i2b.classList.remove('hidden');
          i2b.src = charImgSrc(rd.p2PartnerChar);
          attachImgFallback(i2b, rd.p2PartnerChar);
        } else {
          i2b.classList.add('hidden');
        }
      }

      document.getElementById('clash-p1-char').textContent = rd.p1PartnerChar
        ? `${rd.p1Char?.nameRu || ''} + ${rd.p1PartnerChar?.nameRu || ''}`
        : (rd.p1Char?.nameRu || '—');
      document.getElementById('clash-p2-char').textContent = rd.p2PartnerChar
        ? `${rd.p2Char?.nameRu || ''} + ${rd.p2PartnerChar?.nameRu || ''}`
        : (rd.p2Char?.nameRu || '—');

      const a1El = document.getElementById('clash-p1-anime');
      const a2El = document.getElementById('clash-p2-anime');
      if (a1El) {
        a1El.textContent = rd.p1PartnerChar
          ? `${rd.p1Char?.animeShort || rd.p1Char?.animeRu || ''} / ${rd.p1PartnerChar?.animeShort || rd.p1PartnerChar?.animeRu || ''}`
          : (rd.p1Char?.animeRu || '');
      }
      if (a2El) {
        a2El.textContent = rd.p2PartnerChar
          ? `${rd.p2Char?.animeShort || rd.p2Char?.animeRu || ''} / ${rd.p2PartnerChar?.animeShort || rd.p2PartnerChar?.animeRu || ''}`
          : (rd.p2Char?.animeRu || '');
      }

      document.getElementById('clash-p1-stat').textContent = rd.p1Stat;
      document.getElementById('clash-p2-stat').textContent = rd.p2Stat;

      const s1SumEl = document.getElementById('clash-p1-sum');
      const s2SumEl = document.getElementById('clash-p2-sum');
      if (s1SumEl) {
        const showSum = isSum && typeof rd.p1StatB === 'number';
        s1SumEl.classList.toggle('hidden', !showSum);
        if (showSum) s1SumEl.textContent = `(${rd.p1StatA} + ${rd.p1StatB})`;
      }
      if (s2SumEl) {
        const showSum = isSum && typeof rd.p2StatB === 'number';
        s2SumEl.classList.toggle('hidden', !showSum);
        if (showSum) s2SumEl.textContent = `(${rd.p2StatA} + ${rd.p2StatB})`;
      }

      const t1 = getTier(isSum ? Math.round(rd.p1Stat / 2) : rd.p1Stat);
      const t2 = getTier(isSum ? Math.round(rd.p2Stat / 2) : rd.p2Stat);
      const b1 = document.getElementById('clash-p1-tier');
      const b2 = document.getElementById('clash-p2-tier');
      b1.textContent = t1.grade;
      b1.style.color = t1.color;
      b2.textContent = t2.grade;
      b2.style.color = t2.color;

      const dlgIntro = (rd.dialogue || []).find((d) => d.beat === 'intro');
      const dlgReply = (rd.dialogue || []).find((d) => d.beat === 'reply' || d.beat === 'ko');

      // Sequential smooth manga ability cut-ins
      if (rd.category === 'abl') {
        this.hideDialogue();
        if (!(await this.showCutIn(1, rd.p1Char, `КОЗЫРЬ ${battle.p1.name.toUpperCase()}`, 860))) return;
        if (!(await this.showCutIn(2, rd.p2Char, `КОЗЫРЬ ${battle.p2.name.toUpperCase()}`, 860))) return;
      } else if (rd.triggers?.some((t) => t.type === 'will')) {
        this.hideDialogue();
        const w = rd.triggers.find((t) => t.type === 'will');
        if (!(await this.showCutIn(w.side, w.side === 1 ? battle.p1.slots.abl : battle.p2.slots.abl, 'ВТОРОЕ ДЫХАНИЕ', 920))) return;
      }

      // Show character banter intro subtitle during windup!
      if (dlgIntro) {
        this.showDialogue(dlgIntro);
      } else {
        this.hideDialogue();
      }

      // 1) Smooth anticipation windup (longer when there is dialogue to read!)
      this.animator.prepareWindup(rd.category, rd.comeback1, rd.comeback2);
      if (!(await this.sleep(dlgIntro ? 780 : 280))) return;

      // 2) Smooth ease-in-out dash with afterimages
      this.animator.startDashClash(rd.winner, rd.category, rd.dodge1, rd.dodge2);
      if (!(await this.sleep(rd.category === 'spd' ? 200 : rd.category === 'sta' ? 290 : 255))) return;

      // 3) Main impact with hitstop, comic frame, zoom & layered VFX
      this.animator.triggerImpact(rd);
      if (rd.vfx === 'ko') sound.koBoom();
      else sound.clash(rd.crit1 || rd.crit2 || rd.category === 'abl' || rd.category === 'wil');

      if (dlgReply) {
        this.showDialogue(dlgReply);
      }

      if (rd.winner === 1) {
        c1El.classList.add('round-win');
        c2El.classList.add('round-lose');
      } else if (rd.winner === 2) {
        c2El.classList.add('round-win');
        c1El.classList.add('round-lose');
      }

      this.updateHp(rd.hp1After, battle.p1.maxHp, rd.hp2After, battle.p2.maxHp, {
        shield1: rd.shield1After || 0,
        shield2: rd.shield2After || 0,
        shake1: rd.damageToP1 >= 180 || rd.crit2,
        shake2: rd.damageToP2 >= 180 || rd.crit1,
        heal1: rd.healP1 > 0,
        heal2: rd.healP2 > 0
      });
      if (rd.immortal1 > 0) this.animator.state.left.immortal = 1;
      if (rd.immortal2 > 0) this.animator.state.right.immortal = 1;
      if (rd.silence1 > 0) this.animator.state.left.silenced = 1;
      if (rd.silence2 > 0) this.animator.state.right.silenced = 1;
      this.updateStatusBadges(
        rd.streak1 || 0,
        rd.streak2 || 0,
        rd.hp1After > 0 && rd.hp1After <= battle.p1.maxHp * 0.38,
        rd.hp2After > 0 && rd.hp2After <= battle.p2.maxHp * 0.38,
        {
          shieldHp: rd.shield1After || 0,
          hasBarrier: hasBarrier1,
          immortal: rd.immortal1 || 0,
          silence: rd.silence1 || 0,
          weaken: rd.weaken1 || 0,
          dots: rd.dots1 || []
        },
        {
          shieldHp: rd.shield2After || 0,
          hasBarrier: hasBarrier2,
          immortal: rd.immortal2 || 0,
          silence: rd.silence2 || 0,
          weaken: rd.weaken2 || 0,
          dots: rd.dots2 || []
        }
      );
      this.pushCommentary(rd.commentary);

      const pillEvents = (rd.subEvents || []).filter((e) => e.kind !== 'comeback');
      if (pillEvents.length) {
        this.spawnTriggerPills(pillEvents.slice(0, 4));
      }

      // 4) Real delayed follow-up beat (multi-hit / parry / counter / blitz / summon / will / immortal / silence / dot / luck / synergy / clash!)
      const followUps = (rd.subEvents || []).filter((e) =>
        ['blitz', 'counter', 'parry', 'summon', 'burst', 'hax', 'will', 'immortal', 'silence', 'dot', 'luck', 'jinx', 'synergy', 'clash'].includes(e.kind)
      );
      if (followUps.length > 0 && rd.vfx !== 'ko') {
        if (!(await this.sleep(360))) return;
        this.animator.triggerFollowUp(followUps[0]);
        if (!(await this.sleep(Math.max(820, 1240 - 360)))) return;
      } else {
        if (!(await this.sleep(rd.vfx === 'ko' ? 1900 : 1280))) return;
      }
      this.hideDialogue();
    }

    if (!this.aborted && !this.skipped) {
      this.showResult(battle);
    }
  }

  showResult(battle) {
    this.animator.stop();
    this.hideCutIn();
    this.hideDialogue();
    if (this.triggerLayer) this.triggerLayer.innerHTML = '';
    this.versusPhase.classList.add('hidden');
    this.fightPhase.classList.add('hidden');
    this.resultPhase.classList.remove('hidden');

    const winnerObj = battle.winner === 1 ? battle.p1 : battle.p2;
    const isMyWin = battle.winner === this.mySeat;

    const crownEl = document.getElementById('result-crown');
    crownEl.innerHTML = iconSvg(isMyWin ? 'crown' : 'skull');
    crownEl.classList.toggle('lost', !isMyWin);
    document.getElementById('result-kicker').textContent = isMyWin ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ';
    document.getElementById('result-winner-name').textContent = winnerObj.name;

    const reasons = {
      ko: 'Победа нокаутом на арене!',
      hp: 'Победа по остатку здоровья!',
      rating: 'Победа по суммарному рейтингу!',
      photo: 'Фотофиниш! Выше удача и воля!'
    };
    const baseReason = reasons[battle.finishReason] || 'Зрелищная победа!';
    document.getElementById('result-subtitle').textContent =
      battle.mode === '2v2_sum' ? `2 на 2 сумма, HP x2. ${baseReason}` : baseReason;

    const teamBanner = document.getElementById('team-series-banner');
    const nextBtn = document.getElementById('btn-next-duel');
    const rematchBtn = document.getElementById('btn-rematch');
    if (this.teamMeta) {
      const tm = this.teamMeta;
      if (teamBanner) {
        teamBanner.classList.remove('hidden');
        document.getElementById('team-series-label').textContent = tm.hasNext
          ? `СЕРИЯ 2 НА 2. БОЙ ${tm.duelIndex + 1} ИЗ ${tm.maxDuels}`
          : (tm.teamWon ? 'ПОБЕДА ВАШЕЙ КОМАНДЫ 2 НА 2' : 'ПОРАЖЕНИЕ КОМАНДЫ 2 НА 2');
        document.getElementById('team-series-score').textContent = `${tm.t1Wins} : ${tm.t2Wins}`;
      }
      if (nextBtn) nextBtn.classList.toggle('hidden', !tm.hasNext);
      if (rematchBtn) rematchBtn.classList.toggle('hidden', tm.hasNext);
    } else {
      if (teamBanner) teamBanner.classList.add('hidden');
      if (nextBtn) nextBtn.classList.add('hidden');
      if (rematchBtn) rematchBtn.classList.remove('hidden');
    }

    this.onResult?.(battle, this.mySeat, this.teamMeta);

    document.getElementById('res-p1-name').textContent = battle.p1.name;
    document.getElementById('res-p2-name').textContent = battle.p2.name;
    document.getElementById('res-p1-rating').textContent = battle.p1.rating;
    document.getElementById('res-p2-rating').textContent = battle.p2.rating;
    document.getElementById('res-p1-hp').textContent = battle.p1.finalHp;
    document.getElementById('res-p2-hp').textContent = battle.p2.finalHp;
    document.getElementById('res-rounds-score').textContent = `${battle.p1.roundsWon} : ${battle.p2.roundsWon}`;

    const renderMvp = (elId, p) => {
      const el = document.getElementById(elId);
      const mvp = p.mvp;
      if (!mvp?.char) { el.innerHTML = ''; return; }
      el.innerHTML = '';
      const img = document.createElement('img');
      img.src = charImgSrc(mvp.char);
      img.alt = mvp.char.nameRu;
      img.decoding = 'async';
      attachImgFallback(img, mvp.char);
      const info = document.createElement('div');
      info.innerHTML = `
        <div class="mvp-tag">MVP • ${p.name}</div>
        <div class="mvp-name">${mvp.char.nameRu}</div>
        <div class="mvp-stat">${mvp.categoryLabel}: <b>${mvp.value}</b></div>
      `;
      el.append(img, info);
    };
    renderMvp('res-p1-mvp', battle.p1);
    renderMvp('res-p2-mvp', battle.p2);

    const bd = document.getElementById('result-breakdown');
    bd.innerHTML = '';
    const isSum = battle.mode === '2v2_sum';
    for (const cat of CATEGORIES) {
      const c1 = battle.p1.slots[cat.key];
      const c1b = isSum ? battle.p1.partnerSlots?.[cat.key] : null;
      const c2 = battle.p2.slots[cat.key];
      const c2b = isSum ? battle.p2.partnerSlots?.[cat.key] : null;
      const v1 = battle.p1.rawStats[cat.key];
      const v2 = battle.p2.rawStats[cat.key];
      const row = document.createElement('div');
      row.className = 'bd-row';

      const left = document.createElement('div');
      left.className = `bd-cell ${v1 > v2 ? 'win' : ''}`;
      if (c1b) {
        const pair = document.createElement('div');
        pair.className = 'bd-imgs-pair';
        const i1 = document.createElement('img');
        i1.src = charImgSrc(c1); i1.decoding = 'async'; attachImgFallback(i1, c1);
        const i1b = document.createElement('img');
        i1b.className = 'partner'; i1b.src = charImgSrc(c1b); i1b.decoding = 'async'; attachImgFallback(i1b, c1b);
        pair.append(i1, i1b);
        left.append(pair);
      } else {
        const i1 = document.createElement('img');
        i1.src = charImgSrc(c1); i1.decoding = 'async'; attachImgFallback(i1, c1);
        left.append(i1);
      }
      const lMeta = document.createElement('div');
      lMeta.style.minWidth = '0';
      const lNm = c1b ? `${c1?.nameRu?.split(' ')[0] || ''} + ${c1b?.nameRu?.split(' ')[0] || ''}` : (c1?.nameRu || '—');
      const lAnime = c1b ? `${c1?.animeShort || ''} / ${c1b?.animeShort || ''}` : (c1?.animeRu || '');
      lMeta.innerHTML = `<div class="bd-name"></div><div class="bd-anime-sub"></div>`;
      lMeta.querySelector('.bd-name').textContent = lNm;
      lMeta.querySelector('.bd-anime-sub').textContent = lAnime;
      const lScoreWrap = document.createElement('div');
      const lScore = document.createElement('div');
      lScore.className = 'bd-score';
      lScore.textContent = v1;
      lScoreWrap.appendChild(lScore);
      if (isSum && battle.p1.rawStatsB) {
        const sSub = document.createElement('div');
        sSub.className = 'bd-sum-sub';
        sSub.textContent = `${battle.p1.rawStatsA[cat.key]}+${battle.p1.rawStatsB[cat.key]}`;
        lScoreWrap.appendChild(sSub);
      }
      left.append(lMeta, lScoreWrap);

      const center = document.createElement('div');
      center.className = 'bd-center';
      center.innerHTML = `<span style="color:${cat.color};display:inline-flex">${iconSvg(cat.icon, 'ico-xs')}</span><span>${cat.label}</span>`;

      const right = document.createElement('div');
      right.className = `bd-cell right ${v2 > v1 ? 'win' : ''}`;
      const rScoreWrap = document.createElement('div');
      const rScore = document.createElement('div');
      rScore.className = 'bd-score';
      rScore.textContent = v2;
      rScoreWrap.appendChild(rScore);
      if (isSum && battle.p2.rawStatsB) {
        const sSub = document.createElement('div');
        sSub.className = 'bd-sum-sub';
        sSub.textContent = `${battle.p2.rawStatsA[cat.key]}+${battle.p2.rawStatsB[cat.key]}`;
        rScoreWrap.appendChild(sSub);
      }
      const rMeta = document.createElement('div');
      rMeta.style.minWidth = '0';
      const rNm = c2b ? `${c2?.nameRu?.split(' ')[0] || ''} + ${c2b?.nameRu?.split(' ')[0] || ''}` : (c2?.nameRu || '—');
      const rAnime = c2b ? `${c2?.animeShort || ''} / ${c2b?.animeShort || ''}` : (c2?.animeRu || '');
      rMeta.innerHTML = `<div class="bd-name"></div><div class="bd-anime-sub"></div>`;
      rMeta.querySelector('.bd-name').textContent = rNm;
      rMeta.querySelector('.bd-anime-sub').textContent = rAnime;
      right.append(rScoreWrap, rMeta);
      if (c2b) {
        const pair = document.createElement('div');
        pair.className = 'bd-imgs-pair';
        const i2 = document.createElement('img');
        i2.src = charImgSrc(c2); i2.decoding = 'async'; attachImgFallback(i2, c2);
        const i2b = document.createElement('img');
        i2b.className = 'partner'; i2b.src = charImgSrc(c2b); i2b.decoding = 'async'; attachImgFallback(i2b, c2b);
        pair.append(i2, i2b);
        right.append(pair);
      } else {
        const i2 = document.createElement('img');
        i2.src = charImgSrc(c2); i2.decoding = 'async'; attachImgFallback(i2, c2);
        right.append(i2);
      }

      row.append(left, center, right);
      bd.appendChild(row);
    }

    if (isMyWin) {
      sound.victory();
      this.confetti.start();
    } else {
      sound.defeat();
    }
  }
}
