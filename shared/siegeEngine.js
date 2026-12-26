// Siege 5v10 mode engine (pure deterministic ES module for browser, P2P host, and server.js).

import { createRng, pickBotSlot } from './battleEngine.js';
import { getCustomSkills } from './customSkills.js';

export const SIEGE_ROUNDS = 5;
export const SIEGE_DEFENDER_HP_MULT = 1.5;
export const SIEGE_SPIN_MAX_MS = 5200; // Strictly under 6 seconds for all 3 characters!

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function roundInt(v) {
  return Math.max(0, Math.round(v));
}

// Same static stats in attack or defense; ONLY defender HP is 1.5x higher.
export function calcSiegeMaxHp(char, role = 'attacker') {
  const st = char?.stats || {};
  const sta = Number(st.sta ?? 50);
  const wil = Number(st.wil ?? 50);
  const base = Math.round(640 + sta * 6.4 + wil * 1.4);
  return role === 'defender' ? Math.round(base * SIEGE_DEFENDER_HP_MULT) : base;
}

export function calcSiegePower(char) {
  const st = char?.stats || {};
  return Math.round((
    (st.str ?? 40) * 1.15 +
    (st.spd ?? 40) * 1.05 +
    (st.agi ?? 40) * 0.95 +
    (st.abl ?? 40) * 1.18 +
    (st.iq ?? 40) * 0.85 +
    (st.sta ?? 40) * 1.02 +
    (st.lck ?? 40) * 0.65 +
    (st.wil ?? 40) * 0.92
  ) / 7.77);
}

// Roll 3 characters from 3 STRICTLY DIFFERENT anime universes (never repeating used character IDs when possible).
export function rollSiegeTriple(pool, usedIds = new Set(), rng = Math.random) {
  const src = Array.isArray(pool) ? pool : [];
  let avail = src.filter((c) => c && !usedIds.has(c.id));
  if (avail.length < 3) {
    avail = [...src];
  }
  const byAnime = new Map();
  for (const ch of avail) {
    if (!byAnime.has(ch.animeId)) byAnime.set(ch.animeId, []);
    byAnime.get(ch.animeId).push(ch);
  }
  const animeKeys = [...byAnime.keys()];
  const chosen = [];
  const usedAnime = new Set();

  for (let slot = 0; slot < 3; slot++) {
    const candidatesAnime = animeKeys.filter((k) => !usedAnime.has(k));
    if (candidatesAnime.length > 0) {
      const aKey = candidatesAnime[Math.floor(rng() * candidatesAnime.length)];
      const list = byAnime.get(aKey);
      const picked = list[Math.floor(rng() * list.length)];
      chosen.push(picked);
      usedAnime.add(aKey);
    } else {
      const rest = avail.filter((c) => !chosen.some((x) => x.id === c.id));
      if (!rest.length) break;
      chosen.push(rest[Math.floor(rng() * rest.length)]);
    }
  }
  return chosen;
}

export function makeSiegeUnit(char, role = 'attacker') {
  const maxHp = calcSiegeMaxHp(char, role);
  return {
    id: char.id,
    char,
    role,
    maxHp,
    hp: maxHp,
    alive: true,
    kills: 0,
    skills: getCustomSkills(char)
  };
}

// Bot AI for Siege defender draft pick (picks strongest overall hero for defense based on difficulty)
export function pickSiegeBotTripleIndex(triple, difficulty = 'tactic') {
  if (!Array.isArray(triple) || !triple.length) return 0;
  if (difficulty === 'novice') {
    return Math.floor(Math.random() * triple.length);
  }
  const scored = triple.map((ch, idx) => ({
    idx,
    score: calcSiegePower(ch) + (ch?.stats?.sta ?? 40) * 0.25 + (ch?.stats?.wil ?? 40) * 0.15
  })).sort((a, b) => b.score - a.score);
  if (difficulty === 'tactic' && scored.length >= 2 && Math.random() < 0.30) return scored[1].idx;
  return scored[0].idx;
}

