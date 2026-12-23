import { formatAbilityEffects, getAbilityTag } from '../shared/abilities.js';
import { CATEGORIES, CATEGORY_MAP, pickBotSlot, simulateBattle } from '../shared/battleEngine.js';
import { APP_VERSION, CHANGELOG, VERSION_SCHEME } from '../shared/version.js';
import { sound } from './audio.js';
import { BattleViewController } from './battleView.js';
import { initCatalogModal } from './catalog.js';
import { ICON_PATHS, REACTION_META, hydrateIcons, iconSvg } from './icons.js';
import { NetworkClient } from './network.js';
import { formatWinrate, getDisplayNickname, getProfile, recordMatch, resetProfileStats, setNickname } from './profile.js';
import { RouletteSpinner, attachImgFallback, charImgSrc } from './roulette.js';

const ACTION_ANIME_IDS = new Set([
  'naruto', 'bleach', 'jjk', 'aot', 'opm', 'mha', 'rezero', 'mushoku',
  'hells_paradise', 'overlord', 'solo_leveling', 'slime', 'demon_slayer',
  'soul_eater', 'frieren', 'hxh', 'vinland_saga', 'tokyo_revengers', 'evangelion', 'code_geass', 'one_piece'
]);

const TIMER_CIRCUMFERENCE = 2 * Math.PI * 34;

const state = {
  animeList: [],
  characters: [],
  lanUrls: [],
  selectedAnimeIds: new Set(),
  botDifficulty: 'tactic',
  mode: null, // 'bot' | 'online'
  screen: 'home',

  // Bot game state
  botGame: null,
  timerRafId: null,
  lastUrgentSec: -1,
  lastTimerSecText: '',
  lastTimerCaptionText: '',

  // Online game state
  onlineRoom: null,
  onlineClockOffset: 0,
  onlineLastSpinKey: '',
  onlineRevealKey: '',
  onlineBattleKey: ''
};

const net = new NetworkClient();
const roulette = new RouletteSpinner(
  document.getElementById('roulette-track'),
  document.getElementById('roulette-viewport')
);
const battleView = new BattleViewController();

// ---------- Ambient particles canvas (runs ONLY on home/lobby when visible!) ----------
const bgParticles = (() => {
  const canvas = document.getElementById('fx-bg-canvas');
  const ctx = canvas.getContext('2d');
  let w = 0;
  let h = 0;
  let rafId = null;
  let lastTime = 0;
  let dots = [];

  const resize = () => {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
  };
  resize();
  window.addEventListener('resize', resize);

  dots = Array.from({ length: 24 }, () => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r: 1.0 + Math.random() * 2.0,
    vx: -0.18 + Math.random() * 0.36,
    vy: -0.3 - Math.random() * 0.42,
    alpha: 0.14 + Math.random() * 0.22,
    color: ['#f4d000', '#f3f1ea', '#ff4c1f'][Math.floor(Math.random() * 3)]
  }));

  const loop = (now) => {
    const shouldRun = !document.hidden && (state.screen === 'home' || state.screen === 'lobby');
    if (!shouldRun) {
      rafId = null;
      ctx.clearRect(0, 0, w, h);
      return;
    }
    const dt = Math.min(2.4, Math.max(0.25, (now - lastTime) / 16.6667));
    lastTime = now;
    ctx.clearRect(0, 0, w, h);
    for (let i = 0; i < dots.length; i++) {
      const d = dots[i];
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.y < -12) { d.y = h + 12; d.x = Math.random() * w; }
      if (d.x < -12) d.x = w + 12;
      if (d.x > w + 12) d.x = -12;
      ctx.globalAlpha = d.alpha;
      ctx.fillStyle = d.color;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    rafId = requestAnimationFrame(loop);
  };

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (state.screen === 'home' || state.screen === 'lobby')) {
      bgParticles.sync();
    }
  });

  return {
    sync() {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const active = !reduceMotion && !document.hidden && (state.screen === 'home' || state.screen === 'lobby');
      if (active && rafId === null) {
        lastTime = performance.now();
        rafId = requestAnimationFrame(loop);
      } else if (!active && rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
        ctx.clearRect(0, 0, w, h);
      }
    }
  };
})();

function startBgParticles() {
  bgParticles.sync();
}

// ---------- UI helpers ----------
function showToast(msg, type = 'info') {
  const wrap = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3000);
}

function spawnEmojiBurst(evt) {
  const layer = document.getElementById('emoji-burst-layer');
  const el = document.createElement('div');
  el.className = 'floating-emoji';
  const left = evt.seat === 1 ? 12 + Math.random() * 18 : 68 + Math.random() * 18;
  el.style.left = `${left}%`;
  const meta = REACTION_META[evt.emoji] || REACTION_META.fire;
  el.innerHTML = iconSvg(meta.icon);
  layer.appendChild(el);
  setTimeout(() => el.remove(), 1900);
}

