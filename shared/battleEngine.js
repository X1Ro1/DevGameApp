import { formatAbilityEffects, getAbilityFx, getAbilityTag } from './abilities.js';
import { buildRoundDialogue } from './dialogues.js';

export const CATEGORIES = [
  { key: 'str', label: 'Сила', short: 'СИЛ', icon: 'str', color: '#ff4c1f', desc: 'Разрушительная мощь ударов' },
  { key: 'spd', label: 'Скорость', short: 'СКР', icon: 'spd', color: '#f4d000', desc: 'Инициатива и темп атак' },
  { key: 'agi', label: 'Ловкость', short: 'ЛОВ', icon: 'agi', color: '#a8e024', desc: 'Уклонение, реакция и точность' },
  { key: 'abl', label: 'Способность', short: 'СПС', icon: 'abl', color: '#f3f1ea', desc: 'Уникальная техника и эффект героя' },
  { key: 'iq',  label: 'IQ', short: 'IQ', icon: 'iq', color: '#d4d8df', desc: 'Стратегия, расчёт и криты' },
  { key: 'sta', label: 'Выносливость', short: 'ВЫН', icon: 'sta', color: '#e68c2e', desc: 'Запас HP и стойкость в бою' },
  { key: 'lck', label: 'Удача', short: 'УДЧ', icon: 'lck', color: '#5ce1b8', desc: 'Крит, джекпот, уворот и чудо-шанс' },
  { key: 'wil', label: 'Воля', short: 'ВОЛ', icon: 'wil', color: '#ffd900', desc: 'Боевой дух и решающий раунд' }
];

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

export const BATTLE_ORDER = ['spd', 'str', 'agi', 'iq', 'abl', 'sta', 'lck', 'wil'];

export const ABILITY_TYPE_LABELS = {
  shield: 'Барьер',
  burst: 'Взрыв',
  crit: 'Крит',
  blitz: 'Блиц',
  counter: 'Контра',
  drain: 'Вампиризм',
  regen: 'Реген',
  mind: 'Тактика',
  hax: 'Абсолют',
  summon: 'Призыв',
  buff: 'Пробуждение',
  will: 'Второе дыхание'
};

export function getTier(score) {
  if (score >= 96) return { grade: 'SSS', color: '#f4d000', bg: 'rgba(244,208,0,0.16)' };
  if (score >= 90) return { grade: 'SS', color: '#ff4c1f', bg: 'rgba(255,76,31,0.16)' };
  if (score >= 82) return { grade: 'S', color: '#f3f1ea', bg: 'rgba(243,241,234,0.14)' };
  if (score >= 72) return { grade: 'A', color: '#a8e024', bg: 'rgba(168,224,36,0.15)' };
  if (score >= 58) return { grade: 'B', color: '#c4c7cc', bg: 'rgba(196,199,204,0.14)' };
  if (score >= 42) return { grade: 'C', color: '#8e9299', bg: 'rgba(142,146,153,0.12)' };
  return { grade: 'D', color: '#61656b', bg: 'rgba(97,101,107,0.12)' };
}

