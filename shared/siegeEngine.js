// Siege 5v10 mode engine (pure deterministic ES module for browser, P2P host, and server.js).

import { createRng, pickBotSlot } from './battleEngine.js';
import { getCustomSkills } from './customSkills.js?v=1.5.0.8';

export const SIEGE_ROUNDS = 5;
export const SIEGE_DEFENDER_HP_MULT = 1.2;
export const SIEGE_SPIN_MAX_MS = 5200; // Strictly under 6 seconds for all 3 characters!
export const SIEGE_PICK_SECONDS = 20;
export const SIEGE_MAX_RECALLS = 2;
export const SIEGE_MAX_DEF_SWAPS = 1;

// Fatigue drop per consecutive bout fought: 0%, 10%, 30%, 50%, 70%, 90%, 100% (almost zero stats floor).
export const SIEGE_FATIGUE_DROPS = [0, 0.10, 0.30, 0.50, 0.70, 0.90, 1.00];
export const SIEGE_BENCH_RECOVERY_PCT = 10;

export function getSiegeStaminaPct(unitOrFatigue = 0) {
  if (unitOrFatigue && typeof unitOrFatigue === 'object') {
    if (typeof unitOrFatigue.staminaPct === 'number' && Number.isFinite(unitOrFatigue.staminaPct)) {
      return Math.max(0, Math.min(100, Math.round(unitOrFatigue.staminaPct)));
    }
    const lvl = Math.max(0, Math.min(SIEGE_FATIGUE_DROPS.length - 1, Math.round(Number(unitOrFatigue.fatigueLevel) || 0)));
    return Math.max(0, Math.round((1 - SIEGE_FATIGUE_DROPS[lvl]) * 100));
  }
  const lvl = Math.max(0, Math.min(SIEGE_FATIGUE_DROPS.length - 1, Math.round(Number(unitOrFatigue) || 0)));
  return Math.max(0, Math.round((1 - SIEGE_FATIGUE_DROPS[lvl]) * 100));
}

export function getSiegeFatigueLevel(unit) {
  const stam = getSiegeStaminaPct(unit);
  if (stam >= 95) return 0;
  if (stam >= 80) return 1;
  if (stam >= 60) return 2;
  if (stam >= 40) return 3;
  if (stam >= 20) return 4;
  if (stam > 0) return 5;
  return 6;
}

export function getSiegeFatigueStatMult(unitOrFatigue = 0) {
  const stam = getSiegeStaminaPct(unitOrFatigue);
  // Floor at 0.05 so at 0% stamina (100% fatigue) stats are virtually zero without 0-damage loops.
  return stam <= 0 ? 0.05 : Number((stam / 100).toFixed(2));
}

// Fighting step follows 100 -> 90 (-10%), 70 (-30%), 50 (-50%), 30 (-70%), 10 (-90%), 0 (-100%).
// Living bench units recover exactly +10% stamina per bout rested.
export function applySiegePostBoutFatigue(sg, foughtAtkId, foughtDefId) {
  if (!sg) return;
  const updateList = (list, foughtId) => {
    for (const u of list || []) {
      if (!u) continue;
      const cur = getSiegeStaminaPct(u);
      if (u.id === foughtId) {
        u.staminaPct = cur >= 95 ? 90 : Math.max(0, cur - 20);
      } else if (u.alive && u.hp > 0) {
        u.staminaPct = Math.min(100, cur + SIEGE_BENCH_RECOVERY_PCT);
      }
      u.fatigueLevel = getSiegeFatigueLevel(u);
    }
  };
  updateList(sg.attackers, foughtAtkId);
  updateList(sg.defenders, foughtDefId);
}

function scaleStatsByFatigue(stats, mult) {
  const s = stats || {};
  const out = {};
  for (const k of ['str', 'spd', 'agi', 'abl', 'iq', 'sta', 'lck', 'wil']) {
    out[k] = Number(s[k] ?? 40) * mult;
  }
  return out;
}