function showScreen(name) {
  state.screen = name;
  document.querySelectorAll('.screen').forEach((s) => s.classList.remove('active'));
  document.getElementById(`screen-${name}`).classList.add('active');
  const inMatch = name === 'draft' || name === 'battle';
  const catalogBtn = document.getElementById('btn-open-catalog');
  if (catalogBtn) catalogBtn.classList.toggle('hidden', inMatch);
  if (inMatch) {
    document.getElementById('modal-catalog')?.classList.add('hidden');
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
  bgParticles.sync();
}

function getPlayerName() {
  const input = document.getElementById('player-name-input');
  const clean = setNickname(input ? input.value : getProfile().nickname);
  syncProfileUi();
  return clean || 'Игрок';
}

function getActivePool() {
  if (state.selectedAnimeIds.size === 0 || state.selectedAnimeIds.size === state.animeList.length) {
    return state.characters;
  }
  const filtered = state.characters.filter((c) => state.selectedAnimeIds.has(c.animeId));
  return filtered.length >= 12 ? filtered : state.characters;
}

function updateFilterCounters() {
  const txt = `${state.selectedAnimeIds.size} / ${state.animeList.length} аниме`;
  document.getElementById('anime-filter-count').textContent = txt;
  document.getElementById('lobby-anime-count').textContent = txt;
  document.getElementById('filter-selected-meta').textContent = `Выбрано: ${state.selectedAnimeIds.size} аниме`;
}

function stopDraftTimer() {
  if (state.timerRafId !== null) {
    cancelAnimationFrame(state.timerRafId);
    state.timerRafId = null;
  }
  roulette.stop();
}

function startDraftTimerLoop(tickFn) {
  if (state.timerRafId !== null) {
    cancelAnimationFrame(state.timerRafId);
    state.timerRafId = null;
  }
  const step = () => {
    const keepGoing = tickFn();
    if (keepGoing) {
      state.timerRafId = requestAnimationFrame(step);
    } else {
      state.timerRafId = null;
    }
  };
  state.timerRafId = requestAnimationFrame(step);
}

function updateTimerVisual(remainingSec, totalSec, captionText) {
  const clamped = Math.max(0, remainingSec);
  const ratio = totalSec > 0 ? Math.min(1, clamped / totalSec) : 0;
  const circle = document.getElementById('timer-progress-circle');
  circle.style.strokeDashoffset = (TIMER_CIRCUMFERENCE * (1 - ratio)).toFixed(2);

  const displaySec = Math.ceil(clamped);
  const secText = String(displaySec);
  if (state.lastTimerSecText !== secText) {
    state.lastTimerSecText = secText;
    document.getElementById('draft-timer-value').textContent = secText;
  }
  if (state.lastTimerCaptionText !== captionText) {
    state.lastTimerCaptionText = captionText;
    document.getElementById('draft-timer-caption').textContent = captionText;
  }

  const center = document.getElementById('timer-center');
  const isUrgent = captionText !== 'КРУТИМ РУЛЕТКУ...' && displaySec <= 5 && displaySec > 0;
  const isWarning = captionText !== 'КРУТИМ РУЛЕТКУ...' && !isUrgent && displaySec <= 10;
  center.classList.toggle('urgent', isUrgent);
  center.classList.toggle('warning', isWarning);
  if (isUrgent && state.lastUrgentSec !== displaySec) {
    state.lastUrgentSec = displaySec;
    sound.timerUrgent();
  }
}

function showSpotlight(char, promptText) {
  const card = document.getElementById('spotlight-card');
  const vp = document.getElementById('roulette-viewport');
  vp?.classList.add('settled');
  card.classList.remove('hidden');
  const img = document.getElementById('spotlight-img');
  img.src = charImgSrc(char);
  img.alt = char.nameRu;
  attachImgFallback(img, char);

  const badge = document.getElementById('spotlight-anime');
  badge.textContent = char.animeRu;
  badge.style.borderColor = char.animeAccent || '#d4a353';
  badge.style.background = `${char.animeAccent || '#d4a353'}24`;

  document.getElementById('spotlight-name').textContent = char.nameRu;
  document.getElementById('spotlight-en').textContent = char.nameEn;
  document.getElementById('spotlight-ability-name').textContent = char.ability?.name || '—';
  const tagEl = document.getElementById('spotlight-ability-tag');
  const descEl = document.getElementById('spotlight-ability-desc');
  if (tagEl) tagEl.textContent = getAbilityTag(char);
  if (descEl) descEl.textContent = formatAbilityEffects(char) || char.ability?.desc || '';
  document.getElementById('spotlight-prompt').textContent = promptText;
}

function hideSpotlight() {
  document.getElementById('spotlight-card').classList.add('hidden');
  document.getElementById('roulette-viewport')?.classList.remove('settled');
}

function renderSlotsGrid(containerId, slots, canPickNow, onPick, opts = {}) {
  const grid = document.getElementById(containerId);
  grid.innerHTML = '';
  const isFog = Boolean(opts.fog);
  const lockedCount = isFog
    ? (typeof opts.hiddenCount === 'number' ? opts.hiddenCount : Object.values(slots || {}).filter(Boolean).length)
    : 0;

  let idx = 0;
  for (const cat of CATEGORIES) {
    if (isFog) {
      const isLocked = idx < lockedCount;
      idx++;
      const el = document.createElement('div');
      el.className = `slot-card fogged ${isLocked ? 'fog-locked' : ''}`;
      el.dataset.cat = cat.key;

      const thumb = document.createElement('div');
      thumb.className = 'slot-thumb';
      thumb.innerHTML = iconSvg('eyeOff');
      thumb.style.color = isLocked ? '#ff4c1f' : '#6c6e78';

      const meta = document.createElement('div');
      meta.className = 'slot-meta';
      const catRow = document.createElement('div');
      catRow.className = 'slot-cat';
      catRow.style.color = isLocked ? '#ffb293' : '#7b7d87';
      catRow.textContent = isLocked ? 'ТУМАН ВОЙНЫ' : 'СКРЫТО';
      const sub = document.createElement('div');
      sub.className = 'slot-anime-mini';
      sub.textContent = isLocked ? 'Слот занят соперником' : 'Ожидание выбора';
      meta.append(catRow, sub);
      el.append(thumb, meta);
      grid.appendChild(el);
      continue;
    }

    const ch = slots[cat.key];
    const isInteractive = Boolean(onPick && canPickNow && !ch);
    const el = document.createElement(onPick ? 'button' : 'div');
    el.className = `slot-card ${ch ? 'filled' : ''} ${isInteractive ? 'selectable' : ''}`;
    el.dataset.cat = cat.key;
    if (onPick) {
      el.type = 'button';
      el.disabled = !isInteractive;
      if (isInteractive) {
        el.addEventListener('click', () => onPick(cat.key));
      }
    }

    const thumb = document.createElement('div');
    thumb.className = 'slot-thumb';
    if (ch) {
      const img = document.createElement('img');
      img.src = charImgSrc(ch);
      img.alt = ch.nameRu;
      img.decoding = 'async';
      attachImgFallback(img, ch);
      thumb.appendChild(img);
    } else {
      thumb.innerHTML = iconSvg(cat.icon);
      thumb.style.color = cat.color;
    }

    const meta = document.createElement('div');
    meta.className = 'slot-meta';

    const catRow = document.createElement('div');
    catRow.className = 'slot-cat';
    catRow.style.color = cat.color;
    if (ch) {
      catRow.innerHTML = `${iconSvg(cat.icon, 'ico-xs')}<span>${cat.label}</span>`;
    } else {
      catRow.textContent = cat.label;
    }
    meta.appendChild(catRow);

    if (ch) {
      const nm = document.createElement('div');
      nm.className = 'slot-char-name';
      nm.textContent = ch.nameRu;
      const an = document.createElement('div');
      an.className = 'slot-anime-mini';
      an.textContent = ch.animeShort || ch.animeRu;
      meta.append(nm, an);
    } else if (isInteractive) {
      const tag = document.createElement('div');
      tag.className = 'slot-action-tag';
      tag.innerHTML = `${iconSvg('arrowLeft', 'ico-xs')}<span>Поставить сюда</span>`;
      meta.appendChild(tag);
    } else {
      const empty = document.createElement('div');
      empty.className = 'slot-anime-mini';
      empty.textContent = 'Свободно';
      meta.appendChild(empty);
    }

    el.append(thumb, meta);
    grid.appendChild(el);
  }
}

function showRoundReveal(roundNum, p1Who, p1Char, p1Cat, p2Who, p2Char, p2Cat, p1Auto = false, p2Auto = false, hideOpp = true) {
  const ov = document.getElementById('round-reveal-overlay');
  ov.classList.remove('hidden');
  document.getElementById('reveal-title').textContent = `ИТОГИ ТАЙМА ${roundNum}`;

  const i1 = document.getElementById('reveal-p1-img');
  const i2 = document.getElementById('reveal-p2-img');
  i1.src = charImgSrc(p1Char);
  attachImgFallback(i1, p1Char);

  const cat1 = CATEGORY_MAP[p1Cat];
  document.getElementById('reveal-p1-who').textContent = p1Who;
  document.getElementById('reveal-p1-char').textContent = p1Char?.nameRu || '—';
  document.getElementById('reveal-p1-cat').innerHTML =
    `${cat1 ? iconSvg(cat1.icon, 'ico-xs') : ''}<span>${cat1?.label || p1Cat}${p1Auto ? ' авто' : ''}</span>`;

  document.getElementById('reveal-p2-who').textContent = p2Who;
  if (hideOpp || !p2Char) {
    i2.src = './images/bg-arena.webp';
    i2.style.filter = 'brightness(0.25) contrast(1.2)';
    document.getElementById('reveal-p2-char').textContent = 'Скрыто туманом войны';
    document.getElementById('reveal-p2-cat').innerHTML =
      `${iconSvg('eyeOff', 'ico-xs')}<span>Откроется на Versus</span>`;
  } else {
    i2.style.filter = '';
    i2.src = charImgSrc(p2Char);
    attachImgFallback(i2, p2Char);
    const cat2 = CATEGORY_MAP[p2Cat];
    document.getElementById('reveal-p2-char').textContent = p2Char?.nameRu || '—';
    document.getElementById('reveal-p2-cat').innerHTML =
      `${cat2 ? iconSvg(cat2.icon, 'ico-xs') : ''}<span>${cat2?.label || p2Cat}${p2Auto ? ' авто' : ''}</span>`;
  }
}

function hideRoundReveal() {
  document.getElementById('round-reveal-overlay').classList.add('hidden');
}

// ==================== BOT & 2V2 MODE ====================
function createEmptySlots() {
  return { str: null, spd: null, agi: null, abl: null, iq: null, sta: null, lck: null, wil: null };
}

const SHOWCASE_TRIOS = [
  ['monkey_d_luffy', 'roronoa_zoro', 'shanks'],
  ['satoru_gojo', 'sung_jinwoo', 'ryomen_sukuna'],
  ['naruto_uzumaki', 'ichigo_kurosaki', 'levi_ackerman'],
  ['tanjiro_kamado', 'saitama', 'madara_uchiha'],
  ['frieren', 'killua_zoldyck', 'yor_forger'],
  ['itachi_uchiha', 'eren_yeager', 'sasuke_uchiha']
];
let showcaseIdx = 0;

function renderHomeShowcase() {
  const wrap = document.getElementById('home-showcase-panels');
  if (!wrap || !state.characters.length) return;
  const byId = new Map(state.characters.map((c) => [c.id, c]));
  const ids = SHOWCASE_TRIOS[showcaseIdx % SHOWCASE_TRIOS.length];
  let picks = ids.map((id) => byId.get(id)).filter(Boolean);
  if (picks.length < 3) {
    picks = state.characters.slice(0, 3);
  }
  wrap.innerHTML = '';
  for (const ch of picks) {
    const card = document.createElement('div');
    card.className = 'poster-strip';
    const img = document.createElement('img');
    img.src = charImgSrc(ch);
    img.alt = ch.nameRu;
    img.decoding = 'async';
    attachImgFallback(img, ch);
    const meta = document.createElement('div');
    meta.className = 'poster-meta';
    const an = document.createElement('div');
    an.className = 'poster-anime';
    an.textContent = ch.animeShort || ch.animeRu;
    const nm = document.createElement('div');
    nm.className = 'poster-name';
    nm.textContent = ch.nameRu;
    meta.append(an, nm);
    card.append(img, meta);
    wrap.appendChild(card);
  }
}

function rollBotPair(usedSet) {
  const pool = getActivePool();
  let avail = pool.filter((c) => !usedSet.has(c.id));
  if (avail.length < 2) {
    usedSet.clear();
    avail = [...pool];
  }
  const c1 = avail.splice(Math.floor(Math.random() * avail.length), 1)[0];
  const c2 = avail[Math.floor(Math.random() * avail.length)];
  usedSet.add(c1.id);
  usedSet.add(c2.id);
  return [c1, c2];
}

function buildAiSquad(usedSet, difficulty) {
  const pool = getActivePool();
  const slots = createEmptySlots();
  const open = CATEGORIES.map((c) => c.key);
  for (let i = 0; i < CATEGORIES.length; i++) {
    let avail = pool.filter((c) => !usedSet.has(c.id));
    if (!avail.length) {
      usedSet.clear();
      avail = [...pool];
    }
    const ch = avail[Math.floor(Math.random() * avail.length)];
    usedSet.add(ch.id);
    const pick = pickBotSlot(ch, open, difficulty);
    slots[pick] = ch;
    open.splice(open.indexOf(pick), 1);
  }
  return slots;
}

function startBotMatch(isTeam = false) {
  sound.ensureContext();
  net.disconnect();
  battleView.destroy();
  stopDraftTimer();
  hideRoundReveal();

  state.mode = isTeam ? 'team' : 'bot';
  const playerName = getPlayerName();
  const diffShort = state.botDifficulty === 'novice' ? 'Новичок' : state.botDifficulty === 'god' ? 'Мастер' : 'Тактик';
  const diffLabel = isTeam ? 'Соперник 1' : `Бот • ${diffShort}`;

  state.botGame = {
    isTeam,
    round: 0,
    roundSeconds: 20,
    playerName,
    botName: diffLabel,
    p1Slots: createEmptySlots(),
    p2Slots: createEmptySlots(),
    used: new Set(),
    p1Current: null,
    p2Current: null,
    p1Picked: false,
    p2Picked: false,
    p1Cat: null,
    p2Cat: null,
    p1Auto: false,
    roundFinishing: false,
    spinning: false,
    deadlineAt: 0,
    botPickTimer: null,
    team: null
  };

  document.getElementById('draft-mode-chip').textContent = isTeam ? `2 НА 2 • ${diffShort.toUpperCase()}` : diffLabel;
  document.getElementById('draft-emoji-bar').classList.add('hidden');
  document.getElementById('draft-p1-name').textContent = playerName;
  document.getElementById('draft-p2-name').textContent = isTeam ? 'Команда соперника' : diffLabel;
  document.getElementById('draft-p2-badge').textContent = isTeam ? '2×БОТ' : 'БОТ';

  showScreen('draft');
  nextBotRound();
}

function launchNextTeamDuel() {
  const g = state.botGame;
  const tm = g?.team;
  if (!tm || state.mode !== 'team') return;

  const idx = tm.duelIndex;
  let left = null;
  let right = null;
  if (idx === 0) {
    left = tm.t1[0];
    right = tm.t2[0];
  } else if (idx === 1) {
    left = tm.t1[1];
    right = tm.t2[1];
  } else {
    left = tm.t1Winner || tm.t1[0];
    right = tm.t2Winner || tm.t2[0];
  }

  const battle = simulateBattle(
    { name: left.name, slots: left.slots },
    { name: right.name, slots: right.slots }
  );
  tm.currentBattle = battle;

  const projT1 = tm.t1Wins + (battle.winner === 1 ? 1 : 0);
  const projT2 = tm.t2Wins + (battle.winner === 2 ? 1 : 0);
  const willFinish = projT1 >= 2 || projT2 >= 2 || idx >= 2;

  showScreen('battle');
  battleView.present(battle, 1, {
    duelIndex: idx,
    maxDuels: 3,
    t1Wins: projT1,
    t2Wins: projT2,
    hasNext: !willFinish,
    teamWon: projT1 > projT2
  });
}

async function nextBotRound() {
  const g = state.botGame;
  if (!g || (state.mode !== 'bot' && state.mode !== 'team')) return;
  stopDraftTimer();
  hideRoundReveal();
  hideSpotlight();

  g.round += 1;
  g.p1Picked = false;
  g.p2Picked = false;
  g.p1Cat = null;
  g.p2Cat = null;
  g.p1Auto = false;
  g.roundFinishing = false;
  g.spinning = true;
  state.lastUrgentSec = -1;

  const [c1, c2] = rollBotPair(g.used);
  g.p1Current = c1;
  g.p2Current = c2;

  document.getElementById('draft-round-num').textContent = String(g.round);
  document.getElementById('roulette-status-badge').className = 'roulette-status-badge spinning';
  document.getElementById('roulette-status-badge').textContent = 'РУЛЕТКА';
  document.getElementById('draft-p1-state').className = 'board-state';
  document.getElementById('draft-p1-state').textContent = 'Крутится...';
  document.getElementById('draft-p2-state').className = 'board-state';
  document.getElementById('draft-p2-state').textContent = `Скрыто: ${Object.values(g.p2Slots).filter(Boolean).length} / 8`;
  document.getElementById('roulette-viewport').classList.remove('hidden');

  updateTimerVisual(g.roundSeconds, g.roundSeconds, 'КРУТИМ РУЛЕТКУ...');
  renderSlotsGrid('p1-slots-grid', g.p1Slots, false, null);
  renderSlotsGrid('p2-slots-grid', g.p2Slots, false, null, { fog: true });

  await roulette.spin(getActivePool(), c1, 2500);
  if (!state.botGame || state.botGame !== g || (state.mode !== 'bot' && state.mode !== 'team')) return;

  g.spinning = false;
  g.deadlineAt = Date.now() + g.roundSeconds * 1000;

  document.getElementById('roulette-status-badge').className = 'roulette-status-badge landed';
  document.getElementById('roulette-status-badge').textContent = 'ВЫПАЛ ПЕРСОНАЖ';
  document.getElementById('draft-p1-state').textContent = 'Выбирай категорию';
  document.getElementById('draft-p2-state').textContent = 'Туман войны...';

  showSpotlight(c1, 'Выберите свободную категорию ниже. Выбор соперника скрыт.');
  renderSlotsGrid('p1-slots-grid', g.p1Slots, true, (catKey) => botHandlePlayerPick(catKey, false));

  // Schedule bot decision realistically during the 20s window
  const botDelay = 1200 + Math.floor(Math.random() * 2600);
  g.botPickTimer = setTimeout(() => {
    if (!state.botGame || state.botGame !== g || g.p2Picked) return;
    const open = CATEGORIES.map((c) => c.key).filter((k) => !g.p2Slots[k]);
    const pick = pickBotSlot(g.p2Current, open, state.botDifficulty);
    g.p2Slots[pick] = g.p2Current;
    g.p2Picked = true;
    g.p2Cat = pick;
    document.getElementById('draft-p2-state').className = 'board-state done';
    document.getElementById('draft-p2-state').textContent = `Готов (${Object.values(g.p2Slots).filter(Boolean).length}/8)`;
    renderSlotsGrid('p2-slots-grid', g.p2Slots, false, null, { fog: true });
    if (g.p1Picked) finishBotRound();
  }, botDelay);

  // Live 20s countdown timer (smooth rAF ring!)
  startDraftTimerLoop(() => {
    if (!state.botGame || state.botGame !== g || (state.mode !== 'bot' && state.mode !== 'team') || g.roundFinishing) {
      return false;
    }
    const rem = (g.deadlineAt - Date.now()) / 1000;
    updateTimerVisual(rem, g.roundSeconds, g.p1Picked ? 'ЖДЁМ БОТА...' : 'ОСТАЛОСЬ ВРЕМЕНИ');
    if (rem <= 0) {
      if (!g.p1Picked) {
        const open = CATEGORIES.map((c) => c.key).filter((k) => !g.p1Slots[k]);
        const firstOpen = open[0];
        showToast(`Время вышло. Автовыбор: ${CATEGORY_MAP[firstOpen].label}`, 'gold');
        botHandlePlayerPick(firstOpen, true);
      }
      if (!g.p2Picked) {
        const open = CATEGORIES.map((c) => c.key).filter((k) => !g.p2Slots[k]);
        const firstOpen = open[0];
        g.p2Slots[firstOpen] = g.p2Current;
        g.p2Picked = true;
        g.p2Cat = firstOpen;
      }
      finishBotRound();
      return false;
    }
    return true;
  });
}

function botHandlePlayerPick(catKey, isAuto) {
  const g = state.botGame;
  if (!g || g.spinning || g.p1Picked || g.p1Slots[catKey]) return;
  g.p1Slots[catKey] = g.p1Current;
  g.p1Picked = true;
  g.p1Cat = catKey;
  g.p1Auto = Boolean(isAuto);
  sound.pickLock();

  document.getElementById('draft-p1-state').className = 'board-state done';
  document.getElementById('draft-p1-state').textContent = `Взял: ${CATEGORY_MAP[catKey].label}${isAuto ? ' авто' : ''}`;
  renderSlotsGrid('p1-slots-grid', g.p1Slots, false, null);

  if (isAuto) return;

  if (!g.p2Picked && g.botPickTimer) {
    clearTimeout(g.botPickTimer);
    g.botPickTimer = setTimeout(() => {
      if (!state.botGame || state.botGame !== g || g.p2Picked) return;
      const open = CATEGORIES.map((c) => c.key).filter((k) => !g.p2Slots[k]);
      const pick = pickBotSlot(g.p2Current, open, state.botDifficulty);
      g.p2Slots[pick] = g.p2Current;
      g.p2Picked = true;
      g.p2Cat = pick;
      finishBotRound();
    }, 420);
  } else if (g.p2Picked) {
    finishBotRound();
  }
}

function finishBotRound() {
  const g = state.botGame;
  if (!g || g.roundFinishing) return;
  g.roundFinishing = true;
  stopDraftTimer();
  if (g.botPickTimer) { clearTimeout(g.botPickTimer); g.botPickTimer = null; }

  renderSlotsGrid('p1-slots-grid', g.p1Slots, false, null);
  renderSlotsGrid('p2-slots-grid', g.p2Slots, false, null, { fog: true });
  battleView.animator.loadImage(g.p1Current);
  battleView.animator.loadImage(g.p2Current);
  // Fog of War: hide opponent character and category until Versus!
  showRoundReveal(g.round, g.playerName, g.p1Current, g.p1Cat, g.isTeam ? 'Команда соперника' : g.botName, null, null, g.p1Auto, false, true);

  const isLast = g.round >= CATEGORIES.length;
  setTimeout(() => {
    if (!state.botGame || state.botGame !== g || (state.mode !== 'bot' && state.mode !== 'team')) return;
    hideRoundReveal();
    if (isLast) {
      if (g.isTeam) {
        const allySlots = buildAiSquad(g.used, state.botDifficulty);
        const enemy2Slots = buildAiSquad(g.used, state.botDifficulty);
        g.team = {
          duelIndex: 0,
          t1Wins: 0,
          t2Wins: 0,
          t1Winner: null,
          t2Winner: null,
          seriesId: `team_${Date.now()}_${Math.floor(Math.random() * 9999)}`,
          t1: [
            { name: g.playerName, slots: g.p1Slots },
            { name: 'Союзник', slots: allySlots }
          ],
          t2: [
            { name: 'Соперник 1', slots: g.p2Slots },
            { name: 'Соперник 2', slots: enemy2Slots }
          ]
        };
        launchNextTeamDuel();
      } else {
        const battle = simulateBattle(
          { name: g.playerName, slots: g.p1Slots },
          { name: g.botName, slots: g.p2Slots }
        );
        showScreen('battle');
        battleView.present(battle, 1);
      }
    } else {
      nextBotRound();
    }
  }, isLast ? 1550 : 1350);
}

// ==================== ONLINE MULTIPLAYER ====================
function updateInviteUrl(code) {
  const invite = `${window.location.origin}${window.location.pathname}?room=${code}`;
  document.getElementById('invite-link-input').value = invite;

  const hint = document.getElementById('lan-hint');
  if (net.isP2P()) {
    hint.classList.remove('hidden');
    hint.innerHTML = `Прямое соединение P2P работает прямо на GitHub Pages. Не закрывайте вкладку во время игры.`;
  } else if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
    if (state.lanUrls?.length) {
      hint.classList.remove('hidden');
      hint.innerHTML = `Для друга в одной Wi-Fi сети: <code>${state.lanUrls[0]}/?room=${code}</code>`;
    } else {
      hint.classList.remove('hidden');
      hint.innerHTML = `Можно открыть эту же ссылку во второй вкладке для теста 1 на 1.`;
    }
  } else {
    hint.classList.add('hidden');
  }
}

