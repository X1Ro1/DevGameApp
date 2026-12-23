// Per-character unique ability definitions and lively Russian summaries without clutter.

export function getAbilityFx(char) {
  const ab = char?.ability || {};
  const fx = ab.fx || {};
  return {
    shieldStart: Number(fx.shieldStart || 0),
    shieldHp: Number(fx.shieldHp || 0),
    immortalRounds: Number(fx.immortalRounds || 0),
    deathSave: fx.deathSave ? {
      pct: Number(fx.deathSave.pct || 0.16),
      buff: Number(fx.deathSave.buff || 0.10),
      shield: Number(fx.deathSave.shield || 0)
    } : null,
    bonusDmg: Number(fx.bonusDmg || 0),
    scaleStat: fx.scaleStat || 'abl',
    trueDmg: Number(fx.trueDmg || 0),
    multiHit: Number(fx.multiHit || 0),
    dot: fx.dot ? {
      dmg: Number(fx.dot.dmg || 25),
      rounds: Number(fx.dot.rounds || 2),
      label: fx.dot.label || 'Эффект'
    } : null,
    silenceRounds: Number(fx.silenceRounds || 0),
    weakenPct: Number(fx.weakenPct || 0),
    weakenRounds: Number(fx.weakenRounds || (fx.weakenPct ? 1 : 0)),
    counterPct: Number(fx.counterPct || 0),
    copyPct: Number(fx.copyPct || 0),
    lifestealPct: Number(fx.lifestealPct || 0),
    healFlat: Number(fx.healFlat || 0),
    critAdd: Number(fx.critAdd || 0),
    critForce: Boolean(fx.critForce),
    dodgeAdd: Number(fx.dodgeAdd || 0),
    buffAtk: Number(fx.buffAtk || 0),
    rampPerRound: Number(fx.rampPerRound || 0),
    passiveCat: fx.passiveCat || 'abl',
    executePct: Number(fx.executePct || 0),
    selfCostPct: Number(fx.selfCostPct || 0)
  };
}

export function getAbilityTag(char) {
  const ab = char?.ability;
  if (!ab) return 'Удар';
  if (ab.tag) return ab.tag;
  const fx = getAbilityFx(char);
  const parts = [];
  if (fx.immortalRounds > 0) parts.push(`Бессмертие ${fx.immortalRounds} р.`);
  if (fx.shieldHp > 0) parts.push(`Щит ${fx.shieldHp}`);
  if (fx.deathSave) parts.push('Второе дыхание');
  if (fx.trueDmg > 0) parts.push('Игнор щита');
  if (fx.silenceRounds > 0) parts.push(`Блок ${fx.silenceRounds} р.`);
  if (fx.counterPct > 0) parts.push(`Контра ${Math.round(fx.counterPct * 100)}%`);
  if (fx.dot) parts.push(`${fx.dot.label} ${fx.dot.rounds} р.`);
  if (fx.multiHit >= 2) parts.push(`x${fx.multiHit}`);
  if (fx.healFlat > 0) parts.push(`+${fx.healFlat} HP`);
  if (fx.lifestealPct > 0) parts.push(`Вампир ${Math.round(fx.lifestealPct * 100)}%`);
  if (fx.copyPct > 0) parts.push(`Копия ${Math.round(fx.copyPct * 100)}%`);
  if (fx.weakenPct > 0) parts.push(`-${Math.round(fx.weakenPct * 100)}% врагу`);
  if (fx.bonusDmg > 0 && parts.length < 2) parts.push(`Урон +${fx.bonusDmg}`);
  return parts.slice(0, 3).join(' + ') || 'Усиление';
}

export function formatAbilityEffects(char) {
  const fx = getAbilityFx(char);
  const out = [];
  if (fx.immortalRounds > 0) out.push(`неуязвимость на ${fx.immortalRounds} р.`);
  if (fx.shieldHp > 0) out.push(`щит ${fx.shieldHp} HP`);
  if (fx.shieldStart > 0) out.push(`броня ${Math.round(fx.shieldStart * 100)}%`);
  if (fx.bonusDmg > 0) out.push(`+${fx.bonusDmg} урона`);
  if (fx.trueDmg > 0) out.push(`${fx.trueDmg} чистого урона`);
  if (fx.multiHit >= 2) out.push(`серия ×${fx.multiHit}`);
  if (fx.counterPct > 0) out.push(`отражение ${Math.round(fx.counterPct * 100)}%`);
  if (fx.dot) out.push(`${fx.dot.label}: ${fx.dot.dmg} на ${fx.dot.rounds} р.`);
  if (fx.silenceRounds > 0) out.push(`блок техники на ${fx.silenceRounds} р.`);
  if (fx.weakenPct > 0) out.push(`ослабление -${Math.round(fx.weakenPct * 100)}%`);
  if (fx.lifestealPct > 0) out.push(`вампиризм ${Math.round(fx.lifestealPct * 100)}%`);
  if (fx.healFlat > 0) out.push(`лечение ${fx.healFlat} HP`);
  if (fx.copyPct > 0) out.push(`копия ${Math.round(fx.copyPct * 100)}%`);
  if (fx.dodgeAdd > 0) out.push(`уворот +${Math.round(fx.dodgeAdd * 100)}%`);
  if (fx.critForce) out.push('гарантированный крит');
  else if (fx.critAdd > 0) out.push(`крит +${Math.round(fx.critAdd * 100)}%`);
  if (fx.buffAtk > 0) out.push(`усиление +${Math.round(fx.buffAtk * 100)}%`);
  if (fx.rampPerRound > 0) out.push(`разгон +${Math.round(fx.rampPerRound * 100)}% за раунд`);
  if (fx.deathSave) out.push(`спасение от KO с ${Math.round(fx.deathSave.pct * 100)}% HP`);
  if (fx.executePct > 0) out.push(`казнь +${Math.round(fx.executePct * 100)}%`);
  return out.join(', ');
}