// Rounds 1, 3, 5: Defender picks 1 of 3 for defense (other 2 go to attack).
// Rounds 2, 4: Attacker picks 1 of 3 for attack first, then Defender picks 1 of 2, last goes to attack.
export function getSiegeRoundFirstPicker(round) {
  return round % 2 === 0 ? 'attacker' : 'defender';
}

// Symmetrical team-wide aura buffs from living team members' average stats (for both attack and defense).
export function calcSiegeTeamBuffs(units) {
  const pool = (units || []).filter((u) => u && u.alive && u.hp > 0 && u.char?.stats);
  const src = pool.length ? pool : (units || []).filter((u) => u && u.char?.stats);
  if (!src.length) {
    return {
      avgIq: 50, avgLck: 50, avgSpd: 50, avgAgi: 50, avgWil: 50,
      dmgPct: 0, critChanceBonus: 0, critMultBonus: 0, spdBonus: 0, dodgeBonus: 0, dmgReducePct: 0
    };
  }
  const avg = (key) => src.reduce((acc, u) => acc + Number(u.char.stats[key] ?? 50), 0) / src.length;
  const avgIq = avg('iq');
  const avgLck = avg('lck');
  const avgSpd = avg('spd');
  const avgAgi = avg('agi');
  const avgWil = avg('wil');

  // Modest, symmetrical bonuses scaled cleanly above stat 50 (clamped so no single stat breaks fights).
  const dmgPct = clamp((avgIq - 50) * 0.0018, 0, 0.08);           // IQ: up to +8% team damage
  const critChanceBonus = clamp((avgLck - 50) * 0.0028, 0, 0.12); // Luck: up to +12% team crit chance
  const critMultBonus = clamp((avgLck - 50) * 0.0022, 0, 0.10);   // Luck: up to +10% team crit multiplier
  const spdBonus = clamp((avgSpd - 50) * 0.16, 0, 7);             // Speed: up to +7 initiative
  const dodgeBonus = clamp((avgAgi - 50) * 0.0014, 0, 0.06);      // Agility: up to +6% team dodge
  const dmgReducePct = clamp((avgWil - 50) * 0.0018, 0, 0.08);    // Willpower: up to -8% incoming damage

  return {
    avgIq: Math.round(avgIq),
    avgLck: Math.round(avgLck),
    avgSpd: Math.round(avgSpd),
    avgAgi: Math.round(avgAgi),
    avgWil: Math.round(avgWil),
    dmgPct,
    critChanceBonus,
    critMultBonus,
    spdBonus,
    dodgeBonus,
    dmgReducePct
  };
}