function handleOnlineState(room) {
  state.onlineRoom = room;
  if (typeof room.serverNow === 'number') {
    state.onlineClockOffset = room.serverNow - Date.now();
  }
  const serverNow = () => Date.now() + state.onlineClockOffset;
  const me = room.players.find((p) => p?.isYou) || room.players[0];
  const opp = room.players.find((p) => p && !p.isYou) || null;
  const mySeat = me?.seat || 1;
  const isHost = mySeat === 1;

  if (room.phase === 'lobby') {
    stopDraftTimer();
    battleView.destroy();
    hideRoundReveal();
    showScreen('lobby');

    document.getElementById('lobby-room-code').textContent = room.code;
    updateInviteUrl(room.code);

    const p1 = room.players[0];
    const p2 = room.players[1];
    document.getElementById('lobby-p1-name').textContent = p1?.name || 'Ожидание...';
    document.getElementById('lobby-p1-status').textContent = p1?.connected ? 'В сети ●' : 'Подключается...';
    document.getElementById('lobby-p1-status').className = `seat-status ${p1?.connected ? 'online' : ''}`;

    const p2Avatar = document.querySelector('#lobby-p2-slot .seat-avatar');
    if (p2) {
      document.getElementById('lobby-p2-name').textContent = p2.name;
      document.getElementById('lobby-p2-status').textContent = p2.connected ? 'В сети' : 'Отключился';
      document.getElementById('lobby-p2-status').className = `seat-status ${p2.connected ? 'online' : ''}`;
      p2Avatar.innerHTML = iconSvg('user');
      p2Avatar.classList.remove('waiting');
    } else {
      document.getElementById('lobby-p2-name').textContent = 'Ждём соперника...';
      document.getElementById('lobby-p2-status').textContent = 'Передайте ссылку';
      document.getElementById('lobby-p2-status').className = 'seat-status';
      p2Avatar.innerHTML = iconSvg('help');
      p2Avatar.classList.add('waiting');
    }

    document.querySelectorAll('#lobby-time-pills .diff-pill').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.sec) === room.roundSeconds);
      btn.disabled = !isHost;
    });
    document.getElementById('btn-lobby-anime-filter').disabled = !isHost;
    document.getElementById('lobby-anime-count').textContent =
      room.selectedAnimeIds?.length ? `${room.selectedAnimeIds.length} / ${state.animeList.length} аниме` : `${state.animeList.length} / ${state.animeList.length} аниме`;

    const startBtn = document.getElementById('btn-start-multiplayer');
    if (!p2) {
      startBtn.disabled = true;
      startBtn.textContent = 'ЖДЁМ ВТОРОГО ИГРОКА...';
    } else if (!isHost) {
      startBtn.disabled = true;
      startBtn.textContent = 'ЖДЁМ СТАРТА ОТ ХОСТА...';
    } else {
      startBtn.disabled = false;
      startBtn.innerHTML = `<span>НАЧАТЬ БОЙ 1 НА 1</span>${iconSvg('swords', 'btn-arrow')}`;
    }
    return;
  }

  if (room.phase === 'drafting' || room.phase === 'round_reveal') {
    if (room.phase === 'drafting' && room.round === 1) {
      state.onlineBattleKey = '';
    }
    battleView.destroy();
    showScreen('draft');
    document.getElementById('draft-mode-chip').textContent = `КОМНАТА ${room.code}`;
    document.getElementById('draft-emoji-bar').classList.remove('hidden');
    document.getElementById('draft-round-num').textContent = String(room.round);
    document.getElementById('draft-p1-name').textContent = me?.name || 'Вы';
    document.getElementById('draft-p2-name').textContent = opp?.name || 'Друг';
    document.getElementById('draft-p2-badge').textContent = 'ДРУГ';

    const canPick = room.phase === 'drafting' && !me?.pickedCurrent && serverNow() >= room.spinEndsAt - 50;
    const p1State = document.getElementById('draft-p1-state');
    const p2State = document.getElementById('draft-p2-state');

    if (me?.pickedCurrent) {
      p1State.className = 'board-state done';
      p1State.textContent = `Взял: ${CATEGORY_MAP[me.pickedCategory]?.label || ''}`;
    } else {
      p1State.className = 'board-state';
      p1State.textContent = canPick ? 'Выбирай категорию' : 'Крутится...';
    }

    if (opp?.pickedCurrent) {
      p2State.className = 'board-state done';
      p2State.textContent = 'Выбрал';
    } else {
      p2State.className = 'board-state';
      p2State.textContent = opp?.connected === false ? 'Переподключение...' : (canPick ? 'Думает...' : 'Крутит рулетку...');
    }

    renderSlotsGrid('p1-slots-grid', me?.slots || createEmptySlots(), canPick, (catKey) => {
      sound.pickLock();
      net.pickCategory(catKey).catch((e) => showToast(e.message, 'error'));
    });
    renderSlotsGrid('p2-slots-grid', opp?.slots || createEmptySlots(), false, null, {
      fog: opp?.fogged !== false,
      hiddenCount: typeof opp?.hiddenCount === 'number' ? opp.hiddenCount : Object.values(opp?.slots || {}).filter(Boolean).length
    });

    // Handle roulette spin once per round
    if (room.phase === 'drafting') {
      hideRoundReveal();
      const spinKey = `${room.code}_r${room.round}_${room.spinEndsAt}`;
      if (state.onlineLastSpinKey !== spinKey && me?.currentChar) {
        state.onlineLastSpinKey = spinKey;
        state.lastUrgentSec = -1;
        hideSpotlight();
        stopDraftTimer();

        document.getElementById('roulette-status-badge').className = 'roulette-status-badge spinning';
        document.getElementById('roulette-status-badge').textContent = 'РУЛЕТКА';
        const dur = Math.max(800, room.spinEndsAt - serverNow());
        updateTimerVisual(room.roundSeconds, room.roundSeconds, 'КРУТИМ РУЛЕТКУ...');

        const pool = room.selectedAnimeIds?.length
          ? state.characters.filter((c) => room.selectedAnimeIds.includes(c.animeId))
          : state.characters;
        roulette.spin(pool.length >= 12 ? pool : state.characters, me.currentChar, dur).then(() => {
          const liveRoom = state.onlineRoom;
          if (!liveRoom || liveRoom.round !== room.round || liveRoom.phase !== 'drafting') return;
          const liveMe = liveRoom.players.find((p) => p?.isYou);
          document.getElementById('roulette-status-badge').className = 'roulette-status-badge landed';
          document.getElementById('roulette-status-badge').textContent = 'ВЫПАЛ ПЕРСОНАЖ';
          showSpotlight(me.currentChar, liveMe?.pickedCurrent ? 'Выбор сделан. Ждём соперника.' : 'Выберите свободную категорию ниже.');
          renderSlotsGrid('p1-slots-grid', liveMe?.slots || createEmptySlots(), !liveMe?.pickedCurrent, (catKey) => {
            sound.pickLock();
            net.pickCategory(catKey).catch((e) => showToast(e.message, 'error'));
          });
        });

        startDraftTimerLoop(() => {
          const r = state.onlineRoom;
          if (!r || r.phase !== 'drafting') return false;
          const now = serverNow();
          if (now < r.spinEndsAt) {
            updateTimerVisual(r.roundSeconds, r.roundSeconds, 'КРУТИМ РУЛЕТКУ...');
          } else {
            const rem = (r.deadlineAt - now) / 1000;
            const myP = r.players.find((p) => p?.isYou);
            updateTimerVisual(rem, r.roundSeconds, myP?.pickedCurrent ? 'ЖДЁМ ДРУГА...' : 'ОСТАЛОСЬ ВРЕМЕНИ');
          }
          return true;
        });
      } else if (serverNow() >= room.spinEndsAt && me?.currentChar) {
        showSpotlight(me.currentChar, me.pickedCurrent ? 'Выбор сделан. Ждём соперника.' : 'Выберите свободную категорию ниже.');
      }
    } else if (room.phase === 'round_reveal') {
      stopDraftTimer();
      const last = room.roundHistory?.[room.roundHistory.length - 1];
      if (last) {
        const myEntry = mySeat === 1 ? last.p1 : last.p2;
        const oppEntry = mySeat === 1 ? last.p2 : last.p1;
        if (myEntry?.char) battleView.animator.loadImage(myEntry.char);
        showRoundReveal(
          last.round,
          me?.name || 'Вы', myEntry?.char, myEntry?.category,
          opp?.name || 'Друг', null, null,
          Boolean(myEntry?.autoPicked), Boolean(oppEntry?.autoPicked), true
        );
      }
    }
    return;
  }

  if (room.phase === 'battle' && room.battle) {
    stopDraftTimer();
    hideRoundReveal();
    const bKey = `${room.code}_${room.battle.seed}`;
    if (state.onlineBattleKey !== bKey) {
      state.onlineBattleKey = bKey;
      showScreen('battle');
      battleView.present(room.battle, mySeat);
    }

    // Rematch vote button status
    const rematchBtn = document.getElementById('btn-rematch');
    const votes = room.rematchVotes || [false, false];
    const count = (votes[0] ? 1 : 0) + (votes[1] ? 1 : 0);
    if (votes[mySeat - 1]) {
      rematchBtn.innerHTML = `${iconSvg('clock')}<span>ЖДЁМ СОПЕРНИКА (${count}/2)</span>`;
      rematchBtn.disabled = true;
    } else {
      rematchBtn.innerHTML = `${iconSvg('refresh')}<span>${count > 0 ? `ПРИНЯТЬ РЕВАНШ (${count}/2)` : 'РЕВАНШ'}</span>`;
      rematchBtn.disabled = false;
    }
  }
}

