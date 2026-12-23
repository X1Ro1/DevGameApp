import { buildRoundDialogue } from './dialogues.js';

export const CATEGORIES = [
  { key: 'str', label: 'Сила', short: 'СИЛ', icon: 'str', color: '#ff4c1f', desc: 'Разрушительная мощь ударов' },
  { key: 'spd', label: 'Скорость', short: 'СКР', icon: 'spd', color: '#f4d000', desc: 'Инициатива и темп атак' },
  { key: 'agi', label: 'Ловкость', short: 'ЛОВ', icon: 'agi', color: '#a8e024', desc: 'Уклонение, реакция и точность' },
  { key: 'abl', label: 'Способность', short: 'СПС', icon: 'abl', color: '#f3f1ea', desc: 'Козырная техника и эффект' },
  { key: 'iq',  label: 'IQ', short: 'IQ', icon: 'iq', color: '#d4d8df', desc: 'Стратегия, расчёт и криты' },
  { key: 'sta', label: 'Выносливость', short: 'ВЫН', icon: 'sta', color: '#e68c2e', desc: 'Запас HP и стойкость в бою' },
  { key: 'wil', label: 'Воля', short: 'ВОЛ', icon: 'wil', color: '#ffd900', desc: 'Боевой дух и решающий раунд' }
];

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

export const BATTLE_ORDER = ['spd', 'str', 'agi', 'iq', 'abl', 'sta', 'wil'];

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
  const base = 1120 + Math.round(sta * 7.6 + wil * 1.4);
  return Math.round(base * (1 + synergyBonusPct * 0.004));
}

export function calcPowerRating(rawStats, synergyBonusPct = 0) {
  const sum =
    rawStats.str * 1.05 +
    rawStats.spd * 1.0 +
    rawStats.agi * 0.95 +
    rawStats.abl * 1.15 +
    rawStats.iq * 0.9 +
    rawStats.sta * 1.0 +
    (rawStats.wil ?? 60) * 0.95;
  const avg = sum / 7.0;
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
    lines.push(`Равная стычка в категории «${CATEGORY_MAP[catKey]?.label || catKey}» — оба бойца обменялись ударами!`);
  } else {
    switch (catKey) {
      case 'spd':
        lines.push(`${winChar.nameRu} приносит ${winName} молниеносную инициативу и наносит ${dmg} урона!`);
        break;
      case 'str':
        lines.push(`Мощь ${winChar.nameRu} пробивает оборону ${loserName}! ${dmg} сокрушительного урона!`);
        break;
      case 'agi':
        lines.push(`${winChar.nameRu} уходит от атаки и проводит молниеносную контратаку на ${dmg} HP!`);
        break;
      case 'iq':
        lines.push(`${winChar.nameRu} просчитал ход ${loserName} заранее — тактический удар на ${dmg}!`);
        break;
      case 'abl':
        lines.push(`КОЗЫРЬ: ${winChar.nameRu} активирует «${winChar.ability.name}» — ${dmg} урона!`);
        break;
      case 'sta':
        lines.push(`Битва на истощение: стойкость ${winChar.nameRu} выдерживает шквал и отнимает ${dmg} HP!`);
        break;
      case 'wil':
        lines.push(`СТОЛКНОВЕНИЕ ВОЛИ: дух ${winChar.nameRu} оказывается сильнее — ${dmg} решающего урона!`);
        break;
      default:
        lines.push(`${winName} перехватывает финал и сносит ${dmg} HP!`);
    }
  }

  if (flags.streakBreak) lines.push(`ПЕРЕХВАТ! ${winName} сбивает серию соперника!`);
  else if (flags.winStreak >= 2) lines.push(`СЕРИЯ ×${flags.winStreak}! ${winName} давит по темпу!`);
  if ((winner === 1 && crit1) || (winner === 2 && crit2)) lines.push('КРИТИЧЕСКИЙ УДАР!');
  return lines;
}

