export const CATEGORIES = [
  { key: 'str', label: 'Сила', short: 'СИЛ', icon: '💪', color: '#ff4d6d', desc: 'Разрушительная мощь ударов' },
  { key: 'spd', label: 'Скорость', short: 'СКР', icon: '⚡', color: '#00e5ff', desc: 'Инициатива и темп атак' },
  { key: 'agi', label: 'Ловкость', short: 'ЛОВ', icon: '🌪️', color: '#34d399', desc: 'Уклонение, реакция и точность' },
  { key: 'abl', label: 'Способность', short: 'СПС', icon: '✨', color: '#c084fc', desc: 'Козырная техника и эффект' },
  { key: 'iq',  label: 'IQ', short: 'IQ', icon: '🧠', color: '#fbbf24', desc: 'Стратегия, расчёт и криты' },
  { key: 'sta', label: 'Выносливость', short: 'ВЫН', icon: '🛡️', color: '#fb923c', desc: 'Запас HP и стойкость в бою' }
];

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));

export const BATTLE_ORDER = ['spd', 'str', 'agi', 'iq', 'abl', 'sta'];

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
  if (score >= 96) return { grade: 'SSS', color: '#ffbe0b', bg: 'rgba(255,190,11,0.18)' };
  if (score >= 90) return { grade: 'SS', color: '#ff4d94', bg: 'rgba(255,77,148,0.18)' };
  if (score >= 82) return { grade: 'S', color: '#c084fc', bg: 'rgba(192,132,252,0.18)' };
  if (score >= 72) return { grade: 'A', color: '#00e5ff', bg: 'rgba(0,229,255,0.16)' };
  if (score >= 58) return { grade: 'B', color: '#34d399', bg: 'rgba(52,211,153,0.16)' };
  if (score >= 42) return { grade: 'C', color: '#94a3b8', bg: 'rgba(148,163,184,0.16)' };
  return { grade: 'D', color: '#64748b', bg: 'rgba(100,116,139,0.16)' };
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
    counts[key] = counts[key] ? { count: counts[key].count + 1, name: ch.animeRu || ch.animeShort } : { count: 1, name: ch.animeRu || ch.animeShort };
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
  const base = 950 + Math.round(sta * 7.2);
  return Math.round(base * (1 + synergyBonusPct * 0.004));
}

export function calcPowerRating(rawStats, synergyBonusPct = 0) {
  const sum =
    rawStats.str * 1.05 +
    rawStats.spd * 1.0 +
    rawStats.agi * 0.95 +
    rawStats.abl * 1.15 +
    rawStats.iq * 0.9 +
    rawStats.sta * 1.0;
  const avg = sum / 6.05;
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
  if (catKey === 'abl') {
    if (abType === 'shield') return 'shield';
    if (abType === 'regen' || abType === 'drain') return 'heal';
    if (abType === 'blitz') return 'lightning';
    if (abType === 'mind' || abType === 'hax') return 'mind';
    return 'beam';
  }
  return 'clash';
}

