// Защита (5v10) UI controller: triple-reel draft (<=6s), circular player-on-top formation, and hype 10-20s custom skill duels.

import { sound } from './audio.js';
import { iconSvg } from './icons.js';
import { RouletteSpinner, attachImgFallback, charImgSrc, makeFallbackAvatar } from './roulette.js';
import {
  SIEGE_MAX_DEF_SWAPS,
  SIEGE_MAX_RECALLS,
  SIEGE_PICK_SECONDS,
  SIEGE_ROUNDS,
  applySiegePostBoutFatigue,
  calcSiegePower,
  calcSiegeTeamBuffs,
  formatSiegeTeamBuffs,
  getSiegeRoundFirstPicker,
  getSiegeStaminaPct,
  makeSiegeUnit,
  pickSiegeBotAttackerTripleIndex,
  pickSiegeBotTripleIndex,
  pickSiegeBotUnitId,
  rollSiegeTriple,
  simulateSiegeBout
} from '../shared/siegeEngine.js?v=1.5.0.8';

function makeAvatarImgSrc(avatarUrl, name) {
  if (avatarUrl && typeof avatarUrl === 'string' && avatarUrl.startsWith('data:image/')) {
    return avatarUrl;
  }
  return makeFallbackAvatar(name || 'P1', '#f4d000');
}

function skillVisualColor(skillName = '', skillKind = 'attack', isAtk = true) {
  const low = String(skillName).toLowerCase();
  if (low.includes('синий') || low.includes('молн') || low.includes('чидори') || low.includes('камуи') || low.includes('ифрит')) return '#38bdf8';
  if (low.includes('красный') || low.includes('огонь') || low.includes('плам') || low.includes('взрыв') || low.includes('фуга')) return '#ff3b30';
  if (low.includes('фиолетовый') || low.includes('гробниц') || low.includes('тьм') || low.includes('смерт') || low.includes('гиас')) return '#c084fc';
  if (low.includes('солнц') || low.includes('бог') || low.includes('биджу') || low.includes('золт')) return '#f4d000';
  if (skillKind === 'trueDmg') return '#c084fc';
  if (skillKind === 'heal') return '#a8e024';
  if (skillKind === 'shield') return '#5ce1b8';
  if (skillKind === 'buff') return '#f4d000';
  if (skillKind === 'control') return '#38bdf8';
  if (skillKind === 'dodge') return '#7ef9c9';
  return isAtk ? '#ff4c1f' : '#f4d000';
}

function setHpBar(fillEl, trailEl, shieldEl, txtEl, hp, maxHp, shield = 0, hidden = false) {
  const safeMax = Math.max(1, maxHp || 1);
  const ratio = hidden ? '1' : Math.max(0, Math.min(1, (hp || 0) / safeMax)).toFixed(4);
  if (fillEl) fillEl.style.transform = `scaleX(${ratio})`;
  if (trailEl) trailEl.style.transform = `scaleX(${ratio})`;
  if (shieldEl) shieldEl.style.transform = hidden ? 'scaleX(0)' : `scaleX(${Math.max(0, Math.min(1, (shield || 0) / safeMax)).toFixed(4)})`;
  if (txtEl) {
    if (hidden) {
      txtEl.textContent = shield > 0 ? `HP ??? (+${Math.round(shield)})` : 'HP ???';
    } else {
      txtEl.textContent = shield > 0
        ? `${Math.round(hp)} (+${Math.round(shield)}) / ${maxHp}`
        : `${Math.round(hp)} / ${maxHp}`;
    }
  }
}

class SiegeBoutAnimator {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.W = canvas?.width || 960;
    this.H = canvas?.height || 310;
    this.rafId = null;
    this.particles = [];
    this.rings = [];
    this.slashes = [];
    this.ghosts = [];
    this.popups = [];
    this.beam = null;
    this.vortex = null;
    this.flash = 0;
    this.flashCol = '#f4d000';
    this.impactFrame = 0;
    this.speedlines = 0;
    this.shake = 0;
    this.zoom = 1;
    this.targetZoom = 1;
    this.hitstop = 0;
    this.stamp = null;
    this.t = 0;