export function createRng(seed) {
  let a = (seed >>> 0) || 123456789;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getBuildStats(slots) {
  const out = {};
  for (const cat of CATEGORIES) {
    const ch = slots[cat.key];
    out[cat.key] = ch?.stats?.[cat.key] ?? 50;
  }
  return out;
}

export function calcSynergy(slots) {
  const counts = {};
  for (const cat of CATEGORIES) {
    const ch = slots[cat.key];
    if (!ch) continue;
    const key = ch.animeId;
    counts[key] = counts[key]
      ? { count: counts[key].count + 1, name: ch.animeRu || ch.animeShort }
      : { count: 1, name: ch.animeRu || ch.animeShort };
  }
  let bonus = 0;
  const groups = [];
  for (const info of Object.values(counts)) {
    if (info.count >= 2) {
      const add = (info.count - 1) * 3;
      bonus += add;
      groups.push({ name: info.name, count: info.count, bonusPct: add });
    }
  }
  return {
    bonusPct: Math.min(bonus, 12),
    groups
  };
}

export function calcMaxHp(rawStats, synergyBonusPct = 0) {
  const sta = rawStats.sta ?? 50;
  const wil = rawStats.wil ?? 60;
  const base = 1080 + Math.round(sta * 6.8 + wil * 1.1);
  return Math.round(base * (1 + synergyBonusPct * 0.004));
}

export function calcPowerRating(rawStats, synergyBonusPct = 0) {
  const sum =
    rawStats.str * 1.04 +
    rawStats.spd * 1.0 +
    rawStats.agi * 0.94 +
    rawStats.abl * 1.14 +
    rawStats.iq * 0.9 +
    rawStats.sta * 0.98 +
    (rawStats.lck ?? 55) * 0.72 +
    (rawStats.wil ?? 60) * 0.92;
  const avg = sum / 7.64;
  return Math.round(avg * (1 + synergyBonusPct * 0.006));
}

function getMvp(slots) {
  let best = null;
  let bestVal = -1;
  for (const cat of CATEGORIES) {
    const ch = slots[cat.key];
    if (!ch) continue;
    const val = ch.stats[cat.key] ?? 0;
    if (val > bestVal) {
      bestVal = val;
      best = {
        category: cat.key,
        categoryLabel: cat.label,
        value: val,
        char: ch
      };
    }
  }
  return best;
}

function roundNum(n) {
  return Math.max(0, Math.round(n));
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function vfxForCategory(catKey, abType) {
  if (catKey === 'spd') return 'lightning';
  if (catKey === 'str') return 'impact';
  if (catKey === 'agi') return 'slash';
  if (catKey === 'iq') return 'mind';
  if (catKey === 'sta') return 'aura';
  if (catKey === 'lck') return 'resolve';
  if (catKey === 'wil') return 'resolve';
  if (catKey === 'abl') {
    if (abType === 'shield') return 'shield';
    if (abType === 'regen' || abType === 'drain') return 'heal';
    if (abType === 'blitz') return 'lightning';
    if (abType === 'mind' || abType === 'hax') return 'mind';
    if (abType === 'crit' || abType === 'counter') return 'slash';
    return 'beam';
  }
  return 'clash';
}

function buildRoundCommentary(catKey, winner, p1Name, p2Name, c1, c2, d1, d2, crit1, crit2, flags) {
  const lines = [];
  const loserName = winner === 1 ? p2Name : p1Name;
  const winName = winner === 1 ? p1Name : p2Name;
  const winChar = winner === 1 ? c1 : c2;
  const dmg = winner === 1 ? d2 : d1;

  if (winner === 0) {
    lines.push(`Равный обмен в категории «${CATEGORY_MAP[catKey]?.label || catKey}». Оба получили по зубам.`);
  } else {
    switch (catKey) {
      case 'spd':
        lines.push(`${winChar.nameRu} забирает инициативу для ${winName} и бьёт на ${dmg}!`);
        break;
      case 'str':
        lines.push(`${winChar.nameRu} пробивает защиту ${loserName} на ${dmg} урона!`);
        break;
      case 'agi':
        lines.push(`${winChar.nameRu} уходит в сторону и наказывает ${loserName} на ${dmg} HP!`);
        break;
      case 'iq':
        lines.push(`${winChar.nameRu} прочитал план ${loserName} и влупил на ${dmg}!`);
        break;
      case 'abl':
        lines.push(`${winChar.nameRu} жмёт «${winChar.ability.name}» на ${dmg} урона!`);
        break;
      case 'sta':
        lines.push(`В затяжном обмене ${winChar.nameRu} оказывается крепче и снимает ${dmg} HP!`);
        break;
      case 'lck':
        lines.push(`Удача на стороне ${winChar.nameRu}: прилетает ${dmg} урона!`);
        break;
      case 'wil':
        lines.push(`${winChar.nameRu} не ломается и выбивает ${dmg} решающего урона!`);
        break;
      default:
        lines.push(`${winName} добивает финал на ${dmg} HP!`);
    }
  }

  if (flags.streakBreak) lines.push(`ПЕРЕХВАТ! ${winName} сбивает серию соперника!`);
  else if (flags.winStreak >= 2) lines.push(`СЕРИЯ ×${flags.winStreak}! ${winName} давит по темпу!`);
  if ((winner === 1 && crit1) || (winner === 2 && crit2)) lines.push('КРИТИЧЕСКИЙ УДАР!');
  return lines;
}

export const ARENA_MODIFIERS = [
  { id: 'standard', label: 'СТАНДАРТ', desc: 'Классические условия арены', color: '#f4d000' },
  { id: 'turbo', label: 'ГРОЗА СКОРОСТИ', desc: 'Скорость и Ловкость бьют сильнее (+12%)', color: '#f4d000' },
  { id: 'clash', label: 'СМЕРТЕЛЬНАЯ ДУЭЛЬ', desc: 'Выше шанс крита (+10%) у обеих сторон', color: '#ff4c1f' },
  { id: 'arcane', label: 'РЕЗОНАНС ТЕХНИК', desc: 'Усиление способностей и пассивок (+12%)', color: '#f3f1ea' },
  { id: 'iron', label: 'ЖЕЛЕЗНАЯ ВЫДЕРЖКА', desc: 'Увеличенный запас HP (+8%) на весь бой', color: '#e68c2e' },
  { id: 'fortune', label: 'ПОЛЕ УДАЧИ', desc: 'Больше джекпотов, критов и сюрпризов', color: '#5ce1b8' }
];

function rollArenaModifier(rng) {
  const r = rng();
  if (r < 0.20) return ARENA_MODIFIERS[0];
  const idx = 1 + Math.floor(rng() * (ARENA_MODIFIERS.length - 1));
  return ARENA_MODIFIERS[idx] || ARENA_MODIFIERS[0];
}

function moodForCategory(catKey, isKo) {
  if (isKo) return 'ko';
  if (catKey === 'overtime') return 'overtime';
  if (catKey === 'spd') return 'spd';
  if (catKey === 'str') return 'str';
  if (catKey === 'agi') return 'agi';
  if (catKey === 'iq') return 'iq';
  if (catKey === 'abl') return 'abl';
  if (catKey === 'sta') return 'sta';
  if (catKey === 'lck') return 'lck';
  if (catKey === 'wil') return 'wil';
  return 'default';
}

function makeCombatant(side, name, slots, raw, syn, hpMultiplier = 1, rawForScale = null, damageMult = 1, maxHpMult = 1) {
  const scaleRaw = rawForScale || raw;
  const char = slots.abl || { nameRu: name, ability: { name: 'Удар', type: 'burst', desc: '' } };
  const ab = char.ability || { name: 'Удар', type: 'burst', desc: '' };
  const fx = getAbilityFx(char);
  const maxHp = Math.round(calcMaxHp(scaleRaw, syn.bonusPct) * maxHpMult) * hpMultiplier;
  const barrier = clamp(fx.shieldStart || (ab.type === 'shield' ? 0.12 : 0), 0, 0.30);
  const startShield = fx.shieldHp >= 140 ? Math.round(fx.shieldHp * 0.45) : 0;
  return {
    side,
    name,
    slots,
    char,
    ab,
    fx,
    raw,
    scaleRaw,
    hpMultiplier,
    damageMult: clamp(Number(damageMult) || 1, 0.75, 1.35),
    syn,
    maxHp,
    hp: maxHp,
    barrier,
    shieldHp: startShield,
    maxShieldHint: Math.max(240, fx.shieldHp + startShield, 1),
    immortalRounds: 0,
    silenceRounds: 0,
    weakenPct: 0,
    weakenRounds: 0,
    dots: [],
    buff: 0,
    deathSaveUsed: false,
    luckySaveUsed: false,
    synergyBurstUsed: false,
    roundsWon: 0,
    streak: 0,
    bestStreak: 0
  };
}

function calcSumSynergy(slotsA, slotsB) {
  const counts = {};
  for (const s of [slotsA, slotsB]) {
    if (!s) continue;
    for (const cat of CATEGORIES) {
      const ch = s[cat.key];
      if (!ch) continue;
      const key = ch.animeId;
      counts[key] = counts[key]
        ? { count: counts[key].count + 1, name: ch.animeRu || ch.animeShort }
        : { count: 1, name: ch.animeRu || ch.animeShort };
    }
  }
  let bonus = 0;
  const groups = [];
  for (const info of Object.values(counts)) {
    if (info.count >= 2) {
      const add = (info.count - 1) * 2;
      bonus += add;
      groups.push({ name: info.name, count: info.count, bonusPct: add });
    }
  }
  return {
    bonusPct: Math.min(bonus, 12),
    groups: groups.sort((a, b) => b.count - a.count).slice(0, 4)
  };
}

function addStatsMap(a, b) {
  const out = {};
  for (const cat of CATEGORIES) {
    out[cat.key] = (a[cat.key] ?? 50) + (b[cat.key] ?? 50);
  }
  return out;
}

function halveStatsMap(sumMap) {
  const out = {};
  for (const cat of CATEGORIES) {
    out[cat.key] = Math.round((sumMap[cat.key] ?? 100) / 2);
  }
  return out;
}

function snapshotDots(f) {
  return f.dots.map((d) => ({ label: d.label, dmg: d.dmg, rounds: d.rounds }));
}

function tryDeathSave(f, triggers, subEvents, isOvertime = false) {
  if (f.hp > 0 || f.deathSaveUsed) return false;
  const ds = f.fx.deathSave || (f.ab.type === 'will' ? { pct: 0.16, buff: 0.12, shield: 0 } : null);
  if (!ds) return false;
  f.deathSaveUsed = true;
  f.hp = Math.max(95, Math.round(f.maxHp * ds.pct));
  f.buff = Math.min(0.45, f.buff + ds.buff);
  if (ds.shield > 0) {
    f.shieldHp = Math.min(420, f.shieldHp + ds.shield);
    f.maxShieldHint = Math.max(f.maxShieldHint, f.shieldHp);
  }
  const title = isOvertime ? 'ЧУДО!' : 'ВТОРОЕ ДЫХАНИЕ!';
  const shTxt = ds.shield > 0 ? ` + щит ${ds.shield}` : '';
  triggers.push({
    side: f.side,
    name: f.ab.name,
    type: 'will',
    text: `${title} ${f.char.nameRu} отказывается падать (${f.hp} HP${shTxt})!`
  });
  subEvents.push({ kind: 'will', side: f.side, targetSide: f.side, value: f.hp, label: 'СПАСЕНИЕ ОТ KO!' });
  return true;
}

export function simulateBattle(p1Input, p2Input, options = {}) {
  const seed = options.seed ?? Math.floor(Math.random() * 2147483647);
  const rng = createRng(seed);
  const isSum2v2 = options.mode === '2v2_sum' && Boolean(p1Input.partnerSlots) && Boolean(p2Input.partnerSlots);
  const hpMult = isSum2v2 ? 2 : 1;

  const p1Name = p1Input.name || 'Игрок 1';
  const p2Name = p2Input.name || 'Игрок 2';
  const p1Slots = p1Input.slots;
  const p2Slots = p2Input.slots;
  const p1PartnerSlots = isSum2v2 ? p1Input.partnerSlots : null;
  const p2PartnerSlots = isSum2v2 ? p2Input.partnerSlots : null;

  const raw1A = getBuildStats(p1Slots);
  const raw2A = getBuildStats(p2Slots);
  const raw1B = isSum2v2 ? getBuildStats(p1PartnerSlots) : null;
  const raw2B = isSum2v2 ? getBuildStats(p2PartnerSlots) : null;

  const displayRaw1 = isSum2v2 ? addStatsMap(raw1A, raw1B) : raw1A;
  const displayRaw2 = isSum2v2 ? addStatsMap(raw2A, raw2B) : raw2A;
  const raw1 = isSum2v2 ? halveStatsMap(displayRaw1) : raw1A;
  const raw2 = isSum2v2 ? halveStatsMap(displayRaw2) : raw2A;

  const syn1 = isSum2v2 ? calcSumSynergy(p1Slots, p1PartnerSlots) : calcSynergy(p1Slots);
  const syn2 = isSum2v2 ? calcSumSynergy(p2Slots, p2PartnerSlots) : calcSynergy(p2Slots);
  const arenaMod = rollArenaModifier(rng);
  const modHpMult = arenaMod.id === 'iron' ? 1.08 : 1;

  const f1 = makeCombatant(1, p1Name, p1Slots, raw1, syn1, hpMult, raw1, p1Input.damageMult, modHpMult);
  const f2 = makeCombatant(2, p2Name, p2Slots, raw2, syn2, hpMult, raw2, p2Input.damageMult, modHpMult);
  const power1Single = calcPowerRating(raw1A, syn1.bonusPct);
  const power2Single = calcPowerRating(raw2A, syn2.bonusPct);
  const power1 = isSum2v2 ? (power1Single + calcPowerRating(raw1B, syn1.bonusPct)) : power1Single;
  const power2 = isSum2v2 ? (power2Single + calcPowerRating(raw2B, syn2.bonusPct)) : power2Single;
  const power1Scale = isSum2v2 ? Math.round(power1 / 2) : power1;
  const power2Scale = isSum2v2 ? Math.round(power2 / 2) : power2;

  const rounds = [];

  for (let i = 0; i < BATTLE_ORDER.length; i++) {
    const catKey = BATTLE_ORDER[i];
    const cat = CATEGORY_MAP[catKey];
    const c1 = p1Slots[catKey];
    const c2 = p2Slots[catKey];

    const comeback1 = f1.hp > 0 && f1.hp <= f1.maxHp * 0.38;
    const comeback2 = f2.hp > 0 && f2.hp <= f2.maxHp * 0.38;

    const silenced1 = f1.silenceRounds > 0;
    const silenced2 = f2.silenceRounds > 0;
    const weak1 = f1.weakenRounds > 0 ? f1.weakenPct : 0;
    const weak2 = f2.weakenRounds > 0 ? f2.weakenPct : 0;

    const mult1 = Math.max(0.7, 1 + syn1.bonusPct * 0.008 + f1.buff - weak1 * 0.42);
    const mult2 = Math.max(0.7, 1 + syn2.bonusPct * 0.008 + f2.buff - weak2 * 0.42);

    let haxEdge1 = 0;
    let haxEdge2 = 0;
    const triggers = [];
    const subEvents = [];

    if (silenced1) {
      subEvents.push({ kind: 'silence', side: 1, targetSide: 1, value: f1.silenceRounds, label: 'БЛОК ТЕХНИКИ' });
    }
    if (silenced2) {
      subEvents.push({ kind: 'silence', side: 2, targetSide: 2, value: f2.silenceRounds, label: 'БЛОК ТЕХНИКИ' });
    }

    // Passive hax reality-glitch before roll in IQ / STA rounds
    if (catKey === 'iq' || catKey === 'sta') {
      if (!silenced1 && f1.ab.type === 'hax' && rng() < 0.40) {
        haxEdge1 = 5 + Math.floor(rng() * 5);
        triggers.push({ side: 1, name: f1.ab.name, type: 'hax', text: `Сбой правил (${f1.char.nameRu}): +${haxEdge1} к расчёту!` });
        subEvents.push({ kind: 'hax', side: 1, targetSide: 1, value: haxEdge1, label: `Сбой +${haxEdge1}` });
      }
      if (!silenced2 && f2.ab.type === 'hax' && rng() < 0.40) {
        haxEdge2 = 5 + Math.floor(rng() * 5);
        triggers.push({ side: 2, name: f2.ab.name, type: 'hax', text: `Сбой правил (${f2.char.nameRu}): +${haxEdge2} к расчёту!` });
        subEvents.push({ kind: 'hax', side: 2, targetSide: 2, value: haxEdge2, label: `Сбой +${haxEdge2}` });
      }
    }

    const eff1 = Math.round(raw1[catKey] * mult1 + (comeback1 ? 5 : 0) + haxEdge1 + (rng() * 8 - 4));
    const eff2 = Math.round(raw2[catKey] * mult2 + (comeback2 ? 5 : 0) + haxEdge2 + (rng() * 8 - 4));

    const lckBonus1 = Math.max(0, (raw1.lck ?? 55) - 55);
    const lckBonus2 = Math.max(0, (raw2.lck ?? 55) - 55);
    const modCritAdd = arenaMod.id === 'clash' ? 0.10 : arenaMod.id === 'fortune' ? 0.06 : 0;
    const iqCritChance1 = clamp(
      0.08 + modCritAdd + raw1.iq * 0.0018 + lckBonus1 * 0.0032 + (!silenced1 ? f1.fx.critAdd : 0) + (comeback1 ? 0.08 : 0),
      0.06,
      0.66
    );
    const iqCritChance2 = clamp(
      0.08 + modCritAdd + raw2.iq * 0.0018 + lckBonus2 * 0.0032 + (!silenced2 ? f2.fx.critAdd : 0) + (comeback2 ? 0.08 : 0),
      0.06,
      0.66
    );

    const diff = eff1 - eff2;
    let winner = 0;
    if (diff > 2) winner = 1;
    else if (diff < -2) winner = 2;
    const isClash = Math.abs(diff) <= 5;
    if (isClash) {
      subEvents.push({ kind: 'clash', side: winner === 2 ? 2 : 1, targetSide: winner === 2 ? 1 : 2, value: Math.abs(diff), label: 'СТОЛКНОВЕНИЕ!' });
    }

    const prevStreak1 = f1.streak;
    const prevStreak2 = f2.streak;
    let streakBreak = false;
    let winStreak = 0;

    if (winner === 1) {
      f1.streak += 1;
      f2.streak = 0;
      f1.bestStreak = Math.max(f1.bestStreak, f1.streak);
      if (prevStreak2 >= 2) streakBreak = true;
      winStreak = f1.streak;
    } else if (winner === 2) {
      f2.streak += 1;
      f1.streak = 0;
      f2.bestStreak = Math.max(f2.bestStreak, f2.streak);
      if (prevStreak1 >= 2) streakBreak = true;
      winStreak = f2.streak;
    } else {
      f1.streak = 0;
      f2.streak = 0;
    }

    if (comeback1 && i > 0) subEvents.push({ kind: 'comeback', side: 1, targetSide: 1, value: 0, label: 'НА ПРЕДЕЛЕ' });
    if (comeback2 && i > 0) subEvents.push({ kind: 'comeback', side: 2, targetSide: 2, value: 0, label: 'НА ПРЕДЕЛЕ' });

    let dmgTo1 = 0;
    let dmgTo2 = 0;
    let trueDmgTo1 = 0;
    let trueDmgTo2 = 0;
    let heal1 = 0;
    let heal2 = 0;
    let crit1 = false;
    let crit2 = false;
    let dodge1 = false;
    let dodge2 = false;
    let parry1 = false;
    let parry2 = false;
    let multiHit = false;
    let ab1Activated = false;
    let ab2Activated = false;

    const queuedSilence = { 1: 0, 2: 0 };
    const queuedWeaken = { 1: { pct: 0, rounds: 0 }, 2: { pct: 0, rounds: 0 } };
    const queuedDots = { 1: [], 2: [] };

    const baseScale = catKey === 'abl' ? 210 : catKey === 'wil' ? 214 : catKey === 'str' ? 192 : catKey === 'lck' ? 170 : 165;
    const advantageBonus = Math.min(Math.abs(diff) * 4.1, 225);
    const momentumMult = winStreak >= 2 ? 1 + Math.min(0.12, (winStreak - 1) * 0.05) : 1;
    const modCatDmgMult =
      arenaMod.id === 'turbo' && (catKey === 'spd' || catKey === 'agi') ? 1.12
        : arenaMod.id === 'arcane' && catKey === 'abl' ? 1.12
          : 1;

    if (winner === 1) {
      f1.roundsWon++;
      crit1 = rng() < iqCritChance1;
      dmgTo2 = (baseScale + advantageBonus + raw1[catKey] * 1.05) * momentumMult * modCatDmgMult * (1 - weak1);
      dmgTo1 = (38 + raw2[catKey] * 0.54) * (1 - weak2);
      if (streakBreak) {
        dmgTo2 += 36;
        subEvents.push({ kind: 'streak', side: 1, targetSide: 2, value: 36, label: 'ПЕРЕХВАТ!' });
      }
      if (crit1) dmgTo2 *= (raw1.lck ?? 55) >= 82 ? 1.32 : 1.24;
    } else if (winner === 2) {
      f2.roundsWon++;
      crit2 = rng() < iqCritChance2;
      dmgTo1 = (baseScale + advantageBonus + raw2[catKey] * 1.05) * momentumMult * modCatDmgMult * (1 - weak2);
      dmgTo2 = (38 + raw1[catKey] * 0.54) * (1 - weak1);
      if (streakBreak) {
        dmgTo1 += 36;
        subEvents.push({ kind: 'streak', side: 2, targetSide: 1, value: 36, label: 'ПЕРЕХВАТ!' });
      }
      if (crit2) dmgTo1 *= (raw2.lck ?? 55) >= 82 ? 1.32 : 1.24;
    } else {
      dmgTo1 = (98 + raw2[catKey] * 0.84) * modCatDmgMult * (1 - weak2);
      dmgTo2 = (98 + raw1[catKey] * 0.84) * modCatDmgMult * (1 - weak1);
    }

    // One-time Universe Synergy Overdrive burst mid-match!
    let synergySide = 0;
    const trySynergyBurst = (self, foe) => {
      if (self.synergyBurstUsed || self.syn.bonusPct < 3 || i < 2 || i > 6) return;
      if (winner !== self.side && self.hp > self.maxHp * 0.58) return;
      if (synergySide) return;
      self.synergyBurstUsed = true;
      synergySide = self.side;
      const isOne = self.side === 1;
      const groupName = self.syn.groups?.[0]?.name || 'Вселенная';
      const bonus = roundNum(34 + self.syn.bonusPct * 4);
      const rally = roundNum(32 + self.syn.bonusPct * 3);
      if (isOne) { dmgTo2 += bonus; heal1 += rally; }
      else { dmgTo1 += bonus; heal2 += rally; }
      triggers.push({
        side: self.side,
        name: 'Резонанс',
        type: 'synergy',
        text: `РЕЗОНАНС (${groupName}): +${bonus} урона и +${rally} HP!`
      });
      subEvents.push({ kind: 'synergy', side: self.side, targetSide: isOne ? 2 : 1, value: bonus, label: `РЕЗОНАНС +${bonus}` });
    };
    trySynergyBurst(f1, f2);
    trySynergyBurst(f2, f1);

    // Luck round (LCK): JACKPOT bonuses for high Luck, comic JINX stumbles for cursed Luck!
    if (catKey === 'lck') {
      const checkLuckEvent = (self, foe) => {
        const isOne = self.side === 1;
        const lck = self.raw.lck ?? 55;
        const modJackpot = arenaMod.id === 'fortune' ? 0.14 : 0;
        const jackpotChance = lck >= 95 ? 1.0 : lck >= 80 ? clamp(0.38 + modJackpot + (lck - 80) * 0.03, 0.38, 0.92) : (arenaMod.id === 'fortune' && lck >= 70 ? 0.25 : 0);
        if (winner === self.side && jackpotChance > 0 && rng() < jackpotChance) {
          const bonus = 88 + Math.round((lck - 75) * 2.2) + (arenaMod.id === 'fortune' ? 24 : 0);
          const reward = arenaMod.id === 'fortune' ? 110 : 90;
          if (isOne) { dmgTo2 += bonus; heal1 += reward; }
          else { dmgTo1 += bonus; heal2 += reward; }
          triggers.push({
            side: self.side,
            name: 'Джекпот',
            type: 'lck',
            text: `ДЖЕКПОТ! ${self.char.nameRu} срывает куш: +${bonus} урона и +${reward} HP!`
          });
          subEvents.push({ kind: 'luck', side: self.side, targetSide: isOne ? 2 : 1, value: bonus, label: `ДЖЕКПОТ +${bonus}` });
        } else if (lck <= 34 && rng() < (arenaMod.id === 'fortune' ? 0.72 : 0.58)) {
          const jinxDmg = arenaMod.id === 'fortune' ? 54 : 42;
          if (isOne) dmgTo1 += jinxDmg;
          else dmgTo2 += jinxDmg;
          triggers.push({
            side: self.side,
            name: 'Невезение',
            type: 'lck',
            text: `НЕВЕЗЕНИЕ! ${self.char.nameRu} оступается на ровном месте (+${jinxDmg} урона)!`
          });
          subEvents.push({ kind: 'jinx', side: self.side, targetSide: self.side, value: jinxDmg, label: `НЕВЕЗЕНИЕ -${jinxDmg}` });
        }
      };
      checkLuckEvent(f1, f2);
      checkLuckEvent(f2, f1);
    }

    // Dodge / Parry reactions (AGI, SPD for speedsters, close clashes, and Lucky Miss!)
    const allowDodgeRound = catKey === 'agi' || catKey === 'spd' || catKey === 'lck' || (catKey !== 'abl' && catKey !== 'iq' && Math.abs(diff) <= 16);
    if (allowDodgeRound && winner > 0) {
      const def = winner === 1 ? f2 : f1;
      const atk = winner === 1 ? f1 : f2;
      const defSil = def.side === 1 ? silenced1 : silenced2;
      const dodgeBonus = defSil ? 0 : def.fx.dodgeAdd;
      const luckyMiss = (def.raw.lck ?? 55) >= 78 ? clamp(((def.raw.lck ?? 55) - 74) * 0.0065, 0, 0.18) : 0;
      const baseDodge = catKey === 'agi'
        ? 0.14 + (def.raw.agi - atk.raw.spd) * 0.004
        : catKey === 'spd'
          ? 0.03 + dodgeBonus * 0.55
          : catKey === 'lck'
            ? luckyMiss
            : 0.04 + (def.raw.agi - 68) * 0.003;
      const modDodgeAdd = arenaMod.id === 'turbo' ? 0.06 : 0;
      const dodgeChance = clamp(baseDodge + modDodgeAdd + (catKey === 'spd' ? 0 : dodgeBonus * 0.45) + (catKey === 'lck' ? 0 : luckyMiss * 0.6), 0.02, 0.50);
      if (rng() < dodgeChance) {
        const isParry = rng() < 0.42;
        if (def.side === 1) {
          if (isParry) {
            parry1 = true;
            dmgTo1 *= 0.60;
            const riposte = roundNum(40 + raw1.agi * 0.45);
            dmgTo2 += riposte;
            multiHit = true;
            triggers.push({ side: 1, name: 'Парирование', type: 'counter', text: `ПАРИРОВАНИЕ ${c1.nameRu}! Ответный удар ${riposte}!` });
            subEvents.push({ kind: 'parry', side: 1, targetSide: 2, value: riposte, label: `ПАРИРОВАНИЕ ${riposte}` });
          } else {
            dodge1 = true;
            dmgTo1 *= 0.48;
            triggers.push({ side: 1, name: 'Уклонение', type: 'agi', text: `УКЛОНЕНИЕ! ${c1.nameRu} уходит от удара!` });
            subEvents.push({ kind: 'dodge', side: 1, targetSide: 1, value: 0, label: 'УКЛОНЕНИЕ!' });
          }
        } else {
          if (isParry) {
            parry2 = true;
            dmgTo2 *= 0.60;
            const riposte = roundNum(40 + raw2.agi * 0.45);
            dmgTo1 += riposte;
            multiHit = true;
            triggers.push({ side: 2, name: 'Парирование', type: 'counter', text: `ПАРИРОВАНИЕ ${c2.nameRu}! Ответный удар ${riposte}!` });
            subEvents.push({ kind: 'parry', side: 2, targetSide: 1, value: riposte, label: `ПАРИРОВАНИЕ ${riposte}` });
          } else {
            dodge2 = true;
            dmgTo2 *= 0.48;
            triggers.push({ side: 2, name: 'Уклонение', type: 'agi', text: `УКЛОНЕНИЕ! ${c2.nameRu} уходит от удара!` });
            subEvents.push({ kind: 'dodge', side: 2, targetSide: 2, value: 0, label: 'УКЛОНЕНИЕ!' });
          }
        }
      }
    }

    // ==================== UNIQUE PER-CHARACTER ABILITIES ====================
    if (catKey === 'abl') {
      const executeUniqueKit = (self, foe, selfSilenced) => {
        const fx = self.fx;
        const isOne = self.side === 1;
        const foeSide = isOne ? 2 : 1;
        const scaleFactor = (selfSilenced ? 0.35 : 1.0) * (arenaMod.id === 'arcane' ? 1.12 : 1.0);

        if (selfSilenced) {
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'silence',
            text: `ПОДАВЛЕНО! Техника ${self.char.nameRu} ослаблена на 65%!`
          });
        } else {
          if (isOne) ab1Activated = true;
          else ab2Activated = true;
        }

        // Self HP cost (Eight Gates, Berserk EVA-01, etc.)
        if (!selfSilenced && fx.selfCostPct > 0) {
          const cost = Math.round(self.maxHp * fx.selfCostPct);
          self.hp = Math.max(100, self.hp - cost);
          subEvents.push({ kind: 'cost', side: self.side, targetSide: self.side, value: cost, label: `ЦЕНА -${cost}` });
        }

        // Temporary Immortality / Invulnerability Sphere (Koro-sensei, Obito, Boros, Rei, C.C., Mumen...)
        if (!selfSilenced && fx.immortalRounds > 0) {
          self.immortalRounds = Math.max(self.immortalRounds, fx.immortalRounds + 1);
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'immortal',
            text: `НЕУЯЗВИМОСТЬ! ${self.char.nameRu} входит в абсолютную защиту (-90% урона)!`
          });
          subEvents.push({ kind: 'immortal', side: self.side, targetSide: self.side, value: fx.immortalRounds, label: 'БЕССМЕРТИЕ!' });
        }

        // Absorbable HP Shield (Susanoo, Infinity, AT-field, Hermes Shield, Senbonzakura...)
        if (fx.shieldHp > 0) {
          const addSh = roundNum(fx.shieldHp * scaleFactor);
          self.shieldHp = Math.min(440, self.shieldHp + addSh);
          self.maxShieldHint = Math.max(self.maxShieldHint, self.shieldHp);
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'shield',
            text: `${self.char.nameRu} поднимает щит +${addSh} HP!`
          });
          subEvents.push({ kind: 'shield', side: self.side, targetSide: self.side, value: addSh, label: `ЩИТ +${addSh}` });
        }

        // Stat/Technique Copy (Rimuru, Chrollo, Guy Crimson, Yuta, Kakashi...)
        if (!selfSilenced && fx.copyPct > 0) {
          const edge = Math.max(0, foe.raw.abl - self.raw.abl) + 12;
          self.buff = Math.min(0.45, self.buff + fx.copyPct * 0.55);
          const copyHit = roundNum(edge * fx.copyPct * 2.4);
          if (isOne) dmgTo2 += copyHit; else dmgTo1 += copyHit;
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'copy',
            text: `${self.char.nameRu} копирует технику врага (+${Math.round(fx.copyPct * 100)}%)!`
          });
          subEvents.push({ kind: 'hax', side: self.side, targetSide: self.side, value: Math.round(fx.copyPct * 100), label: `КОПИЯ ${Math.round(fx.copyPct * 100)}%` });
        }

        // Stat Buff (Erwin, Deku, Mumen...)
        if (!selfSilenced && fx.buffAtk > 0) {
          self.buff = Math.min(0.45, self.buff + fx.buffAtk);
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'buff',
            text: `${self.char.nameRu}: усиление +${Math.round(fx.buffAtk * 100)}% до конца боя!`
          });
          subEvents.push({ kind: 'comeback', side: self.side, targetSide: self.side, value: Math.round(fx.buffAtk * 100), label: `БАФФ +${Math.round(fx.buffAtk * 100)}%` });
        }

        // Signature Bonus Damage scaled by character's key stat
        const scaleStatVal = self.raw[fx.scaleStat] ?? self.raw.abl;
        let sigHit = roundNum(fx.bonusDmg * (0.62 + scaleStatVal / 145) * scaleFactor);
        if (!selfSilenced && fx.executePct > 0 && foe.hp <= foe.maxHp * 0.48) {
          sigHit = roundNum(sigHit * (1 + fx.executePct));
          subEvents.push({ kind: 'burst', side: self.side, targetSide: foeSide, value: sigHit, label: 'КАЗНЬ!' });
        }
        if (sigHit > 0) {
          if (isOne) dmgTo2 += sigHit; else dmgTo1 += sigHit;
        }

        // Multi-Hit Follow-up Barrage (Byakuya, Minato, Korosensei, Jinwoo, Yoriichi, Levi...)
        if (!selfSilenced && fx.multiHit >= 2) {
          const extraHits = (fx.multiHit - 1) * roundNum(22 + scaleStatVal * 0.24);
          if (isOne) dmgTo2 += extraHits; else dmgTo1 += extraHits;
          multiHit = true;
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'blitz',
            text: `${self.char.nameRu}: серия ×${fx.multiHit} (+${extraHits})!`
          });
          subEvents.push({ kind: 'blitz', side: self.side, targetSide: foeSide, value: extraHits, label: `СЕРИЯ ×${fx.multiHit}` });
        }

        // True Damage (bypasses barrier & HP shield! Sukuna, Gojo, Saitama, Maki, Ubel, Ainz...)
        if (!selfSilenced && fx.trueDmg > 0) {
          const td = roundNum(fx.trueDmg * (0.72 + self.raw.abl / 250));
          if (isOne) trueDmgTo2 += td; else trueDmgTo1 += td;
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'hax',
            text: `${self.char.nameRu}: пробивает щиты (${td} чист. урона)!`
          });
          subEvents.push({ kind: 'hax', side: self.side, targetSide: foeSide, value: td, label: `ЧИСТ. +${td}` });
        }

        // Guaranteed Crit
        if (!selfSilenced && fx.critForce) {
          if (isOne && !crit1) { crit1 = true; dmgTo2 *= 1.18; }
          if (!isOne && !crit2) { crit2 = true; dmgTo1 *= 1.18; }
        }

        // Flat Heal
        if (fx.healFlat > 0) {
          const h = roundNum(fx.healFlat * scaleFactor);
          if (isOne) heal1 += h; else heal2 += h;
          triggers.push({ side: self.side, name: self.ab.name, type: 'regen', text: `${self.char.nameRu} восстанавливает +${h} HP!` });
          subEvents.push({ kind: 'regen', side: self.side, targetSide: self.side, value: h, label: `РЕГЕН +${h}` });
        }

        // Lifesteal
        if (!selfSilenced && fx.lifestealPct > 0) {
          const dealtBase = (isOne ? dmgTo2 : dmgTo1) + sigHit;
          const drain = roundNum(Math.min(185, dealtBase * fx.lifestealPct));
          if (isOne) heal1 += drain; else heal2 += drain;
          triggers.push({ side: self.side, name: self.ab.name, type: 'drain', text: `${self.char.nameRu}: вампиризм +${drain} HP!` });
          subEvents.push({ kind: 'drain', side: self.side, targetSide: self.side, value: drain, label: `ВАМПИР +${drain}` });
        }

        // Silence enemy technique (Aizawa, Aizen, Itachi, Lelouch, L, Jeremiah, Gojo, Kurapika...)
        if (!selfSilenced && fx.silenceRounds > 0) {
          queuedSilence[foeSide] = Math.max(queuedSilence[foeSide], fx.silenceRounds);
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'silence',
            text: `${self.char.nameRu} блокирует технику врага (${fx.silenceRounds} р.)!`
          });
          subEvents.push({ kind: 'silence', side: self.side, targetSide: foeSide, value: fx.silenceRounds, label: `БЛОК ${fx.silenceRounds}р` });
        }

        // Weaken enemy damage/roll
        if (!selfSilenced && fx.weakenPct > 0) {
          const cur = queuedWeaken[foeSide];
          queuedWeaken[foeSide] = {
            pct: Math.max(cur.pct, fx.weakenPct),
            rounds: Math.max(cur.rounds, fx.weakenRounds || 1)
          };
          subEvents.push({ kind: 'mind', side: self.side, targetSide: foeSide, value: Math.round(fx.weakenPct * 100), label: `СЛАБОСТЬ -${Math.round(fx.weakenPct * 100)}%` });
        }

        // DoT: Amaterasu, Wisteria poison, Cleave, Death Note heart attack, Decay...
        if (!selfSilenced && fx.dot) {
          queuedDots[foeSide].push({
            dmg: fx.dot.dmg,
            rounds: fx.dot.rounds,
            label: fx.dot.label
          });
          triggers.push({
            side: self.side,
            name: self.ab.name,
            type: 'dot',
            text: `${self.char.nameRu} накладывает «${fx.dot.label}» (${fx.dot.dmg}×${fx.dot.rounds} р.)!`
          });
          subEvents.push({ kind: 'dot', side: self.side, targetSide: foeSide, value: fx.dot.dmg, label: `${fx.dot.label.toUpperCase()}` });
        }

        // Main damage callout if nothing louder already wrote burst/true/multi
        if (sigHit >= 45 && !subEvents.some((e) => e.side === self.side && (e.kind === 'blitz' || e.kind === 'burst'))) {
          subEvents.push({ kind: 'burst', side: self.side, targetSide: foeSide, value: sigHit, label: `+${sigHit}` });
        }
      };

      executeUniqueKit(f1, f2, silenced1);
      executeUniqueKit(f2, f1, silenced2);
    } else {
      // ==================== CHARACTER-SPECIFIC PASSIVES ON OTHER ROUNDS ====================
      const applyPassive = (self, foe, selfSilenced) => {
        if (selfSilenced) return;
        const fx = self.fx;
        const isOne = self.side === 1;
        const foeSide = isOne ? 2 : 1;

        if (catKey === fx.passiveCat) {
          const statVal = self.raw[fx.scaleStat] ?? self.raw.abl;
          if (fx.bonusDmg > 0 && (winner === self.side || catKey === 'spd' || catKey === 'iq')) {
            const pDmg = roundNum(Math.min(72, fx.bonusDmg * 0.34 + statVal * 0.16));
            if (isOne) dmgTo2 += pDmg; else dmgTo1 += pDmg;
            if (fx.multiHit >= 2) multiHit = true;
            triggers.push({ side: self.side, name: self.ab.name, type: self.ab.type, text: `Пассивка «${self.ab.name}»: +${pDmg}!` });
            subEvents.push({ kind: fx.multiHit >= 2 ? 'blitz' : 'burst', side: self.side, targetSide: foeSide, value: pDmg, label: `ПАССИВ +${pDmg}` });
          } else if (fx.healFlat > 0 && self.hp < self.maxHp * 0.90) {
            const h = roundNum(fx.healFlat * 0.30);
            if (isOne) heal1 += h; else heal2 += h;
            triggers.push({ side: self.side, name: self.ab.name, type: 'regen', text: `Пассивка «${self.ab.name}»: +${h} HP` });
            subEvents.push({ kind: 'regen', side: self.side, targetSide: self.side, value: h, label: `РЕГЕН +${h}` });
          } else if (fx.shieldHp > 0 && self.shieldHp < 140) {
            const sh = roundNum(fx.shieldHp * 0.25);
            self.shieldHp = Math.min(440, self.shieldHp + sh);
            self.maxShieldHint = Math.max(self.maxShieldHint, self.shieldHp);
            subEvents.push({ kind: 'shield', side: self.side, targetSide: self.side, value: sh, label: `ЩИТ +${sh}` });
          } else if (fx.weakenPct > 0 && foe.weakenRounds === 0) {
            queuedWeaken[foeSide] = { pct: fx.weakenPct * 0.6, rounds: 1 };
            subEvents.push({ kind: 'mind', side: self.side, targetSide: foeSide, value: Math.round(fx.weakenPct * 60), label: 'РАСЧЁТ' });
          }
        }

        // Lifesteal small sip on STR/STA win
        if (fx.lifestealPct > 0 && (catKey === 'str' || catKey === 'sta') && winner === self.side && self.hp < self.maxHp * 0.92) {
          const sip = roundNum(30 + self.raw.abl * 0.24);
          if (isOne) heal1 += sip; else heal2 += sip;
          subEvents.push({ kind: 'drain', side: self.side, targetSide: self.side, value: sip, label: `+${sip} HP` });
        }

        // Ramp per round (Metal Bat, Kenpachi, Garou, Deku, Megumi...)
        const incoming = isOne ? dmgTo1 : dmgTo2;
        if (fx.rampPerRound > 0 && incoming >= 120 && self.buff < 0.28) {
          self.buff = Math.min(0.28, self.buff + fx.rampPerRound);
          subEvents.push({ kind: 'comeback', side: self.side, targetSide: self.side, value: Math.round(fx.rampPerRound * 100), label: `РАЗГОН +${Math.round(fx.rampPerRound * 100)}%` });
        }
      };

      applyPassive(f1, f2, silenced1);
      applyPassive(f2, f1, silenced2);
    }

    // ==================== COUNTER / SWAP REFLECTION (Amenotejikara, Antithesis, Full Counter...) ====================
    if (!silenced1 && f1.fx.counterPct > 0 && (catKey === 'abl' || (winner === 2 && !parry1 && rng() < 0.60))) {
      const ref = roundNum(Math.min(165, dmgTo1 * f1.fx.counterPct));
      if (ref >= 22) {
        dmgTo2 += ref;
        dmgTo1 *= Math.max(0.65, 1 - f1.fx.counterPct * 0.45);
        multiHit = true;
        triggers.push({ side: 1, name: f1.ab.name, type: 'counter', text: `${f1.char.nameRu} отражает ${ref} урона!` });
        subEvents.push({ kind: 'counter', side: 1, targetSide: 2, value: ref, label: `КОНТРА ${ref}` });
      }
    }
    if (!silenced2 && f2.fx.counterPct > 0 && (catKey === 'abl' || (winner === 1 && !parry2 && rng() < 0.60))) {
      const ref = roundNum(Math.min(165, dmgTo2 * f2.fx.counterPct));
      if (ref >= 22) {
        dmgTo1 += ref;
        dmgTo2 *= Math.max(0.65, 1 - f2.fx.counterPct * 0.45);
        multiHit = true;
        triggers.push({ side: 2, name: f2.ab.name, type: 'counter', text: `${f2.char.nameRu} отражает ${ref} урона!` });
        subEvents.push({ kind: 'counter', side: 2, targetSide: 1, value: ref, label: `КОНТРА ${ref}` });
      }
    }

    // ==================== DAMAGE MITIGATION PIPELINE ====================
    const applyMitigation = (def, rawDmg, trueDmg) => {
      const afterBarrier = roundNum(rawDmg * (1 - def.barrier));
      const barrierBlocked = Math.max(0, roundNum(rawDmg - afterBarrier));
      const shieldAbsorbed = Math.min(def.shieldHp, afterBarrier);
      def.shieldHp = Math.max(0, def.shieldHp - shieldAbsorbed);
      let finalHpDmg = (afterBarrier - shieldAbsorbed) + roundNum(trueDmg);

      let immortalBlocked = 0;
      if (def.immortalRounds > 0 && finalHpDmg > 0) {
        const reduced = Math.max(12, Math.round(finalHpDmg * 0.12));
        immortalBlocked = finalHpDmg - reduced;
        finalHpDmg = reduced;
      }
      return {
        finalHpDmg,
        blockedTotal: barrierBlocked + shieldAbsorbed + immortalBlocked,
        shieldAbsorbed,
        immortalBlocked
      };
    };

    if (f1.damageMult !== 1) {
      dmgTo2 *= f1.damageMult;
      trueDmgTo2 *= f1.damageMult;
    }
    if (f2.damageMult !== 1) {
      dmgTo1 *= f2.damageMult;
      trueDmgTo1 *= f2.damageMult;
    }

    const m1 = applyMitigation(f1, dmgTo1, trueDmgTo1);
    const m2 = applyMitigation(f2, dmgTo2, trueDmgTo2);
    dmgTo1 = m1.finalHpDmg;
    dmgTo2 = m2.finalHpDmg;
    const blocked1 = m1.blockedTotal;
    const blocked2 = m2.blockedTotal;

    if (m1.immortalBlocked >= 40) {
      subEvents.push({ kind: 'immortal', side: 1, targetSide: 1, value: m1.immortalBlocked, label: `НЕУЯЗВИМ -${m1.immortalBlocked}` });
    } else if (m1.shieldAbsorbed >= 24) {
      subEvents.push({ kind: 'shield', side: 1, targetSide: 1, value: m1.shieldAbsorbed, label: `ЩИТ -${m1.shieldAbsorbed}` });
    }
    if (m2.immortalBlocked >= 40) {
      subEvents.push({ kind: 'immortal', side: 2, targetSide: 2, value: m2.immortalBlocked, label: `НЕУЯЗВИМ -${m2.immortalBlocked}` });
    } else if (m2.shieldAbsorbed >= 24) {
      subEvents.push({ kind: 'shield', side: 2, targetSide: 2, value: m2.shieldAbsorbed, label: `ЩИТ -${m2.shieldAbsorbed}` });
    }

    heal1 = roundNum(heal1 * hpMult);
    heal2 = roundNum(heal2 * hpMult);
    dmgTo1 = roundNum(dmgTo1 * hpMult);
    dmgTo2 = roundNum(dmgTo2 * hpMult);

    f1.hp = clamp(f1.hp - dmgTo1 + heal1, f1.immortalRounds > 0 ? 1 : 0, f1.maxHp);
    f2.hp = clamp(f2.hp - dmgTo2 + heal2, f2.immortalRounds > 0 ? 1 : 0, f2.maxHp);

    // Tick EXISTING DoTs (burn / poison / bleed / Amaterasu / Death Note)
    let dotDmg1 = 0;
    let dotDmg2 = 0;
    const tickDots = (target) => {
      let total = 0;
      const keep = [];
      for (const d of target.dots) {
        const hit = (target.immortalRounds > 0 ? Math.max(4, Math.round(d.dmg * 0.25)) : d.dmg) * hpMult;
        total += hit;
        triggers.push({
          side: target.side,
          name: d.label,
          type: 'dot',
          text: `${d.label}: ${target.name} теряет ${hit} HP!`
        });
        subEvents.push({ kind: 'dot', side: target.side, targetSide: target.side, value: hit, label: `${d.label} -${hit}` });
        if (d.rounds - 1 > 0) keep.push({ ...d, rounds: d.rounds - 1 });
      }
      target.dots = keep;
      target.hp = clamp(target.hp - total, target.immortalRounds > 0 ? 1 : 0, target.maxHp);
      return total;
    };
    dotDmg1 = tickDots(f1);
    dotDmg2 = tickDots(f2);

    // Death-save / Second Wind checks
    tryDeathSave(f1, triggers, subEvents, false);
    tryDeathSave(f2, triggers, subEvents, false);

    // High-Luck Miracle Save (once per match, survives at 1 HP!)
    const tryLuckySave = (self) => {
      if (self.hp > 0 || self.luckySaveUsed || (self.raw.lck ?? 55) < 92) return;
      const chance = self.raw.lck >= 100 ? 1.0 : 0.45;
      if (rng() >= chance) return;
      self.luckySaveUsed = true;
      self.hp = 1;
      triggers.push({
        side: self.side,
        name: 'Невероятная удача',
        type: 'lck',
        text: `ПОВЕЗЛО! ${self.char.nameRu} чудом выживает с 1 HP благодаря удаче!`
      });
      subEvents.push({ kind: 'luck', side: self.side, targetSide: self.side, value: 1, label: 'УДАЧА: 1 HP!' });
    };
    tryLuckySave(f1);
    tryLuckySave(f2);

    // Decrement round-scoped statuses, then apply newly queued debuffs/DoTs
    if (f1.immortalRounds > 0) f1.immortalRounds -= 1;
    if (f2.immortalRounds > 0) f2.immortalRounds -= 1;
    if (f1.silenceRounds > 0) f1.silenceRounds -= 1;
    if (f2.silenceRounds > 0) f2.silenceRounds -= 1;
    if (f1.weakenRounds > 0) { f1.weakenRounds -= 1; if (f1.weakenRounds === 0) f1.weakenPct = 0; }
    if (f2.weakenRounds > 0) { f2.weakenRounds -= 1; if (f2.weakenRounds === 0) f2.weakenPct = 0; }

    if (queuedSilence[1] > 0) f1.silenceRounds = Math.max(f1.silenceRounds, queuedSilence[1]);
    if (queuedSilence[2] > 0) f2.silenceRounds = Math.max(f2.silenceRounds, queuedSilence[2]);
    if (queuedWeaken[1].rounds > 0) {
      f1.weakenPct = Math.max(f1.weakenPct, queuedWeaken[1].pct);
      f1.weakenRounds = Math.max(f1.weakenRounds, queuedWeaken[1].rounds);
    }
    if (queuedWeaken[2].rounds > 0) {
      f2.weakenPct = Math.max(f2.weakenPct, queuedWeaken[2].pct);
      f2.weakenRounds = Math.max(f2.weakenRounds, queuedWeaken[2].rounds);
    }
    if (queuedDots[1].length) f1.dots.push(...queuedDots[1]);
    if (queuedDots[2].length) f2.dots.push(...queuedDots[2]);

    const willSide = triggers.find((t) => t.type === 'will')?.side || 0;
    const isKoRound = f1.hp <= 0 || f2.hp <= 0;
    const dialogue = buildRoundDialogue({
      roundNum: i + 1,
      category: catKey,
      c1,
      c2,
      winner,
      crit1,
      crit2,
      dodge1,
      dodge2,
      parry1,
      parry2,
      willSide,
      isKo: isKoRound,
      isClash,
      synergySide
    }, rng);

    const commentary = buildRoundCommentary(catKey, winner, p1Name, p2Name, c1, c2, dmgTo1, dmgTo2, crit1, crit2, { streakBreak, winStreak });
    if (isClash) commentary.unshift('СТОЛКНОВЕНИЕ! Разница минимальна, искры на всю арену!');
    for (const tr of triggers) {
      commentary.push(tr.text);
    }

    const c1b = p1PartnerSlots ? p1PartnerSlots[catKey] : null;
    const c2b = p2PartnerSlots ? p2PartnerSlots[catKey] : null;
    rounds.push({
      roundNum: i + 1,
      category: catKey,
      categoryLabel: cat.label,
      categoryIcon: cat.icon,
      categoryColor: cat.color,
      p1Char: c1,
      p1PartnerChar: c1b,
      p2Char: c2,
      p2PartnerChar: c2b,
      p1Stat: displayRaw1[catKey],
      p2Stat: displayRaw2[catKey],
      p1StatA: raw1A[catKey],
      p1StatB: raw1B ? raw1B[catKey] : null,
      p2StatA: raw2A[catKey],
      p2StatB: raw2B ? raw2B[catKey] : null,
      p1Effective: eff1 * hpMult,
      p2Effective: eff2 * hpMult,
      winner,
      damageToP1: dmgTo1 + dotDmg1,
      damageToP2: dmgTo2 + dotDmg2,
      trueDmgTo1: roundNum(trueDmgTo1 * hpMult),
      trueDmgTo2: roundNum(trueDmgTo2 * hpMult),
      dotDmg1,
      dotDmg2,
      healP1: heal1,
      healP2: heal2,
      blocked1: roundNum(blocked1 * hpMult),
      blocked2: roundNum(blocked2 * hpMult),
      shieldAbsorbed1: roundNum(m1.shieldAbsorbed * hpMult),
      shieldAbsorbed2: roundNum(m2.shieldAbsorbed * hpMult),
      shield1After: roundNum(f1.shieldHp * hpMult),
      shield2After: roundNum(f2.shieldHp * hpMult),
      immortal1: f1.immortalRounds,
      immortal2: f2.immortalRounds,
      silence1: f1.silenceRounds,
      silence2: f2.silenceRounds,
      weaken1: f1.weakenRounds > 0 ? Math.round(f1.weakenPct * 100) : 0,
      weaken2: f2.weakenRounds > 0 ? Math.round(f2.weakenPct * 100) : 0,
      dots1: snapshotDots(f1),
      dots2: snapshotDots(f2),
      ab1Activated,
      ab2Activated,
      crit1,
      crit2,
      dodge1,
      dodge2,
      parry1,
      parry2,
      streak1: f1.streak,
      streak2: f2.streak,
      comeback1,
      comeback2,
      clash: isClash,
      synergySide,
      multiHit,
      triggers,
      subEvents,
      dialogue,
      hp1After: f1.hp,
      hp2After: f2.hp,
      commentary,
      arenaMood: moodForCategory(catKey, isKoRound),
      vfx: isKoRound ? 'ko' : vfxForCategory(catKey, winner === 1 ? f1.ab.type : f2.ab.type)
    });

    if (f1.hp <= 0 || f2.hp <= 0) break;
  }

  // Single decisive Sudden-Death Finisher (never loops 3 rounds with the same character!)
  if (f1.hp > 0 && f2.hp > 0) {
    const comeback1 = f1.hp <= f1.maxHp * 0.38;
    const comeback2 = f2.hp <= f2.maxHp * 0.38;
    const roll1 = power1Scale * (1 + f1.buff) + (f1.hp / f1.maxHp) * 18 + ((raw1.lck ?? 55) * 0.08) + rng() * 14;
    const roll2 = power2Scale * (1 + f2.buff) + (f2.hp / f2.maxHp) * 18 + ((raw2.lck ?? 55) * 0.08) + rng() * 14;
    const winner = roll1 >= roll2 ? 1 : 2;
    const loser = winner === 1 ? f2 : f1;
    const winFighter = winner === 1 ? f1 : f2;

    // Deal lethal decisive blow unless loser has active immortality sphere (still single round!)
    const dmgBig = Math.max(roundNum(loser.hp + loser.shieldHp + 40), roundNum((360 + Math.abs(roll1 - roll2) * 8) * hpMult));
    const dmgSmall = Math.min(Math.max(0, winFighter.hp - 1), roundNum((110 + rng() * 90) * hpMult));
    const rawTo1 = winner === 2 ? dmgBig : dmgSmall;
    const rawTo2 = winner === 1 ? dmgBig : dmgSmall;

    const abs1 = Math.min(f1.shieldHp * hpMult, rawTo1);
    const abs2 = Math.min(f2.shieldHp * hpMult, rawTo2);
    f1.shieldHp = Math.max(0, f1.shieldHp - abs1 / hpMult);
    f2.shieldHp = Math.max(0, f2.shieldHp - abs2 / hpMult);
    const dmgTo1 = winner === 2 ? Math.max(f1.hp, rawTo1 - abs1) : (rawTo1 - abs1);
    const dmgTo2 = winner === 1 ? Math.max(f2.hp, rawTo2 - abs2) : (rawTo2 - abs2);

    if (winner === 1) { f1.streak += 1; f2.streak = 0; f1.bestStreak = Math.max(f1.bestStreak, f1.streak); }
    else { f2.streak += 1; f1.streak = 0; f2.bestStreak = Math.max(f2.bestStreak, f2.streak); }

    f1.hp = clamp(f1.hp - dmgTo1, 0, f1.maxHp);
    f2.hp = clamp(f2.hp - dmgTo2, 0, f2.maxHp);

    const winName = winner === 1 ? p1Name : p2Name;
    const mvp1 = getMvp(p1Slots)?.char || p1Slots.wil || p1Slots.abl;
    const mvp2 = getMvp(p2Slots)?.char || p2Slots.wil || p2Slots.abl;
    const lines = [
      `ФИНАЛЬНЫЙ УДАР! ${winName} ставит точку в дуэли решающей атакой на ${winner === 1 ? dmgTo2 : dmgTo1} HP!`
    ];

    const otDialogue = buildRoundDialogue({
      roundNum: rounds.length + 1,
      category: 'overtime',
      c1: mvp1,
      c2: mvp2,
      winner,
      crit1: winner === 1,
      crit2: winner === 2,
      dodge1: false,
      dodge2: false,
      parry1: false,
      parry2: false,
      willSide: 0,
      isKo: true
    }, rng);

    rounds.push({
      roundNum: rounds.length + 1,
      category: 'overtime',
      categoryLabel: 'Финальный удар',
      categoryIcon: 'burst',
      categoryColor: '#f4d000',
      p1Char: mvp1,
      p1PartnerChar: p1PartnerSlots ? (getMvp(p1PartnerSlots)?.char || p1PartnerSlots.wil || p1PartnerSlots.abl) : null,
      p2Char: mvp2,
      p2PartnerChar: p2PartnerSlots ? (getMvp(p2PartnerSlots)?.char || p2PartnerSlots.wil || p2PartnerSlots.abl) : null,
      p1Stat: Math.round(power1),
      p2Stat: Math.round(power2),
      p1Effective: Math.round(roll1 * hpMult),
      p2Effective: Math.round(roll2 * hpMult),
      winner,
      damageToP1: dmgTo1,
      damageToP2: dmgTo2,
      trueDmgTo1: 0,
      trueDmgTo2: 0,
      dotDmg1: 0,
      dotDmg2: 0,
      healP1: 0,
      healP2: 0,
      blocked1: abs1,
      blocked2: abs2,
      shieldAbsorbed1: abs1,
      shieldAbsorbed2: abs2,
      shield1After: roundNum(f1.shieldHp * hpMult),
      shield2After: roundNum(f2.shieldHp * hpMult),
      immortal1: 0,
      immortal2: 0,
      silence1: 0,
      silence2: 0,
      weaken1: 0,
      weaken2: 0,
      dots1: [],
      dots2: [],
      ab1Activated: false,
      ab2Activated: false,
      crit1: winner === 1,
      crit2: winner === 2,
      dodge1: false,
      dodge2: false,
      parry1: false,
      parry2: false,
      streak1: f1.streak,
      streak2: f2.streak,
      comeback1,
      comeback2,
      multiHit: false,
      triggers: [],
      subEvents: [],
      dialogue: otDialogue,
      hp1After: f1.hp,
      hp2After: f2.hp,
      commentary: lines,
      arenaMood: 'ko',
      clash: true,
      vfx: 'ko'
    });
  }

  let winner = 1;
  let finishReason = 'ko';
  if (f1.hp > 0 && f2.hp <= 0) {
    winner = 1;
  } else if (f2.hp > 0 && f1.hp <= 0) {
    winner = 2;
  } else if (f1.hp !== f2.hp) {
    winner = f1.hp > f2.hp ? 1 : 2;
    finishReason = 'hp';
  } else if (power1 !== power2) {
    winner = power1 > power2 ? 1 : 2;
    finishReason = 'rating';
  } else {
    winner = ((raw1.lck ?? 55) * 1.2 + (raw1.wil ?? 60)) >= ((raw2.lck ?? 55) * 1.2 + (raw2.wil ?? 60)) ? 1 : 2;
    finishReason = 'photo';
  }

  return {
    seed,
    mode: isSum2v2 ? '2v2_sum' : '1v1',
    modifier: arenaMod,
    hpMultiplier: hpMult,
    winner,
    finishReason,
    p1: {
      name: p1Name,
      slots: p1Slots,
      partnerSlots: p1PartnerSlots,
      memberNames: p1Input.memberNames || [p1Name],
      rawStats: displayRaw1,
      rawStatsA: raw1A,
      rawStatsB: raw1B,
      radarStats: raw1,
      synergy: syn1,
      maxHp: f1.maxHp,
      finalHp: f1.hp,
      startShield: f1.fx.shieldHp >= 140 ? Math.round(f1.fx.shieldHp * 0.45 * hpMult) : 0,
      maxShieldHint: f1.maxShieldHint * hpMult,
      abilityTag: getAbilityTag(f1.char),
      abilitySummary: formatAbilityEffects(f1.char),
      rating: power1,
      roundsWon: f1.roundsWon,
      bestStreak: f1.bestStreak,
      mvp: getMvp(p1Slots)
    },
    p2: {
      name: p2Name,
      slots: p2Slots,
      partnerSlots: p2PartnerSlots,
      memberNames: p2Input.memberNames || [p2Name],
      rawStats: displayRaw2,
      rawStatsA: raw2A,
      rawStatsB: raw2B,
      radarStats: raw2,
      synergy: syn2,
      maxHp: f2.maxHp,
      finalHp: f2.hp,
      startShield: f2.fx.shieldHp >= 140 ? Math.round(f2.fx.shieldHp * 0.45 * hpMult) : 0,
      maxShieldHint: f2.maxShieldHint * hpMult,
      abilityTag: getAbilityTag(f2.char),
      abilitySummary: formatAbilityEffects(f2.char),
      rating: power2,
      roundsWon: f2.roundsWon,
      bestStreak: f2.bestStreak,
      mvp: getMvp(p2Slots)
    },
    rounds
  };
}