// ==================== ANIME FILTER MODAL ====================
function buildAnimeFilterModal() {
  const grid = document.getElementById('anime-filter-grid');
  const render = () => {
    grid.innerHTML = '';
    for (const a of state.animeList) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `anime-chip-toggle ${state.selectedAnimeIds.has(a.id) ? 'active' : ''}`;
      btn.innerHTML = `<span>${a.ruTitle}</span><span class="dot" style="background:${a.accent}"></span>`;
      btn.addEventListener('click', () => {
        if (state.selectedAnimeIds.has(a.id)) {
          state.selectedAnimeIds.delete(a.id);
        } else {
          state.selectedAnimeIds.add(a.id);
        }
        render();
        updateFilterCounters();
      });
      grid.appendChild(btn);
    }
    updateFilterCounters();
  };

  document.getElementById('btn-filter-all').addEventListener('click', () => {
    state.selectedAnimeIds = new Set(state.animeList.map((a) => a.id));
    render();
  });

  document.getElementById('btn-filter-shonen').addEventListener('click', () => {
    state.selectedAnimeIds = new Set(state.animeList.filter((a) => ACTION_ANIME_IDS.has(a.id)).map((a) => a.id));
    render();
  });

  document.getElementById('btn-filter-clear').addEventListener('click', () => {
    state.selectedAnimeIds.clear();
    render();
  });

  document.getElementById('btn-save-anime-filter').addEventListener('click', () => {
    if (state.selectedAnimeIds.size === 0) {
      state.selectedAnimeIds = new Set(state.animeList.map((a) => a.id));
      render();
      showToast('Выбраны все 30 аниме (нужно хотя бы 12 персонажей)', 'gold');
    }
    document.getElementById('modal-anime-filter').classList.add('hidden');
    if (state.mode === 'online' && state.onlineRoom?.phase === 'lobby' && net.seat === 1) {
      net.updateSettings({ selectedAnimeIds: [...state.selectedAnimeIds] }).catch((e) => showToast(e.message, 'error'));
    }
  });

  render();
}