    this.atk = { x: 230, homeX: 230, y: 170, vx: 0, col: '#ff4c1f', img: null, hurt: 0, shield: 0, aura: 0, auraCol: '#ff4c1f' };
    this.def = { x: 730, homeX: 730, y: 170, vx: 0, col: '#f4d000', img: null, hurt: 0, shield: 0, aura: 0, auraCol: '#f4d000' };
    this.lastTime = 0;
  }

  loadPortraits(atkChar, defChar) {
    const load = (ch, target) => {
      target.img = null;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => { target.img = img; };
      img.src = charImgSrc(ch);
    };
    load(atkChar, this.atk);
    load(defChar, this.def);
    this.atk.x = this.atk.homeX;
    this.def.x = this.def.homeX;
    this.atk.vx = 0;
    this.def.vx = 0;
    this.atk.hurt = 0;
    this.def.hurt = 0;
    this.atk.shield = 0;
    this.def.shield = 0;
    this.atk.aura = 0;
    this.def.aura = 0;
  }

  spawnPopup(x, y, text, color, size = 30) {
    this.popups.push({ x, y, vy: -1.7, text, color, size, life: 1, age: 0 });
  }

  spawnBurst(x, y, color, count = 22, speed = 7.5) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 160) break;
      const a = Math.random() * Math.PI * 2;
      const v = (0.35 + Math.random()) * speed;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 0.8,
        r: 2.2 + Math.random() * 4.2,
        color,
        life: 1,
        decay: 0.025 + Math.random() * 0.022
      });
    }
  }

  spawnSlashes(x, y, color, count = 4) {
    for (let i = 0; i < count; i++) {
      this.slashes.push({
        x: x + (Math.random() - 0.5) * 60,
        y: y + (Math.random() - 0.5) * 56,
        angle: -1.0 + Math.random() * 2.0,
        len: 120 + Math.random() * 85,
        color,
        life: 1
      });
    }
  }

  pushGhost(f, color) {
    if (this.ghosts.length >= 14) this.ghosts.shift();
    this.ghosts.push({ x: f.x, y: f.y, color, img: f.img, life: 0.55 });
  }

  triggerWindup(side, color) {
    const src = side === 'attacker' ? this.atk : this.def;
    src.vx = side === 'attacker' ? -8 : 8;
    src.aura = 0.85;
    src.auraCol = color;
    this.speedlines = 0.55;
    this.targetZoom = 1.04;
  }

  triggerAction(act, isFinalKo = false) {
    const isAtk = act.side === 'attacker';
    const src = isAtk ? this.atk : this.def;
    const dst = isAtk ? this.def : this.atk;
    const col = skillVisualColor(act.skillName, act.skillKind, isAtk);
    const lowName = String(act.skillName || '').toLowerCase();

    src.aura = 1;
    src.auraCol = col;
    this.targetZoom = 1;

    // Dash choreography + clone ghosts for multi-hits / dodge
    if (act.skillKind === 'multi' || lowName.includes('клон') || lowName.includes('серия')) {
      for (let g = 0; g < 3; g++) {
        const gx = isAtk ? src.x + 70 + g * 80 : src.x - 70 - g * 80;
        this.ghosts.push({ x: gx, y: src.y + (g - 1) * 18, color: col, img: src.img, life: 0.72 - g * 0.14 });
      }
      src.x = isAtk ? 540 : 420;
      this.spawnSlashes(dst.x, dst.y, col, 5);
    } else if (act.skillKind === 'dodge') {
      this.pushGhost(src, col);
      src.x = isAtk ? 340 : 620;
      this.spawnBurst(src.x, src.y, col, 16, 6);
    } else if (act.skillKind === 'beam' || act.skillKind === 'trueDmg' || lowName.includes('фиолетовый')) {
      this.beam = { fromLeft: isAtk, color: col, width: lowName.includes('фиолетовый') ? 76 : 56, life: 1 };
      this.impactFrame = lowName.includes('фиолетовый') ? 4.5 : 2.8;
      this.zoom = lowName.includes('фиолетовый') ? 1.1 : 1.07;
      this.hitstop = 4.5;
      this.shake = 22;
      src.vx = isAtk ? -7 : 7;
    } else if (act.skillKind === 'control' || lowName.includes('синий')) {
      // Gravity pull vortex drags defender slightly toward center!
      this.vortex = { x: (src.x + dst.x) / 2, y: 170, r: 165, color: col, life: 1 };
      dst.vx = isAtk ? -10 : 10;
      this.spawnBurst((src.x + dst.x) / 2, 170, col, 22, 5.5);
    } else if (act.skillKind === 'heal' || act.skillKind === 'buff') {
      this.rings.push({ x: src.x, y: src.y, r: 20, maxR: 195, color: col, life: 1 });
      this.spawnBurst(src.x, src.y, col, 24, 6);
    } else if (act.skillKind === 'shield' || act.skillKind === 'counter') {
      src.shield = 1;
      this.rings.push({ x: src.x, y: src.y, r: 25, maxR: 165, color: col, life: 0.95 });
      this.spawnBurst(src.x, src.y, col, 16, 5.5);
    } else {
      this.pushGhost(src, col);
      src.x = isAtk ? 520 : 440;
      this.spawnSlashes(dst.x, dst.y, col, 3);
    }

    // Impact feedback on target
    if (act.dmg > 0) {
      dst.hurt = 1;
      dst.vx = isAtk ? (act.crit || act.trueHit ? 19 : 11) : (act.crit || act.trueHit ? -19 : -11);
      this.rings.push({ x: dst.x, y: dst.y, r: 18, maxR: act.crit || act.trueHit ? 220 : 145, color: col, life: 1 });
      this.spawnBurst(dst.x, dst.y, col, act.crit || act.trueHit ? 34 : 18, act.crit ? 10 : 7.5);
      this.shake = Math.max(this.shake, act.crit || act.trueHit ? 18 : 10);
      this.flash = Math.max(this.flash, act.crit || act.trueHit ? 0.28 : 0.10);
      this.flashCol = col;
      this.speedlines = Math.max(this.speedlines, act.crit || act.trueHit ? 1 : 0.6);
      const dmgTxt = act.dodged
        ? `УКЛОН -${act.dmg}`
        : act.crit
          ? `КРИТ -${act.dmg}!`
          : `-${act.dmg}`;
      this.spawnPopup(dst.x, 108, dmgTxt, act.dodged ? '#7ef9c9' : (act.crit ? '#f4d000' : '#ff4c1f'), act.crit ? 38 : 30);
    }
    if (act.heal > 0) {
      this.spawnPopup(src.x, 94, `+${act.heal} HP`, '#a8e024', 28);
    }
    if (act.shieldGain > 0) {
      src.shield = 1;
      this.spawnPopup(src.x, 128, `ЩИТ +${act.shieldGain}`, '#5ce1b8', 24);
    }
    if (isFinalKo) {
      this.hitstop = 7;
      this.shake = 26;
      this.impactFrame = 5;
      this.zoom = 1.12;
      this.stamp = { text: 'K.O.!', color: '#ff3b30', life: 1.2, age: 0 };
    } else if (act.trueHit) {
      this.stamp = { text: act.skillName.toUpperCase(), color: col, life: 0.95, age: 0 };
    } else if (act.crit) {
      this.stamp = { text: 'CRIT HIT!', color: '#f4d000', life: 0.8, age: 0 };
    }
  }

  start() {
    this.stop();
    if (!this.ctx) return;
    this.lastTime = performance.now();
    const tick = (now) => {
      const dt = Math.min(2.2, Math.max(0.4, (now - this.lastTime) / 16.6667));
      this.lastTime = now;
      if (!document.hidden) {
        this.update(dt);
        this.draw();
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
    this.particles = [];
    this.rings = [];
    this.slashes = [];
    this.ghosts = [];
    this.popups = [];
    this.beam = null;
    this.vortex = null;
    this.stamp = null;
    this.flash = 0;
    this.shake = 0;
    this.impactFrame = 0;
    this.zoom = 1;
    this.targetZoom = 1;
    this.speedlines = 0;
    this.hitstop = 0;
    if (this.ctx) this.ctx.clearRect(0, 0, this.W, this.H);
  }

  update(dt) {
    this.t += 0.05 * dt;
    this.zoom += (this.targetZoom - this.zoom) * Math.min(1, 0.14 * dt);
    if (this.impactFrame > 0) this.impactFrame = Math.max(0, this.impactFrame - dt);
    if (this.stamp) {
      this.stamp.age += dt;
      this.stamp.life -= 0.025 * dt;
      if (this.stamp.life <= 0) this.stamp = null;
    }
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      this.shake *= Math.pow(0.92, dt);
      return;
    }

    for (const f of [this.atk, this.def]) {
      const dx = f.homeX - f.x;
      f.vx += dx * 0.028 * dt;
      f.vx *= Math.pow(0.80, dt);
      f.x += f.vx * dt;
      f.hurt *= Math.pow(0.88, dt);
      f.shield *= Math.pow(0.96, dt);
      f.aura *= Math.pow(0.94, dt);
    }
    this.flash *= Math.pow(0.84, dt);
    this.shake *= Math.pow(0.84, dt);
    this.speedlines *= Math.pow(0.92, dt);

    if (this.beam) {
      this.beam.life -= 0.028 * dt;
      if (this.beam.life <= 0) this.beam = null;
    }
    if (this.vortex) {
      this.vortex.r *= Math.pow(0.93, dt);
      this.vortex.life -= 0.03 * dt;
      if (this.vortex.life <= 0) this.vortex = null;
    }
    for (let i = this.ghosts.length - 1; i >= 0; i--) {
      this.ghosts[i].life -= 0.045 * dt;
      if (this.ghosts[i].life <= 0) this.ghosts.splice(i, 1);
    }
    for (let i = this.slashes.length - 1; i >= 0; i--) {
      this.slashes[i].life -= 0.055 * dt;
      if (this.slashes[i].life <= 0) this.slashes.splice(i, 1);
    }
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.r += (r.maxR - r.r) * Math.min(1, 0.16 * dt);
      r.life -= 0.04 * dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 0.14 * dt;
      p.life -= p.decay * dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pp = this.popups[i];
      pp.age += dt;
      pp.y += pp.vy * dt;
      pp.vy *= Math.pow(0.94, dt);
      pp.life -= 0.017 * dt;
      if (pp.life <= 0) this.popups.splice(i, 1);
    }
  }

  drawToken(f, bobY) {
    const ctx = this.ctx;
    const r = 64;
    ctx.save();
    ctx.translate(f.x, f.y + bobY);

    if (f.aura > 0.05) {
      ctx.globalAlpha = f.aura * 0.35;
      ctx.strokeStyle = f.auraCol;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(0, 0, r + 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.save();
    ctx.clip();
    if (f.img && f.img.naturalWidth > 0) {
      const s = Math.max((r * 2) / f.img.naturalWidth, (r * 2) / f.img.naturalHeight);
      const dw = f.img.naturalWidth * s;
      const dh = f.img.naturalHeight * s;
      ctx.drawImage(f.img, -dw / 2, -dh / 2, dw, dh);
    } else {
      ctx.fillStyle = '#18181f';
      ctx.fillRect(-r, -r, r * 2, r * 2);
    }
    if (f.hurt > 0.05) {
      ctx.fillStyle = `rgba(255, 76, 31, ${f.hurt * 0.58})`;
      ctx.fillRect(-r, -r, r * 2, r * 2);
    }
    ctx.restore();

    ctx.strokeStyle = f.hurt > 0.25 ? '#ffffff' : f.col;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
    ctx.stroke();

    if (f.shield > 0.05) {
      ctx.globalAlpha = f.shield * 0.85;
      ctx.strokeStyle = '#5ce1b8';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(0, 0, r + 15, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  draw() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.W, this.H);
    ctx.save();

    if (this.zoom > 1.002) {
      ctx.translate(this.W / 2, this.H / 2);
      ctx.scale(this.zoom, this.zoom);
      ctx.translate(-this.W / 2, -this.H / 2);
    }
    if (this.shake > 0.4) {
      ctx.translate((Math.random() - 0.5) * this.shake, (Math.random() - 0.5) * this.shake * 0.6);
    }

    if (this.impactFrame > 0) {
      ctx.fillStyle = this.impactFrame > 2 ? '#09090b' : this.flashCol;
      ctx.globalAlpha = 0.28;
      ctx.fillRect(-40, -40, this.W + 80, this.H + 80);
      ctx.globalAlpha = 1;
    }

    if (this.speedlines > 0.05) {
      ctx.strokeStyle = `rgba(255,255,255,${this.speedlines * 0.22})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * Math.PI * 2 + this.t * 0.35;
        ctx.moveTo(this.W / 2 + Math.cos(a) * 165, 170 + Math.sin(a) * 95);
        ctx.lineTo(this.W / 2 + Math.cos(a) * 620, 170 + Math.sin(a) * 320);
      }
      ctx.stroke();
    }

    // Afterimage clone ghosts
    for (const g of this.ghosts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, g.life * 0.58);
      ctx.beginPath();
      ctx.arc(g.x, g.y, 58, 0, Math.PI * 2);
      ctx.strokeStyle = g.color;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = g.color;
      ctx.globalAlpha = Math.max(0, g.life * 0.25);
      ctx.fill();
      ctx.restore();
    }

    // Gravity Pull Vortex (Gojo Blue / control)
    if (this.vortex) {
      const v = this.vortex;
      for (let k = 0; k < 3; k++) {
        ctx.globalAlpha = Math.max(0, v.life * (0.8 - k * 0.2));
        ctx.strokeStyle = v.color;
        ctx.lineWidth = 5 - k;
        ctx.beginPath();
        ctx.arc(v.x, v.y, Math.max(12, v.r - k * 32), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Energy Beam (Hollow Purple / Tailed Beast Bomb / Getsuga)
    if (this.beam) {
      const b = this.beam;
      const x0 = b.fromLeft ? this.atk.x + 48 : this.def.x - 48;
      const x1 = b.fromLeft ? this.W - 20 : 20;
      ctx.globalAlpha = Math.max(0, b.life * 0.45);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = (b.width + 26) * b.life;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x0, 170);
      ctx.lineTo(x1, 170);
      ctx.stroke();
      ctx.globalAlpha = Math.max(0, b.life);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(6, b.width * 0.34 * b.life);
      ctx.beginPath();
      ctx.moveTo(x0, 170);
      ctx.lineTo(x1, 170);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const bob1 = Math.sin(this.t * 1.4) * 5;
    const bob2 = Math.cos(this.t * 1.4) * 5;
    this.drawToken(this.atk, bob1);
    this.drawToken(this.def, bob2);

    for (const r of this.rings) {
      ctx.globalAlpha = Math.max(0, r.life);
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 5.5 * r.life;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const sl of this.slashes) {
      const a = Math.max(0, sl.life);
      ctx.save();
      ctx.translate(sl.x, sl.y);
      ctx.rotate(sl.angle);
      ctx.globalAlpha = a * 0.5;
      ctx.strokeStyle = sl.color;
      ctx.lineWidth = 14 * a;
      ctx.beginPath();
      ctx.moveTo(-sl.len / 2, 0);
      ctx.lineTo(sl.len / 2, 0);
      ctx.stroke();
      ctx.globalAlpha = a;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.5 * a;
      ctx.beginPath();
      ctx.moveTo(-sl.len / 2, 0);
      ctx.lineTo(sl.len / 2, 0);
      ctx.stroke();
      ctx.restore();
    }
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, p.life);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.textAlign = 'center';
    for (const pp of this.popups) {
      const sc = pp.age < 7 ? 1 + (1 - pp.age / 7) * 0.35 : 1;
      ctx.save();
      ctx.globalAlpha = Math.max(0, pp.life);
      ctx.translate(pp.x, pp.y);
      ctx.scale(sc, sc);
      ctx.font = `700 ${pp.size}px "Oswald", sans-serif`;
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#09090b';
      ctx.strokeText(pp.text, 0, 0);
      ctx.fillStyle = pp.color;
      ctx.fillText(pp.text, 0, 0);
      ctx.restore();
    }

    if (this.flash > 0.02) {
      ctx.fillStyle = this.flashCol;
      ctx.globalAlpha = this.flash;
      ctx.fillRect(0, 0, this.W, this.H);
    }
    ctx.restore();

    if (this.stamp) {
      const st = this.stamp;
      const sc = st.age < 6 ? 1 + (1 - st.age / 6) * 0.4 : 1;
      ctx.save();
      ctx.translate(this.W / 2, 265);
      ctx.rotate(-0.04);
      ctx.scale(sc, sc);
      ctx.globalAlpha = Math.max(0, Math.min(1, st.life * 1.4));
      ctx.font = '700 24px "Oswald", sans-serif';
      const tw = ctx.measureText(st.text).width;
      ctx.fillStyle = '#09090b';
      ctx.fillRect(-tw / 2 - 14, -18, tw + 28, 32);
      ctx.fillStyle = st.color;
      ctx.fillRect(-tw / 2 - 16, -20, tw + 28, 32);
      ctx.fillStyle = st.color === '#f4d000' || st.color === '#a8e024' || st.color === '#5ce1b8' || st.color === '#38bdf8' ? '#09090b' : '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.text, -2, -4);
      ctx.restore();
    }
  }
}

export class SiegeViewController {
  constructor() {
    this.screen = document.getElementById('screen-siege');
    this.draftPhase = document.getElementById('siege-draft-phase');
    this.arenaPhase = document.getElementById('siege-arena-phase');
    this.boutOverlay = document.getElementById('siege-bout-overlay');
    this.resultOverlay = document.getElementById('siege-result-overlay');
    this.skillBanner = document.getElementById('siege-skill-banner');
    this.spinners = [
      new RouletteSpinner(document.getElementById('siege-track-0'), document.getElementById('siege-vp-0')),
      new RouletteSpinner(document.getElementById('siege-track-1'), document.getElementById('siege-vp-1')),
      new RouletteSpinner(document.getElementById('siege-track-2'), document.getElementById('siege-vp-2'))
    ];
    this.animator = new SiegeBoutAnimator(document.getElementById('siege-bout-canvas'));

    this.game = null;
    this.pool = [];
    this.onExit = null;
    this.onComplete = null;
    this.onOnlineAction = null;
    this.aborted = false;
    this.speed = 1;
    this.boutRunId = 0;
    this.currentBeatSnapshot = null;
    this.lastSpinKey = '';
    this.lastBoutKey = '';
    this.lastSeriesId = '';
    this.lastResultKey = '';
    this.lastDraftChoicesKey = '';
    this.serverNowOffset = 0;
    this.isPickingDraft = false;
    this.isPickingUnit = false;
    this.spinFallbackTimer = null;
    this.pickUiTimer = null;
    this.pickAutoFiredKey = '';
    this.lastPickDeadlinePingAt = 0;
    this.surrenderConfirmTimer = null;
    this.surrenderArmed = false;
    this.botTimers = [];

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (this.game && (this.game.phase === 'select' || this.game.phase === 'bout' || this.game.phase === 'finished')) {
          this.renderFormation();
        }
      }, 120);
    }, { passive: true });

    document.getElementById('btn-siege-exit')?.addEventListener('click', () => {
      this.destroy();
      this.onExit?.();
    });
    document.getElementById('btn-siege-result-home')?.addEventListener('click', () => {
      this.destroy();
      this.onExit?.();
    });
    document.getElementById('btn-siege-speed')?.addEventListener('click', (e) => {
      this.speed = this.speed === 1 ? 2 : 1;
      e.currentTarget.innerHTML = `${iconSvg('bolt')}<span>${this.speed}× скорость</span>`;
    });
    document.getElementById('btn-siege-recall')?.addEventListener('click', () => {
      this.triggerRecall();
    });
    document.getElementById('btn-siege-def-swap')?.addEventListener('click', () => {
      this.triggerDefenderSwap();
    });
    document.getElementById('btn-siege-surrender')?.addEventListener('click', () => {
      this.handleSurrenderClick();
    });
    document.getElementById('btn-siege-bout-surrender')?.addEventListener('click', () => {
      this.handleSurrenderClick();
    });
    document.getElementById('btn-siege-rematch')?.addEventListener('click', () => {
      if (this.game?.isOnline) {
        this.onOnlineAction?.('rematch', {});
      } else if (this.game) {
        this.startBotSiege({
          pool: this.pool,
          playerName: this.game.playerName,
          playerAvatar: this.game.playerAvatar,
          myRole: this.game.myRole,
          difficulty: this.game.difficulty
        });
      }
    });
  }

  clearTimers() {
    if (this.spinFallbackTimer) {
      clearTimeout(this.spinFallbackTimer);
      this.spinFallbackTimer = null;
    }
    if (this.pickUiTimer) {
      clearInterval(this.pickUiTimer);
      this.pickUiTimer = null;
    }
    if (this.surrenderConfirmTimer) {
      clearTimeout(this.surrenderConfirmTimer);
      this.surrenderConfirmTimer = null;
    }
    if (Array.isArray(this.botTimers)) {
      for (const t of this.botTimers) clearTimeout(t);
      this.botTimers = [];
    }
  }

  resetSurrenderButtons() {
    this.surrenderArmed = false;
    if (this.surrenderConfirmTimer) {
      clearTimeout(this.surrenderConfirmTimer);
      this.surrenderConfirmTimer = null;
    }
    for (const id of ['btn-siege-surrender', 'btn-siege-bout-surrender']) {
      const btn = document.getElementById(id);
      if (btn) {
        btn.classList.remove('confirming');
        btn.textContent = 'Сдаться';
      }
    }
  }

  syncSurrenderVisibility() {
    const show = Boolean(this.game && this.game.phase !== 'finished');
    document.getElementById('btn-siege-surrender')?.classList.toggle('hidden', !show);
    document.getElementById('btn-siege-bout-surrender')?.classList.toggle('hidden', !show);
  }

  handleSurrenderClick() {
    const g = this.game;
    if (!g || g.phase === 'finished') return;
    if (!this.surrenderArmed) {
      this.surrenderArmed = true;
      for (const id of ['btn-siege-surrender', 'btn-siege-bout-surrender']) {
        const btn = document.getElementById(id);
        if (btn) {
          btn.classList.add('confirming');
          btn.textContent = 'ТОЧНО?';
        }
      }
      if (this.surrenderConfirmTimer) clearTimeout(this.surrenderConfirmTimer);
      this.surrenderConfirmTimer = setTimeout(() => this.resetSurrenderButtons(), 3500);
      return;
    }
    this.resetSurrenderButtons();
    if (g.isOnline) {
      this.onOnlineAction?.('surrender', {});
      return;
    }
    this.boutRunId += 1;
    this.clearTimers();
    this.currentBeatSnapshot = null;
    this.hideSkillBanner();
    this.animator.stop();
    this.boutOverlay?.classList.add('hidden');
    g.surrenderedBy = g.myRole;
    g.winner = g.myRole === 'defender' ? 'attacker' : 'defender';
    g.phase = 'finished';
    this.draftPhase?.classList.add('hidden');
    this.arenaPhase?.classList.remove('hidden');
    this.syncBadges();

    const auraAtk = document.getElementById('siege-aura-atk');
    const auraDef = document.getElementById('siege-aura-def');
    if (auraAtk) auraAtk.textContent = `АТАКА: ${formatSiegeTeamBuffs(calcSiegeTeamBuffs(g.attackers))}`;
    if (auraDef) auraDef.textContent = `ЗАЩИТА: ${formatSiegeTeamBuffs(calcSiegeTeamBuffs(g.defenders))}`;
    this.renderFormation();
    this.showResult();
  }

  syncBadges() {
    const g = this.game;
    const recallsLeft = g ? (typeof g.recallsLeft === 'number' ? g.recallsLeft : (g.recallUsed ? 0 : SIEGE_MAX_RECALLS)) : SIEGE_MAX_RECALLS;
    const swapsLeft = g ? (typeof g.defSwapsLeft === 'number' ? g.defSwapsLeft : SIEGE_MAX_DEF_SWAPS) : SIEGE_MAX_DEF_SWAPS;
    const recallBadge = document.getElementById('siege-recall-badge');
    if (recallBadge) {
      recallBadge.textContent = `Отзыв: ${recallsLeft}/${SIEGE_MAX_RECALLS}`;
      recallBadge.classList.toggle('spent', recallsLeft <= 0);
    }
    const swapBadge = document.getElementById('siege-swap-badge');
    if (swapBadge) {
      swapBadge.textContent = `Замена: ${swapsLeft}/${SIEGE_MAX_DEF_SWAPS}`;
      swapBadge.classList.toggle('spent', swapsLeft <= 0);
    }
    this.syncSurrenderVisibility();
  }

  startPickCountdown() {
    if (this.pickUiTimer) {
      clearInterval(this.pickUiTimer);
      this.pickUiTimer = null;
    }
    const tick = () => {
      const el = document.getElementById('siege-pick-timer');
      const g = this.game;
      if (!el || !g || this.aborted || (g.phase !== 'draft' && g.phase !== 'select') || !g.pickDeadlineAt) {
        if (el) {
          el.classList.add('hidden');
          el.classList.remove('urgent');
        }
        return;
      }
      const now = g.isOnline ? (Date.now() + this.serverNowOffset) : Date.now();
      if (g.phase === 'draft' && g.spinEndsAt && now < g.spinEndsAt) {
        el.classList.remove('hidden', 'urgent');
        el.textContent = 'РУЛЕТКА';
        return;
      }
      const rem = Math.max(0, Math.ceil((g.pickDeadlineAt - now) / 1000));
      el.classList.remove('hidden');
      el.textContent = `${rem} сек`;
      el.classList.toggle('urgent', rem <= 5);

      const exactRem = (g.pickDeadlineAt - now) / 1000;
      if (g.isOnline) {
        if (exactRem <= -1.2 && now - this.lastPickDeadlinePingAt > 2000) {
          this.lastPickDeadlinePingAt = now;
          this.onOnlineAction?.('check_pick_deadline', {});
        }
      } else if (exactRem <= 0) {
        const key = `${g.seriesId}_${g.phase}_r${g.round}_${g.draftTurnRole || 'defender'}_${g.pickedAtkIdx ?? 'n'}_${g.activeAttackerId || ''}_${g.activeDefenderId || ''}_${g.pickDeadlineAt}`;
        if (this.pickAutoFiredKey === key) return;
        this.pickAutoFiredKey = key;
        if (g.phase === 'draft') {
          const turnRole = g.draftTurnRole || 'defender';
          if (turnRole === g.myRole) {
            const autoIdx = turnRole === 'defender' && typeof g.pickedAtkIdx === 'number'
              ? ([0, 1, 2].find((i) => i !== g.pickedAtkIdx) ?? 0)
              : 0;
            this.commitDraftPick(autoIdx);
          }
        } else if (g.phase === 'select') {
          if (!g.activeAttackerId && g.myRole === 'attacker') {
            const first = g.attackers.find((u) => u && u.alive && u.hp > 0);
            if (first) this.commitSelection('attacker', first.id);
          } else if (g.activeAttackerId && !g.activeDefenderId && g.myRole === 'defender') {
            const first = g.defenders.find((u) => u && u.alive && u.hp > 0 && u.id !== g.swappedOutId)
              || g.defenders.find((u) => u && u.alive && u.hp > 0);
            if (first) this.commitSelection('defender', first.id);
          }
        }
      }
    };
    tick();
    this.pickUiTimer = setInterval(tick, 200);
  }

  resetVisuals() {
    for (const sp of this.spinners) sp.stop();
    this.animator.stop();
    this.skillBanner?.classList.add('hidden');
    this.boutOverlay?.classList.add('hidden');
    this.resultOverlay?.classList.add('hidden');
    this.draftPhase?.classList.add('hidden');
    this.arenaPhase?.classList.add('hidden');
    for (const id of [
      'siege-triple-cards',
      'siege-draft-def-list',
      'siege-draft-atk-list',
      'siege-def-ring',
      'siege-atk-ring',
      'siege-bout-log',
      'siege-bout-atk-skills',
      'siege-bout-def-skills',
      'siege-track-0',
      'siege-track-1',
      'siege-track-2'
    ]) {
      const el = document.getElementById(id);
      if (el) el.innerHTML = '';
    }
    const defCnt = document.getElementById('siege-draft-def-count');
    const atkCnt = document.getElementById('siege-draft-atk-count');
    if (defCnt) defCnt.textContent = '0 / 5';
    if (atkCnt) atkCnt.textContent = '0 / 10';
    const recallBadge = document.getElementById('siege-recall-badge');
    if (recallBadge) {
      recallBadge.textContent = `Отзыв: ${SIEGE_MAX_RECALLS}/${SIEGE_MAX_RECALLS}`;
      recallBadge.classList.remove('spent');
    }
    const swapBadge = document.getElementById('siege-swap-badge');
    if (swapBadge) {
      swapBadge.textContent = `Замена: ${SIEGE_MAX_DEF_SWAPS}/${SIEGE_MAX_DEF_SWAPS}`;
      swapBadge.classList.remove('spent');
    }
    const timerEl = document.getElementById('siege-pick-timer');
    if (timerEl) {
      timerEl.classList.add('hidden');
      timerEl.classList.remove('urgent');
    }
    this.resetSurrenderButtons();
    const prompt = document.getElementById('siege-draft-prompt');
    if (prompt) prompt.textContent = 'Рулетка крутится...';
    const rematchBtn = document.getElementById('btn-siege-rematch');
    if (rematchBtn) {
      rematchBtn.disabled = false;
      rematchBtn.innerHTML = `${iconSvg('refresh')}<span>РЕВАНШ</span>`;
    }
  }

  destroy() {
    this.aborted = true;
    this.boutRunId += 1;
    this.clearTimers();
    this.currentBeatSnapshot = null;
    this.game = null;
    this.lastSpinKey = '';
    this.lastBoutKey = '';
    this.lastSeriesId = '';
    this.lastResultKey = '';
    this.lastDraftChoicesKey = '';
    this.pickAutoFiredKey = '';
    this.isPickingDraft = false;
    this.isPickingUnit = false;
    this.speed = 1;
    this.resetVisuals();
  }

  showSkillBanner(actorName, skillName, color) {
    if (!this.skillBanner) return;
    this.skillBanner.textContent = `${actorName} — ${skillName}`;
    this.skillBanner.style.borderColor = color;
    this.skillBanner.style.color = color;
    this.skillBanner.classList.remove('hidden');
    void this.skillBanner.offsetWidth;
  }

  hideSkillBanner() {
    this.skillBanner?.classList.add('hidden');
  }

  sleepBout(ms, runId) {
    return new Promise((resolve) => {
      let waited = 0;
      let last = performance.now();
      const tick = (now) => {
        if (this.aborted || runId !== this.boutRunId) return resolve(false);
        const dt = Math.min(80, now - last);
        last = now;
        if (!document.hidden) waited += dt * this.speed;
        if (waited >= ms) resolve(true);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  startBotSiege({ pool, playerName, playerAvatar, myRole = 'defender', difficulty = 'tactic' }) {
    this.destroy();
    this.aborted = false;
    this.speed = 1;
    this.lastSpinKey = '';
    this.lastBoutKey = '';
    this.pool = pool;
    const defenderIsMe = myRole === 'defender';
    this.game = {
      isOnline: false,
      myRole,
      difficulty,
      playerName: playerName || 'Игрок',
      playerAvatar: playerAvatar || '',
      defenderName: defenderIsMe ? (playerName || 'Игрок') : 'Бот • Защита',
      attackerName: defenderIsMe ? 'Бот • Атака' : (playerName || 'Игрок'),
      defenderAvatar: defenderIsMe ? (playerAvatar || '') : '',
      attackerAvatar: defenderIsMe ? '' : (playerAvatar || ''),
      phase: 'draft',
      round: 0,
      usedIds: new Set(),
      triple: [],
      draftTurnRole: getSiegeRoundFirstPicker(1),
      pickedAtkIdx: null,
      defenders: [],
      attackers: [],
      activeAttackerId: null,
      activeDefenderId: null,
      swappedOutId: null,
      recallsLeft: SIEGE_MAX_RECALLS,
      recallUsed: false,
      defSwapsLeft: SIEGE_MAX_DEF_SWAPS,
      surrenderedBy: null,
      pickDeadlineAt: 0,
      spinEndsAt: 0,
      winner: null,
      seriesId: `siege_${Date.now()}_${Math.floor(Math.random() * 9999)}`
    };
    this.lastSeriesId = this.game.seriesId;
    this.pickAutoFiredKey = '';
    this.syncSpeedBtn();
    this.syncBadges();
    this.nextBotDraftRound();
  }

  syncSpeedBtn() {
    const btn = document.getElementById('btn-siege-speed');
    if (btn) btn.innerHTML = `${iconSvg('bolt')}<span>${this.speed}× скорость</span>`;
  }

  async nextBotDraftRound() {
    const g = this.game;
    if (!g || this.aborted) return;
    g.round += 1;
    if (g.round > SIEGE_ROUNDS) {
      g.phase = 'select';
      g.spinEndsAt = 0;
      g.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
      this.enterArenaPhase();
      return;
    }
    g.phase = 'draft';
    const triple = rollSiegeTriple(this.pool, g.usedIds);
    triple.forEach((c) => g.usedIds.add(c.id));
    g.triple = triple;
    g.draftTurnRole = getSiegeRoundFirstPicker(g.round);
    g.pickedAtkIdx = null;
    g.spinEndsAt = Date.now() + 4800;
    g.pickDeadlineAt = g.spinEndsAt + SIEGE_PICK_SECONDS * 1000;
    this.renderDraftShell();
    this.startPickCountdown();
    await this.runTripleSpin(triple);
    if (this.aborted || this.game !== g) return;
    g.spinEndsAt = 0;
    g.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
    this.renderTripleChoices(g.myRole === g.draftTurnRole);
    this.startPickCountdown();
    this.maybeTriggerBotDraftPick();
  }

  maybeTriggerBotDraftPick() {
    const g = this.game;
    if (!g || g.isOnline || g.phase !== 'draft' || this.aborted) return;
    const turnRole = g.draftTurnRole || 'defender';
    if (turnRole === g.myRole) return;
    const roundSnap = g.round;
    const pickedSnap = g.pickedAtkIdx;
    const bt = setTimeout(() => {
      if (this.aborted || this.game !== g || g.phase !== 'draft' || g.round !== roundSnap) return;
      if ((g.draftTurnRole || 'defender') !== turnRole || g.pickedAtkIdx !== pickedSnap) return;
      const botPick = turnRole === 'attacker'
        ? pickSiegeBotAttackerTripleIndex(g.triple, g.difficulty)
        : pickSiegeBotTripleIndex(g.triple, g.difficulty, g.pickedAtkIdx);
      this.commitDraftPick(botPick);
    }, 900);
    this.botTimers.push(bt);
  }

  async runTripleSpin(triple) {
    const cards = document.getElementById('siege-triple-cards');
    if (cards) cards.innerHTML = '';
    const prompt = document.getElementById('siege-draft-prompt');
    if (prompt) prompt.textContent = 'Рулетка крутится...';
    await Promise.all([
      this.spinners[0].spin(this.pool, triple[0], 3300),
      this.spinners[1].spin(this.pool, triple[1], 4050),
      this.spinners[2].spin(this.pool, triple[2], 4800)
    ]);
  }

  renderDraftShell() {
    const g = this.game;
    this.draftPhase?.classList.remove('hidden');
    this.arenaPhase?.classList.add('hidden');
    this.boutOverlay?.classList.add('hidden');
    this.resultOverlay?.classList.add('hidden');

    const titleEl = document.getElementById('siege-phase-title');
    if (titleEl) titleEl.textContent = `ЗАЩИТА • РАУНД ${g.round} / ${SIEGE_ROUNDS}`;
    this.syncBadges();

    const auraAtk = document.getElementById('siege-aura-atk');
    const auraDef = document.getElementById('siege-aura-def');
    if (auraAtk) auraAtk.textContent = `АТАКА: ${formatSiegeTeamBuffs(calcSiegeTeamBuffs(g.attackers))}`;
    if (auraDef) auraDef.textContent = `ЗАЩИТА: ${formatSiegeTeamBuffs(calcSiegeTeamBuffs(g.defenders))}`;
    this.renderDraftMiniBenches();
  }

  renderDraftMiniBenches() {
    const g = this.game;
    const defBox = document.getElementById('siege-draft-def-list');
    const atkBox = document.getElementById('siege-draft-atk-list');
    const defCnt = document.getElementById('siege-draft-def-count');
    const atkCnt = document.getElementById('siege-draft-atk-count');
    if (defCnt) defCnt.textContent = `${g.defenders.length} / 5`;
    if (atkCnt) atkCnt.textContent = `${g.attackers.length} / 10`;

    const fill = (box, units) => {
      if (!box) return;
      box.innerHTML = '';
      for (const u of units) {
        const chip = document.createElement('div');
        chip.className = `siege-mini-chip ${u.role}`;
        const img = document.createElement('img');
        img.src = charImgSrc(u.char);
        img.alt = u.char.nameRu;
        img.decoding = 'async';
        attachImgFallback(img, u.char);
        const span = document.createElement('span');
        span.textContent = u.char.nameRu.split(' ')[0];
        chip.append(img, span);
        box.appendChild(chip);
      }
    };
    fill(defBox, g.defenders);
    fill(atkBox, g.attackers);
  }

  renderTripleChoices(canPick) {
    const g = this.game;
    const turnRole = g.draftTurnRole || 'defender';
    const takenAtkIdx = typeof g.pickedAtkIdx === 'number' ? g.pickedAtkIdx : null;
    const cards = document.getElementById('siege-triple-cards');
    const prompt = document.getElementById('siege-draft-prompt');
    if (prompt) {
      if (turnRole === 'attacker') {
        prompt.textContent = canPick
          ? 'Ваш ход (раунд ' + g.round + '): выберите 1 героя в атаку. Потом защитник возьмет 1 из оставшихся.'
          : 'Атакующий выбирает 1 героя себе первым...';
      } else if (takenAtkIdx !== null) {
        prompt.textContent = canPick
          ? 'Выберите 1 из 2 оставшихся героев в защиту. Последний уйдет в атаку.'
          : 'Защитник выбирает 1 из 2 оставшихся героев...';
      } else {
        prompt.textContent = canPick
          ? 'Выберите 1 героя в защиту. Двое остальных уйдут в атаку.'
          : 'Защитник выбирает 1 героя себе.';
      }
    }
    if (!cards) return;
    cards.innerHTML = '';
    g.triple.forEach((ch, idx) => {
      const isTaken = takenAtkIdx !== null && idx === takenAtkIdx;
      const cardClickable = canPick && !isTaken;
      const card = document.createElement('div');
      card.className = `siege-pick-card ${isTaken ? 'taken' : (cardClickable ? 'clickable' : 'waiting')}`;
      card.style.borderColor = isTaken ? '#ff4c1f' : (ch.animeAccent || '#f4d000');

      const img = document.createElement('img');
      img.src = charImgSrc(ch);
      img.alt = ch.nameRu;
      img.decoding = 'async';
      attachImgFallback(img, ch);

      const meta = document.createElement('div');
      meta.className = 'siege-pick-meta';
      const an = document.createElement('div');
      an.className = 'siege-pick-anime';
      an.textContent = ch.animeRu;
      const nm = document.createElement('div');
      nm.className = 'siege-pick-name';
      nm.textContent = ch.nameRu;
      const ab = document.createElement('div');
      ab.className = 'siege-pick-sub';
      ab.textContent = ch.ability?.name || '';
      meta.append(an, nm, ab);

      const act = document.createElement('button');
      act.type = 'button';
      act.className = `cta-btn ${turnRole === 'attacker' ? 'cta-orange' : 'cta-yellow'} compact siege-pick-btn`;
      const activePick = cardClickable && !this.isPickingDraft;
      if (isTaken) {
        act.textContent = 'В АТАКЕ';
        act.disabled = true;
      } else if (canPick) {
        act.textContent = this.isPickingDraft
          ? 'ОТПРАВКА...'
          : (turnRole === 'attacker' ? 'В АТАКУ' : 'В ЗАЩИТУ');
        act.disabled = !activePick;
      } else {
        act.textContent = 'ОЖИДАНИЕ...';
        act.disabled = true;
      }
      if (activePick) {
        card.addEventListener('click', () => {
          if (this.isPickingDraft || this.aborted || this.game?.phase !== 'draft') return;
          this.isPickingDraft = true;
          cards.querySelectorAll('.siege-pick-card').forEach((c) => {
            c.classList.remove('clickable');
            c.classList.add('waiting');
          });
          cards.querySelectorAll('.siege-pick-btn').forEach((b) => {
            b.disabled = true;
            if (b.textContent !== 'В АТАКЕ') b.textContent = 'ВЫБРАНО';
          });
          sound.pickLock();
          if (g.isOnline) this.onOnlineAction?.('draft_pick', { index: idx, round: g.round });
          else {
            this.isPickingDraft = false;
            this.commitDraftPick(idx);
          }
        });
      }
      card.append(img, meta, act);
      cards.appendChild(card);
    });
  }

  commitDraftPick(pickIdx) {
    const g = this.game;
    if (!g || g.phase !== 'draft' || !g.triple.length) return;
    const turnRole = g.draftTurnRole || 'defender';
    const safeIdx = Math.max(0, Math.min(g.triple.length - 1, Number(pickIdx) || 0));
    if (turnRole === 'attacker') {
      if (typeof g.pickedAtkIdx === 'number') return;
      g.attackers.push(makeSiegeUnit(g.triple[safeIdx], 'attacker'));
      g.pickedAtkIdx = safeIdx;
      g.draftTurnRole = 'defender';
      g.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
      sound.pickLock();
      this.renderDraftMiniBenches();
      this.renderTripleChoices(g.myRole === 'defender');
      this.startPickCountdown();
      this.maybeTriggerBotDraftPick();
      return;
    }
    if (typeof g.pickedAtkIdx === 'number' && safeIdx === g.pickedAtkIdx) return;
    g.triple.forEach((ch, idx) => {
      if (idx === g.pickedAtkIdx) return;
      if (idx === safeIdx) g.defenders.push(makeSiegeUnit(ch, 'defender'));
      else g.attackers.push(makeSiegeUnit(ch, 'attacker'));
    });
    g.pickedAtkIdx = null;
    sound.pickLock();
    this.nextBotDraftRound();
  }

  enterArenaPhase() {
    this.draftPhase?.classList.add('hidden');
    this.arenaPhase?.classList.remove('hidden');
    this.boutOverlay?.classList.add('hidden');
    this.resultOverlay?.classList.add('hidden');
    this.renderFormation();
    this.startPickCountdown();
    this.maybeTriggerBotSelection();
  }

  renderFormation() {
    const g = this.game;
    if (!g) return;
    const titleEl = document.getElementById('siege-phase-title');
    if (titleEl) titleEl.textContent = 'ЗАЩИТА';

    const avImg = document.getElementById('siege-def-avatar');
    const avNick = document.getElementById('siege-def-nick');
    if (avImg) avImg.src = makeAvatarImgSrc(g.defenderAvatar, g.defenderName);
    if (avNick) avNick.textContent = g.defenderName || 'Игрок';

    this.syncBadges();

    const auraAtk = document.getElementById('siege-aura-atk');
    const auraDef = document.getElementById('siege-aura-def');
    if (auraAtk) auraAtk.textContent = `АТАКА: ${formatSiegeTeamBuffs(calcSiegeTeamBuffs(g.attackers))}`;
    if (auraDef) auraDef.textContent = `ЗАЩИТА: ${formatSiegeTeamBuffs(calcSiegeTeamBuffs(g.defenders))}`;

    const myTurnAtk = g.phase === 'select' && g.myRole === 'attacker' && !g.activeAttackerId;
    const myTurnDef = g.phase === 'select' && g.myRole === 'defender' && Boolean(g.activeAttackerId) && !g.activeDefenderId;

    const hintEl = document.getElementById('siege-arena-hint');
    if (hintEl) {
      if (g.phase === 'finished') {
        if (g.surrenderedBy) {
          hintEl.textContent = g.surrenderedBy === g.myRole ? 'Вы сдались' : 'Соперник сдался';
        } else {
          hintEl.textContent = g.winner === 'defender' ? 'Защита выстояла!' : 'Атака прорвалась!';
        }
      } else if (!g.activeAttackerId) {
        hintEl.textContent = myTurnAtk ? 'Выберите атакующего' : 'Ожидание атакующего...';
      } else if (!g.activeDefenderId) {
        const atkU = g.attackers.find((u) => u.id === g.activeAttackerId);
        const atkName = atkU?.char?.nameRu || '';
        const swapPrefix = g.swappedOutId ? 'Замена! ' : '';
        hintEl.textContent = g.myRole === 'defender'
          ? `${swapPrefix}Ваш противник ${atkName}`
          : `${swapPrefix}Защитник выбирает бойца против ${atkName}`;
      } else {
        hintEl.textContent = 'Бой начинается...';
      }
    }

    this.renderUnitRing(document.getElementById('siege-def-ring'), g.defenders, 'defender', myTurnDef, g.activeDefenderId);
    this.renderUnitRing(document.getElementById('siege-atk-ring'), g.attackers, 'attacker', myTurnAtk, g.activeAttackerId);
  }

  renderUnitRing(container, units, role, selectable, activeId) {
    if (!container) return;
    container.innerHTML = '';
    const count = units.length;
    units.forEach((u, i) => {
      const card = document.createElement('button');
      card.type = 'button';
      const isSelected = u.id === activeId;
      const swappedId = this.game?.swappedOutId || null;
      const isSwappedOut = role === 'defender' && Boolean(swappedId) && u.id === swappedId;
      const canClick = selectable && u.alive && u.hp > 0 && !isSwappedOut && !this.isPickingUnit;
      card.className = `siege-unit-card ${role} ${u.alive ? '' : 'dead'} ${isSwappedOut ? 'swapped-out' : ''} ${isSelected ? 'selected' : ''} ${canClick ? 'selectable' : ''}`;
      card.disabled = !canClick;

      // Semicircle BELOW player avatar with staggered radii so circles & HP labels never overlap
      const stageW = container.parentElement?.clientWidth || 1180;
      const scaleX = Math.max(0.76, Math.min(1.06, (stageW - 110) / 1080));
      const angleStart = role === 'defender' ? -64 : -84;
      const angleEnd = role === 'defender' ? 64 : 84;
      const frac = count > 1 ? i / (count - 1) : 0.5;
      const deg = angleStart + (angleEnd - angleStart) * frac;
      const rad = (deg * Math.PI) / 180;
      const rxBase = (role === 'defender' ? 275 : 535) * scaleX;
      const ryBase = role === 'defender' ? 148 : 322;
      const rx = role === 'attacker' ? rxBase + (i % 2 === 0 ? 10 : -8) : rxBase;
      const ry = role === 'attacker' ? ryBase + (i % 2 === 0 ? -24 : 30) : ryBase;
      const tx = Math.sin(rad) * rx;
      const ty = Math.cos(rad) * ry;
      card.style.setProperty('--sx', `${tx.toFixed(1)}px`);
      card.style.setProperty('--sy', `${ty.toFixed(1)}px`);

      const wrap = document.createElement('div');
      wrap.className = 'siege-circle-wrap';
      const img = document.createElement('img');
      img.src = charImgSrc(u.char);
      img.alt = u.char.nameRu;
      img.decoding = 'async';
      attachImgFallback(img, u.char);
      wrap.appendChild(img);

      const nm = document.createElement('div');
      nm.className = 'siege-u-name';
      nm.textContent = u.char.nameRu.split(' ')[0];

      const isEnemy = role !== (this.game?.myRole || 'defender');
      const bar = document.createElement('div');
      bar.className = `siege-u-hp${isEnemy && u.alive ? ' hidden-hp' : ''}`;
      const fill = document.createElement('div');
      fill.className = 'siege-u-hp-fill';
      fill.style.transform = `scaleX(${(isEnemy && u.alive ? 1 : Math.max(0, Math.min(1, u.hp / Math.max(1, u.maxHp)))).toFixed(3)})`;
      bar.appendChild(fill);

      const hpTxt = document.createElement('div');
      hpTxt.className = 'siege-u-hptxt';
      hpTxt.textContent = !u.alive ? 'KO' : (isEnemy ? 'HP ???' : `${Math.round(u.hp)} / ${u.maxHp}`);

      const stamPct = getSiegeStaminaPct(u);
      const stam = document.createElement('div');
      const stamCls = stamPct >= 90 ? 'high' : (stamPct >= 50 ? 'mid' : (stamPct >= 10 ? 'low' : 'zero'));
      stam.className = `siege-u-stam ${stamCls}`;
      stam.textContent = u.alive ? `Вын. ${stamPct}%` : '';

      card.append(wrap, nm, bar, hpTxt, stam);
      if (canClick) {
        card.addEventListener('click', () => {
          if (this.isPickingUnit || this.aborted || this.game?.phase !== 'select') return;
          sound.pickLock();
          if (this.game.isOnline) {
            this.isPickingUnit = true;
            container.querySelectorAll('.siege-unit-card').forEach((b) => { b.disabled = true; });
            this.onOnlineAction?.('select_unit', { role, unitId: u.id });
          } else {
            this.commitSelection(role, u.id);
          }
        });
      }
      container.appendChild(card);
    });
  }

  maybeTriggerBotSelection() {
    const g = this.game;
    if (!g || g.isOnline || g.phase !== 'select' || this.aborted) return;
    if (!g.activeAttackerId && g.myRole === 'defender') {
      const bt = setTimeout(() => {
        if (this.aborted || this.game !== g || g.phase !== 'select' || g.activeAttackerId) return;
        const pickId = pickSiegeBotUnitId(g.attackers, null, g.difficulty);
        if (pickId) this.commitSelection('attacker', pickId);
      }, 650);
      this.botTimers.push(bt);
    } else if (g.activeAttackerId && !g.activeDefenderId && g.myRole === 'attacker') {
      const atkU = g.attackers.find((u) => u.id === g.activeAttackerId);
      const bt = setTimeout(() => {
        if (this.aborted || this.game !== g || g.phase !== 'select' || g.activeDefenderId) return;
        const pickId = pickSiegeBotUnitId(g.defenders, atkU?.char || null, g.difficulty);
        if (pickId) this.commitSelection('defender', pickId);
      }, 720);
      this.botTimers.push(bt);
    }
  }

  commitSelection(role, unitId) {
    const g = this.game;
    if (!g || g.phase !== 'select') return;
    if (role === 'attacker' && !g.activeAttackerId) {
      g.activeAttackerId = unitId;
      g.swappedOutId = null;
      g.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
      this.renderFormation();
      this.startPickCountdown();
      this.maybeTriggerBotSelection();
    } else if (role === 'defender' && g.activeAttackerId && !g.activeDefenderId) {
      g.activeDefenderId = unitId;
      g.swappedOutId = null;
      g.pickDeadlineAt = 0;
      g.phase = 'bout';
      this.renderFormation();
      this.startPickCountdown();
      const atkU = g.attackers.find((u) => u.id === g.activeAttackerId);
      const defU = g.defenders.find((u) => u.id === g.activeDefenderId);
      if (atkU && defU) {
        const bout = simulateSiegeBout(atkU, defU, {
          atkDmgMult: !g.isOnline && g.myRole === 'defender' && g.difficulty === 'otaku' ? 1.12 : 1,
          defDmgMult: !g.isOnline && g.myRole === 'attacker' && g.difficulty === 'otaku' ? 1.12 : 1,
          atkTeamBuffs: calcSiegeTeamBuffs(g.attackers),
          defTeamBuffs: calcSiegeTeamBuffs(g.defenders)
        });
        this.playBout(bout, atkU, defU);
      }
    }
  }

  renderSkillPills(containerId, skills, activeIdx = -1, color = '#f4d000') {
    const el = document.getElementById(containerId);
    if (!el) return;
    el.innerHTML = '';
    (skills || []).forEach((sk, idx) => {
      const pill = document.createElement('div');
      pill.className = `siege-skill-pill ${idx === activeIdx ? 'firing' : ''}`;
      if (idx === activeIdx) pill.style.borderColor = color;
      const nm = document.createElement('strong');
      nm.textContent = sk.name;
      const tg = document.createElement('span');
      tg.textContent = sk.tag;
      pill.append(nm, tg);
      el.appendChild(pill);
    });
  }

  async playBout(bout, atkU, defU) {
    const g = this.game;
    if (!g || this.aborted) return;
    const runId = ++this.boutRunId;
    this.currentBeatSnapshot = { beatIdx: 0, atkHp: atkU.hp, defHp: defU.hp };

    this.boutOverlay?.classList.remove('hidden');
    this.hideSkillBanner();
    const atkStam = getSiegeStaminaPct(atkU);
    const defStam = getSiegeStaminaPct(defU);
    const hideAtkHp = g.myRole !== 'attacker';
    const hideDefHp = g.myRole !== 'defender';
    document.getElementById('siege-bout-atk-name').textContent = `${atkU.char.nameRu} (${atkStam}%)`;
    document.getElementById('siege-bout-def-name').textContent = `${defU.char.nameRu} (${defStam}%)`;

    const atkFill = document.getElementById('siege-bout-atk-fill');
    const atkTrail = document.getElementById('siege-bout-atk-trail');
    const atkSh = document.getElementById('siege-bout-atk-shield');
    const atkTxt = document.getElementById('siege-bout-atk-hp');
    const atkPanel = document.getElementById('siege-bout-atk-panel');
    const defFill = document.getElementById('siege-bout-def-fill');
    const defTrail = document.getElementById('siege-bout-def-trail');
    const defSh = document.getElementById('siege-bout-def-shield');
    const defTxt = document.getElementById('siege-bout-def-hp');
    const defPanel = document.getElementById('siege-bout-def-panel');

    atkFill?.parentElement?.classList.toggle('hidden-hp', hideAtkHp);
    defFill?.parentElement?.classList.toggle('hidden-hp', hideDefHp);
    setHpBar(atkFill, atkTrail, atkSh, atkTxt, atkU.hp, atkU.maxHp, 0, hideAtkHp);
    setHpBar(defFill, defTrail, defSh, defTxt, defU.hp, defU.maxHp, 0, hideDefHp);
    this.renderSkillPills('siege-bout-atk-skills', bout.attackerSkills);
    this.renderSkillPills('siege-bout-def-skills', bout.defenderSkills);

    const logBox = document.getElementById('siege-bout-log');
    if (logBox) logBox.innerHTML = `<div class="comm-line">${atkU.char.nameRu} против ${defU.char.nameRu}!</div>`;

    const recallsLeft = typeof g.recallsLeft === 'number' ? g.recallsLeft : (g.recallUsed ? 0 : SIEGE_MAX_RECALLS);
    const recallBtn = document.getElementById('btn-siege-recall');
    if (recallBtn) {
      const canRecall = g.myRole === 'attacker' && recallsLeft > 0;
      recallBtn.classList.toggle('hidden', g.myRole !== 'attacker');
      recallBtn.disabled = !canRecall;
      recallBtn.textContent = recallsLeft > 0 ? `ОТОЗВАТЬ (${recallsLeft})` : 'ОТЗЫВЫ ИСЧЕРПАНЫ';
    }
    const swapsLeft = typeof g.defSwapsLeft === 'number' ? g.defSwapsLeft : SIEGE_MAX_DEF_SWAPS;
    const otherDefAlive = g.defenders.some((u) => u && u.alive && u.hp > 0 && u.id !== defU.id);
    const swapBtn = document.getElementById('btn-siege-def-swap');
    if (swapBtn) {
      const canSwap = g.myRole === 'defender' && swapsLeft > 0 && otherDefAlive;
      swapBtn.classList.toggle('hidden', g.myRole !== 'defender');
      swapBtn.disabled = !canSwap;
      swapBtn.textContent = swapsLeft <= 0
        ? 'ЗАМЕНА ИСЧЕРПАНА'
        : (!otherDefAlive ? 'НЕТ ЗАМЕНЫ' : `ЗАМЕНИТЬ (${swapsLeft})`);
    }
    this.syncSurrenderVisibility();

    const timerEl = document.getElementById('siege-bout-timer');
    const totalSec = (bout.durationMs / 1000).toFixed(1);
    if (timerEl) timerEl.textContent = `0.0 / ${totalSec} сек`;

    this.animator.loadPortraits(atkU.char, defU.char);
    this.animator.start();

    let accMs = 0;
    for (let i = 0; i < bout.beats.length; i++) {
      if (this.aborted || runId !== this.boutRunId) return;
      const bt = bout.beats[i];
      const partMs = Math.max(520, Math.round(bt.durationMs / Math.max(1, bt.actions.length)));
      for (const act of bt.actions) {
        if (this.aborted || runId !== this.boutRunId) return;
        const isAtk = act.side === 'attacker';
        const col = skillVisualColor(act.skillName, act.skillKind, isAtk);
        const actorShort = (isAtk ? atkU.char.nameRu : defU.char.nameRu).split(' ')[0];

        // 1) Quick windup + skill banner announcement!
        this.showSkillBanner(actorShort, act.skillName, col);
        this.animator.triggerWindup(act.side, col);
        this.renderSkillPills('siege-bout-atk-skills', bout.attackerSkills, isAtk ? act.skillIdx : -1, col);
        this.renderSkillPills('siege-bout-def-skills', bout.defenderSkills, !isAtk ? act.skillIdx : -1, col);
        if (!(await this.sleepBout(Math.round(partMs * 0.32), runId))) return;

        // 2) Execute strike + VFX + visible HP bar drop + delayed trail!
        this.currentBeatSnapshot = { beatIdx: i, atkHp: act.atkHpAfter, defHp: act.defHpAfter };
        const isKo = act.atkHpAfter <= 0 || act.defHpAfter <= 0;
        if (isKo) {
          if (recallBtn) recallBtn.disabled = true;
          if (swapBtn) swapBtn.disabled = true;
        }
        this.animator.triggerAction(act, isKo);
        if (act.trueHit || act.crit) sound.clash(true);
        else if (act.dodged) sound.dodge();
        else if (act.heal > 0) sound.heal();
        else sound.clash(false);

        const maskAtk = hideAtkHp && act.atkHpAfter > 0;
        const maskDef = hideDefHp && act.defHpAfter > 0;
        atkFill?.parentElement?.classList.toggle('hidden-hp', maskAtk);
        defFill?.parentElement?.classList.toggle('hidden-hp', maskDef);
        setHpBar(atkFill, atkTrail, atkSh, atkTxt, act.atkHpAfter, atkU.maxHp, act.atkShieldAfter, maskAtk);
        setHpBar(defFill, defTrail, defSh, defTxt, act.defHpAfter, defU.maxHp, act.defShieldAfter, maskDef);

        if (act.dmg > 0) {
          const hitPanel = isAtk ? defPanel : atkPanel;
          if (hitPanel) {
            hitPanel.classList.remove('hit-shake');
            void hitPanel.offsetWidth;
            hitPanel.classList.add('hit-shake');
          }
        }
        if (logBox) {
          const ln = document.createElement('div');
          ln.className = `comm-line ${act.crit || act.trueHit ? 'crit' : ''}`;
          ln.textContent = act.note + (act.dmg > 0 ? ` (-${act.dmg} HP${act.dodged ? ', уворот' : act.crit ? ', крит!' : ''})` : '');
          logBox.prepend(ln);
          while (logBox.children.length > 5) logBox.removeChild(logBox.lastChild);
        }
        accMs = Math.min(bout.durationMs, accMs + partMs);
        if (timerEl) timerEl.textContent = `${(accMs / 1000).toFixed(1)} / ${totalSec} сек`;
        if (!(await this.sleepBout(Math.round(partMs * 0.68), runId))) return;
      }
    }

    if (this.aborted || runId !== this.boutRunId) return;
    sound.koBoom();
    if (!(await this.sleepBout(1150, runId))) return;
    this.hideSkillBanner();
    this.animator.stop();
    this.boutOverlay?.classList.add('hidden');
    if (!g.isOnline) this.finalizeBotBout(bout, atkU, defU);
    else this.onOnlineAction?.('bout_done', { seed: bout.seed });
  }

  triggerRecall() {
    const g = this.game;
    const recallsLeft = g ? (typeof g.recallsLeft === 'number' ? g.recallsLeft : (g.recallUsed ? 0 : SIEGE_MAX_RECALLS)) : 0;
    if (!g || g.phase !== 'bout' || g.myRole !== 'attacker' || recallsLeft <= 0 || !this.currentBeatSnapshot) return;
    const snap = this.currentBeatSnapshot;
    if (snap.atkHp <= 0 || snap.defHp <= 0) return;

    if (g.isOnline) {
      this.onOnlineAction?.('recall', { atkHp: snap.atkHp, defHp: snap.defHp });
      return;
    }

    this.boutRunId += 1;
    this.hideSkillBanner();
    this.animator.stop();
    this.boutOverlay?.classList.add('hidden');
    const atkU = g.attackers.find((u) => u.id === g.activeAttackerId);
    const defU = g.defenders.find((u) => u.id === g.activeDefenderId);
    if (atkU) atkU.hp = Math.max(1, Math.round(snap.atkHp));
    if (defU) defU.hp = Math.max(1, Math.round(snap.defHp));
    applySiegePostBoutFatigue(g, g.activeAttackerId, g.activeDefenderId);
    g.recallsLeft = recallsLeft - 1;
    g.recallUsed = g.recallsLeft <= 0;
    g.activeAttackerId = null;
    g.activeDefenderId = null;
    g.swappedOutId = null;
    g.phase = 'select';
    g.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
    this.currentBeatSnapshot = null;
    sound.dodge();
    this.renderFormation();
    this.startPickCountdown();
    this.maybeTriggerBotSelection();
  }

  triggerDefenderSwap() {
    const g = this.game;
    const swapsLeft = g ? (typeof g.defSwapsLeft === 'number' ? g.defSwapsLeft : SIEGE_MAX_DEF_SWAPS) : 0;
    if (!g || g.phase !== 'bout' || g.myRole !== 'defender' || swapsLeft <= 0 || !this.currentBeatSnapshot) return;
    const otherAlive = g.defenders.some((u) => u && u.alive && u.hp > 0 && u.id !== g.activeDefenderId);
    if (!otherAlive) return;
    const snap = this.currentBeatSnapshot;
    if (snap.atkHp <= 0 || snap.defHp <= 0) return;

    if (g.isOnline) {
      this.onOnlineAction?.('defender_swap', { atkHp: snap.atkHp, defHp: snap.defHp });
      return;
    }

    this.boutRunId += 1;
    this.hideSkillBanner();
    this.animator.stop();
    this.boutOverlay?.classList.add('hidden');
    const atkU = g.attackers.find((u) => u.id === g.activeAttackerId);
    const defU = g.defenders.find((u) => u.id === g.activeDefenderId);
    if (atkU) atkU.hp = Math.max(1, Math.round(snap.atkHp));
    if (defU) defU.hp = Math.max(1, Math.round(snap.defHp));
    applySiegePostBoutFatigue(g, g.activeAttackerId, g.activeDefenderId);
    g.defSwapsLeft = swapsLeft - 1;
    g.swappedOutId = g.activeDefenderId;
    g.activeDefenderId = null;
    g.phase = 'select';
    g.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
    this.currentBeatSnapshot = null;
    sound.dodge();
    this.renderFormation();
    this.startPickCountdown();
  }

  finalizeBotBout(bout, atkU, defU) {
    const g = this.game;
    if (!g) return;
    atkU.hp = bout.attackerEndHp;
    defU.hp = bout.defenderEndHp;
    if (atkU.hp <= 0) {
      atkU.alive = false;
      defU.kills += 1;
      g.activeAttackerId = null;
      g.activeDefenderId = null;
    }
    if (defU.hp <= 0) {
      defU.alive = false;
      atkU.kills += 1;
      g.activeDefenderId = null;
    }
    applySiegePostBoutFatigue(g, atkU.id, defU.id);
    g.swappedOutId = null;
    this.currentBeatSnapshot = null;

    const defAlive = g.defenders.some((u) => u.alive);
    const atkAlive = g.attackers.some((u) => u.alive);
    if (!defAlive || !atkAlive) {
      g.pickDeadlineAt = 0;
      g.winner = defAlive ? 'defender' : 'attacker';
      g.phase = 'finished';
      this.renderFormation();
      this.showResult();
      return;
    }
    g.phase = 'select';
    g.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
    this.renderFormation();
    this.startPickCountdown();
    this.maybeTriggerBotSelection();
  }

  syncOnlineState(room) {
    const sg = room?.siege;
    if (!sg) return;
    // Re-enable controller when entering online Siege after lobby/exit called destroy()
    this.aborted = false;
    if (typeof room.serverNow === 'number') {
      this.serverNowOffset = room.serverNow - Date.now();
    }
    const serverNow = () => Date.now() + this.serverNowOffset;

    const me = room.players?.find((p) => p?.isYou);
    const myRole = me?.slotIdx === 0 ? 'defender' : 'attacker';
    const defPlayer = room.players?.[0];
    const atkPlayer = room.players?.[1];
    if (Array.isArray(sg.pool) && sg.pool.length) this.pool = sg.pool;

    const nextSeriesId = `online_siege_${room.code}_${sg.matchSeq || 1}`;
    const isNewMatch = nextSeriesId !== this.lastSeriesId;
    if (isNewMatch) {
      this.boutRunId += 1;
      this.clearTimers();
      this.currentBeatSnapshot = null;
      this.lastSpinKey = '';
      this.lastBoutKey = '';
      this.lastResultKey = '';
      this.lastDraftChoicesKey = '';
      this.pickAutoFiredKey = '';
      this.isPickingDraft = false;
      this.isPickingUnit = false;
      this.speed = 1;
      this.resetVisuals();
      this.syncSpeedBtn();
      this.lastSeriesId = nextSeriesId;
    }

    const prevPhase = isNewMatch ? null : this.game?.phase;
    const prevRound = isNewMatch ? 0 : (this.game?.round || 0);
    const prevTurnRole = isNewMatch ? '' : (this.game?.draftTurnRole || '');
    const prevPickedAtk = isNewMatch ? null : (typeof this.game?.pickedAtkIdx === 'number' ? this.game.pickedAtkIdx : null);
    const prevAtkId = isNewMatch ? null : (this.game?.activeAttackerId || null);
    const prevDefId = isNewMatch ? null : (this.game?.activeDefenderId || null);
    this.game = {
      isOnline: true,
      code: room.code,
      myRole,
      difficulty: room.botDifficulty || 'tactic',
      defenderName: defPlayer?.name || 'Защитник',
      attackerName: atkPlayer?.name || 'Атакующий',
      defenderAvatar: defPlayer?.avatar || '',
      attackerAvatar: atkPlayer?.avatar || '',
      phase: sg.phase,
      round: sg.round,
      spinEndsAt: sg.spinEndsAt || 0,
      pickDeadlineAt: sg.pickDeadlineAt || 0,
      triple: sg.triple || [],
      draftTurnRole: sg.draftTurnRole || 'defender',
      pickedAtkIdx: typeof sg.pickedAtkIdx === 'number' ? sg.pickedAtkIdx : null,
      defenders: sg.defenders || [],
      attackers: sg.attackers || [],
      activeAttackerId: sg.activeAttackerId || null,
      activeDefenderId: sg.activeDefenderId || null,
      swappedOutId: sg.swappedOutId || null,
      recallsLeft: typeof sg.recallsLeft === 'number' ? sg.recallsLeft : (sg.recallUsed ? 0 : SIEGE_MAX_RECALLS),
      recallUsed: Boolean(sg.recallUsed),
      defSwapsLeft: typeof sg.defSwapsLeft === 'number' ? sg.defSwapsLeft : SIEGE_MAX_DEF_SWAPS,
      surrenderedBy: sg.surrenderedBy || null,
      winner: sg.winner || null,
      seriesId: nextSeriesId
    };

    if (sg.phase === 'draft') {
      const turnNow = sg.draftTurnRole || 'defender';
      const pickedNow = typeof sg.pickedAtkIdx === 'number' ? sg.pickedAtkIdx : null;
      if (sg.round !== prevRound || turnNow !== prevTurnRole || pickedNow !== prevPickedAtk) {
        this.isPickingDraft = false;
      }
      this.renderDraftShell();
      const spinKey = `${nextSeriesId}_r${sg.round}_${sg.spinEndsAt}`;
      const choicesKey = `${spinKey}_${turnNow}_${pickedNow ?? 'n'}`;
      const revealChoices = () => {
        if (this.aborted || !this.game || this.game.seriesId !== nextSeriesId || this.game.phase !== 'draft') return;
        if (this.lastSpinKey !== spinKey) return;
        if (this.lastDraftChoicesKey === choicesKey) return;
        this.lastDraftChoicesKey = choicesKey;
        this.renderTripleChoices(this.game.myRole === (this.game.draftTurnRole || 'defender'));
      };

      if (spinKey !== this.lastSpinKey && sg.triple?.length === 3) {
        this.lastSpinKey = spinKey;
        this.lastDraftChoicesKey = '';
        this.isPickingDraft = false;
        this.clearTimers();
        const cards = document.getElementById('siege-triple-cards');
        if (cards) cards.innerHTML = '';
        const prompt = document.getElementById('siege-draft-prompt');
        if (prompt) prompt.textContent = 'Рулетка крутится...';

        const leftMs = Math.max(1000, Math.min(4800, (sg.spinEndsAt || 0) - serverNow()));
        const safePool = this.pool && this.pool.length >= 3 ? this.pool : sg.triple;
        Promise.all([
          this.spinners[0].spin(safePool, sg.triple[0], Math.max(700, leftMs - 1400)),
          this.spinners[1].spin(safePool, sg.triple[1], Math.max(850, leftMs - 700)),
          this.spinners[2].spin(safePool, sg.triple[2], leftMs)
        ]).then(revealChoices).catch(revealChoices);

        // Safety fallback in case mobile browser suspends rAF during spin
        this.spinFallbackTimer = setTimeout(() => {
          this.spinFallbackTimer = null;
          revealChoices();
        }, leftMs + 250);
      } else if (serverNow() >= (sg.spinEndsAt || 0) && this.lastDraftChoicesKey !== choicesKey) {
        revealChoices();
      }
      this.startPickCountdown();
    } else if (sg.phase === 'select') {
      if (prevPhase === 'bout' || prevPhase === 'draft' || prevAtkId !== this.game.activeAttackerId || prevDefId !== this.game.activeDefenderId) {
        this.isPickingUnit = false;
      }
      if (prevPhase === 'bout') {
        this.boutRunId += 1;
        this.currentBeatSnapshot = null;
        this.lastBoutKey = '';
        this.hideSkillBanner();
        this.animator.stop();
      }
      this.enterArenaPhase();
    } else if (sg.phase === 'bout' && sg.bout) {
      this.isPickingUnit = false;
      this.draftPhase?.classList.add('hidden');
      this.arenaPhase?.classList.remove('hidden');
      this.resultOverlay?.classList.add('hidden');
      this.renderFormation();
      const bKey = `${nextSeriesId}_${sg.bout.seed}_${sg.bout.attackerId}_${sg.bout.defenderId}`;
      if (bKey !== this.lastBoutKey) {
        this.lastBoutKey = bKey;
        const atkU = sg.attackers.find((u) => u.id === sg.bout.attackerId);
        const defU = sg.defenders.find((u) => u.id === sg.bout.defenderId);
        if (atkU && defU) this.playBout(sg.bout, atkU, defU);
      }
      this.startPickCountdown();
    } else if (sg.phase === 'finished') {
      this.boutRunId += 1;
      this.clearTimers();
      this.currentBeatSnapshot = null;
      this.hideSkillBanner();
      this.animator.stop();
      this.boutOverlay?.classList.add('hidden');
      this.draftPhase?.classList.add('hidden');
      this.arenaPhase?.classList.remove('hidden');
      this.renderFormation();
      if (this.lastResultKey !== nextSeriesId) {
        this.lastResultKey = nextSeriesId;
        this.showResult();
      } else {
        this.resultOverlay?.classList.remove('hidden');
      }
      const rematchBtn = document.getElementById('btn-siege-rematch');
      if (rematchBtn) {
        const votes = Array.isArray(room.rematchVotes) ? room.rematchVotes : [];
        const myVote = typeof me?.slotIdx === 'number' ? Boolean(votes[me.slotIdx]) : false;
        const count = votes.filter(Boolean).length;
        rematchBtn.disabled = myVote;
        rematchBtn.innerHTML = myVote
          ? `${iconSvg('refresh')}<span>ОЖИДАНИЕ (${count}/2)...</span>`
          : `${iconSvg('refresh')}<span>${count > 0 ? `РЕВАНШ (${count}/2)` : 'РЕВАНШ'}</span>`;
      }
    }
  }

  showResult() {
    const g = this.game;
    if (!g) return;
    this.resetSurrenderButtons();
    this.syncSurrenderVisibility();
    const timerEl = document.getElementById('siege-pick-timer');
    if (timerEl) timerEl.classList.add('hidden');
    this.resultOverlay?.classList.remove('hidden');
    const iWon = g.winner === g.myRole;
    document.getElementById('siege-res-kicker').textContent = iWon ? 'ПОБЕДА' : 'ПОРАЖЕНИЕ';
    document.getElementById('siege-res-title').textContent =
      g.winner === 'defender' ? 'ЗАЩИТА ВЫСТОЯЛА!' : 'АТАКА ПРОРВАЛАСЬ!';
    const defAlive = g.defenders.filter((u) => u.alive).length;
    const atkAlive = g.attackers.filter((u) => u.alive).length;
    const extra = g.surrenderedBy
      ? (g.surrenderedBy === g.myRole ? ' (вы сдались)' : ' (соперник сдался)')
      : '';
    document.getElementById('siege-res-sub').textContent =
      `Выжило защитников: ${defAlive} / 5 • Выжило атакующих: ${atkAlive} / 10${extra}`;

    if (iWon) sound.victory();
    else sound.defeat();

    this.onComplete?.({
      key: g.seriesId,
      mode: 'siege',
      opponent: g.myRole === 'defender' ? g.attackerName : g.defenderName,
      won: iWon,
      score: `${defAlive}:${atkAlive}`,
      rating: calcSiegePower((g.myRole === 'defender' ? g.defenders : g.attackers)[0]?.char)
    });
  }
}