export const BOT_DIFFICULTY_LABELS = {
  novice: 'Новичок',
  tactic: 'Мидл',
  master: 'Мастер',
  otaku: 'Отаку'
};

export const OTAKU_DAMAGE_MULT = 1.15;

const DEFAULT_STAT_BASELINES = {
  str: { mean: 39.5, p75: 66 },
  spd: { mean: 43.9, p75: 70 },
  agi: { mean: 47.8, p75: 70 },
  abl: { mean: 53.5, p75: 80 },
  iq:  { mean: 70.5, p75: 82 },
  sta: { mean: 54.7, p75: 74 },
  lck: { mean: 54.7, p75: 62 },
  wil: { mean: 75.3, p75: 86 }
};

function computePoolBaselines(pool) {
  if (!Array.isArray(pool) || pool.length < 16) return DEFAULT_STAT_BASELINES;
  const out = {};
  for (const cat of CATEGORIES) {
    const vals = pool.map((ch) => ch?.stats?.[cat.key] ?? 50).sort((a, b) => a - b);
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const p75 = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.75))];
    out[cat.key] = { mean, p75 };
  }
  return out;
}

function scoreAbilityKit(char) {
  const fx = getAbilityFx(char);
  let bonus = 0;
  if (fx.immortalRounds > 0) bonus += 7 + fx.immortalRounds * 2;
  if (fx.deathSave) bonus += 6;
  if (fx.trueDmg > 0) bonus += Math.min(8, fx.trueDmg * 0.09);
  if (fx.silenceRounds > 0) bonus += Math.min(6.5, fx.silenceRounds * 3.0);
  if (fx.shieldHp >= 140) bonus += Math.min(6, fx.shieldHp * 0.024);
  if (fx.counterPct >= 0.25) bonus += Math.min(5.5, fx.counterPct * 12);
  if (fx.copyPct > 0) bonus += Math.min(5, fx.copyPct * 8);
  if (fx.bonusDmg >= 65) bonus += Math.min(5, (fx.bonusDmg - 40) * 0.06);
  if (fx.multiHit >= 2) bonus += Math.min(4.5, (fx.multiHit - 1) * 1.6);
  if (fx.healFlat >= 110) bonus += Math.min(4.5, fx.healFlat * 0.025);
  if (fx.lifestealPct >= 0.22) bonus += 3;
  if (fx.weakenPct >= 0.18) bonus += 2.5;
  if (fx.dot) bonus += Math.min(4, (fx.dot.dmg * fx.dot.rounds) * 0.04);
  if (fx.buffAtk >= 0.12) bonus += 2.5;
  if (fx.critForce) bonus += 2.5;
  if (fx.selfCostPct >= 0.10) bonus -= fx.selfCostPct * 18;
  // Center around typical mid-tier ability kit (~5.5 pts) so ordinary abilities don't steal peak stat slots
  return clamp(bonus - 5.5, -5, 16);
}