function goHome() {
  stopDraftTimer();
  battleView.destroy();
  hideRoundReveal();
  hideSpotlight();
  net.disconnect();
  state.botGame = null;
  state.onlineRoom = null;
  state.mode = null;
  state.onlineLastSpinKey = '';
  state.onlineBattleKey = '';

  const rematchBtn = document.getElementById('btn-rematch');
  rematchBtn.innerHTML = `${iconSvg('refresh')}<span>РЕВАНШ</span>`;
  rematchBtn.disabled = false;

  if (window.location.search.includes('room=')) {
    window.history.replaceState({}, '', window.location.pathname);
  }
  showScreen('home');
}

async function loadBootstrapData() {
  // Try local/VPS Node.js server API first
  try {
    const resp = await fetch('./api/bootstrap', { cache: 'no-store' });
    const ct = resp.headers.get('content-type') || '';
    if (resp.ok && ct.includes('application/json')) {
      const data = await resp.json();
      if (Array.isArray(data.anime) && Array.isArray(data.characters)) {
        return { mode: 'server', ...data };
      }
    }
  } catch {}

  // Static hosting fallback (GitHub Pages): load JSON files directly and use WebRTC P2P rooms
  const [animeResp, charsResp] = await Promise.all([
    fetch('./data/anime.json'),
    fetch('./data/characters.json')
  ]);
  if (!animeResp.ok || !charsResp.ok) {
    throw new Error('Не удалось загрузить базу аниме и персонажей');
  }
  const [anime, characters] = await Promise.all([animeResp.json(), charsResp.json()]);
  return { mode: 'p2p', anime, characters, lanUrls: [] };
}