export function formatSiegeTeamBuffs(buffs) {
  if (!buffs) return '';
  const parts = [];
  if (buffs.dmgPct >= 0.01) parts.push(`IQ +${Math.round(buffs.dmgPct * 100)}% урон`);
  if (buffs.critChanceBonus >= 0.01) parts.push(`Удача +${Math.round(buffs.critChanceBonus * 100)}% крит`);
  if (buffs.spdBonus >= 1) parts.push(`Скорость +${Math.round(buffs.spdBonus)} иниц.`);
  if (buffs.dodgeBonus >= 0.01) parts.push(`Ловкость +${Math.round(buffs.dodgeBonus * 100)}% увор.`);
  if (buffs.dmgReducePct >= 0.01) parts.push(`Воля -${Math.round(buffs.dmgReducePct * 100)}% входящ.`);
  return parts.length ? parts.join(' • ') : 'Аура команды: базовые статы';
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function roundInt(v) {
  return Math.max(0, Math.round(v));
}

// Same static stats in attack or defense; ONLY defender HP is 1.2x higher.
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

// Roll 3 fully random distinct characters from the pool (no anime-universe restriction).
export function rollSiegeTriple(pool, usedIds = new Set(), rng = Math.random) {
  const src = (Array.isArray(pool) ? pool : []).filter(Boolean);
  let avail = src.filter((c) => !usedIds.has(c.id));
  if (avail.length < 3) {
    avail = [...src];
  }
  const chosen = [];
  const remaining = [...avail];
  for (let slot = 0; slot < 3; slot++) {
    if (!remaining.length) {
      const fallback = src.filter((c) => !chosen.some((x) => x.id === c.id));
      if (!fallback.length) break;
      remaining.push(...fallback);
    }
    const idx = Math.floor(rng() * remaining.length);
    chosen.push(remaining.splice(idx, 1)[0]);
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
    staminaPct: 100,
    fatigueLevel: 0,
    skills: getCustomSkills(char)
  };
}

// Bot AI for Siege attacker draft pick (steals the strongest hero on rounds 2 and 4)
export function pickSiegeBotAttackerTripleIndex(triple, difficulty = 'tactic') {
  if (!Array.isArray(triple) || !triple.length) return 0;
  if (difficulty === 'novice') {
    return Math.floor(Math.random() * triple.length);
  }
  const scored = triple.map((ch, idx) => ({
    idx,
    score: calcSiegePower(ch) + (ch?.stats?.str ?? 40) * 0.20 + (ch?.stats?.abl ?? 40) * 0.20 + (ch?.stats?.lck ?? 40) * 0.12
  })).sort((a, b) => b.score - a.score);
  if (difficulty === 'tactic' && scored.length >= 2 && Math.random() < 0.28) return scored[1].idx;
  return scored[0].idx;
}

// Bot AI for Siege defender draft pick (picks strongest available hero for defense, respecting excludedIdx)
export function pickSiegeBotTripleIndex(triple, difficulty = 'tactic', excludedIdx = null) {
  if (!Array.isArray(triple) || !triple.length) return 0;
  const candidates = triple
    .map((ch, idx) => ({ ch, idx }))
    .filter(({ idx }) => idx !== excludedIdx);
  if (!candidates.length) return 0;
  if (difficulty === 'novice') {
    return candidates[Math.floor(Math.random() * candidates.length)].idx;
  }
  const scored = candidates.map(({ ch, idx }) => ({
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
    const pow = calcSiegePower(u.char) * getSiegeFatigueStatMult(u);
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

  // Prefer Kenpachi's eyepatch removal early when not unleashed yet
  const eyepatch = ready.find((x) => x.sk.dmgDouble);
  if (eyepatch && !st.eyepatchRemoved && (beatIdx <= 1 || rng() < 0.78)) {
    return eyepatch;
  }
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
  const atkTeamBuffs = options.atkTeamBuffs || null;
  const defTeamBuffs = options.defTeamBuffs || null;

  const atkChar = attackerUnit.char;
  const defChar = defenderUnit.char;
  const atkFatigueMult = getSiegeFatigueStatMult(attackerUnit);
  const defFatigueMult = getSiegeFatigueStatMult(defenderUnit);
  const aS = scaleStatsByFatigue(atkChar.stats, atkFatigueMult);
  const dS = scaleStatsByFatigue(defChar.stats, defFatigueMult);

  const aState = {
    hp: Math.max(1, roundInt(attackerUnit.hp)),
    maxHp: attackerUnit.maxHp,
    shield: 0,
    buff: 0,
    weaken: 0,
    dot: 0,
    dotLeft: 0,
    eyepatchRemoved: false,
    fightingSpiritHits: 0,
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
    eyepatchRemoved: false,
    fightingSpiritHits: 0,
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

    const aSpd = (aS.spd ?? 40) + (atkTeamBuffs?.spdBonus || 0) + (rng() * 14 - 7);
    const dSpd = (dS.spd ?? 40) + (defTeamBuffs?.spdBonus || 0) + (rng() * 14 - 7);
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
      const selfBuff = isAtk ? atkTeamBuffs : defTeamBuffs;
      const foeBuff = isAtk ? defTeamBuffs : atkTeamBuffs;
      const selfFatigue = isAtk ? atkFatigueMult : defFatigueMult;
      const dmgSideMult = (isAtk ? dmgMultAtk : dmgMultDef) * (1 + (selfBuff?.dmgPct || 0)) * (1 - (foeBuff?.dmgReducePct || 0));

      const { sk, idx } = chooseSkill(selfUnit, selfSt, b, rng);
      selfSt.cooldowns[idx] = sk.cd || 2;

      const atkStat = (selfStats.str ?? 40) * 0.45 + (selfStats.abl ?? 40) * 0.55;
      const defStat = (foeStats.sta ?? 40) * 0.32 + (foeStats.agi ?? 40) * 0.28 + (foeStats.wil ?? 40) * 0.16;
      const rawGap = (atkStat - defStat) * 1.15;

      // Kenpachi eyepatch removal doubles outgoing damage (x2.0) with no heal.
      const eyepatchMult = selfSt.eyepatchRemoved ? 2.0 : 1.0;
      // Metal Bat gains x1.05 damage after every hit taken (fighting spirit).
      const spiritMult = selfChar.id === 'metal_bat'
        ? Math.min(2.5, Math.pow(1.05, selfSt.fightingSpiritHits || 0))
        : 1.0;
      const minDmg = selfFatigue <= 0.10 ? 5 : (selfFatigue < 0.5 ? 14 : 36);
      const maxDmg = selfSt.eyepatchRemoved || selfChar.id === 'saitama' || selfChar.id === 'metal_bat' ? 620 : 420;

      let dmg = clamp(
        (78 * Math.max(0.2, selfFatigue) + atkStat * 1.45 + rawGap * 0.9)
          * (sk.power || 1)
          * (1 + selfSt.buff)
          * eyepatchMult
          * spiritMult
          * (1 - selfSt.weaken * 0.35)
          * dmgSideMult,
        minDmg,
        maxDmg
      );

      // Slightly temper early beats on huge stomps so bouts deliver dramatic 10-20s skill exchanges instead of instant 2s KO
      if (b < 3) dmg *= 0.78;
      if (b >= MAX_BEATS - 2) dmg *= 1.24;

      const critChance = clamp(
        0.08 + ((selfStats.iq ?? 40) * 0.0016) + ((selfStats.lck ?? 40) * 0.0024) + (selfBuff?.critChanceBonus || 0),
        0.06,
        0.60
      );
      const dodgeChance = clamp(
        0.05 + ((foeStats.agi ?? 40) - (selfStats.spd ?? 40)) * 0.003 + ((foeStats.lck ?? 40) * 0.0012) + (foeBuff?.dodgeBonus || 0),
        0.03,
        0.40
      );
      const critMult = 1.28 + (selfBuff?.critMultBonus || 0);

      let crit = false;
      let dodged = false;
      let heal = 0;
      let shieldGain = 0;
      let trueHit = false;
      let counterDmg = 0;
      let note = '';

      if (sk.dmgDouble) {
        selfSt.eyepatchRemoved = true;
        dmg *= 0.65;
        note = `${selfChar.nameRu} снимает повязку! Урон x2 (без лечения)!`;
      } else if (sk.kind === 'buff') {
        selfSt.buff = Math.min(0.45, selfSt.buff + 0.14);
        if (!sk.noHeal) {
          heal = roundInt(selfSt.maxHp * 0.06);
          selfSt.hp = Math.min(selfSt.maxHp, selfSt.hp + heal);
          dmg *= 0.55;
          note = `${selfChar.nameRu} активирует «${sk.name}» (+14% урона, +${heal} HP)!`;
        } else {
          dmg *= 0.78;
          const spTxt = selfChar.id === 'metal_bat' && selfSt.fightingSpiritHits > 0
            ? `, боевой дух x${Math.min(2.5, Math.pow(1.05, selfSt.fightingSpiritHits)).toFixed(2)}`
            : '';
          note = `${selfChar.nameRu} активирует «${sk.name}» (+14% урона${spTxt})!`;
        }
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
        dmg *= critMult;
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

      // Metal Bat fighting spirit: each hit taken boosts future damage by x1.05
      if (foeChar.id === 'metal_bat' && (finalDmg + dotDmg) > 0) {
        foeSt.fightingSpiritHits = (foeSt.fightingSpiritHits || 0) + 1;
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
