import { ABILITY_TYPE_LABELS, CATEGORIES, getTier } from '../shared/battleEngine.js';
import { sound } from './audio.js';
import { attachImgFallback, charImgSrc } from './roulette.js';

function drawHexRadar(canvas, raw1, raw2) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.34;
  ctx.clearRect(0, 0, w, h);

  const count = CATEGORIES.length;
  const angleAt = (i) => -Math.PI / 2 + (i * Math.PI * 2) / count;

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
    ctx.strokeStyle = ring === 4 ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.1)';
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
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.stroke();

    const lx = cx + Math.cos(a) * (radius + 26);
    const ly = cy + Math.sin(a) * (radius + 22);
    ctx.fillStyle = CATEGORIES[i].color;
    ctx.fillText(CATEGORIES[i].short, lx, ly);
  }

  const drawPoly = (raw, stroke, fill) => {
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const val = Math.max(8, Math.min(100, raw[CATEGORIES[i].key] || 0));
      const r = (val / 100) * radius;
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
    ctx.lineWidth = 2.5;
    ctx.stroke();
  };

  drawPoly(raw1, '#00e5ff', 'rgba(0, 229, 255, 0.24)');
  drawPoly(raw2, '#ff2e88', 'rgba(255, 46, 136, 0.24)');
}

function loadImageCached(cache, char) {
  const src = charImgSrc(char);
  if (cache.has(src)) return cache.get(src);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  cache.set(src, img);
  return img;
}