function initVersionControl() {
  const btn = document.getElementById('btn-version-badge');
  const txt = document.getElementById('version-badge-text');
  const cur = document.getElementById('changelog-current-ver');
  const legend = document.getElementById('version-legend');
  const list = document.getElementById('changelog-list');
  const modal = document.getElementById('modal-changelog');
  if (!btn || !modal) return;

  if (txt) txt.textContent = `v${APP_VERSION}`;
  if (cur) cur.textContent = APP_VERSION;

  if (legend) {
    legend.innerHTML = '';
    for (const item of VERSION_SCHEME) {
      const chip = document.createElement('div');
      chip.className = 'ver-scheme-chip';
      chip.innerHTML = `<strong>${item.key}</strong><span>${item.desc}</span>`;
      legend.appendChild(chip);
    }
  }

  if (list) {
    list.innerHTML = '';
    for (const entry of CHANGELOG) {
      const card = document.createElement('div');
      card.className = `cl-entry ${entry.version === APP_VERSION ? 'current' : ''}`;
      const ul = entry.changes.map((line) => `<li>${line}</li>`).join('');
      card.innerHTML = `
        <div class="cl-head">
          <span class="cl-ver">v${entry.version}</span>
          <span class="cl-title">${entry.title}</span>
          <span class="cl-date">${entry.date}</span>
        </div>
        <ul class="cl-list">${ul}</ul>
      `;
      list.appendChild(card);
    }
  }

  btn.addEventListener('click', () => modal.classList.remove('hidden'));
}