export function simulateBattle(p1Input, p2Input, options = {}) {
  const seed = options.seed ?? Math.floor(Math.random() * 2147483647);
  const rng = createRng(seed);

  const p1Name = p1Input.name || 'Игрок 1';
  const p2Name = p2Input.name || 'Игрок 2';
  const p1Slots = p1Input.slots;
  const p2Slots = p2Input.slots;

  const raw1 = getBuildStats(p1Slots);
  const raw2 = getBuildStats(p2Slots);
  const syn1 = calcSynergy(p1Slots);
  const syn2 = calcSynergy(p2Slots);

  const maxHp1 = calcMaxHp(raw1, syn1.bonusPct);
  const maxHp2 = calcMaxHp(raw2, syn2.bonusPct);
  const power1 = calcPowerRating(raw1, syn1.bonusPct);
  const power2 = calcPowerRating(raw2, syn2.bonusPct);

  const ab1 = p1Slots.abl?.ability || { name: 'Удар', type: 'burst', desc: '' };
  const ab2 = p2Slots.abl?.ability || { name: 'Удар', type: 'burst', desc: '' };

  let hp1 = maxHp1;
  let hp2 = maxHp2;
  let shield1 = ab1.type === 'shield' ? 0.16 : 0;
  let shield2 = ab2.type === 'shield' ? 0.16 : 0;
  let buff1 = 0;
  let buff2 = 0;
  let willUsed1 = false;
  let willUsed2 = false;
  let roundsWon1 = 0;
  let roundsWon2 = 0;
  let streak1 = 0;
  let streak2 = 0;
  let bestStreak1 = 0;
  let bestStreak2 = 0;

  const rounds = [];

  for (let i = 0; i < BATTLE_ORDER.length; i++) {
    const catKey = BATTLE_ORDER[i];
    const cat = CATEGORY_MAP[catKey];
    const c1 = p1Slots[catKey];
    const c2 = p2Slots[catKey];

    const comeback1 = hp1 > 0 && hp1 <= maxHp1 * 0.38;
    const comeback2 = hp2 > 0 && hp2 <= maxHp2 * 0.38;

    const mult1 = 1 + syn1.bonusPct * 0.008 + buff1;
    const mult2 = 1 + syn2.bonusPct * 0.008 + buff2;

    let haxEdge1 = 0;
    let haxEdge2 = 0;
    const triggers = [];
    const subEvents = [];

    // Passive hax reality-glitch before roll in IQ / STA rounds
    if (catKey === 'iq' || catKey === 'sta') {
      if (ab1.type === 'hax' && rng() < 0.38) {
        haxEdge1 = 5 + Math.floor(rng() * 5);
        triggers.push({ side: 1, name: ab1.name, type: 'hax', text: `Сбой правил (${p1Slots.abl.nameRu}): +${haxEdge1} к расчёту!` });
        subEvents.push({ kind: 'hax', side: 1, targetSide: 1, value: haxEdge1, label: `Сбой +${haxEdge1}` });
      }
      if (ab2.type === 'hax' && rng() < 0.38) {
        haxEdge2 = 5 + Math.floor(rng() * 5);
        triggers.push({ side: 2, name: ab2.name, type: 'hax', text: `Сбой правил (${p2Slots.abl.nameRu}): +${haxEdge2} к расчёту!` });
        subEvents.push({ kind: 'hax', side: 2, targetSide: 2, value: haxEdge2, label: `Сбой +${haxEdge2}` });
      }
    }

    const eff1 = Math.round(raw1[catKey] * mult1 + (comeback1 ? 5 : 0) + haxEdge1 + (rng() * 9 - 4.5));
    const eff2 = Math.round(raw2[catKey] * mult2 + (comeback2 ? 5 : 0) + haxEdge2 + (rng() * 9 - 4.5));

    const iqCritChance1 = clamp(
      0.08 + raw1.iq * 0.0019 + (ab1.type === 'crit' ? 0.18 : 0) + (ab1.type === 'mind' ? 0.11 : 0) + (comeback1 ? 0.08 : 0),
      0.06,
      0.46
    );
    const iqCritChance2 = clamp(
      0.08 + raw2.iq * 0.0019 + (ab2.type === 'crit' ? 0.18 : 0) + (ab2.type === 'mind' ? 0.11 : 0) + (comeback2 ? 0.08 : 0),
      0.06,
      0.46
    );

    const diff = eff1 - eff2;
    let winner = 0;
    if (diff > 2) winner = 1;
    else if (diff < -2) winner = 2;

    const prevStreak1 = streak1;
    const prevStreak2 = streak2;
    let streakBreak = false;
    let winStreak = 0;

    if (winner === 1) {
      streak1 += 1;
      streak2 = 0;
      bestStreak1 = Math.max(bestStreak1, streak1);
      if (prevStreak2 >= 2) streakBreak = true;
      winStreak = streak1;
    } else if (winner === 2) {
      streak2 += 1;
      streak1 = 0;
      bestStreak2 = Math.max(bestStreak2, streak2);
      if (prevStreak1 >= 2) streakBreak = true;
      winStreak = streak2;
    } else {
      streak1 = 0;
      streak2 = 0;
    }

    if (comeback1 && i > 0) {
      subEvents.push({ kind: 'comeback', side: 1, targetSide: 1, value: 0, label: 'НА ПРЕДЕЛЕ' });
    }
    if (comeback2 && i > 0) {
      subEvents.push({ kind: 'comeback', side: 2, targetSide: 2, value: 0, label: 'НА ПРЕДЕЛЕ' });
    }

    let dmgTo1 = 0;
    let dmgTo2 = 0;
    let heal1 = 0;
    let heal2 = 0;
    let crit1 = false;
    let crit2 = false;
    let dodge1 = false;
    let dodge2 = false;
    let parry1 = false;
    let parry2 = false;
    let multiHit = false;

    const baseScale = catKey === 'abl' ? 215 : catKey === 'wil' ? 210 : catKey === 'str' ? 190 : 162;
    const advantageBonus = Math.min(Math.abs(diff) * 4.2, 230);
    const momentumMult = winStreak >= 2 ? 1 + Math.min(0.12, (winStreak - 1) * 0.05) : 1;

    if (winner === 1) {
      roundsWon1++;
      crit1 = rng() < iqCritChance1;
      dmgTo2 = (baseScale + advantageBonus + raw1[catKey] * 1.1) * momentumMult;
      dmgTo1 = 38 + raw2[catKey] * 0.56;
      if (streakBreak) {
        dmgTo2 += 38;
        subEvents.push({ kind: 'streak', side: 1, targetSide: 2, value: 38, label: 'ПЕРЕХВАТ!' });
      }
      if (crit1) dmgTo2 *= 1.26;
    } else if (winner === 2) {
      roundsWon2++;
      crit2 = rng() < iqCritChance2;
      dmgTo1 = (baseScale + advantageBonus + raw2[catKey] * 1.1) * momentumMult;
      dmgTo2 = 38 + raw1[catKey] * 0.56;
      if (streakBreak) {
        dmgTo1 += 38;
        subEvents.push({ kind: 'streak', side: 2, targetSide: 1, value: 38, label: 'ПЕРЕХВАТ!' });
      }
      if (crit2) dmgTo1 *= 1.26;
    } else {
      dmgTo1 = 98 + raw2[catKey] * 0.85;
      dmgTo2 = 98 + raw1[catKey] * 0.85;
    }

    // Dodge / Parry reactions (especially on AGI round and close clashes)
    if (catKey === 'agi' || (catKey !== 'abl' && catKey !== 'iq' && Math.abs(diff) <= 14)) {
      const defSide = winner === 1 ? 2 : winner === 2 ? 1 : 0;
      if (defSide > 0) {
        const defAgi = defSide === 1 ? raw1.agi : raw2.agi;
        const atkSpd = defSide === 1 ? raw2.spd : raw1.spd;
        const dodgeChance = catKey === 'agi'
          ? clamp(0.14 + (defAgi - atkSpd) * 0.004, 0.08, 0.34)
          : clamp(0.04 + (defAgi - 68) * 0.003, 0.02, 0.14);
        if (rng() < dodgeChance) {
          const isParry = rng() < 0.42;
          if (defSide === 1) {
            if (isParry) {
              parry1 = true;
              dmgTo1 *= 0.62;
              const riposte = roundNum(40 + raw1.agi * 0.45);
              dmgTo2 += riposte;
              multiHit = true;
              triggers.push({ side: 1, name: 'Парирование', type: 'counter', text: `ПАРИРОВАНИЕ ${c1.nameRu}! Ответный удар ${riposte}!` });
              subEvents.push({ kind: 'parry', side: 1, targetSide: 2, value: riposte, label: `ПАРИРОВАНИЕ ${riposte}` });
            } else {
              dodge1 = true;
              dmgTo1 *= 0.5;
              triggers.push({ side: 1, name: 'Уклонение', type: 'agi', text: `УКЛОНЕНИЕ! ${c1.nameRu} уходит от половины урона!` });
              subEvents.push({ kind: 'dodge', side: 1, targetSide: 1, value: 0, label: 'УКЛОНЕНИЕ!' });
            }
          } else {
            if (isParry) {
              parry2 = true;
              dmgTo2 *= 0.62;
              const riposte = roundNum(40 + raw2.agi * 0.45);
              dmgTo1 += riposte;
              multiHit = true;
              triggers.push({ side: 2, name: 'Парирование', type: 'counter', text: `ПАРИРОВАНИЕ ${c2.nameRu}! Ответный удар ${riposte}!` });
              subEvents.push({ kind: 'parry', side: 2, targetSide: 1, value: riposte, label: `ПАРИРОВАНИЕ ${riposte}` });
            } else {
              dodge2 = true;
              dmgTo2 *= 0.5;
              triggers.push({ side: 2, name: 'Уклонение', type: 'agi', text: `УКЛОНЕНИЕ! ${c2.nameRu} уходит от половины урона!` });
              subEvents.push({ kind: 'dodge', side: 2, targetSide: 2, value: 0, label: 'УКЛОНЕНИЕ!' });
            }
          }
        }
      }
    }

    // Apply signature ability triggers dramatically on the Ability round
    if (catKey === 'abl') {
      const applyMainAbility = (side, ab, selfRaw, foeRaw) => {
        const isOne = side === 1;
        const name = isOne ? p1Name : p2Name;
        const ch = isOne ? c1 : c2;
        switch (ab.type) {
          case 'burst': {
            const extra = 86 + selfRaw.abl * 1.22;
            if (isOne) dmgTo2 += extra; else dmgTo1 += extra;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Взрывной урон +${roundNum(extra)}!` });
            subEvents.push({ kind: 'burst', side, targetSide: isOne ? 2 : 1, value: roundNum(extra), label: `ВЗРЫВ +${roundNum(extra)}` });
            break;
          }
          case 'shield': {
            if (isOne) { dmgTo1 *= 0.4; shield1 = Math.max(shield1, 0.24); }
            else { dmgTo2 *= 0.4; shield2 = Math.max(shield2, 0.24); }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Барьер поглотил 60% урона!` });
            subEvents.push({ kind: 'shield', side, targetSide: side, value: 60, label: 'БАРЬЕР 60%' });
            break;
          }
          case 'blitz': {
            const extra = 62 + selfRaw.spd * 1.05;
            if (isOne) dmgTo2 += extra; else dmgTo1 += extra;
            multiHit = true;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Двойной блиц +${roundNum(extra)}!` });
            subEvents.push({ kind: 'blitz', side, targetSide: isOne ? 2 : 1, value: roundNum(extra), label: `БЛИЦ +${roundNum(extra)}` });
            break;
          }
          case 'mind': {
            const extra = 55 + selfRaw.iq * 1.15;
            if (isOne) { dmgTo2 += extra; dmgTo1 *= 0.72; }
            else { dmgTo1 += extra; dmgTo2 *= 0.72; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Расчёт пробил защиту +${roundNum(extra)}!` });
            subEvents.push({ kind: 'mind', side, targetSide: isOne ? 2 : 1, value: roundNum(extra), label: `ПРОСЧЁТ +${roundNum(extra)}` });
            break;
          }
          case 'hax': {
            const swing = 82 + (selfRaw.abl * 0.85) + Math.floor(rng() * 105);
            if (isOne) { dmgTo2 += swing; dmgTo1 *= 0.78; }
            else { dmgTo1 += swing; dmgTo2 *= 0.78; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Искажение правил +${roundNum(swing)}!` });
            subEvents.push({ kind: 'hax', side, targetSide: isOne ? 2 : 1, value: roundNum(swing), label: `АБСОЛЮТ +${roundNum(swing)}` });
            break;
          }
          case 'summon': {
            const extra = 58 + (selfRaw.abl + selfRaw.sta) * 0.54;
            if (isOne) dmgTo2 += extra; else dmgTo1 += extra;
            multiHit = true;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Шквал призыва +${roundNum(extra)}!` });
            subEvents.push({ kind: 'summon', side, targetSide: isOne ? 2 : 1, value: roundNum(extra), label: `ПРИЗЫВ +${roundNum(extra)}` });
            break;
          }
          case 'drain': {
            const steal = 84 + selfRaw.abl * 0.82;
            if (isOne) { dmgTo2 += steal * 0.65; heal1 += steal; }
            else { dmgTo1 += steal * 0.65; heal2 += steal; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Поглощение +${roundNum(steal)} HP!` });
            subEvents.push({ kind: 'drain', side, targetSide: side, value: roundNum(steal), label: `ВАМПИРИЗМ +${roundNum(steal)}` });
            break;
          }
          case 'regen': {
            const h = 115 + selfRaw.sta * 1.1;
            if (isOne) heal1 += h; else heal2 += h;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Регенерация +${roundNum(h)} HP!` });
            subEvents.push({ kind: 'regen', side, targetSide: side, value: roundNum(h), label: `РЕГЕН +${roundNum(h)}` });
            break;
          }
          case 'counter': {
            const ref = 76 + foeRaw.str * 0.85;
            if (isOne) { dmgTo2 += ref; dmgTo1 *= 0.7; }
            else { dmgTo1 += ref; dmgTo2 *= 0.7; }
            multiHit = true;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Контратака +${roundNum(ref)}!` });
            subEvents.push({ kind: 'counter', side, targetSide: isOne ? 2 : 1, value: roundNum(ref), label: `КОНТРА +${roundNum(ref)}` });
            break;
          }
          case 'crit': {
            const extra = 68 + selfRaw.agi * 0.96;
            if (isOne) { dmgTo2 += extra; crit1 = true; }
            else { dmgTo1 += extra; crit2 = true; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Точный крит в слабое место!` });
            subEvents.push({ kind: 'burst', side, targetSide: isOne ? 2 : 1, value: roundNum(extra), label: `СЛАБОЕ МЕСТО +${roundNum(extra)}` });
            break;
          }
          case 'buff': {
            if (isOne) { buff1 += 0.14; dmgTo2 += 56; }
            else { buff2 += 0.14; dmgTo1 += 56; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Пробуждение +14% к статам!` });
            subEvents.push({ kind: 'comeback', side, targetSide: side, value: 14, label: 'ПРОБУЖДЕНИЕ +14%' });
            break;
          }
          case 'will': {
            const h = 100 + selfRaw.sta * 0.85;
            if (isOne) { heal1 += h; buff1 += 0.11; }
            else { heal2 += h; buff2 += 0.11; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Несгибаемая воля (+${roundNum(h)} HP)!` });
            subEvents.push({ kind: 'regen', side, targetSide: side, value: roundNum(h), label: `ВОЛЯ +${roundNum(h)}` });
            break;
          }
          default:
            triggers.push({ side, name: ab.name, type: ab.type, text: `${name}: ${ab.name}` });
        }
      };

      applyMainAbility(1, ab1, raw1, raw2);
      applyMainAbility(2, ab2, raw2, raw1);
    } else {
      // Lively passive triggers across regular rounds for all archetypes
      if (ab1.type === 'blitz' && catKey === 'spd') {
        const extra = 42 + raw1.spd * 0.42;
        dmgTo2 += extra;
        multiHit = true;
        triggers.push({ side: 1, name: ab1.name, type: 'blitz', text: `Двойной блиц ${p1Slots.abl.nameRu}: +${roundNum(extra)}!` });
        subEvents.push({ kind: 'blitz', side: 1, targetSide: 2, value: roundNum(extra), label: `2-й удар +${roundNum(extra)}` });
      }
      if (ab2.type === 'blitz' && catKey === 'spd') {
        const extra = 42 + raw2.spd * 0.42;
        dmgTo1 += extra;
        multiHit = true;
        triggers.push({ side: 2, name: ab2.name, type: 'blitz', text: `Двойной блиц ${p2Slots.abl.nameRu}: +${roundNum(extra)}!` });
        subEvents.push({ kind: 'blitz', side: 2, targetSide: 1, value: roundNum(extra), label: `2-й удар +${roundNum(extra)}` });
      }

      if (ab1.type === 'burst' && catKey === 'str' && winner === 1) {
        const extra = 38 + raw1.abl * 0.36;
        dmgTo2 += extra;
        triggers.push({ side: 1, name: ab1.name, type: 'burst', text: `Перегрузка ${p1Slots.abl.nameRu}: +${roundNum(extra)}!` });
        subEvents.push({ kind: 'burst', side: 1, targetSide: 2, value: roundNum(extra), label: `ПЕРЕГРУЗКА +${roundNum(extra)}` });
      }
      if (ab2.type === 'burst' && catKey === 'str' && winner === 2) {
        const extra = 38 + raw2.abl * 0.36;
        dmgTo1 += extra;
        triggers.push({ side: 2, name: ab2.name, type: 'burst', text: `Перегрузка ${p2Slots.abl.nameRu}: +${roundNum(extra)}!` });
        subEvents.push({ kind: 'burst', side: 2, targetSide: 1, value: roundNum(extra), label: `ПЕРЕГРУЗКА +${roundNum(extra)}` });
      }

      if (ab1.type === 'counter' && winner === 2 && !parry1 && rng() < 0.55) {
        const ref = 48 + raw1.abl * 0.48;
        dmgTo2 += ref;
        multiHit = true;
        triggers.push({ side: 1, name: ab1.name, type: 'counter', text: `Контратака ${p1Slots.abl.nameRu}: ${roundNum(ref)}!` });
        subEvents.push({ kind: 'counter', side: 1, targetSide: 2, value: roundNum(ref), label: `КОНТРА +${roundNum(ref)}` });
      }
      if (ab2.type === 'counter' && winner === 1 && !parry2 && rng() < 0.55) {
        const ref = 48 + raw2.abl * 0.48;
        dmgTo1 += ref;
        multiHit = true;
        triggers.push({ side: 2, name: ab2.name, type: 'counter', text: `Контратака ${p2Slots.abl.nameRu}: ${roundNum(ref)}!` });
        subEvents.push({ kind: 'counter', side: 2, targetSide: 1, value: roundNum(ref), label: `КОНТРА +${roundNum(ref)}` });
      }

      if (ab1.type === 'drain' && (catKey === 'str' || catKey === 'sta') && winner === 1 && hp1 < maxHp1 * 0.92) {
        const sip = 34 + raw1.abl * 0.28;
        heal1 += sip;
        triggers.push({ side: 1, name: ab1.name, type: 'drain', text: `Поглощение ${p1Slots.abl.nameRu}: +${roundNum(sip)} HP` });
        subEvents.push({ kind: 'drain', side: 1, targetSide: 1, value: roundNum(sip), label: `+${roundNum(sip)} HP` });
      }
      if (ab2.type === 'drain' && (catKey === 'str' || catKey === 'sta') && winner === 2 && hp2 < maxHp2 * 0.92) {
        const sip = 34 + raw2.abl * 0.28;
        heal2 += sip;
        triggers.push({ side: 2, name: ab2.name, type: 'drain', text: `Поглощение ${p2Slots.abl.nameRu}: +${roundNum(sip)} HP` });
        subEvents.push({ kind: 'drain', side: 2, targetSide: 2, value: roundNum(sip), label: `+${roundNum(sip)} HP` });
      }

      if (ab1.type === 'regen' && i >= 2 && hp1 < maxHp1 * 0.88) {
        const h = 42 + raw1.sta * 0.34;
        heal1 += h;
        triggers.push({ side: 1, name: ab1.name, type: 'regen', text: `Реген ${p1Slots.abl.nameRu}: +${roundNum(h)} HP` });
        subEvents.push({ kind: 'regen', side: 1, targetSide: 1, value: roundNum(h), label: `РЕГЕН +${roundNum(h)}` });
      }
      if (ab2.type === 'regen' && i >= 2 && hp2 < maxHp2 * 0.88) {
        const h = 42 + raw2.sta * 0.34;
        heal2 += h;
        triggers.push({ side: 2, name: ab2.name, type: 'regen', text: `Реген ${p2Slots.abl.nameRu}: +${roundNum(h)} HP` });
        subEvents.push({ kind: 'regen', side: 2, targetSide: 2, value: roundNum(h), label: `РЕГЕН +${roundNum(h)}` });
      }

      if (ab1.type === 'mind' && catKey === 'iq') {
        dmgTo1 *= 0.78;
        triggers.push({ side: 1, name: ab1.name, type: 'mind', text: `Просчёт ${p1Slots.abl.nameRu}: -22% входящего урона!` });
        subEvents.push({ kind: 'mind', side: 1, targetSide: 1, value: 22, label: 'ПРОСЧЁТ -22%' });
      }
      if (ab2.type === 'mind' && catKey === 'iq') {
        dmgTo2 *= 0.78;
        triggers.push({ side: 2, name: ab2.name, type: 'mind', text: `Просчёт ${p2Slots.abl.nameRu}: -22% входящего урона!` });
        subEvents.push({ kind: 'mind', side: 2, targetSide: 2, value: 22, label: 'ПРОСЧЁТ -22%' });
      }

      if (ab1.type === 'summon' && (catKey === 'str' || catKey === 'agi') && rng() < 0.48) {
        const assist = 36 + raw1.abl * 0.34;
        dmgTo2 += assist;
        multiHit = true;
        triggers.push({ side: 1, name: ab1.name, type: 'summon', text: `Ассист призыва ${p1Slots.abl.nameRu}: +${roundNum(assist)}!` });
        subEvents.push({ kind: 'summon', side: 1, targetSide: 2, value: roundNum(assist), label: `АССИСТ +${roundNum(assist)}` });
      }
      if (ab2.type === 'summon' && (catKey === 'str' || catKey === 'agi') && rng() < 0.48) {
        const assist = 36 + raw2.abl * 0.34;
        dmgTo1 += assist;
        multiHit = true;
        triggers.push({ side: 2, name: ab2.name, type: 'summon', text: `Ассист призыва ${p2Slots.abl.nameRu}: +${roundNum(assist)}!` });
        subEvents.push({ kind: 'summon', side: 2, targetSide: 1, value: roundNum(assist), label: `АССИСТ +${roundNum(assist)}` });
      }

      if (ab1.type === 'buff' && dmgTo1 >= 150 && buff1 < 0.22) {
        buff1 += 0.04;
        subEvents.push({ kind: 'comeback', side: 1, targetSide: 1, value: 4, label: 'РАЗГОН +4%' });
      }
      if (ab2.type === 'buff' && dmgTo2 >= 150 && buff2 < 0.22) {
        buff2 += 0.04;
        subEvents.push({ kind: 'comeback', side: 2, targetSide: 2, value: 4, label: 'РАЗГОН +4%' });
      }
    }

    // Apply passive shields and record visible blocked amount
    const rawDmgTo1 = dmgTo1;
    const rawDmgTo2 = dmgTo2;
    dmgTo1 = roundNum(dmgTo1 * (1 - shield1));
    dmgTo2 = roundNum(dmgTo2 * (1 - shield2));
    const blocked1 = Math.max(0, roundNum(rawDmgTo1 - dmgTo1));
    const blocked2 = Math.max(0, roundNum(rawDmgTo2 - dmgTo2));
    if (blocked1 >= 24 && catKey !== 'abl') {
      subEvents.push({ kind: 'shield', side: 1, targetSide: 1, value: blocked1, label: `БЛОК -${blocked1}` });
    }
    if (blocked2 >= 24 && catKey !== 'abl') {
      subEvents.push({ kind: 'shield', side: 2, targetSide: 2, value: blocked2, label: `БЛОК -${blocked2}` });
    }

    heal1 = roundNum(heal1);
    heal2 = roundNum(heal2);

    hp1 = clamp(hp1 - dmgTo1 + heal1, 0, maxHp1);
    hp2 = clamp(hp2 - dmgTo2 + heal2, 0, maxHp2);

    // Willpower second wind prevents an early KO once!
    if (hp1 <= 0 && !willUsed1 && ab1.type === 'will') {
      willUsed1 = true;
      hp1 = Math.max(100, Math.round(maxHp1 * 0.15));
      buff1 += 0.14;
      triggers.push({ side: 1, name: ab1.name, type: 'will', text: `ВТОРОЕ ДЫХАНИЕ! ${p1Name} выживает с ${hp1} HP!` });
      subEvents.push({ kind: 'will', side: 1, targetSide: 1, value: hp1, label: 'ВТОРОЕ ДЫХАНИЕ!' });
    }
    if (hp2 <= 0 && !willUsed2 && ab2.type === 'will') {
      willUsed2 = true;
      hp2 = Math.max(100, Math.round(maxHp2 * 0.15));
      buff2 += 0.14;
      triggers.push({ side: 2, name: ab2.name, type: 'will', text: `ВТОРОЕ ДЫХАНИЕ! ${p2Name} выживает с ${hp2} HP!` });
      subEvents.push({ kind: 'will', side: 2, targetSide: 2, value: hp2, label: 'ВТОРОЕ ДЫХАНИЕ!' });
    }

    const willSide = triggers.find((t) => t.type === 'will')?.side || 0;
    const isKoRound = hp1 <= 0 || hp2 <= 0;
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
      isKo: isKoRound
    }, rng);

    const commentary = buildRoundCommentary(catKey, winner, p1Name, p2Name, c1, c2, dmgTo1, dmgTo2, crit1, crit2, { streakBreak, winStreak });
    for (const tr of triggers) {
      commentary.push(tr.text);
    }

    rounds.push({
      roundNum: i + 1,
      category: catKey,
      categoryLabel: cat.label,
      categoryIcon: cat.icon,
      categoryColor: cat.color,
      p1Char: c1,
      p2Char: c2,
      p1Stat: raw1[catKey],
      p2Stat: raw2[catKey],
      p1Effective: eff1,
      p2Effective: eff2,
      winner,
      damageToP1: dmgTo1,
      damageToP2: dmgTo2,
      healP1: heal1,
      healP2: heal2,
      blocked1,
      blocked2,
      crit1,
      crit2,
      dodge1,
      dodge2,
      parry1,
      parry2,
      streak1,
      streak2,
      comeback1,
      comeback2,
      multiHit,
      triggers,
      subEvents,
      dialogue,
      hp1After: hp1,
      hp2After: hp2,
      commentary,
      vfx: isKoRound ? 'ko' : vfxForCategory(catKey, winner === 1 ? ab1.type : ab2.type)
    });

    if (hp1 <= 0 || hp2 <= 0) break;
  }

  // Overtime / Final Finisher if both fighters still stand
  let otCount = 0;
  while (hp1 > 0 && hp2 > 0 && otCount < 3) {
    otCount++;
    const comeback1 = hp1 <= maxHp1 * 0.38;
    const comeback2 = hp2 <= maxHp2 * 0.38;
    const roll1 = power1 * (1 + buff1) + (hp1 / maxHp1) * 16 + (comeback1 ? 4 : 0) + rng() * 15;
    const roll2 = power2 * (1 + buff2) + (hp2 / maxHp2) * 16 + (comeback2 ? 4 : 0) + rng() * 15;
    const winner = roll1 >= roll2 ? 1 : 2;
    const dmgBig = roundNum(275 + Math.abs(roll1 - roll2) * 6.2 + otCount * 115);
    const dmgSmall = roundNum(125 + otCount * 55);

    const dmgTo1 = winner === 2 ? dmgBig : dmgSmall;
    const dmgTo2 = winner === 1 ? dmgBig : dmgSmall;

    if (winner === 1) { streak1 += 1; streak2 = 0; bestStreak1 = Math.max(bestStreak1, streak1); }
    else { streak2 += 1; streak1 = 0; bestStreak2 = Math.max(bestStreak2, streak2); }

    hp1 = clamp(hp1 - dmgTo1, 0, maxHp1);
    hp2 = clamp(hp2 - dmgTo2, 0, maxHp2);

    const triggers = [];
    const subEvents = [];
    if (hp1 <= 0 && !willUsed1 && ab1.type === 'will') {
      willUsed1 = true;
      hp1 = Math.max(90, Math.round(maxHp1 * 0.14));
      buff1 += 0.16;
      triggers.push({ side: 1, name: ab1.name, type: 'will', text: `ЧУДО! ${p1Name} отказывается падать (${hp1} HP)!` });
      subEvents.push({ kind: 'will', side: 1, targetSide: 1, value: hp1, label: 'ВТОРОЕ ДЫХАНИЕ!' });
    }
    if (hp2 <= 0 && !willUsed2 && ab2.type === 'will') {
      willUsed2 = true;
      hp2 = Math.max(90, Math.round(maxHp2 * 0.14));
      buff2 += 0.16;
      triggers.push({ side: 2, name: ab2.name, type: 'will', text: `ЧУДО! ${p2Name} отказывается падать (${hp2} HP)!` });
      subEvents.push({ kind: 'will', side: 2, targetSide: 2, value: hp2, label: 'ВТОРОЕ ДЫХАНИЕ!' });
    }

    const winName = winner === 1 ? p1Name : p2Name;
    const isKo = hp1 <= 0 || hp2 <= 0;
    const lines = [
      isKo
        ? `ФИНАЛЬНЫЙ УДАР! ${winName} сокрушает соперника решающей атакой на ${winner === 1 ? dmgTo2 : dmgTo1} HP!`
        : `ОВЕРТАЙМ ${otCount}! Оба бойца на пределе — ${winName} забирает обмен ударами!`
    ];
    for (const tr of triggers) lines.push(tr.text);

    const otWillSide = triggers.find((t) => t.type === 'will')?.side || 0;
    const otDialogue = buildRoundDialogue({
      roundNum: rounds.length + 1,
      category: 'overtime',
      c1: p1Slots.wil || p1Slots.abl,
      c2: p2Slots.wil || p2Slots.abl,
      winner,
      crit1: winner === 1 && isKo,
      crit2: winner === 2 && isKo,
      dodge1: false,
      dodge2: false,
      parry1: false,
      parry2: false,
      willSide: otWillSide,
      isKo
    }, rng);

    rounds.push({
      roundNum: rounds.length + 1,
      category: 'overtime',
      categoryLabel: isKo ? 'Финальный удар' : `Овертайм ${otCount}`,
      categoryIcon: isKo ? 'burst' : 'fire',
      categoryColor: '#f4d000',
      p1Char: p1Slots.wil || p1Slots.abl,
      p2Char: p2Slots.wil || p2Slots.abl,
      p1Stat: Math.round(power1),
      p2Stat: Math.round(power2),
      p1Effective: Math.round(roll1),
      p2Effective: Math.round(roll2),
      winner,
      damageToP1: dmgTo1,
      damageToP2: dmgTo2,
      healP1: 0,
      healP2: 0,
      blocked1: 0,
      blocked2: 0,
      crit1: winner === 1 && isKo,
      crit2: winner === 2 && isKo,
      dodge1: false,
      dodge2: false,
      parry1: false,
      parry2: false,
      streak1,
      streak2,
      comeback1,
      comeback2,
      multiHit: false,
      triggers,
      subEvents,
      dialogue: otDialogue,
      hp1After: hp1,
      hp2After: hp2,
      commentary: lines,
      vfx: isKo ? 'ko' : 'clash'
    });
  }

  // Decide final winner cleanly (no boring draw)
  let winner = 1;
  let finishReason = 'ko';
  if (hp1 > 0 && hp2 <= 0) {
    winner = 1;
  } else if (hp2 > 0 && hp1 <= 0) {
    winner = 2;
  } else if (hp1 !== hp2) {
    winner = hp1 > hp2 ? 1 : 2;
    finishReason = 'hp';
  } else if (power1 !== power2) {
    winner = power1 > power2 ? 1 : 2;
    finishReason = 'rating';
  } else {
    winner = ((raw1.wil ?? 60) + raw1.spd) >= ((raw2.wil ?? 60) + raw2.spd) ? 1 : 2;
    finishReason = 'photo';
  }

  return {
    seed,
    winner,
    finishReason,
    p1: {
      name: p1Name,
      slots: p1Slots,
      rawStats: raw1,
      synergy: syn1,
      maxHp: maxHp1,
      finalHp: hp1,
      rating: power1,
      roundsWon: roundsWon1,
      bestStreak: bestStreak1,
      mvp: getMvp(p1Slots)
    },
    p2: {
      name: p2Name,
      slots: p2Slots,
      rawStats: raw2,
      synergy: syn2,
      maxHp: maxHp2,
      finalHp: hp2,
      rating: power2,
      roundsWon: roundsWon2,
      bestStreak: bestStreak2,
      mvp: getMvp(p2Slots)
    },
    rounds
  };
}

export function pickBotSlot(char, openCategories, difficulty = 'tactic') {
  if (!openCategories.length) return null;
  if (openCategories.length === 1) return openCategories[0];

  if (difficulty === 'novice') {
    return openCategories[Math.floor(Math.random() * openCategories.length)];
  }

  const ranked = [...openCategories].sort((a, b) => (char.stats[b] ?? 0) - (char.stats[a] ?? 0));

  if (difficulty === 'tactic') {
    if (Math.random() < 0.72) return ranked[0];
    return ranked[Math.min(1, ranked.length - 1)];
  }

  // 'god' difficulty: optimal open slot
  return ranked[0];
}