// Bot AI for picking next fighter to send into a 1v1 Siege bout
export function pickSiegeBotUnitId(units, enemyChar = null, difficulty = 'tactic') {
  const alive = (units || []).filter((u) => u && u.alive && u.hp > 0);
  if (!alive.length) return null;
  if (alive.length === 1) return alive[0].id;
  if (difficulty === 'novice') {
    return alive[Math.floor(Math.random() * alive.length)].id;
  }
  const enemyPow = enemyChar ? calcSiegePower(enemyChar) : 50;
  const scored = alive.map((u) => {
    const pow = calcSiegePower(u.char);
    const hpRatio = u.hp / Math.max(1, u.maxHp);
    let score = pow * 0.85 + hpRatio * 24;
    if (enemyChar) {
      // Counter-match preference: slightly favor heroes who exceed enemy power without massively wasting an S-tier on a weakling
      if (difficulty === 'otaku') {
        const edge = pow - enemyPow;
        if (edge >= 6 && edge <= 28) score += 16;
        else if (edge < -15) score -= 18;
      } else if (difficulty === 'master') {
        if (pow >= enemyPow) score += 10;
      }
    }
    return { id: u.id, score };
  }).sort((a, b) => b.score - a.score);

  if (difficulty === 'tactic' && scored.length >= 2 && Math.random() < 0.28) return scored[1].id;
  return scored[0].id;
}

function chooseSkill(unit, st, beatIdx, rng) {
  const skills = unit.skills || getCustomSkills(unit.char);
  const ready = skills
    .map((sk, idx) => ({ sk, idx }))
    .filter(({ idx }) => (st.cooldowns[idx] || 0) <= 0);
  if (!ready.length) return { sk: skills[0], idx: 0 };

  // Prefer signature finisher on big momentum / low HP / later beats
  const fin = ready.find((x) => x.idx === 2);
  if (fin && (beatIdx >= 2 || unit.hp <= unit.maxHp * 0.48 || rng() < 0.36)) {
    return fin;
  }
  const heal = ready.find((x) => x.sk.kind === 'heal');
  if (heal && unit.hp < unit.maxHp * 0.62 && rng() < 0.62) {
    return heal;
  }
  const nonFin = ready.filter((x) => x.idx !== 2);
  const pool = nonFin.length ? nonFin : ready;
  return pool[Math.floor(rng() * pool.length)];
}