function syncProfileUi() {
  const p = getProfile();
  const label = document.getElementById('topbar-profile-label');
  if (label) {
    const totalOnline = p.onlineWins + p.onlineLosses;
    const baseName = p.nickname || 'Профиль';
    label.textContent = totalOnline > 0 ? `${baseName} ${p.onlineWins}W/${p.onlineLosses}L` : baseName;
  }
  const homeInput = document.getElementById('player-name-input');
  if (homeInput && document.activeElement !== homeInput && homeInput.value !== p.nickname) {
    homeInput.value = p.nickname;
  }
  const modalInput = document.getElementById('profile-nick-input');
  if (modalInput && document.activeElement !== modalInput && modalInput.value !== p.nickname) {
    modalInput.value = p.nickname;
  }
  const statsWrap = document.getElementById('profile-stats-grid');
  if (statsWrap) {
    const onTotal = p.onlineWins + p.onlineLosses;
    const botTotal = p.botWins + p.botLosses;
    const teamTotal = (p.teamWins || 0) + (p.teamLosses || 0);
    statsWrap.innerHTML = `
      <div class="prof-stat-card online">
        <span class="prof-stat-label">Онлайн W / L</span>
        <span class="prof-stat-val">${p.onlineWins} / ${p.onlineLosses}</span>
        <span class="prof-stat-sub">${onTotal ? `Винрейт ${formatWinrate(p.onlineWins, p.onlineLosses)}` : 'Пока нет боёв'}</span>
      </div>
      <div class="prof-stat-card online">
        <span class="prof-stat-label">Серия онлайн</span>
        <span class="prof-stat-val">${p.onlineStreak}</span>
        <span class="prof-stat-sub">Лучшая: ${p.onlineBestStreak}</span>
      </div>
      <div class="prof-stat-card bot">
        <span class="prof-stat-label">Против бота</span>
        <span class="prof-stat-val">${p.botWins} / ${p.botLosses}</span>
        <span class="prof-stat-sub">${botTotal ? `Винрейт ${formatWinrate(p.botWins, p.botLosses)}` : 'Пока нет боёв'}</span>
      </div>
      <div class="prof-stat-card team">
        <span class="prof-stat-label">Команда 2 на 2</span>
        <span class="prof-stat-val">${p.teamWins || 0} / ${p.teamLosses || 0}</span>
        <span class="prof-stat-sub">${teamTotal ? `Винрейт ${formatWinrate(p.teamWins || 0, p.teamLosses || 0)}` : `Всего игр: ${onTotal + botTotal}`}</span>
      </div>
    `;
  }
  const histWrap = document.getElementById('profile-history-list');
  if (histWrap) {
    histWrap.innerHTML = '';
    if (!p.recentMatches.length) {
      const empty = document.createElement('div');
      empty.className = 'lan-hint';
      empty.textContent = 'Сыграйте первый бой. История сохранится в этом браузере.';
      histWrap.appendChild(empty);
    } else {
      for (const m of p.recentMatches) {
        const row = document.createElement('div');
        row.className = 'ph-row';
        const res = document.createElement('span');
        res.className = `ph-res ${m.won ? 'win' : 'loss'}`;
        res.textContent = m.won ? 'WIN' : 'LOSS';
        const mode = document.createElement('span');
        mode.className = 'ph-mode';
        mode.textContent = m.mode;
        const opp = document.createElement('span');
        opp.className = 'ph-opp';
        opp.textContent = m.opponent;
        const score = document.createElement('span');
        score.className = 'ph-score';
        score.textContent = m.score;
        const dt = document.createElement('span');
        dt.className = 'ph-date';
        dt.textContent = m.date;
        row.append(res, mode, opp, score, dt);
        histWrap.appendChild(row);
      }
    }
  }
}

function initProfileModal() {
  const modal = document.getElementById('modal-profile');
  const openBtn = document.getElementById('btn-open-profile');
  const homeInput = document.getElementById('player-name-input');
  const modalInput = document.getElementById('profile-nick-input');
  const saveBtn = document.getElementById('btn-save-profile-nick');
  const resetBtn = document.getElementById('btn-reset-profile');

  syncProfileUi();

  homeInput?.addEventListener('input', () => {
    setNickname(homeInput.value);
    syncProfileUi();
  });

  saveBtn?.addEventListener('click', () => {
    const saved = setNickname(modalInput?.value || '');
    syncProfileUi();
    showToast(saved ? `Никнейм сохранён: ${saved}` : 'Никнейм сброшен', 'gold');
  });
  modalInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveBtn?.click();
  });

  resetBtn?.addEventListener('click', () => {
    resetProfileStats();
    syncProfileUi();
    showToast('Статистика профиля очищена', 'info');
  });

  openBtn?.addEventListener('click', () => {
    syncProfileUi();
    modal?.classList.remove('hidden');
  });

  battleView.onResult = (battle, mySeat, teamMeta) => {
    if (state.mode === 'team' && teamMeta && state.botGame?.team) {
      const tm = state.botGame.team;
      if (tm.recordedDuelIdx === tm.duelIndex) return;
      tm.recordedDuelIdx = tm.duelIndex;

      if (battle.winner === 1) {
        tm.t1Wins += 1;
        tm.t1Winner = { name: battle.p1.name, slots: battle.p1.slots };
      } else {
        tm.t2Wins += 1;
        tm.t2Winner = { name: battle.p2.name, slots: battle.p2.slots };
      }

      if (!teamMeta.hasNext) {
        const saved = recordMatch({
          key: tm.seriesId,
          mode: 'team',
          opponent: '2 бота',
          won: tm.t1Wins > tm.t2Wins,
          score: `${tm.t1Wins}:${tm.t2Wins}`,
          rating: battle.p1.rating
        });
        if (saved) syncProfileUi();
      }
      return;
    }

    const isOnline = state.mode === 'online';
    const me = mySeat === 1 ? battle.p1 : battle.p2;
    const opp = mySeat === 1 ? battle.p2 : battle.p1;
    const key = isOnline ? `online_${state.onlineRoom?.code || ''}_${battle.seed}` : `bot_${battle.seed}`;
    const saved = recordMatch({
      key,
      mode: isOnline ? 'online' : 'bot',
      opponent: opp?.name || (isOnline ? 'Игрок' : 'Бот'),
      won: battle.winner === mySeat,
      score: `${me.roundsWon}:${opp.roundsWon}`,
      rating: me.rating
    });
    if (saved) syncProfileUi();
  };
}