function calcSynergyGain(char, currentSlots) {
  if (!currentSlots || !char?.animeId) return 0;
  const count = Object.values(currentSlots).filter((ch) => ch && ch.animeId === char.animeId).length;
  if (count <= 0) return 0;
  // 2nd/3rd/4th hero from same universe gives +3% synergy bonus (capped at 12%)
  if (count >= 4) return 0.5;
  return 4.0 + Math.min(1.5, count * 0.5);
}

function scoreMasterSlot(char, catKey, currentSlots, baselines) {
  const st = char?.stats || {};
  const val = st[catKey] ?? 50;
  const base = baselines[catKey] || DEFAULT_STAT_BASELINES[catKey];
  const impact = {
    abl: 1.08,
    wil: 1.05,
    str: 1.05,
    sta: 1.02,
    spd: 1.0,
    agi: 0.98,
    iq: 0.95,
    lck: 0.94
  };
  let score = (val - base.mean * 0.65) * (impact[catKey] || 1);
  if (catKey === 'abl') score += scoreAbilityKit(char) * 0.55;
  if (catKey === 'lck') {
    if (val >= 100) score += 20;
    else if (val >= 95) score += 14;
    else if (val >= 92) score += 10;
    else if (val <= 34) score -= 12;
  }
  score += calcSynergyGain(char, currentSlots) * 0.5;
  return score;
}