class ArenaAnimator {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = canvas.width;
    this.H = canvas.height;
    this.imgCache = new Map();
    this.rafId = null;
    this.running = false;
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.bolts = [];
    this.slashes = [];
    this.state = {
      leftChar: null,
      rightChar: null,
      leftX: 280,
      rightX: 920,
      leftY: 225,
      rightY: 225,
      shake: 0,
      flash: 0,
      flashColor: '#fff',
      speedlines: 0,
      beam: null,
      shieldLeft: 0,
      shieldRight: 0,
      leftHurt: 0,
      rightHurt: 0,
      t: 0
    };
  }

  start() {
    if (this.running) return;
    this.running = true;
    const loop = () => {
      if (!this.running) return;
      this.update();
      this.render();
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

  setChars(c1, c2) {
    this.state.leftChar = c1;
    this.state.rightChar = c2;
    loadImageCached(this.imgCache, c1);
    loadImageCached(this.imgCache, c2);
  }

  preloadBuild(slots) {
    for (const cat of CATEGORIES) {
      if (slots?.[cat.key]) loadImageCached(this.imgCache, slots[cat.key]);
    }
  }

  spawnBurst(x, y, color, count = 28, speed = 8) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.35 + Math.random()) * speed;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 1.2,
        r: 2 + Math.random() * 5,
        life: 1,
        decay: 0.02 + Math.random() * 0.026,
        color
      });
    }
  }

  spawnPopup(x, y, text, color = '#fff', size = 34) {
    this.popups.push({ x, y, vy: -1.7, text, color, size, life: 1, decay: 0.015 });
  }

  spawnLightning(x1, y1, x2, y2, color = '#00e5ff') {
    const pts = [{ x: x1, y: y1 }];
    const steps = 10;
    for (let i = 1; i < steps; i++) {
      const f = i / steps;
      pts.push({
        x: x1 + (x2 - x1) * f + (Math.random() - 0.5) * 44,
        y: y1 + (y2 - y1) * f + (Math.random() - 0.5) * 58
      });
    }
    pts.push({ x: x2, y: y2 });
    this.bolts.push({ pts, color, life: 1 });
  }

  spawnSlashes(x, y, color = '#34d399') {
    for (let i = 0; i < 4; i++) {
      this.slashes.push({
        x: x + (Math.random() - 0.5) * 60,
        y: y + (Math.random() - 0.5) * 60,
        angle: -0.9 + Math.random() * 1.8,
        len: 120 + Math.random() * 80,
        color,
        life: 1
      });
    }
  }

  triggerImpact(round, isSpeed2x = false) {
    const s = this.state;
    const midX = this.W / 2;
    const midY = 225;
    const winSide = round.winner;
    const color = winSide === 1 ? '#00e5ff' : winSide === 2 ? '#ff2e88' : '#ffbe0b';

    s.shake = round.vfx === 'ko' ? 28 : (round.crit1 || round.crit2 || round.category === 'abl') ? 19 : 11;
    s.flash = round.vfx === 'ko' ? 0.55 : 0.28;
    s.flashColor = round.vfx === 'ko' ? '#ffbe0b' : color;
    s.speedlines = (round.category === 'abl' || round.vfx === 'ko' || round.crit1 || round.crit2) ? 1 : 0.45;

    this.rings.push({ x: midX, y: midY, r: 22, maxR: round.vfx === 'ko' ? 420 : 250, color, life: 1 });
    this.spawnBurst(midX, midY, color, round.vfx === 'ko' ? 75 : 36, round.vfx === 'ko' ? 14 : 9);
    this.spawnBurst(midX, midY, '#ffbe0b', round.vfx === 'ko' ? 40 : 14, 11);

    if (round.vfx === 'lightning') {
      this.spawnLightning(winSide === 2 ? 900 : 300, midY, winSide === 2 ? 300 : 900, midY, '#00e5ff');
      this.spawnLightning(winSide === 2 ? 900 : 300, midY - 30, winSide === 2 ? 300 : 900, midY + 25, '#ffffff');
    } else if (round.vfx === 'slash') {
      this.spawnSlashes(winSide === 1 ? 820 : winSide === 2 ? 380 : midX, midY, color);
    } else if (round.vfx === 'beam') {
      s.beam = { fromLeft: winSide !== 2, color, life: 1 };
    } else if (round.vfx === 'shield') {
      if (winSide === 1) s.shieldLeft = 1;
      else s.shieldRight = 1;
    } else if (round.vfx === 'mind') {
      this.rings.push({ x: midX, y: midY, r: 10, maxR: 340, color: '#fbbf24', life: 1 });
    }

    if (round.damageToP2 > 0) {
      s.rightHurt = 1;
      const lbl = round.crit1 ? `КРИТ -${round.damageToP2}!` : `-${round.damageToP2}`;
      this.spawnPopup(845, 130, lbl, round.crit1 ? '#ffbe0b' : '#ff6b81', round.crit1 ? 40 : 32);
    }
    if (round.damageToP1 > 0) {
      s.leftHurt = 1;
      const lbl = round.crit2 ? `КРИТ -${round.damageToP1}!` : `-${round.damageToP1}`;
      this.spawnPopup(355, 130, lbl, round.crit2 ? '#ffbe0b' : '#ff6b81', round.crit2 ? 40 : 32);
    }
    if (round.healP1 > 0) {
      this.spawnPopup(290, 95, `+${round.healP1} HP`, '#34d399', 26);
      this.spawnBurst(290, midY, '#34d399', 20, 5);
    }
    if (round.healP2 > 0) {
      this.spawnPopup(910, 95, `+${round.healP2} HP`, '#34d399', 26);
      this.spawnBurst(910, midY, '#34d399', 20, 5);
    }
    if (round.vfx === 'ko') {
      this.spawnPopup(midX, 145, 'K.O.!!', '#ffbe0b', 68);
    }
    void isSpeed2x;
  }

  dashClash(winner) {
    const s = this.state;
    if (winner === 1) {
      s.leftX = 520;
      s.rightX = 680;
    } else if (winner === 2) {
      s.leftX = 520;
      s.rightX = 680;
    } else {
      s.leftX = 540;
      s.rightX = 660;
    }
  }

  recoilReset() {
    this.state.leftX = 270;
    this.state.rightX = 930;
  }

  update() {
    const s = this.state;
    s.t += 0.04;
    // Ease fighters back to home positions softly
    s.leftX += (270 - s.leftX) * 0.08;
    s.rightX += (930 - s.rightX) * 0.08;
    s.shake *= 0.86;
    s.flash *= 0.86;
    s.speedlines *= 0.94;
    s.shieldLeft *= 0.96;
    s.shieldRight *= 0.96;
    s.leftHurt *= 0.9;
    s.rightHurt *= 0.9;
    if (s.beam) {
      s.beam.life -= 0.032;
      if (s.beam.life <= 0) s.beam = null;
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.14;
      p.life -= p.decay;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += (r.maxR - r.r) * 0.16;
      r.life -= 0.036;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      this.bolts[i].life -= 0.055;
      if (this.bolts[i].life <= 0) this.bolts.splice(i, 1);
    }
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      this.slashes[i].life -= 0.05;
      if (this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pp = this.popups[i];
      pp.y += pp.vy;
      pp.vy *= 0.95;
      pp.life -= pp.decay;
      if (pp.life <= 0) this.popups.splice(i, 1);
    }
  }

  drawFighterToken(char, x, y, color, hurt, shield) {
    const ctx = this.ctx;
    const r = 74;
    ctx.save();
    ctx.translate(x, y);

    // Aura glow on floor
    const aura = ctx.createRadialGradient(0, r + 24, 8, 0, r + 24, 96);
    aura.addColorStop(0, `${color}66`);
    aura.addColorStop(1, 'transparent');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.ellipse(0, r + 24, 96, 20, 0, 0, Math.PI * 2);
    ctx.fill();

    // Outer pulsing energy halo
    const pulse = 1 + Math.sin(this.state.t * 2.2) * 0.04;
    const halo = ctx.createRadialGradient(0, 0, r * 0.65, 0, 0, r * 1.48 * pulse);
    halo.addColorStop(0, `${color}88`);
    halo.addColorStop(1, 'transparent');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.48 * pulse, 0, Math.PI * 2);
    ctx.fill();

    // Portrait circle
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    ctx.fillStyle = '#0c1022';
    ctx.fillRect(-r, -r, r * 2, r * 2);

    if (char) {
      const img = loadImageCached(this.imgCache, char);
      if (img && img.complete && img.naturalWidth > 0) {
        const aspect = img.naturalWidth / img.naturalHeight;
        let dw = r * 2;
        let dh = dw / aspect;
        if (dh < r * 2) {
          dh = r * 2;
          dw = dh * aspect;
        }
        ctx.drawImage(img, -dw / 2, -r * 1.02, dw, dh);
      }
    }

    if (hurt > 0.05) {
      ctx.fillStyle = `rgba(255, 60, 90, ${hurt * 0.6})`;
      ctx.fillRect(-r, -r, r * 2, r * 2);
    }
    ctx.restore();

    // Crisp neon ring
    ctx.lineWidth = 5;
    ctx.strokeStyle = hurt > 0.2 ? '#ffffff' : color;
    ctx.shadowBlur = 22;
    ctx.shadowColor = color;
    ctx.beginPath();
    ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Energy shield dome
    if (shield > 0.05) {
      ctx.strokeStyle = `rgba(0, 229, 255, ${shield})`;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, r + 28, -Math.PI * 0.7, Math.PI * 0.7);
      ctx.stroke();
    }

    ctx.restore();
  }

  render() {
    const ctx = this.ctx;
    const s = this.state;
    ctx.clearRect(0, 0, this.W, this.H);

    ctx.save();
    if (s.shake > 0.4) {
      ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);
    }

    // Manga speedlines
    if (s.speedlines > 0.05) {
      ctx.save();
      ctx.strokeStyle = `rgba(255, 255, 255, ${s.speedlines * 0.24})`;
      ctx.lineWidth = 2;
      const cx = this.W / 2;
      const cy = 220;
      for (let i = 0; i < 34; i++) {
        const a = (i / 34) * Math.PI * 2 + s.t * 0.4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * 190, cy + Math.sin(a) * 140);
        ctx.lineTo(cx + Math.cos(a) * 760, cy + Math.sin(a) * 420);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Energy Beam
    if (s.beam) {
      const b = s.beam;
      ctx.save();
      ctx.globalAlpha = Math.max(0, b.life);
      const y = 215;
      const xStart = b.fromLeft ? 280 : 920;
      const xEnd = b.fromLeft ? 960 : 240;
      const grad = ctx.createLinearGradient(xStart, y, xEnd, y);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.5, b.color);
      grad.addColorStop(1, 'transparent');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 58 * b.life;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 18 * b.life;
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();
      ctx.restore();
    }

    // Fighters
    const bob1 = Math.sin(s.t * 1.4) * 7;
    const bob2 = Math.cos(s.t * 1.4) * 7;
    this.drawFighterToken(s.leftChar, s.leftX, 215 + bob1, '#00e5ff', s.leftHurt, s.shieldLeft);
    this.drawFighterToken(s.rightChar, s.rightX, 215 + bob2, '#ff2e88', s.rightHurt, s.shieldRight);

    // Shockwave rings
    for (const r of this.rings) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, r.life);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 7 * r.life;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Lightning bolts
    for (const b of this.bolts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, b.life);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 5 * b.life;
      ctx.shadowBlur = 18;
      ctx.shadowColor = b.color;
      ctx.beginPath();
      b.pts.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Slashes
    for (const sl of this.slashes) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, sl.life);
      ctx.translate(sl.x, sl.y);
      ctx.rotate(sl.angle);
      ctx.strokeStyle = sl.color;
      ctx.lineWidth = 8 * sl.life;
      ctx.shadowBlur = 16;
      ctx.shadowColor = sl.color;
      ctx.beginPath();
      ctx.moveTo(-sl.len / 2, 0);
      ctx.lineTo(sl.len / 2, 0);
      ctx.stroke();
      ctx.restore();
    }

    // Particles
    for (const p of this.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating Damage / CRIT popups
    for (const pp of this.popups) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pp.life);
      ctx.font = `900 ${pp.size}px "Russo One", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 6;
      ctx.strokeStyle = '#060711';
      ctx.strokeText(pp.text, pp.x, pp.y);
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, pp.x, pp.y);
      ctx.restore();
    }

    // White/Gold impact flash
    if (s.flash > 0.02) {
      ctx.fillStyle = s.flashColor;
      ctx.globalAlpha = s.flash;
      ctx.fillRect(0, 0, this.W, this.H);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }
}

class ConfettiOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.rafId = null;
    this.pieces = [];
  }

  start() {
    this.stop();
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = w;
    this.canvas.height = h;
    const colors = ['#00e5ff', '#ff2e88', '#ffbe0b', '#c084fc', '#34d399', '#ffffff'];
    this.pieces = Array.from({ length: 110 }, () => ({
      x: Math.random() * w,
      y: -Math.random() * h * 0.6,
      vx: (Math.random() - 0.5) * 3.2,
      vy: 2.2 + Math.random() * 4.2,
      size: 6 + Math.random() * 7,
      rot: Math.random() * Math.PI * 2,
      vr: (Math.random() - 0.5) * 0.16,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    const tick = () => {
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      for (const p of this.pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        if (p.y > this.canvas.height + 20) {
          p.y = -20;
          p.x = Math.random() * this.canvas.width;
        }
        this.ctx.save();
        this.ctx.translate(p.x, p.y);
        this.ctx.rotate(p.rot);
        this.ctx.fillStyle = p.color;
        this.ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        this.ctx.restore();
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
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}

export class BattleViewController {
  constructor() {
    this.versusPhase = document.getElementById('battle-versus-phase');
    this.fightPhase = document.getElementById('battle-fight-phase');
    this.resultPhase = document.getElementById('battle-result-phase');
    this.cutinEl = document.getElementById('ability-cutin');

    this.animator = new ArenaAnimator(document.getElementById('arena-canvas'));
    this.confetti = new ConfettiOverlay(document.getElementById('confetti-canvas'));

    this.currentBattle = null;
    this.aborted = false;
    this.paused = false;
    this.speed = 1;
    this.skipped = false;
    this.mySeat = 1;
    this.versusTimer = null;

    document.getElementById('btn-battle-speed').addEventListener('click', (e) => {
      this.speed = this.speed === 1 ? 2 : 1;
      e.currentTarget.textContent = `⚡ ${this.speed}× скорость`;
    });

    document.getElementById('btn-battle-pause').addEventListener('click', (e) => {
      this.paused = !this.paused;
      e.currentTarget.textContent = this.paused ? '▶ Продолжить' : '⏸ Пауза';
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
  }

  async sleep(ms) {
    const step = 60;
    let waited = 0;
    while (waited < ms) {
      if (this.aborted || this.skipped) return false;
      if (!this.paused) {
        waited += step * this.speed;
      }
      await new Promise((r) => setTimeout(r, step));
    }
    return true;
  }

  present(battle, mySeat = 1) {
    this.destroy();
    this.aborted = false;
    this.skipped = false;
    this.paused = false;
    this.speed = 1;
    this.mySeat = mySeat;
    this.currentBattle = battle;

    document.getElementById('btn-battle-speed').textContent = '⚡ 1× скорость';
    document.getElementById('btn-battle-pause').textContent = '⏸ Пауза';

    this.fightPhase.classList.add('hidden');
    this.resultPhase.classList.add('hidden');
    this.versusPhase.classList.remove('hidden');

    this.animator.preloadBuild(battle.p1.slots);
    this.animator.preloadBuild(battle.p2.slots);
    this.renderVersus(battle);

    // Auto-start fight after 4 seconds (or user clicks button immediately)
    this.versusTimer = setTimeout(() => {
      this.versusTimer = null;
      if (!this.aborted && !this.skipped) {
        this.playFightSequence(battle);
      }
    }, 4200);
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
        const img = document.createElement('img');
        img.src = charImgSrc(ch);
        img.alt = ch?.nameRu || '';
        attachImgFallback(img, ch);
        const cap = document.createElement('span');
        cap.textContent = `${cat.icon} ${ch?.nameRu?.split(' ')[0] || '—'}`;
        tile.append(img, cap);
        mosaic.appendChild(tile);
      }
    };

    fillSide('vs-p1', battle.p1);
    fillSide('vs-p2', battle.p2);
    drawHexRadar(document.getElementById('radar-canvas'), battle.p1.rawStats, battle.p2.rawStats);
  }

  updateHp(p1Hp, max1, p2Hp, max2) {
    const pct1 = Math.max(0, Math.min(100, (p1Hp / max1) * 100));
    const pct2 = Math.max(0, Math.min(100, (p2Hp / max2) * 100));
    document.getElementById('hp-p1-fill').style.width = `${pct1}%`;
    document.getElementById('hp-p1-trail').style.width = `${pct1}%`;
    document.getElementById('hp-p1-num').textContent = `${Math.round(p1Hp)} / ${max1}`;
    document.getElementById('hp-p2-fill').style.width = `${pct2}%`;
    document.getElementById('hp-p2-trail').style.width = `${pct2}%`;
    document.getElementById('hp-p2-num').textContent = `${Math.round(p2Hp)} / ${max2}`;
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

  showCutIn(side, char, kicker = 'КОЗЫРНАЯ СПОСОБНОСТЬ!') {
    const el = this.cutinEl;
    el.className = `ability-cutin ${side === 1 ? 'p1-cut' : 'p2-cut'}`;
    const img = document.getElementById('cutin-img');
    img.src = charImgSrc(char);
    attachImgFallback(img, char);
    document.getElementById('cutin-kicker').textContent = kicker;
    document.getElementById('cutin-title').textContent = char?.ability?.name || 'Техника';
    const typeLabel = ABILITY_TYPE_LABELS[char?.ability?.type] || 'Эффект';
    document.getElementById('cutin-sub').textContent = `${char?.nameRu || ''} • ${typeLabel}`;
    sound.abilityCutIn();
  }

  hideCutIn() {
    this.cutinEl.classList.add('hidden');
  }

  async playFightSequence(battle) {
    this.versusPhase.classList.add('hidden');
    this.resultPhase.classList.add('hidden');
    this.fightPhase.classList.remove('hidden');

    document.getElementById('hp-p1-name').textContent = battle.p1.name;
    document.getElementById('hp-p2-name').textContent = battle.p2.name;
    this.updateHp(battle.p1.maxHp, battle.p1.maxHp, battle.p2.maxHp, battle.p2.maxHp);

    this.animator.setChars(battle.p1.slots.spd, battle.p2.slots.spd);
    this.animator.recoilReset();
    this.animator.start();

    this.pushCommentary(['Бойцы занимают позиции на арене...']);
    if (!(await this.sleep(850))) return;

    for (const rd of battle.rounds) {
      if (this.aborted || this.skipped) return;

      document.getElementById('fight-round-badge').textContent =
        rd.category === 'overtime' ? 'ФИНАЛ • ОВЕРТАЙМ' : `РАУНД ${rd.roundNum} / 6`;
      document.getElementById('fight-cat-badge').textContent = `${rd.categoryIcon} ${rd.categoryLabel.toUpperCase()}`;

      // Update fighter avatars to this round's characters
      this.animator.setChars(rd.p1Char, rd.p2Char);

      const c1El = document.getElementById('clash-p1');
      const c2El = document.getElementById('clash-p2');
      c1El.classList.remove('round-win');
      c2El.classList.remove('round-win');

      const i1 = document.getElementById('clash-p1-img');
      const i2 = document.getElementById('clash-p2-img');
      i1.src = charImgSrc(rd.p1Char);
      i2.src = charImgSrc(rd.p2Char);
      attachImgFallback(i1, rd.p1Char);
      attachImgFallback(i2, rd.p2Char);

      document.getElementById('clash-p1-char').textContent = rd.p1Char?.nameRu || '—';
      document.getElementById('clash-p2-char').textContent = rd.p2Char?.nameRu || '—';
      document.getElementById('clash-p1-stat').textContent = rd.p1Stat;
      document.getElementById('clash-p2-stat').textContent = rd.p2Stat;

      const t1 = getTier(rd.p1Stat);
      const t2 = getTier(rd.p2Stat);
      const b1 = document.getElementById('clash-p1-tier');
      const b2 = document.getElementById('clash-p2-tier');
      b1.textContent = t1.grade;
      b1.style.color = t1.color;
      b2.textContent = t2.grade;
      b2.style.color = t2.color;

      // Signature ability cut-in banner!
      if (rd.category === 'abl') {
        this.showCutIn(1, rd.p1Char, `КОЗЫРЬ ${battle.p1.name.toUpperCase()}!`);
        if (!(await this.sleep(1050))) return;
        this.showCutIn(2, rd.p2Char, `КОЗЫРЬ ${battle.p2.name.toUpperCase()}!`);
        if (!(await this.sleep(1050))) return;
        this.hideCutIn();
      } else if (rd.triggers?.some((t) => t.type === 'will')) {
        const w = rd.triggers.find((t) => t.type === 'will');
        this.showCutIn(w.side, w.side === 1 ? battle.p1.slots.abl : battle.p2.slots.abl, 'ВТОРОЕ ДЫХАНИЕ!');
        if (!(await this.sleep(1100))) return;
        this.hideCutIn();
      }

      if (!(await this.sleep(420))) return;

      // Dash & clash!
      this.animator.dashClash(rd.winner);
      if (!(await this.sleep(180))) return;

      this.animator.triggerImpact(rd, this.speed === 2);
      if (rd.vfx === 'ko') sound.koBoom();
      else sound.clash(rd.crit1 || rd.crit2 || rd.category === 'abl');

      if (rd.winner === 1) c1El.classList.add('round-win');
      else if (rd.winner === 2) c2El.classList.add('round-win');

      this.updateHp(rd.hp1After, battle.p1.maxHp, rd.hp2After, battle.p2.maxHp);
      this.pushCommentary(rd.commentary);

      if (!(await this.sleep(rd.vfx === 'ko' ? 1900 : 1450))) return;
      this.animator.recoilReset();
    }

    if (!this.aborted && !this.skipped) {
      this.showResult(battle);
    }
  }

  showResult(battle) {
    this.animator.stop();
    this.hideCutIn();
    this.versusPhase.classList.add('hidden');
    this.fightPhase.classList.add('hidden');
    this.resultPhase.classList.remove('hidden');

    const winnerObj = battle.winner === 1 ? battle.p1 : battle.p2;
    const isMyWin = battle.winner === this.mySeat;

    document.getElementById('result-crown').textContent = isMyWin ? '👑' : '💀';
    document.getElementById('result-kicker').textContent = isMyWin ? 'ПОБЕДА!' : 'ПОРАЖЕНИЕ';
    document.getElementById('result-winner-name').textContent = winnerObj.name;

    const reasons = {
      ko: 'Победа нокаутом на арене!',
      hp: 'Победа по остатку здоровья!',
      rating: 'Победа по суммарному рейтингу!',
      photo: 'Фотофиниш! Выше скорость и IQ!'
    };
    document.getElementById('result-subtitle').textContent = reasons[battle.finishReason] || 'Зрелищная победа!';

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
    for (const cat of CATEGORIES) {
      const c1 = battle.p1.slots[cat.key];
      const c2 = battle.p2.slots[cat.key];
      const v1 = battle.p1.rawStats[cat.key];
      const v2 = battle.p2.rawStats[cat.key];
      const row = document.createElement('div');
      row.className = 'bd-row';

      const left = document.createElement('div');
      left.className = `bd-cell ${v1 > v2 ? 'win' : ''}`;
      const i1 = document.createElement('img');
      i1.src = charImgSrc(c1);
      attachImgFallback(i1, c1);
      left.append(i1);
      const lMeta = document.createElement('div');
      lMeta.style.minWidth = '0';
      lMeta.innerHTML = `<div class="bd-name">${c1?.nameRu || '—'}</div>`;
      const lScore = document.createElement('div');
      lScore.className = 'bd-score';
      lScore.textContent = v1;
      left.append(lMeta, lScore);

      const center = document.createElement('div');
      center.className = 'bd-center';
      center.innerHTML = `<span style="color:${cat.color}">${cat.icon}</span> ${cat.label}`;

      const right = document.createElement('div');
      right.className = `bd-cell right ${v2 > v1 ? 'win' : ''}`;
      const rScore = document.createElement('div');
      rScore.className = 'bd-score';
      rScore.textContent = v2;
      const rMeta = document.createElement('div');
      rMeta.style.minWidth = '0';
      rMeta.innerHTML = `<div class="bd-name">${c2?.nameRu || '—'}</div>`;
      const i2 = document.createElement('img');
      i2.src = charImgSrc(c2);
      attachImgFallback(i2, c2);
      right.append(rScore, rMeta, i2);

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