// Simulate a full 10-20 second choreographed 1v1 Siege bout with custom skills.
// Every beat records exact atkHpAfter and defHpAfter so the attacker can trigger Recall mid-fight!
export function simulateSiegeBout(attackerUnit, defenderUnit, options = {}) {
  const seed = options.seed ?? (Math.floor(Math.random() * 2147483640) + 1);
  const rng = createRng(seed);
  const dmgMultAtk = clamp(Number(options.atkDmgMult) || 1, 0.8, 1.3);
  const dmgMultDef = clamp(Number(options.defDmgMult) || 1, 0.8, 1.3);

  const atkChar = attackerUnit.char;
  const defChar = defenderUnit.char;
  const aS = atkChar.stats || {};
  const dS = defChar.stats || {};

  const aState = {
    hp: Math.max(1, roundInt(attackerUnit.hp)),
    maxHp: attackerUnit.maxHp,
    shield: 0,
    buff: 0,
    weaken: 0,
    dot: 0,
    dotLeft: 0,
    cooldowns: [0, 0, 1]
  };
  const dState = {
    hp: Math.max(1, roundInt(defenderUnit.hp)),
    maxHp: defenderUnit.maxHp,
    shield: 0,
    buff: 0,
    weaken: 0,
    dot: 0,
    dotLeft: 0,
    cooldowns: [0, 0, 1]
  };

  const atkSkills = attackerUnit.skills || getCustomSkills(atkChar);
  const defSkills = defenderUnit.skills || getCustomSkills(defChar);

  const beats = [];
  let elapsedMs = 0;
  // Total bout duration target: strictly between 10,000ms and 20,000ms at 1x speed.
  const MAX_BEATS = 9;
  const MIN_BEATS = 6;
  const BEAT_BASE_MS = 1850;

  for (let b = 0; b < MAX_BEATS; b++) {
    // Decrement cooldowns
    aState.cooldowns = aState.cooldowns.map((c) => Math.max(0, c - 1));
    dState.cooldowns = dState.cooldowns.map((c) => Math.max(0, c - 1));

    const aSpd = (aS.spd ?? 40) + (rng() * 14 - 7);
    const dSpd = (dS.spd ?? 40) + (rng() * 14 - 7);
    const firstSide = aSpd >= dSpd ? 'attacker' : 'defender';
    const order = firstSide === 'attacker' ? ['attacker', 'defender'] : ['defender', 'attacker'];

    const actions = [];
    for (const actorSide of order) {
      if (aState.hp <= 0 || dState.hp <= 0) break;
      const isAtk = actorSide === 'attacker';
      const selfUnit = isAtk ? attackerUnit : defenderUnit;
      const selfChar = isAtk ? atkChar : defChar;
      const foeChar = isAtk ? defChar : atkChar;
      const selfSt = isAtk ? aState : dState;
      const foeSt = isAtk ? dState : aState;
      const selfStats = isAtk ? aS : dS;
      const foeStats = isAtk ? dS : aS;
      const dmgSideMult = isAtk ? dmgMultAtk : dmgMultDef;

      const { sk, idx } = chooseSkill(selfUnit, selfSt, b, rng);
      selfSt.cooldowns[idx] = sk.cd || 2;

      const atkStat = (selfStats.str ?? 40) * 0.45 + (selfStats.abl ?? 40) * 0.55;
      const defStat = (foeStats.sta ?? 40) * 0.32 + (foeStats.agi ?? 40) * 0.28 + (foeStats.wil ?? 40) * 0.16;
      const rawGap = (atkStat - defStat) * 1.15;

      let dmg = clamp(
        (78 + atkStat * 1.45 + rawGap * 0.9) * (sk.power || 1) * (1 + selfSt.buff) * (1 - selfSt.weaken * 0.35) * dmgSideMult,
        36,
        360
      );

      // Slightly temper early beats on huge stomps so bouts deliver dramatic 10-20s skill exchanges instead of instant 2s KO
      if (b < 3) dmg *= 0.78;
      if (b >= MAX_BEATS - 2) dmg *= 1.24;

      const critChance = clamp(0.08 + ((selfStats.iq ?? 40) * 0.0016) + ((selfStats.lck ?? 40) * 0.0024), 0.06, 0.52);
      const dodgeChance = clamp(0.05 + ((foeStats.agi ?? 40) - (selfStats.spd ?? 40)) * 0.003 + ((foeStats.lck ?? 40) * 0.0012), 0.03, 0.34);

      let crit = false;
      let dodged = false;
      let heal = 0;
      let shieldGain = 0;
      let trueHit = false;
      let counterDmg = 0;
      let note = '';

      if (sk.kind === 'buff') {
        selfSt.buff = Math.min(0.45, selfSt.buff + 0.14);
        heal = roundInt(selfSt.maxHp * 0.06);
        selfSt.hp = Math.min(selfSt.maxHp, selfSt.hp + heal);
        dmg *= 0.55;
        note = `${selfChar.nameRu} активирует «${sk.name}» (+14% урона, +${heal} HP)!`;
      } else if (sk.kind === 'shield') {
        shieldGain = roundInt(110 + (selfStats.abl ?? 40) * 1.6);
        selfSt.shield = Math.min(460, selfSt.shield + shieldGain);
        dmg *= 0.45;
        note = `${selfChar.nameRu} ставит «${sk.name}» (щит +${shieldGain})!`;
      } else if (sk.kind === 'heal') {
        heal = roundInt(selfSt.maxHp * 0.12 + (selfStats.abl ?? 40) * 0.9);
        selfSt.hp = Math.min(selfSt.maxHp, selfSt.hp + heal);
        dmg *= 0.40;
        note = `${selfChar.nameRu} использует «${sk.name}» (+${heal} HP)!`;
      } else if (sk.kind === 'dodge') {
        selfSt.buff = Math.min(0.45, selfSt.buff + 0.08);
        dmg *= 0.85;
        note = `${selfChar.nameRu} маневрирует через «${sk.name}»!`;
      } else if (sk.kind === 'control') {
        foeSt.weaken = Math.max(foeSt.weaken, 0.25);
        foeSt.dot = Math.max(foeSt.dot, roundInt(22 + (selfStats.abl ?? 40) * 0.45));
        foeSt.dotLeft = Math.max(foeSt.dotLeft, 2);
        dmg *= 0.88;
        note = `${selfChar.nameRu} накрывает «${sk.name}» и ослабляет врага!`;
      } else if (sk.kind === 'counter') {
        counterDmg = roundInt(dmg * 0.35);
        selfSt.shield = Math.min(460, selfSt.shield + 65);
        dmg *= 0.92;
        note = `${selfChar.nameRu} готовит «${sk.name}» (+контратака)!`;
      } else if (sk.kind === 'trueDmg') {
        trueHit = true;
        note = `${selfChar.nameRu} обрушивает «${sk.name}» сквозь защиту!`;
      } else if (sk.kind === 'beam') {
        note = `${selfChar.nameRu} выпускает «${sk.name}»!`;
      } else if (sk.kind === 'multi') {
        note = `${selfChar.nameRu} накрывает серией «${sk.name}»!`;
      } else {
        note = `${selfChar.nameRu} бьет техникой «${sk.name}»!`;
      }

      if (!trueHit && sk.kind !== 'buff' && sk.kind !== 'shield' && sk.kind !== 'heal' && rng() < dodgeChance) {
        dodged = true;
        dmg *= 0.32;
      } else if (rng() < critChance) {
        crit = true;
        dmg *= 1.28;
      }

      // Avoid anti-climactic pre-10s KO unless last allowed beat
      const rawDmg = roundInt(dmg);
      let absorbed = 0;
      let finalDmg = rawDmg;
      if (!trueHit && foeSt.shield > 0) {
        absorbed = Math.min(foeSt.shield, finalDmg);
        foeSt.shield -= absorbed;
        finalDmg -= absorbed;
      }

      if (b < MIN_BEATS - 2 && foeSt.hp - finalDmg <= 0) {
        finalDmg = Math.max(0, foeSt.hp - Math.max(12, Math.round(foeSt.maxHp * 0.05)));
      }
      foeSt.hp = Math.max(0, foeSt.hp - finalDmg);
      if (counterDmg > 0 && foeSt.hp > 0 && !dodged) {
        const extra = Math.min(foeSt.hp - (b < MIN_BEATS - 2 ? 8 : 0), Math.max(0, Math.round(counterDmg * 0.5)));
        if (extra > 0) foeSt.hp -= extra;
      }

      // Apply DoT tick
      let dotDmg = 0;
      if (foeSt.dotLeft > 0 && foeSt.hp > 0) {
        dotDmg = Math.min(foeSt.hp - (b < MIN_BEATS - 2 ? 1 : 0), foeSt.dot);
        foeSt.hp -= dotDmg;
        foeSt.dotLeft -= 1;
        if (foeSt.dotLeft === 0) foeSt.dot = 0;
      }

      // Decay weaken slowly
      selfSt.weaken = Math.max(0, selfSt.weaken - 0.12);

      actions.push({
        side: actorSide,
        skillIdx: idx,
        skillName: sk.name,
        skillKind: sk.kind,
        skillTag: sk.tag,
        dmg: finalDmg + dotDmg,
        absorbed,
        heal,
        shieldGain,
        crit,
        dodged,
        trueHit,
        note,
        atkHpAfter: aState.hp,
        defHpAfter: dState.hp,
        atkShieldAfter: aState.shield,
        defShieldAfter: dState.shield
      });
    }

    const beatDuration = BEAT_BASE_MS + Math.floor(rng() * 240);
    elapsedMs += beatDuration;
    beats.push({
      beat: b + 1,
      durationMs: beatDuration,
      elapsedMs,
      actions,
      atkHpAfter: aState.hp,
      defHpAfter: dState.hp,
      atkShieldAfter: aState.shield,
      defShieldAfter: dState.shield
    });

    if (aState.hp <= 0 || dState.hp <= 0) break;
  }

  // If both fighters are still standing after MAX_BEATS, resolve cleanly with a dramatic final strike!
  if (aState.hp > 0 && dState.hp > 0) {
    const aRoll = calcSiegePower(atkChar) * 0.8 + (aState.hp / aState.maxHp) * 40 + rng() * 14;
    const dRoll = calcSiegePower(defChar) * 0.8 + (dState.hp / dState.maxHp) * 40 + rng() * 14;
    const atkWins = aRoll >= dRoll;
    const finSk = atkWins ? atkSkills[2] : defSkills[2];
    const dmg = atkWins ? dState.hp : aState.hp;
    if (atkWins) dState.hp = 0;
    else aState.hp = 0;
    const dur = 1600;
    elapsedMs += dur;
    beats.push({
      beat: beats.length + 1,
      durationMs: dur,
      elapsedMs,
      isFinisher: true,
      actions: [{
        side: atkWins ? 'attacker' : 'defender',
        skillIdx: 2,
        skillName: finSk.name,
        skillKind: 'trueDmg',
        skillTag: 'ФИНАЛ',
        dmg,
        absorbed: 0,
        heal: 0,
        shieldGain: 0,
        crit: true,
        dodged: false,
        trueHit: true,
        note: `ФИНАЛЬНЫЙ УДАР! ${(atkWins ? atkChar : defChar).nameRu} добивает техникой «${finSk.name}»!`,
        atkHpAfter: aState.hp,
        defHpAfter: dState.hp,
        atkShieldAfter: aState.shield,
        defShieldAfter: dState.shield
      }],
      atkHpAfter: aState.hp,
      defHpAfter: dState.hp,
      atkShieldAfter: aState.shield,
      defShieldAfter: dState.shield
    });
  }

  // Clamp total nominal duration into 10s..20s range by proportional scaling if ever outside bounds
  if (elapsedMs < 10200 || elapsedMs > 19600) {
    const target = clamp(elapsedMs, 10800, 18800);
    const ratio = target / Math.max(1, elapsedMs);
    let acc = 0;
    for (const bt of beats) {
      bt.durationMs = Math.max(900, Math.round(bt.durationMs * ratio));
      acc += bt.durationMs;
      bt.elapsedMs = acc;
    }
    elapsedMs = acc;
  }

  const winner = aState.hp > 0 && dState.hp <= 0 ? 'attacker' : 'defender';
  return {
    seed,
    attackerId: attackerUnit.id,
    defenderId: defenderUnit.id,
    attackerName: atkChar.nameRu,
    defenderName: defChar.nameRu,
    attackerMaxHp: attackerUnit.maxHp,
    defenderMaxHp: defenderUnit.maxHp,
    attackerStartHp: roundInt(attackerUnit.hp),
    defenderStartHp: roundInt(defenderUnit.hp),
    attackerEndHp: aState.hp,
    defenderEndHp: dState.hp,
    attackerSkills: atkSkills,
    defenderSkills: defSkills,
    winner,
    durationMs: elapsedMs,
    beats
  };
}