function scoreOtakuSlot(char, catKey, currentSlots, openCount, baselines) {
  const st = char?.stats || {};
  const val = st[catKey] ?? 50;
  const base = baselines[catKey] || DEFAULT_STAT_BASELINES[catKey];

  // Combat importance weights based on simulateBattle baseScale, HP formula, crit/dodge, and ability power
  const impact = {
    abl: 1.15,
    str: 1.11,
    wil: 1.10,
    sta: 1.09,
    spd: 1.03,
    agi: 1.00,
    iq: 0.97,
    lck: 0.96
  };

  // Dynamic reservation: with many open slots left, expect to draft closer to p75 than mean in remaining turns
  const reserveFactor = clamp((openCount - 2) / 6, 0, 1);
  const expectedFuture = base.mean + (base.p75 - base.mean) * (0.28 * reserveFactor);
  const marginalValue = val - expectedFuture;

  let score = marginalValue * (impact[catKey] || 1);

  // Small extra pull toward higher absolute stat so late-round ties break in favor of stronger raw rounds
  score += val * 0.14;

  // Real kit impact when placed into ABL slot (does not drown out +20 specialists in IQ/AGI/STR/LCK)
  if (catKey === 'abl') {
    score += scoreAbilityKit(char);
    // Reserve ABL slot if many rounds remain and this hero's ABL is mediocre
    if (openCount >= 5 && val < base.mean + 6 && scoreAbilityKit(char) < 4) {
      score -= 6;
    }
  }

  // Exact Luck round / Miracle Save / Jinx thresholds from simulateBattle
  if (catKey === 'lck') {
    if (val >= 100) score += 28; // Guaranteed 1 HP miracle save + guaranteed jackpot + 1.32x crit
    else if (val >= 95) score += 20; // Guaranteed jackpot + 45% miracle save
    else if (val >= 92) score += 14; // 45% miracle save + high jackpot
    else if (val >= 82) score += 7;
    else if (val <= 34) score -= 18; // Cursed Luck triggers -42 dmg jinx
  }

  // Avoid burning high-leverage slots (WIL, STR, STA) early on weak characters
  if (openCount >= 4 && (catKey === 'wil' || catKey === 'str' || catKey === 'sta') && val < base.mean - 8) {
    score -= (base.mean - val) * 0.25;
  }

  // Respect extreme peak stat: heavily penalize throwing a 90+ specialist into a much weaker slot
  const charMax = Math.max(...CATEGORIES.map((c) => st[c.key] ?? 0));
  if (charMax >= 88 && val < charMax - 14) {
    score -= (charMax - val) * 0.32;
  }

  // Anime synergy value (subtle enough not to ruin a great stat fit)
  score += calcSynergyGain(char, currentSlots);

  return score;
}