// ==================== BOOT ====================
async function init() {
  hydrateIcons();
  initVersionControl();
  initProfileModal();
  startBgParticles();

  const savedName = getProfile().nickname || '';
  document.getElementById('player-name-input').value = savedName;
  const setMuteIcon = () => {
    const el = document.getElementById('mute-icon');
    const isSilent = sound.muted || sound.volume <= 0;
    if (el) el.innerHTML = isSilent ? ICON_PATHS.volumeOff : ICON_PATHS.volumeOn;
  };
  const volSlider = document.getElementById('volume-slider');
  const syncVolSlider = () => {
    if (!volSlider) return;
    const pct = Math.round((sound.muted ? 0 : sound.volume) * 100);
    volSlider.value = String(pct);
    volSlider.style.setProperty('--vol-pct', `${pct}%`);
    setMuteIcon();
  };
  syncVolSlider();
  volSlider?.addEventListener('input', () => {
    sound.setVolume(Number(volSlider.value) / 100);
    syncVolSlider();
  });
  volSlider?.addEventListener('change', () => {
    if (!sound.muted && sound.volume > 0) sound.pickLock();
  });

  const data = await loadBootstrapData();
  state.animeList = data.anime;
  state.characters = data.characters;
  state.lanUrls = data.lanUrls || [];
  state.selectedAnimeIds = new Set(data.anime.map((a) => a.id));
  net.configure(data.mode, { anime: data.anime, characters: data.characters });

  document.getElementById('hero-meta-text').textContent =
    `${data.anime.length} АНИМЕ / ${data.characters.length} ГЕРОЕВ / 8 РАУНДОВ`;

  renderHomeShowcase();
  document.getElementById('btn-shuffle-showcase')?.addEventListener('click', () => {
    showcaseIdx = (showcaseIdx + 1) % SHOWCASE_TRIOS.length;
    renderHomeShowcase();
  });

  buildAnimeFilterModal();
  const catalogModal = initCatalogModal(data.anime, data.characters);

  // Network callbacks
  net.onState = (room) => handleOnlineState(room);
  net.onEmoji = (evt) => spawnEmojiBurst(evt);
  net.onError = (msg) => {
    if (msg) showToast(msg, 'error');
  };

  // Topbar controls
  document.getElementById('btn-mute').addEventListener('click', () => {
    sound.toggleMute();
    syncVolSlider();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal:not(.hidden)').forEach((m) => m.classList.add('hidden'));
    }
  });
  document.getElementById('btn-brand-home').addEventListener('click', () => goHome());
  document.getElementById('btn-open-catalog').addEventListener('click', () => {
    if (state.screen === 'draft' || state.screen === 'battle') return;
    catalogModal.ensureRendered();
    document.getElementById('modal-catalog').classList.remove('hidden');
  });
  document.getElementById('btn-open-rules').addEventListener('click', () => {
    document.getElementById('modal-rules').classList.remove('hidden');
  });
  document.getElementById('btn-anime-filter').addEventListener('click', () => {
    document.getElementById('modal-anime-filter').classList.remove('hidden');
  });
  document.getElementById('btn-lobby-anime-filter').addEventListener('click', () => {
    document.getElementById('modal-anime-filter').classList.remove('hidden');
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.close)?.classList.add('hidden');
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', () => bd.parentElement?.classList.add('hidden'));
  });

  // Home difficulty pills
  document.querySelectorAll('#bot-difficulty-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#bot-difficulty-pills .diff-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.botDifficulty = btn.dataset.diff;
    });
  });

  // Play vs Bot & 2v2 Team Battle
  document.getElementById('btn-play-bot').addEventListener('click', () => startBotMatch(false));
  document.getElementById('btn-play-2v2')?.addEventListener('click', () => startBotMatch(true));
  document.getElementById('btn-next-duel')?.addEventListener('click', () => {
    const tm = state.botGame?.team;
    if (state.mode === 'team' && tm) {
      tm.duelIndex += 1;
      launchNextTeamDuel();
    }
  });

  // Create online room
  document.getElementById('btn-create-room').addEventListener('click', async (e) => {
    sound.ensureContext();
    const btn = e.currentTarget;
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = net.isP2P() ? 'СОЗДАЁМ P2P-КОМНАТУ...' : 'СОЗДАЁМ КОМНАТУ...';
    try {
      state.mode = 'online';
      state.onlineLastSpinKey = '';
      state.onlineBattleKey = '';
      const ids = state.selectedAnimeIds.size === state.animeList.length ? [] : [...state.selectedAnimeIds];
      const res = await net.createRoom(getPlayerName(), 20, ids);
      window.history.replaceState({}, '', `${window.location.pathname}?room=${res.code}`);
      handleOnlineState(res.state);
      showToast(`Комната ${res.code} создана! Отправь ссылку другу`, 'gold');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
    }
  });

  // Join online room
  const joinByCode = async (rawCode) => {
    const code = (rawCode || '').trim().toUpperCase();
    if (code.length < 4) {
      showToast('Введите код комнаты', 'error');
      return;
    }
    sound.ensureContext();
    const joinBtn = document.getElementById('btn-join-room');
    const prevTxt = joinBtn.textContent;
    joinBtn.disabled = true;
    joinBtn.textContent = '...';
    try {
      state.mode = 'online';
      state.onlineLastSpinKey = '';
      state.onlineBattleKey = '';
      const res = await net.joinRoom(code, getPlayerName());
      window.history.replaceState({}, '', `${window.location.pathname}?room=${res.code}`);
      handleOnlineState(res.state);
      showToast(`Вы подключились к комнате ${res.code}!`, 'gold');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      joinBtn.disabled = false;
      joinBtn.textContent = prevTxt;
    }
  };

  document.getElementById('btn-join-room').addEventListener('click', () => {
    joinByCode(document.getElementById('join-code-input').value);
  });
  document.getElementById('join-code-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinByCode(e.currentTarget.value);
  });

  // Lobby actions
  document.getElementById('btn-leave-lobby').addEventListener('click', goHome);
  document.getElementById('btn-quit-draft').addEventListener('click', goHome);
  document.getElementById('btn-result-home').addEventListener('click', goHome);

  document.getElementById('btn-copy-link').addEventListener('click', async () => {
    const link = document.getElementById('invite-link-input').value;
    try {
      await navigator.clipboard.writeText(link);
      showToast('Ссылка скопирована', 'gold');
    } catch {
      document.getElementById('invite-link-input').select();
      document.execCommand('copy');
      showToast('Ссылка скопирована!', 'gold');
    }
  });

  document.querySelectorAll('#lobby-time-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (state.mode === 'online' && net.seat === 1) {
        net.updateSettings({ roundSeconds: Number(btn.dataset.sec) }).catch((e) => showToast(e.message, 'error'));
      }
    });
  });

  document.getElementById('btn-start-multiplayer').addEventListener('click', () => {
    net.startMatch().catch((e) => showToast(e.message, 'error'));
  });

  document.querySelectorAll('#draft-emoji-bar button').forEach((btn) => {
    btn.addEventListener('click', () => {
      net.sendEmoji(btn.dataset.emoji).catch(() => {});
    });
  });

  document.getElementById('btn-rematch').addEventListener('click', () => {
    if (state.mode === 'bot') {
      startBotMatch(false);
    } else if (state.mode === 'team') {
      startBotMatch(true);
    } else if (state.mode === 'online') {
      net.requestRematch().catch((e) => showToast(e.message, 'error'));
    }
  });

  // Auto-join via ?room=CODE URL!
  const urlParams = new URLSearchParams(window.location.search);
  const roomParam = urlParams.get('room');
  if (roomParam) {
    const upper = roomParam.toUpperCase();
    document.getElementById('join-code-input').value = upper;
    try {
      if (net.isP2P()) {
        showToast(`Подключаемся к комнате ${upper}...`, 'gold');
        await joinByCode(upper);
      } else {
        const info = await net.getRoomInfo(upper);
        if (info && !info.full) {
          showToast(`Найдена комната ${info.code} (хост: ${info.hostName}). Подключаемся...`, 'gold');
          await joinByCode(info.code);
        } else if (info?.full) {
          const saved = net.loadSession(upper);
          if (saved) await joinByCode(info.code);
          else showToast('В этой комнате уже 2 игрока', 'error');
        }
      }
    } catch {
      showToast(`Комната ${upper} не найдена`, 'error');
    }
  }
}

init().catch((err) => {
  console.error(err);
  showToast('Ошибка загрузки данных игры', 'error');
});