function buildRoundCommentary(catKey, winner, p1Name, p2Name, c1, c2, d1, d2, crit1, crit2) {
  const lines = [];
  const loserName = winner === 1 ? p2Name : p1Name;
  const winName = winner === 1 ? p1Name : p2Name;
  const winChar = winner === 1 ? c1 : c2;
  const dmg = winner === 1 ? d2 : d1;

  if (winner === 0) {
    lines.push(`Равная стычка в категории «${CATEGORY_MAP[catKey]?.label || catKey}» — оба бойца обменялись ударами!`);
    return lines;
  }

  switch (catKey) {
    case 'spd':
      lines.push(`${winChar.nameRu} приносит ${winName} молниеносную инициативу и наносит ${dmg} урона!`);
      break;
    case 'str':
      lines.push(`Мощь ${winChar.nameRu} пробивает оборону ${loserName}! ${dmg} сокрушительного урона!`);
      break;
    case 'agi':
      lines.push(`${winChar.nameRu} уходит от атаки в стиле аниме и контратакует на ${dmg} HP!`);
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
    default:
      lines.push(`${winName} перехватывает финал и сносит ${dmg} HP!`);
  }

  if (winner === 1 && crit1) lines.push('КРИТИЧЕСКИЙ УДАР!');
  if (winner === 2 && crit2) lines.push('КРИТИЧЕСКИЙ УДАР!');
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
  let shield1 = ab1.type === 'shield' ? 0.14 : 0;
  let shield2 = ab2.type === 'shield' ? 0.14 : 0;
  let buff1 = 0;
  let buff2 = 0;
  let willUsed1 = false;
  let willUsed2 = false;
  let roundsWon1 = 0;
  let roundsWon2 = 0;

  const rounds = [];

  for (let i = 0; i < BATTLE_ORDER.length; i++) {
    const catKey = BATTLE_ORDER[i];
    const cat = CATEGORY_MAP[catKey];
    const c1 = p1Slots[catKey];
    const c2 = p2Slots[catKey];

    const mult1 = 1 + syn1.bonusPct * 0.008 + buff1;
    const mult2 = 1 + syn2.bonusPct * 0.008 + buff2;

    const eff1 = Math.round(raw1[catKey] * mult1 + (rng() * 7 - 3.5));
    const eff2 = Math.round(raw2[catKey] * mult2 + (rng() * 7 - 3.5));

    const iqCritChance1 = clamp(0.08 + raw1.iq * 0.0018 + (ab1.type === 'crit' ? 0.16 : 0) + (ab1.type === 'mind' ? 0.12 : 0), 0.06, 0.42);
    const iqCritChance2 = clamp(0.08 + raw2.iq * 0.0018 + (ab2.type === 'crit' ? 0.16 : 0) + (ab2.type === 'mind' ? 0.12 : 0), 0.06, 0.42);

    const diff = eff1 - eff2;
    let winner = 0;
    if (diff > 2) winner = 1;
    else if (diff < -2) winner = 2;

    let dmgTo1 = 0;
    let dmgTo2 = 0;
    let heal1 = 0;
    let heal2 = 0;
    let crit1 = false;
    let crit2 = false;
    const triggers = [];

    const baseScale = catKey === 'abl' ? 225 : catKey === 'str' ? 195 : 170;
    const advantageBonus = Math.min(Math.abs(diff) * 4.4, 240);

    if (winner === 1) {
      roundsWon1++;
      crit1 = rng() < iqCritChance1;
      dmgTo2 = baseScale + advantageBonus + raw1[catKey] * 1.15;
      dmgTo1 = 35 + raw2[catKey] * 0.55;
      if (crit1) dmgTo2 *= 1.28;
    } else if (winner === 2) {
      roundsWon2++;
      crit2 = rng() < iqCritChance2;
      dmgTo1 = baseScale + advantageBonus + raw2[catKey] * 1.15;
      dmgTo2 = 35 + raw1[catKey] * 0.55;
      if (crit2) dmgTo1 *= 1.28;
    } else {
      dmgTo1 = 95 + raw2[catKey] * 0.85;
      dmgTo2 = 95 + raw1[catKey] * 0.85;
    }

    // Apply signature ability triggers dramatically on the Ability round
    if (catKey === 'abl') {
      const applyMainAbility = (side, ab, selfRaw, foeRaw) => {
        const isOne = side === 1;
        const name = isOne ? p1Name : p2Name;
        const ch = isOne ? c1 : c2;
        switch (ab.type) {
          case 'burst': {
            const extra = 90 + selfRaw.abl * 1.25;
            if (isOne) dmgTo2 += extra; else dmgTo1 += extra;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Взрывной урон +${roundNum(extra)}!` });
            break;
          }
          case 'shield': {
            if (isOne) { dmgTo1 *= 0.4; shield1 = Math.max(shield1, 0.22); }
            else { dmgTo2 *= 0.4; shield2 = Math.max(shield2, 0.22); }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Барьер поглотил 60% урона!` });
            break;
          }
          case 'blitz': {
            const extra = 60 + selfRaw.spd * 1.1;
            if (isOne) dmgTo2 += extra; else dmgTo1 += extra;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Двойной блиц +${roundNum(extra)}!` });
            break;
          }
          case 'mind': {
            const extra = 55 + selfRaw.iq * 1.2;
            if (isOne) { dmgTo2 += extra; dmgTo1 *= 0.72; }
            else { dmgTo1 += extra; dmgTo2 *= 0.72; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Расчёт пробил защиту +${roundNum(extra)}!` });
            break;
          }
          case 'hax': {
            const swing = 85 + (selfRaw.abl * 0.9) + Math.floor(rng() * 110);
            if (isOne) { dmgTo2 += swing; dmgTo1 *= 0.78; }
            else { dmgTo1 += swing; dmgTo2 *= 0.78; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Искажение правил +${roundNum(swing)}!` });
            break;
          }
          case 'summon': {
            const extra = 55 + (selfRaw.abl + selfRaw.sta) * 0.55;
            if (isOne) dmgTo2 += extra; else dmgTo1 += extra;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Шквал призыва +${roundNum(extra)}!` });
            break;
          }
          case 'drain': {
            const steal = 80 + selfRaw.abl * 0.85;
            if (isOne) { dmgTo2 += steal * 0.65; heal1 += steal; }
            else { dmgTo1 += steal * 0.65; heal2 += steal; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Поглощение +${roundNum(steal)} HP!` });
            break;
          }
          case 'regen': {
            const h = 110 + selfRaw.sta * 1.1;
            if (isOne) heal1 += h; else heal2 += h;
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Регенерация +${roundNum(h)} HP!` });
            break;
          }
          case 'counter': {
            const ref = 75 + foeRaw.str * 0.85;
            if (isOne) { dmgTo2 += ref; dmgTo1 *= 0.7; }
            else { dmgTo1 += ref; dmgTo2 *= 0.7; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Контратака +${roundNum(ref)}!` });
            break;
          }
          case 'crit': {
            const extra = 70 + selfRaw.agi * 1.0;
            if (isOne) { dmgTo2 += extra; crit1 = true; }
            else { dmgTo1 += extra; crit2 = true; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Точный крит в слабое место!` });
            break;
          }
          case 'buff': {
            if (isOne) { buff1 += 0.14; dmgTo2 += 55; }
            else { buff2 += 0.14; dmgTo1 += 55; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Пробуждение +14% к статам!` });
            break;
          }
          case 'will': {
            const h = 95 + selfRaw.sta * 0.8;
            if (isOne) { heal1 += h; buff1 += 0.1; }
            else { heal2 += h; buff2 += 0.1; }
            triggers.push({ side, name: ab.name, type: ab.type, text: `${ch.nameRu}: Несгибаемая воля (+${roundNum(h)} HP)!` });
            break;
          }
          default:
            triggers.push({ side, name: ab.name, type: ab.type, text: `${name}: ${ab.name}` });
        }
      };

      applyMainAbility(1, ab1, raw1, raw2);
      applyMainAbility(2, ab2, raw2, raw1);
    } else {
      // Subtle passive triggers in regular rounds
      if (ab1.type === 'counter' && winner === 2 && rng() < 0.45) {
        const ref = 45 + raw1.abl * 0.45;
        dmgTo2 += ref;
        triggers.push({ side: 1, name: ab1.name, type: 'counter', text: `Контратака ${p1Slots.abl.nameRu}: ${roundNum(ref)}!` });
      }
      if (ab2.type === 'counter' && winner === 1 && rng() < 0.45) {
        const ref = 45 + raw2.abl * 0.45;
        dmgTo1 += ref;
        triggers.push({ side: 2, name: ab2.name, type: 'counter', text: `Контратака ${p2Slots.abl.nameRu}: ${roundNum(ref)}!` });
      }
      if (ab1.type === 'regen' && i >= 2 && hp1 < maxHp1 * 0.85) {
        const h = 38 + raw1.sta * 0.3;
        heal1 += h;
        triggers.push({ side: 1, name: ab1.name, type: 'regen', text: `Реген ${p1Slots.abl.nameRu}: +${roundNum(h)} HP` });
      }
      if (ab2.type === 'regen' && i >= 2 && hp2 < maxHp2 * 0.85) {
        const h = 38 + raw2.sta * 0.3;
        heal2 += h;
        triggers.push({ side: 2, name: ab2.name, type: 'regen', text: `Реген ${p2Slots.abl.nameRu}: +${roundNum(h)} HP` });
      }
    }

    // Apply passive shields
    dmgTo1 = roundNum(dmgTo1 * (1 - shield1));
    dmgTo2 = roundNum(dmgTo2 * (1 - shield2));
    heal1 = roundNum(heal1);
    heal2 = roundNum(heal2);

    hp1 = clamp(hp1 - dmgTo1 + heal1, 0, maxHp1);
    hp2 = clamp(hp2 - dmgTo2 + heal2, 0, maxHp2);

    // Willpower second wind prevents an early KO once!
    if (hp1 <= 0 && !willUsed1 && ab1.type === 'will') {
      willUsed1 = true;
      hp1 = Math.max(90, Math.round(maxHp1 * 0.14));
      buff1 += 0.12;
      triggers.push({ side: 1, name: ab1.name, type: 'will', text: `ВТОРОЕ ДЫХАНИЕ! ${p1Name} выживает с ${hp1} HP!` });
    }
    if (hp2 <= 0 && !willUsed2 && ab2.type === 'will') {
      willUsed2 = true;
      hp2 = Math.max(90, Math.round(maxHp2 * 0.14));
      buff2 += 0.12;
      triggers.push({ side: 2, name: ab2.name, type: 'will', text: `ВТОРОЕ ДЫХАНИЕ! ${p2Name} выживает с ${hp2} HP!` });
    }

    const commentary = buildRoundCommentary(catKey, winner, p1Name, p2Name, c1, c2, dmgTo1, dmgTo2, crit1, crit2);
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
      crit1,
      crit2,
      triggers,
      hp1After: hp1,
      hp2After: hp2,
      commentary,
      vfx: vfxForCategory(catKey, winner === 1 ? ab1.type : ab2.type)
    });

    if (hp1 <= 0 || hp2 <= 0) break;
  }

  // Overtime / Final Finisher if both fighters still stand
  let otCount = 0;
  while (hp1 > 0 && hp2 > 0 && otCount < 3) {
    otCount++;
    const roll1 = power1 * (1 + buff1) + (hp1 / maxHp1) * 18 + rng() * 14;
    const roll2 = power2 * (1 + buff2) + (hp2 / maxHp2) * 18 + rng() * 14;
    const winner = roll1 >= roll2 ? 1 : 2;
    const dmgBig = roundNum(260 + Math.abs(roll1 - roll2) * 6 + otCount * 110);
    const dmgSmall = roundNum(120 + otCount * 50);

    const dmgTo1 = winner === 2 ? dmgBig : dmgSmall;
    const dmgTo2 = winner === 1 ? dmgBig : dmgSmall;

    hp1 = clamp(hp1 - dmgTo1, 0, maxHp1);
    hp2 = clamp(hp2 - dmgTo2, 0, maxHp2);

    const triggers = [];
    if (hp1 <= 0 && !willUsed1 && ab1.type === 'will') {
      willUsed1 = true;
      hp1 = Math.max(80, Math.round(maxHp1 * 0.12));
      buff1 += 0.15;
      triggers.push({ side: 1, name: ab1.name, type: 'will', text: `ЧУДО! ${p1Name} отказывается падать (${hp1} HP)!` });
    }
    if (hp2 <= 0 && !willUsed2 && ab2.type === 'will') {
      willUsed2 = true;
      hp2 = Math.max(80, Math.round(maxHp2 * 0.12));
      buff2 += 0.15;
      triggers.push({ side: 2, name: ab2.name, type: 'will', text: `ЧУДО! ${p2Name} отказывается падать (${hp2} HP)!` });
    }

    const winName = winner === 1 ? p1Name : p2Name;
    const isKo = hp1 <= 0 || hp2 <= 0;
    const lines = [
      isKo
        ? `ФИНАЛЬНЫЙ УДАР! ${winName} сокрушает соперника решающей атакой на ${winner === 1 ? dmgTo2 : dmgTo1} HP!`
        : `ОВЕРТАЙМ ${otCount}! Оба бойца на пределе — ${winName} забирает обмен ударами!`
    ];
    for (const tr of triggers) lines.push(tr.text);

    rounds.push({
      roundNum: rounds.length + 1,
      category: 'overtime',
      categoryLabel: isKo ? 'Финальный удар' : `Овертайм ${otCount}`,
      categoryIcon: isKo ? '💥' : '🔥',
      categoryColor: '#ffbe0b',
      p1Char: p1Slots.abl,
      p2Char: p2Slots.abl,
      p1Stat: Math.round(power1),
      p2Stat: Math.round(power2),
      p1Effective: Math.round(roll1),
      p2Effective: Math.round(roll2),
      winner,
      damageToP1: dmgTo1,
      damageToP2: dmgTo2,
      healP1: 0,
      healP2: 0,
      crit1: winner === 1 && isKo,
      crit2: winner === 2 && isKo,
      triggers,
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
    winner = (raw1.iq + raw1.spd) >= (raw2.iq + raw2.spd) ? 1 : 2;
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