export function pickBotSlot(char, openCategories, difficulty = 'tactic', currentSlots = null, pool = null) {
  if (!Array.isArray(openCategories) || !openCategories.length) return null;
  if (openCategories.length === 1) return openCategories[0];

  const baselines = computePoolBaselines(pool);

  if (difficulty === 'novice') {
    // Новичок (нуб): mostly random, occasionally picks from weaker slots
    if (Math.random() < 0.72) {
      return openCategories[Math.floor(Math.random() * openCategories.length)];
    }
    const worstFirst = [...openCategories].sort((a, b) => (char?.stats?.[a] ?? 0) - (char?.stats?.[b] ?? 0));
    const slice = worstFirst.slice(0, Math.min(3, worstFirst.length));
    return slice[Math.floor(Math.random() * slice.length)];
  }

  if (difficulty === 'otaku') {
    const openCount = openCategories.length;
    const smart = [...openCategories].sort(
      (a, b) =>
        scoreOtakuSlot(char, b, currentSlots, openCount, baselines) -
        scoreOtakuSlot(char, a, currentSlots, openCount, baselines)
    );
    return smart[0];
  }

  if (difficulty === 'master') {
    const ranked = [...openCategories].sort(
      (a, b) =>
        scoreMasterSlot(char, b, currentSlots, baselines) -
        scoreMasterSlot(char, a, currentSlots, baselines)
    );
    const bestScore = scoreMasterSlot(char, ranked[0], currentSlots, baselines);
    const secondScore = scoreMasterSlot(char, ranked[1], currentSlots, baselines);
    if (ranked.length >= 2 && secondScore >= bestScore - 6 && Math.random() < 0.14) {
      return ranked[1];
    }
    return ranked[0];
  }

  // Мидл (tactic): plays rationally, never throws away huge stats randomly
  const ranked = [...openCategories].sort((a, b) => {
    const sa = (char?.stats?.[a] ?? 0) - (a === 'lck' && (char?.stats?.lck ?? 55) <= 34 ? 14 : 0);
    const sb = (char?.stats?.[b] ?? 0) - (b === 'lck' && (char?.stats?.lck ?? 55) <= 34 ? 14 : 0);
    return sb - sa;
  });
  const topVal = char?.stats?.[ranked[0]] ?? 0;
  const secondVal = char?.stats?.[ranked[1]] ?? 0;
  // Never dump a character into a drastically weaker slot; only deviate to 2nd best if close
  if (Math.random() < 0.65 || topVal - secondVal > 12) return ranked[0];
  return ranked[1];
}
