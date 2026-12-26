import { formatAbilityEffects, getAbilityTag } from '../shared/abilities.js';
import { BOT_DIFFICULTY_LABELS, CATEGORIES, CATEGORY_MAP, OTAKU_DAMAGE_MULT, pickBotSlot, simulateBattle } from '../shared/battleEngine.js';
import { APP_VERSION, CHANGELOG } from '../shared/version.js';
import { sound } from './audio.js';
import { BattleViewController } from './battleView.js';
import { initCatalogModal } from './catalog.js';
import { ICON_PATHS, REACTION_META, hydrateIcons, iconSvg } from './icons.js';
import { NetworkClient } from './network.js?v=1.5.0.4';
import {
  MAX_NICK_CHANGES,
  formatWinrate,
  getAvatar,
  getDisplayNickname,
  getProfile,
  getProfileRevision,
  getRemainingNickChanges,
  processAvatarFile,
  recordMatch,
  setAvatar,
  setNickname
} from './profile.js';
import { RouletteSpinner, attachImgFallback, charImgSrc, makeFallbackAvatar } from './roulette.js';
import { SiegeViewController } from './siegeView.js?v=1.5.0.3';

const ACTION_ANIME_IDS = new Set([
  'naruto', 'bleach', 'jjk', 'aot', 'opm', 'mha', 'rezero', 'mushoku',
  'hells_paradise', 'overlord', 'solo_leveling', 'slime', 'demon_slayer',
  'soul_eater', 'frieren', 'hxh', 'vinland_saga', 'tokyo_revengers', 'evangelion', 'code_geass', 'one_piece',
  'dandadan', 'seven_deadly_sins', 'mahouako', 'munou_na_nana'
]);

const TIMER_CIRCUMFERENCE = 2 * Math.PI * 34;

const state = {
  animeList: [],
  characters: [],
  lanUrls: [],
  selectedAnimeIds: new Set(),
  botDifficulty: 'tactic',
  botRoundSeconds: 20,
  mode: null, // 'bot' | 'online'
  screen: 'home',

  // Bot game state
  botGame: null,
  timerRafId: null,
  countdownTimer: null,
  countdownRunId: 0,
  lastUrgentSec: -1,
  lastTimerSecText: '',
  lastTimerCaptionText: '',
  lastDashOffset: -1,
  lastDeadlinePingAt: 0,
  lastProfileRev: -1,
  boardRenderKeys: { p1: '', p2: '', ally: '', enemySum: '' },

  // Online game state
  onlineRoom: null,
  onlineClockOffset: 0,
  onlineLastSpinKey: '',
  onlineRevealKey: '',
  onlineBattleKey: '',
  lastSuggestionTs: 0,
  lastNoticeTs: 0,
  onlineFilterMode: 'all',
  onlineFoundRooms: new Map(),
  createDraft: {
    mode: '1v1',
    isPublic: true,
    roundSeconds: 20,
    botDifficulty: 'tactic'
  }
};

const net = new NetworkClient();
const roulette = new RouletteSpinner(
  document.getElementById('roulette-track'),
  document.getElementById('roulette-viewport')
);
const battleView = new BattleViewController();
const siegeView = new SiegeViewController();

// ---------- Ambient snow from header (reuses single canvas, ~30fps, ONLY on home/lobby) ----------
const bgParticles = (() => {
  const canvas = document.getElementById('fx-bg-canvas');
  const ctx = canvas.getContext('2d');
  let w = 0;
  let h = 0;
  let topOriginY = 54;
  let rafId = null;
  let lastTime = 0;
  let flakes = [];

  const measureHeader = () => {
    const bar = document.getElementById('topbar');
    topOriginY = bar ? Math.max(40, Math.round(bar.getBoundingClientRect().bottom)) : 54;
  };

  let resizeTimer = null;
  const resize = () => {
    w = canvas.width = window.innerWidth;
    h = canvas.height = window.innerHeight;
    measureHeader();
  };
  resize();
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 160);
  }, { passive: true });

  const makeFlake = (randomY = false) => {
    const r = 1.2 + Math.random() * 2.2;
    return {
      x: Math.random() * w,
      y: randomY ? (topOriginY + 6 + Math.random() * Math.max(120, h - topOriginY - 6)) : (topOriginY + Math.random() * 5),
      r,
      vy: 0.44 + Math.random() * 0.64,
      swayAmp: 0.14 + Math.random() * 0.24,
      swaySpeed: 0.0009 + Math.random() * 0.001,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.30 + Math.random() * 0.46,
      star: r >= 1.65 && Math.random() < 0.38,
      ice: Math.random() < 0.45
    };
  };

  const flakeCount = window.innerWidth < 720 ? 16 : 28;
  flakes = Array.from({ length: flakeCount }, () => makeFlake(true));

  const loop = (now) => {
    const shouldRun = !document.hidden && (state.screen === 'home' || state.screen === 'lobby');
    if (!shouldRun) {
      rafId = null;
      ctx.clearRect(0, 0, w, h);
      return;
    }
    // Cap to ~30fps so PC and mobile stay completely lag-free
    const elapsed = now - lastTime;
    if (elapsed < 32) {
      rafId = requestAnimationFrame(loop);
      return;
    }
    const dt = Math.min(2.6, Math.max(0.5, elapsed / 16.6667));
    lastTime = now;
    ctx.clearRect(0, 0, w, h);

    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i];
      f.y += f.vy * dt;
      f.x += Math.sin(now * f.swaySpeed + f.phase) * f.swayAmp * dt;
      if (f.y > h + 10) {
        f.y = topOriginY + Math.random() * 5;
        f.x = Math.random() * w;
      }
      if (f.x < -10) f.x = w + 10;
      else if (f.x > w + 10) f.x = -10;

      ctx.globalAlpha = f.alpha;
      const color = f.ice ? '#cbe7ff' : '#f7fbff';
      if (f.star) {
        const s = f.r * 1.65;
        const d = s * 0.866;
        const v = s * 0.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(f.x, f.y - s);
        ctx.lineTo(f.x, f.y + s);
        ctx.moveTo(f.x - d, f.y - v);
        ctx.lineTo(f.x + d, f.y + v);
        ctx.moveTo(f.x + d, f.y - v);
        ctx.lineTo(f.x - d, f.y + v);
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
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
        measureHeader();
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
  const durationMs = type === 'error' ? 4800 : 3000;
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, durationMs);
}

function spawnEmojiBurst(evt) {
  const layer = document.getElementById('emoji-burst-layer');
  const el = document.createElement('div');
  el.className = 'floating-emoji';
  const isLeft = typeof evt.team === 'number' ? evt.team === 0 : evt.seat === 1;
  const left = isLeft ? 12 + Math.random() * 18 : 68 + Math.random() * 18;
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
  const inMatch = name === 'draft' || name === 'battle' || name === 'siege';
  const catalogBtn = document.getElementById('btn-open-catalog');
  if (catalogBtn) catalogBtn.classList.toggle('hidden', inMatch);
  if (inMatch) {
    document.getElementById('modal-catalog')?.classList.add('hidden');
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
  bgParticles.sync();
}

function getPlayerName() {
  return getDisplayNickname('Игрок');
}

function makeSlotsKey(slots, extra = '') {
  const parts = [extra];
  const src = slots || {};
  for (const cat of CATEGORIES) {
    parts.push(src[cat.key]?.id || '');
  }
  return parts.join('|');
}

function resetBoardRenderKeys() {
  state.boardRenderKeys = { p1: '', p2: '', ally: '', enemySum: '' };
}

function getPoolByAnimeIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return state.characters;
  const allowed = new Set(ids);
  const filtered = state.characters.filter((c) => allowed.has(c.animeId));
  return filtered.length >= 3 ? filtered : state.characters;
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
  const createEl = document.getElementById('create-anime-count');
  if (createEl) createEl.textContent = txt;
  const prepEl = document.getElementById('prep-anime-count');
  if (prepEl) prepEl.textContent = txt;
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
  const dashOffset = TIMER_CIRCUMFERENCE * (1 - ratio);
  if (Math.abs(dashOffset - state.lastDashOffset) >= 0.45) {
    state.lastDashOffset = dashOffset;
    const circle = document.getElementById('timer-progress-circle');
    if (circle) circle.style.strokeDashoffset = dashOffset.toFixed(1);
  }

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
  badge.style.borderColor = char.animeAccent || '#f4d000';
  badge.style.background = `${char.animeAccent || '#f4d000'}36`;
  badge.style.color = '#f8f6f0';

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

function setBoardStrip(elId, text, cls = '', iconName = null) {
  const el = document.getElementById(elId);
  if (!el) return;
  el.className = `board-sub-strip ${cls}`.trim();
  if (iconName) {
    el.innerHTML = `${iconSvg(iconName, 'ico-xs')}<span></span>`;
    const sp = el.querySelector('span');
    if (sp) sp.textContent = text;
  } else {
    el.textContent = text;
  }
}

function renderMiniSumBoard(container, title, slots, opts = {}) {
  container.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'sum-mini-head';
  const titleSpan = document.createElement('span');
  titleSpan.textContent = title;
  const stSpan = document.createElement('span');
  stSpan.textContent = opts.statusText || '';
  head.append(titleSpan, stSpan);
  container.appendChild(head);

  const grid = document.createElement('div');
  grid.className = 'sum-mini-grid';
  const safeSlots = slots || createEmptySlots();
  for (const cat of CATEGORIES) {
    const ch = safeSlots[cat.key];
    const cell = document.createElement('div');
    cell.className = `sum-mini-cell ${ch ? 'filled' : ''}`;
    if (ch) {
      const img = document.createElement('img');
      img.src = charImgSrc(ch);
      img.alt = ch.nameRu;
      img.decoding = 'async';
      attachImgFallback(img, ch);
      cell.appendChild(img);
    }
    const meta = document.createElement('div');
    meta.className = 'sum-mini-meta';
    const catEl = document.createElement('div');
    catEl.className = 'sum-mini-cat';
    catEl.style.color = cat.color;
    catEl.title = cat.label;
    catEl.innerHTML = iconSvg(cat.icon, 'ico-xs');
    const nmEl = document.createElement('div');
    nmEl.className = 'sum-mini-name';
    nmEl.textContent = ch ? ch.nameRu.split(' ')[0] : '...';
    meta.append(catEl, nmEl);
    cell.appendChild(meta);
    grid.appendChild(cell);
  }
  container.appendChild(grid);
}

function renderSlotsGrid(containerId, slots, canPickNow, onPick, opts = {}) {
  const grid = document.getElementById(containerId);
  grid.innerHTML = '';
  const safeSlots = slots || createEmptySlots();
  const isEnemy = Boolean(opts.enemyBoard);
  const suggestMode = Boolean(opts.suggestMode && opts.onSuggest);
  const suggestion = opts.suggestion || null;

  for (const cat of CATEGORIES) {
    const ch = safeSlots[cat.key];
    const isSuggested = Boolean(suggestion && suggestion.category === cat.key && !ch);
    const isPickable = Boolean(onPick && canPickNow && !ch);
    const isSuggestable = Boolean(suggestMode && !ch && !isPickable);
    const isButton = Boolean(onPick || suggestMode);
    const el = document.createElement(isButton ? 'button' : 'div');
    el.className = `slot-card ${ch ? 'filled' : ''} ${isPickable ? 'selectable' : ''} ${isSuggestable ? 'suggestable' : ''} ${isSuggested ? 'suggested' : ''} ${isEnemy && !ch ? 'enemy-empty' : ''}`;
    el.dataset.cat = cat.key;
    if (isButton) {
      el.type = 'button';
      el.disabled = !(isPickable || isSuggestable);
      if (isPickable) {
        el.addEventListener('click', () => onPick(cat.key));
      } else if (isSuggestable) {
        el.addEventListener('click', () => opts.onSuggest(cat.key));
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
      thumb.style.color = isSuggested ? '#5ce1b8' : cat.color;
    }

    const meta = document.createElement('div');
    meta.className = 'slot-meta';

    const catRow = document.createElement('div');
    catRow.className = 'slot-cat';
    catRow.style.color = isSuggested ? '#7ff0cb' : cat.color;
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
    } else if (isSuggested) {
      const tag = document.createElement('div');
      tag.className = 'slot-suggest-tag';
      tag.innerHTML = `${iconSvg('check', 'ico-xs')}<span></span>`;
      tag.querySelector('span').textContent = `Совет: ${suggestion.fromName}`;
      meta.appendChild(tag);
    } else if (isPickable) {
      const tag = document.createElement('div');
      tag.className = 'slot-action-tag';
      tag.innerHTML = `${iconSvg('arrowLeft', 'ico-xs')}<span>Поставить сюда</span>`;
      meta.appendChild(tag);
    } else if (isSuggestable) {
      const tag = document.createElement('div');
      tag.className = 'slot-suggest-tag';
      tag.innerHTML = `${iconSvg('help', 'ico-xs')}<span>Посоветовать</span>`;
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
    const revealHint = roundNum < CATEGORIES.length ? `Откроется в раунде ${roundNum + 1}` : 'Откроется на Versus';
    document.getElementById('reveal-p2-char').textContent = 'Скрыто туманом войны';
    document.getElementById('reveal-p2-cat').innerHTML =
      `${iconSvg('eyeOff', 'ico-xs')}<span>${revealHint}</span>`;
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
  ['monkey_d_luffy', 'satoru_gojo', 'levi_ackerman'],
  ['naruto_uzumaki', 'ichigo_kurosaki', 'frieren'],
  ['sung_jinwoo', 'tanjiro_kamado', 'saitama'],
  ['meliodas', 'escanor', 'megumin'],
  ['momo_ayase', 'ken_takakura_ddd', 'hitori_gotoh'],
  ['roronoa_zoro', 'killua_zoldyck', 'yor_forger'],
  ['kazuma_satou', 'nana_hiiragi', 'utena_hiiragi'],
  ['itachi_uchiha', 'eren_yeager', 'shanks'],
  ['ryomen_sukuna', 'sasuke_uchiha', 'thorfinn']
];
let showcaseIdx = Math.floor(Math.random() * SHOWCASE_TRIOS.length);
let showcaseTimer = null;
let showcaseSwapTimer = null;

function getShowcasePicks(idx) {
  const byId = new Map(state.characters.map((c) => [c.id, c]));
  const ids = SHOWCASE_TRIOS[idx % SHOWCASE_TRIOS.length];
  let picks = ids.map((id) => byId.get(id)).filter(Boolean);
  if (picks.length < 3) {
    const usedAnime = new Set();
    picks = [];
    for (const ch of state.characters) {
      if (!usedAnime.has(ch.animeId)) {
        usedAnime.add(ch.animeId);
        picks.push(ch);
      }
      if (picks.length >= 3) break;
    }
  }
  return picks;
}

function preloadShowcaseTrio(idx) {
  if (!state.characters.length) return;
  for (const ch of getShowcasePicks(idx)) {
    const im = new Image();
    im.decoding = 'async';
    im.src = charImgSrc(ch);
  }
}

function buildShowcaseCards(wrap, picks, animateIn = false) {
  const frag = document.createDocumentFragment();
  picks.forEach((ch, i) => {
    const card = document.createElement('div');
    card.className = `poster-strip${animateIn ? ' poster-in' : ''}`;
    if (animateIn) {
      card.style.animationDelay = `${i * 80}ms`;
      card.addEventListener('animationend', () => {
        if (card.classList.contains('poster-in')) {
          card.classList.remove('poster-in');
          card.style.animationDelay = '';
        }
      }, { once: true });
    }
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
    frag.appendChild(card);
  });
  wrap.innerHTML = '';
  wrap.appendChild(frag);
}

function renderHomeShowcase(animate = false) {
  const wrap = document.getElementById('home-showcase-panels');
  if (!wrap || !state.characters.length) return;
  const picks = getShowcasePicks(showcaseIdx);
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (!animate || reduceMotion || !wrap.children.length) {
    buildShowcaseCards(wrap, picks, !reduceMotion && animate);
    preloadShowcaseTrio((showcaseIdx + 1) % SHOWCASE_TRIOS.length);
    return;
  }

  clearTimeout(showcaseSwapTimer);
  const existing = [...wrap.querySelectorAll('.poster-strip')];
  const alreadyExiting = existing.length > 0 && existing.every((el) => el.classList.contains('poster-out'));
  if (!alreadyExiting) {
    existing.forEach((el, i) => {
      el.classList.remove('poster-in');
      el.style.animationDelay = `${i * 70}ms`;
      el.classList.add('poster-out');
    });
  }
  // Exit keyframes: 480ms + max 140ms stagger = 620ms; swap after 680ms so every card finishes cleanly
  showcaseSwapTimer = setTimeout(() => {
    buildShowcaseCards(wrap, picks, true);
    preloadShowcaseTrio((showcaseIdx + 1) % SHOWCASE_TRIOS.length);
  }, 680);
}

function scheduleShowcaseCycle() {
  clearTimeout(showcaseTimer);
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return;
  showcaseTimer = setTimeout(() => {
    if (!document.hidden && state.screen === 'home' && state.characters.length) {
      showcaseIdx = (showcaseIdx + 1) % SHOWCASE_TRIOS.length;
      renderHomeShowcase(true);
    }
    scheduleShowcaseCycle();
  }, 20000);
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
    const pick = pickBotSlot(ch, open, difficulty, slots);
    slots[pick] = ch;
    open.splice(open.indexOf(pick), 1);
  }
  return slots;
}

function getRedactedBotEnemy(g) {
  const slots = createEmptySlots();
  let fogPending = false;
  let visibleCount = 0;
  for (const cat of CATEGORIES) {
    const k = cat.key;
    if (!g.p2Slots[k]) continue;
    const placedRound = g.p2SlotRounds?.[k] ?? 0;
    if (placedRound < g.round) {
      slots[k] = g.p2Slots[k];
      visibleCount += 1;
    } else {
      fogPending = true;
    }
  }
  return { slots, fogPending, visibleCount };
}

function fogStripText(roundNum) {
  return roundNum < CATEGORIES.length
    ? `ТУМАН ВОЙНЫ: выбор откроется в раунде ${roundNum + 1}`
    : 'ТУМАН ВОЙНЫ: последний выбор откроется на Versus';
}

function syncBotDifficultyUI() {
  document.querySelectorAll('#prep-difficulty-pills .diff-pill').forEach((b) => {
    b.classList.toggle('active', b.dataset.diff === state.botDifficulty);
  });
  const diffShort = BOT_DIFFICULTY_LABELS[state.botDifficulty] || 'Мидл';
  const diffLabel = `Бот • ${diffShort}`;
  const prepP2 = document.getElementById('prep-p2-name');
  if (prepP2) prepP2.textContent = diffLabel;
  if (state.mode === 'bot' && state.botGame?.inPrep) {
    state.botGame.botName = diffLabel;
    document.getElementById('draft-mode-chip').textContent = diffLabel;
    document.getElementById('draft-p2-name').textContent = diffLabel;
  }
}

function cancelBotCountdown() {
  state.countdownRunId += 1;
  if (state.countdownTimer) {
    clearTimeout(state.countdownTimer);
    state.countdownTimer = null;
  }
  document.getElementById('draft-countdown-overlay')?.classList.add('hidden');
}

function runBotStartCountdown(g) {
  cancelBotCountdown();
  const runId = state.countdownRunId;
  const ov = document.getElementById('draft-countdown-overlay');
  const numEl = document.getElementById('draft-countdown-num');
  const lblEl = document.getElementById('draft-countdown-label');
  if (!ov || !numEl) {
    nextBotRound();
    return;
  }

  document.getElementById('roulette-status-badge').className = 'roulette-status-badge spinning';
  document.getElementById('roulette-status-badge').textContent = 'СТАРТ';
  const subEl = document.getElementById('roulette-sub-text');
  if (subEl) subEl.textContent = 'Обратный отсчет перед первым раундом';
  document.getElementById('draft-p1-state').textContent = 'Старт...';
  document.getElementById('draft-p2-state').textContent = 'Готов';
  setBoardStrip('draft-p1-strip', 'Матч начинается...', '');
  if (lblEl) lblEl.textContent = 'ПРИГОТОВЬТЕСЬ';
  ov.classList.remove('hidden');

  const steps = [3, 2, 1];
  let idx = 0;

  const tick = () => {
    if (runId !== state.countdownRunId || state.mode !== 'bot' || state.botGame !== g) {
      ov.classList.add('hidden');
      return;
    }
    if (idx >= steps.length) {
      state.countdownTimer = null;
      ov.classList.add('hidden');
      nextBotRound();
      return;
    }
    const n = steps[idx++];
    numEl.textContent = String(n);
    numEl.classList.remove('pop');
    // Force reflow once per tick so CSS scale-pop restarts cleanly
    void numEl.offsetWidth;
    numEl.classList.add('pop');
    updateTimerVisual(g.roundSeconds, g.roundSeconds, `СТАРТ ЧЕРЕЗ ${n}...`);
    sound.tick(0.32 + (3 - n) * 0.14);
    state.countdownTimer = setTimeout(tick, 750);
  };

  tick();
}

function syncBotPrepUI() {
  const g = state.botGame;
  const sec = state.botRoundSeconds || 20;
  const playerName = g?.playerName || getPlayerName();
  const prepP1 = document.getElementById('prep-p1-name');
  if (prepP1) prepP1.textContent = playerName;
  syncBotDifficultyUI();
  document.querySelectorAll('#prep-time-pills .diff-pill').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.sec) === sec);
  });
  updateFilterCounters();
}

function showBotPrep() {
  syncBotPrepUI();
  document.getElementById('bot-prep-overlay')?.classList.remove('hidden');
}

function hideBotPrep() {
  document.getElementById('bot-prep-overlay')?.classList.add('hidden');
}

function startBotMatch() {
  sound.ensureContext();
  net.leaveRoom();
  battleView.destroy();
  stopDraftTimer();
  cancelBotCountdown();
  hideRoundReveal();
  hideSpotlight();

  state.mode = 'bot';
  const playerName = getPlayerName();
  const diffShort = BOT_DIFFICULTY_LABELS[state.botDifficulty] || 'Мидл';
  const diffLabel = `Бот • ${diffShort}`;
  const roundSec = state.botRoundSeconds || 20;

  state.botGame = {
    isTeam: false,
    inPrep: true,
    round: 0,
    roundSeconds: roundSec,
    playerName,
    botName: diffLabel,
    p1Slots: createEmptySlots(),
    p2Slots: createEmptySlots(),
    p2SlotRounds: {},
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

  resetBoardRenderKeys();
  document.getElementById('draft-round-num').textContent = '1';
  document.getElementById('draft-mode-chip').textContent = diffLabel;
  document.getElementById('draft-emoji-bar').classList.add('hidden');
  document.getElementById('draft-p1-name').textContent = playerName;
  document.getElementById('draft-p1-badge').textContent = 'P1';
  document.getElementById('draft-p2-name').textContent = diffLabel;
  document.getElementById('draft-p2-badge').textContent = 'БОТ';
  document.getElementById('draft-p1-state').className = 'board-state';
  document.getElementById('draft-p1-state').textContent = 'Готов?';
  document.getElementById('draft-p2-state').className = 'board-state';
  document.getElementById('draft-p2-state').textContent = 'Ждет старта';
  document.getElementById('roulette-status-badge').className = 'roulette-status-badge';
  document.getElementById('roulette-status-badge').textContent = 'ПОДГОТОВКА';
  const subEl = document.getElementById('roulette-sub-text');
  if (subEl) subEl.textContent = 'Настройте параметры матча и нажмите НАЧАТЬ';
  document.getElementById('roulette-viewport').classList.remove('hidden');
  document.getElementById('roulette-viewport').classList.remove('settled');
  document.getElementById('ally-mini-board')?.classList.add('hidden');
  document.getElementById('enemy-sum-boards')?.classList.add('hidden');
  document.getElementById('p2-slots-grid')?.classList.remove('hidden');
  setBoardStrip('draft-p1-strip', 'Нажмите НАЧАТЬ, чтобы запустить рулетку', '');
  setBoardStrip('draft-p2-strip', 'Туман войны скрывает 1 раунд', '');
  updateTimerVisual(roundSec, roundSec, 'ПОДГОТОВКА');
  renderSlotsGrid('p1-slots-grid', state.botGame.p1Slots, false, null);
  renderSlotsGrid('p2-slots-grid', state.botGame.p2Slots, false, null, { enemyBoard: true });

  showScreen('draft');
  showBotPrep();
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
  hideBotPrep();
  hideRoundReveal();
  hideSpotlight();

  const subEl = document.getElementById('roulette-sub-text');
  if (subEl) subEl.textContent = 'Каждому игроку выпадает свой случайный персонаж';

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

  const enemyView = getRedactedBotEnemy(g);
  document.getElementById('draft-round-num').textContent = String(g.round);
  document.getElementById('roulette-status-badge').className = 'roulette-status-badge spinning';
  document.getElementById('roulette-status-badge').textContent = 'РУЛЕТКА';
  document.getElementById('draft-p1-state').className = 'board-state';
  document.getElementById('draft-p1-state').textContent = 'Крутится...';
  document.getElementById('draft-p2-state').className = 'board-state';
  document.getElementById('draft-p2-state').textContent = `Открыто: ${enemyView.visibleCount} / 8`;
  document.getElementById('roulette-viewport').classList.remove('hidden');

  setBoardStrip('draft-p1-strip', 'Ваш состав: ждём рулетку', '');
  setBoardStrip('draft-p2-strip', enemyView.visibleCount > 0 ? 'Прошлые раунды раскрыты' : 'Туман войны скрывает 1 раунд', '');

  updateTimerVisual(g.roundSeconds, g.roundSeconds, 'КРУТИМ РУЛЕТКУ...');
  renderSlotsGrid('p1-slots-grid', g.p1Slots, false, null);
  renderSlotsGrid('p2-slots-grid', enemyView.slots, false, null, { enemyBoard: true });

  await roulette.spin(getActivePool(), c1, 2500);
  if (!state.botGame || state.botGame !== g || (state.mode !== 'bot' && state.mode !== 'team')) return;

  g.spinning = false;
  g.deadlineAt = Date.now() + g.roundSeconds * 1000;

  document.getElementById('roulette-status-badge').className = 'roulette-status-badge landed';
  document.getElementById('roulette-status-badge').textContent = 'ВЫПАЛ ПЕРСОНАЖ';
  document.getElementById('draft-p1-state').textContent = 'Выбирай категорию';
  document.getElementById('draft-p2-state').textContent = 'Думает...';
  setBoardStrip('draft-p1-strip', 'ТВОЙ ХОД: выбери свободную категорию', 'my-turn');

  showSpotlight(c1, 'Выберите свободную категорию ниже. Текущий выбор соперника скрыт на 1 раунд.');
  renderSlotsGrid('p1-slots-grid', g.p1Slots, true, (catKey) => botHandlePlayerPick(catKey, false));

  // Schedule bot decision realistically during the 20s window
  const botDelay = 1200 + Math.floor(Math.random() * 2600);
  g.botPickTimer = setTimeout(() => {
    if (!state.botGame || state.botGame !== g || g.p2Picked) return;
    const open = CATEGORIES.map((c) => c.key).filter((k) => !g.p2Slots[k]);
    const pick = pickBotSlot(g.p2Current, open, state.botDifficulty, g.p2Slots, getActivePool());
    g.p2Slots[pick] = g.p2Current;
    g.p2SlotRounds[pick] = g.round;
    g.p2Picked = true;
    g.p2Cat = pick;
    const ev = getRedactedBotEnemy(g);
    document.getElementById('draft-p2-state').className = 'board-state done';
    document.getElementById('draft-p2-state').textContent = 'Выбрал (туман)';
    setBoardStrip('draft-p2-strip', fogStripText(g.round), 'fog-active', 'eyeOff');
    renderSlotsGrid('p2-slots-grid', ev.slots, false, null, { enemyBoard: true });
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
        const chosen = pickBotSlot(g.p2Current, open, state.botDifficulty, g.p2Slots, getActivePool()) || open[0];
        g.p2Slots[chosen] = g.p2Current;
        g.p2SlotRounds[chosen] = g.round;
        g.p2Picked = true;
        g.p2Cat = chosen;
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
  setBoardStrip('draft-p1-strip', 'Выбор сделан, ждём соперника', '');
  renderSlotsGrid('p1-slots-grid', g.p1Slots, false, null);

  if (isAuto) return;

  if (!g.p2Picked && g.botPickTimer) {
    clearTimeout(g.botPickTimer);
    g.botPickTimer = setTimeout(() => {
      if (!state.botGame || state.botGame !== g || g.p2Picked) return;
      const open = CATEGORIES.map((c) => c.key).filter((k) => !g.p2Slots[k]);
      const pick = pickBotSlot(g.p2Current, open, state.botDifficulty, g.p2Slots, getActivePool());
      g.p2Slots[pick] = g.p2Current;
      g.p2SlotRounds[pick] = g.round;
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

  const ev = getRedactedBotEnemy(g);
  renderSlotsGrid('p1-slots-grid', g.p1Slots, false, null);
  renderSlotsGrid('p2-slots-grid', ev.slots, false, null, { enemyBoard: true });
  setBoardStrip('draft-p2-strip', fogStripText(g.round), 'fog-active', 'eyeOff');
  battleView.animator.loadImage(g.p1Current);
  battleView.animator.loadImage(g.p2Current);
  // Fog of War: hide opponent pick for THIS round only (revealed next round)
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
          {
            name: g.botName,
            slots: g.p2Slots,
            damageMult: state.botDifficulty === 'otaku' ? OTAKU_DAMAGE_MULT : 1
          }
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
    hint.innerHTML = `Онлайн-комната работает прямо в браузере. Не закрывайте вкладку, пока ждёте соперника и во время игры.`;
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

function renderLobbyTeamColumn(containerId, seatIndices, room, isHost) {
  const wrap = document.getElementById(containerId);
  if (!wrap) return;
  wrap.innerHTML = '';
  for (let order = 0; order < seatIndices.length; order++) {
    const sIdx = seatIndices[order];
    const pl = room.players[sIdx];
    const row = document.createElement('div');
    row.className = `lobby-seat-row ${pl ? (pl.isYou ? 'is-me' : '') : 'empty'} ${pl?.isHost ? 'is-host' : ''}`;

    const info = document.createElement('div');
    info.className = 'lobby-seat-info';
    const tag = document.createElement('div');
    tag.className = 'lobby-seat-tag';
    tag.textContent = pl
      ? `Слот ${order + 1}${pl.isHost ? ' / ХОСТ' : ''}${pl.isYou ? ' / ВЫ' : ''}`
      : (room.mode === '2v2_sum'
        ? `Слот ${order + 1} / свой состав каждый раунд`
        : `Слот ${order + 1} / ход в ${order === 0 ? 'нечётных' : 'чётных'} раундах`);
    const nameRow = document.createElement('div');
    nameRow.className = 'lobby-seat-name-row';
    if (pl?.isHost) {
      const crown = document.createElement('span');
      crown.className = 'host-crown';
      crown.title = 'Хост комнаты';
      crown.innerHTML = iconSvg('crown', 'ico-xs');
      nameRow.appendChild(crown);
    }
    const nm = document.createElement('div');
    nm.className = 'lobby-seat-name';
    nm.textContent = pl ? pl.name : 'Свободно (бот или игрок)';
    nameRow.appendChild(nm);
    info.append(tag, nameRow);
    row.appendChild(info);

    if (pl) {
      const actions = document.createElement('div');
      actions.className = 'lobby-seat-actions';
      const st = document.createElement('span');
      st.className = `lobby-seat-status ${pl.connected ? '' : 'off'}`;
      st.textContent = pl.connected ? 'В сети' : 'Офлайн';
      actions.appendChild(st);
      if (isHost && !pl.isYou && !pl.isBot) {
        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'lobby-kick-btn icon-kick';
        kickBtn.title = 'Исключить игрока (таймаут 30 сек)';
        kickBtn.setAttribute('aria-label', `Исключить ${pl.name}`);
        kickBtn.innerHTML = iconSvg('userX', 'ico-xs');
        kickBtn.addEventListener('click', () => {
          net.kickPlayer(sIdx).catch((e) => showToast(e.message, 'error'));
        });
        actions.appendChild(kickBtn);
      }
      row.appendChild(actions);
    } else {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lobby-claim-btn';
      btn.textContent = 'ЗАНЯТЬ';
      btn.addEventListener('click', () => {
        net.switchSeat(sIdx).catch((e) => showToast(e.message, 'error'));
      });
      row.appendChild(btn);
    }
    wrap.appendChild(row);
  }
}

function handleOnlineState(room) {
  state.onlineRoom = room;
  if (room?.lastNotice?.ts && room.lastNotice.ts > (state.lastNoticeTs || 0)) {
    state.lastNoticeTs = room.lastNotice.ts;
    if (room.lastNotice.text) showToast(room.lastNotice.text, 'info');
  }
  if (typeof room.serverNow === 'number') {
    state.onlineClockOffset = room.serverNow - Date.now();
  }
  const serverNow = () => Date.now() + state.onlineClockOffset;
  const is2v2 = room.mode === '2v2';
  const isSum = room.mode === '2v2_sum';
  const isSiege = room.mode === 'siege';
  const isAnyTeam = is2v2 || isSum;
  const me = room.players.find((p) => p?.isYou) || room.players.find(Boolean);
  const myTeamIdx = typeof me?.team === 'number' ? me.team : 0;
  const oppTeamIdx = myTeamIdx === 0 ? 1 : 0;
  const myTeam = room.teams?.[myTeamIdx] || null;
  const oppTeam = room.teams?.[oppTeamIdx] || null;
  const opp = room.players.find((p) => p && !p.isYou && p.team === oppTeamIdx) || null;
  const isHost = Boolean(me?.isHost || (me && room.hostId && room.players.some((p) => p?.isYou && p.isHost)));

  if (room.mode === 'siege' && room.phase !== 'lobby' && room.siege) {
    resetBoardRenderKeys();
    stopDraftTimer();
    battleView.destroy();
    hideRoundReveal();
    siegeView.pool = getPoolByAnimeIds(room.selectedAnimeIds);
    showScreen('siege');
    siegeView.syncOnlineState(room);
    return;
  }

  if (room.phase === 'lobby') {
    resetBoardRenderKeys();
    stopDraftTimer();
    battleView.destroy();
    siegeView.destroy();
    hideRoundReveal();
    showScreen('lobby');

    document.getElementById('lobby-room-code').textContent = room.code;
    const titleEl = document.getElementById('lobby-room-title');
    if (titleEl) {
      const fallbackTitle = room.players.find((p) => p?.isHost)?.name ? `Комната ${room.players.find((p) => p?.isHost).name}` : `Комната ${room.code}`;
      titleEl.textContent = room.title || fallbackTitle;
    }
    const visBadge = document.getElementById('lobby-vis-badge');
    if (visBadge) {
      const pub = Boolean(room.isPublic);
      visBadge.className = `lobby-vis-badge ${pub ? 'pub' : 'priv'}`;
      visBadge.innerHTML = `${iconSvg(pub ? 'globe' : 'lock', 'ico-xs')}<span>${pub ? 'ПУБЛИЧНАЯ' : 'ПРИВАТНАЯ'}</span>`;
    }
    const tagLabel = document.getElementById('lobby-tag-label');
    if (tagLabel) {
      tagLabel.textContent = room.mode === 'siege'
        ? 'NET // ЗАЩИТА'
        : isSum
          ? 'NET // 2 НА 2 СУММА • HP x2'
          : is2v2
            ? 'NET // 2 НА 2 ОБЩИЙ'
            : 'NET // ДУЭЛЬ 1 НА 1';
    }
    updateInviteUrl(room.code);

    const lobbyCard = document.querySelector('#screen-lobby .lobby-card');
    lobbyCard?.classList.toggle('wide-2v2', isAnyTeam);
    document.getElementById('lobby-versus-1v1')?.classList.toggle('hidden', isAnyTeam);
    document.getElementById('lobby-2v2-grid')?.classList.toggle('hidden', !isAnyTeam);
    document.getElementById('lobby-bot-diff-wrap')?.classList.toggle('hidden', !isAnyTeam);

    if (isAnyTeam) {
      renderLobbyTeamColumn('lobby-team1-seats', [0, 1], room, isHost);
      renderLobbyTeamColumn('lobby-team2-seats', [2, 3], room, isHost);
      document.querySelectorAll('#lobby-bot-diff-pills .diff-pill').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.diff === room.botDifficulty);
        btn.disabled = !isHost;
      });
    } else {
      const render1v1Slot = (slotIdx, player) => {
        const prefix = slotIdx === 0 ? 'p1' : 'p2';
        const slotEl = document.getElementById(`lobby-${prefix}-slot`);
        const badgeEl = document.getElementById(`lobby-${prefix}-badge`);
        const crownEl = document.getElementById(`lobby-${prefix}-crown`);
        const nameEl = document.getElementById(`lobby-${prefix}-name`);
        const statusEl = document.getElementById(`lobby-${prefix}-status`);
        const kickEl = document.getElementById(`btn-kick-${prefix}`);
        const avatarEl = slotEl?.querySelector('.seat-avatar');

        slotEl?.classList.toggle('is-host', Boolean(player?.isHost));
        crownEl?.classList.toggle('hidden', !player?.isHost);
        if (badgeEl) {
          const base = isSiege ? (slotIdx === 0 ? 'ЗАЩИТА' : 'АТАКА') : (slotIdx === 0 ? 'P1' : 'P2');
          badgeEl.textContent = player
            ? `${base}${player.isHost ? ' / ХОСТ' : ''}${player.isYou ? ' / ВЫ' : ''}`
            : base;
        }
        if (player) {
          nameEl.textContent = player.name;
          statusEl.textContent = player.connected ? 'В сети' : (slotIdx === 0 ? 'Подключается...' : 'Отключился');
          statusEl.className = `seat-status ${player.connected ? 'online' : ''}`;
          if (avatarEl) {
            avatarEl.innerHTML = iconSvg('user');
            avatarEl.classList.remove('waiting');
          }
        } else {
          nameEl.textContent = slotIdx === 0 ? 'Ожидание...' : 'Ждём соперника...';
          statusEl.textContent = slotIdx === 0 ? 'Свободный слот' : 'Передайте ссылку или код';
          statusEl.className = 'seat-status';
          if (avatarEl) {
            avatarEl.innerHTML = iconSvg('help');
            avatarEl.classList.add('waiting');
          }
        }
        if (kickEl) {
          const canKick = Boolean(isHost && player && !player.isYou && !player.isBot);
          kickEl.classList.toggle('hidden', !canKick);
          kickEl.dataset.seat = String(slotIdx);
        }
      };

      render1v1Slot(0, room.players[0]);
      render1v1Slot(1, room.players[1]);
    }

    document.querySelectorAll('#lobby-visibility-pills .diff-pill').forEach((btn) => {
      const wantPub = btn.dataset.pub === '1';
      btn.classList.toggle('active', wantPub === Boolean(room.isPublic));
      btn.disabled = !isHost;
    });
    document.querySelectorAll('#lobby-time-pills .diff-pill').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.sec) === room.roundSeconds);
      btn.disabled = !isHost;
    });
    document.getElementById('btn-lobby-anime-filter').disabled = !isHost;
    document.getElementById('lobby-anime-count').textContent =
      room.selectedAnimeIds?.length ? `${room.selectedAnimeIds.length} / ${state.animeList.length} аниме` : `${state.animeList.length} / ${state.animeList.length} аниме`;

    const startBtn = document.getElementById('btn-start-multiplayer');
    if (isAnyTeam) {
      const humans = room.players.filter((p) => p && !p.isBot).length;
      const botsNeeded = 4 - humans;
      const modeLbl = isSum ? '2 НА 2 СУММА' : '2 НА 2 ОБЩИЙ';
      if (!isHost) {
        startBtn.disabled = true;
        startBtn.textContent = `ЖДЁМ СТАРТА ОТ ХОСТА (${humans}/4)`;
      } else {
        startBtn.disabled = false;
        const suffix = botsNeeded > 0 ? `, +${botsNeeded} БОТ.` : '';
        startBtn.innerHTML = `<span>СТАРТ ${modeLbl} (${humans}/4${suffix})</span>${iconSvg('swords', 'btn-arrow')}`;
      }
    } else {
      const p2 = room.players[1];
      if (!p2) {
        startBtn.disabled = true;
        startBtn.textContent = 'ЖДЁМ ВТОРОГО ИГРОКА...';
      } else if (!isHost) {
        startBtn.disabled = true;
        startBtn.textContent = 'ЖДЁМ СТАРТА ОТ ХОСТА...';
      } else {
        startBtn.disabled = false;
        const label = isSiege ? 'НАЧАТЬ ЗАЩИТУ' : 'НАЧАТЬ БОЙ 1 НА 1';
        startBtn.innerHTML = `<span>${label}</span>${iconSvg('swords', 'btn-arrow')}`;
      }
    }
    return;
  }

  if (room.phase === 'drafting' || room.phase === 'round_reveal') {
    if (room.phase === 'drafting' && room.round === 1) {
      state.onlineBattleKey = '';
      state.lastSuggestionTs = 0;
    }
    battleView.destroy();
    cancelBotCountdown();
    hideBotPrep();
    showScreen('draft');
    document.getElementById('draft-mode-chip').textContent = isSum
      ? `2 НА 2 СУММА • ${room.code}`
      : is2v2
        ? `2 НА 2 ОБЩИЙ • ${room.code}`
        : `КОМНАТА ${room.code}`;
    document.getElementById('draft-emoji-bar').classList.remove('hidden');
    document.getElementById('draft-round-num').textContent = String(room.round);
    document.getElementById('draft-p1-badge').textContent = isAnyTeam ? `К${myTeamIdx + 1}` : 'P1';
    document.getElementById('draft-p1-name').textContent = isSum
      ? (me?.name || 'Ваш состав')
      : is2v2
        ? (myTeam?.name || 'Ваша команда')
        : (me?.name || 'Вы');
    document.getElementById('draft-p2-badge').textContent = isAnyTeam ? `К${oppTeamIdx + 1}` : 'ДРУГ';
    document.getElementById('draft-p2-name').textContent = isAnyTeam ? (oppTeam?.name || 'Соперники') : (opp?.name || 'Друг');

    const myTurn = isSum ? true : Boolean(me?.isActiveDrafter);
    const myBoardPicked = isSum ? Boolean(me?.pickedCurrent) : Boolean(myTeam?.pickedCurrent);
    const oppPicked = Boolean(oppTeam?.pickedCurrent);
    const spinDone = serverNow() >= room.spinEndsAt - 50;
    const canPick = room.phase === 'drafting' && myTurn && !myBoardPicked && spinDone;
    const suggestMode = room.phase === 'drafting' && is2v2 && !myTurn && !myBoardPicked && spinDone;
    const suggestion = is2v2 ? (myTeam?.suggestion || null) : null;

    if (suggestion && myTurn && suggestion.ts > state.lastSuggestionTs) {
      state.lastSuggestionTs = suggestion.ts;
      const catLbl = CATEGORY_MAP[suggestion.category]?.label || suggestion.category;
      showToast(`Совет от ${suggestion.fromName}: ${catLbl}`, 'gold');
    }

    const p1State = document.getElementById('draft-p1-state');
    const p2State = document.getElementById('draft-p2-state');

    if (myBoardPicked) {
      p1State.className = 'board-state done';
      p1State.textContent = 'Ход сделан';
      setBoardStrip('draft-p1-strip', 'Выбор сделан, ждём остальных', '');
    } else if (!spinDone) {
      p1State.className = 'board-state';
      p1State.textContent = 'Крутится...';
      setBoardStrip('draft-p1-strip', is2v2 ? `Выбирает в раунде: ${myTeam?.activeName || ''}` : 'Ваш состав', '');
    } else if (myTurn) {
      p1State.className = 'board-state';
      p1State.textContent = 'Выбирай категорию';
      if (suggestion) {
        const catLbl = CATEGORY_MAP[suggestion.category]?.label || suggestion.category;
        setBoardStrip('draft-p1-strip', `СОВЕТ ОТ ${suggestion.fromName}: ${catLbl}`, 'ally-turn');
      } else {
        setBoardStrip('draft-p1-strip', 'ТВОЙ ХОД: выбери свободную категорию', 'my-turn');
      }
    } else {
      p1State.className = 'board-state';
      p1State.textContent = 'Ход союзника';
      setBoardStrip('draft-p1-strip', `ХОД СОЮЗНИКА: ${myTeam?.activeName || 'Напарник'} (жми слот для совета)`, 'ally-turn');
    }

    const oppFogPending = Boolean(oppTeam?.fogPending);
    if (oppPicked) {
      p2State.className = 'board-state done';
      p2State.textContent = 'Выбрали (туман)';
    } else {
      p2State.className = 'board-state';
      p2State.textContent = spinDone ? 'Думают...' : 'Крутят рулетку...';
    }
    if (oppFogPending) {
      setBoardStrip('draft-p2-strip', fogStripText(room.round), 'fog-active', 'eyeOff');
    } else {
      const openedOpp = isSum
        ? (oppTeam?.memberBoards || []).reduce((acc, b) => acc + Object.values(b.slots || {}).filter(Boolean).length, 0)
        : Object.values(oppTeam?.slots || {}).filter(Boolean).length;
      const capTotal = isSum ? 16 : 8;
      setBoardStrip('draft-p2-strip', openedOpp > 0 ? `Прошлые раунды раскрыты (${openedOpp}/${capTotal})` : 'Туман войны скрывает 1 раунд', '');
    }

    const allyMiniEl = document.getElementById('ally-mini-board');
    const enemySumEl = document.getElementById('enemy-sum-boards');
    const p2GridEl = document.getElementById('p2-slots-grid');

    if (isSum) {
      const p1Key = makeSlotsKey(me?.slots, `sum_${canPick ? 1 : 0}_${room.round}`);
      if (state.boardRenderKeys.p1 !== p1Key) {
        state.boardRenderKeys.p1 = p1Key;
        renderSlotsGrid('p1-slots-grid', me?.slots || createEmptySlots(), canPick, (catKey) => {
          sound.pickLock();
          net.pickCategory(catKey).catch((e) => showToast(e.message, 'error'));
        });
      }
      if (allyMiniEl) {
        const allyBoard = (myTeam?.memberBoards || []).find((b) => !b.isYou);
        allyMiniEl.classList.remove('hidden');
        const allyStatus = allyBoard?.pickedCurrent ? 'ГОТОВ' : 'ВЫБИРАЕТ';
        const allyKey = makeSlotsKey(allyBoard?.slots, `${allyBoard?.name || ''}_${allyStatus}`);
        if (state.boardRenderKeys.ally !== allyKey) {
          state.boardRenderKeys.ally = allyKey;
          renderMiniSumBoard(allyMiniEl, `СОЮЗНИК: ${allyBoard?.name || ''}`, allyBoard?.slots, {
            statusText: allyStatus
          });
        }
      }
      p2GridEl?.classList.add('hidden');
      if (enemySumEl) {
        enemySumEl.classList.remove('hidden');
        const eBoards = oppTeam?.memberBoards || [];
        const eSumKey = eBoards.map((eb) => makeSlotsKey(eb.slots, `${eb.name}_${eb.fogPending ? 1 : 0}_${eb.pickedCurrent ? 1 : 0}`)).join('||');
        if (state.boardRenderKeys.enemySum !== eSumKey) {
          state.boardRenderKeys.enemySum = eSumKey;
          enemySumEl.innerHTML = '';
          for (const eb of eBoards) {
            const card = document.createElement('div');
            card.className = 'enemy-sum-card';
            renderMiniSumBoard(card, eb.name, eb.slots, {
              statusText: eb.fogPending ? 'ТУМАН ВОЙНЫ' : (eb.pickedCurrent ? 'ГОТОВ' : 'ДУМАЕТ')
            });
            enemySumEl.appendChild(card);
          }
        }
      }
    } else {
      allyMiniEl?.classList.add('hidden');
      enemySumEl?.classList.add('hidden');
      p2GridEl?.classList.remove('hidden');
      const p1Extra = `${room.mode}_${canPick ? 1 : 0}_${suggestMode ? 1 : 0}_${suggestion?.category || ''}_${suggestion?.fromSeat || ''}`;
      const p1Key = makeSlotsKey(myTeam?.slots, p1Extra);
      if (state.boardRenderKeys.p1 !== p1Key) {
        state.boardRenderKeys.p1 = p1Key;
        renderSlotsGrid('p1-slots-grid', myTeam?.slots || createEmptySlots(), canPick, (catKey) => {
          sound.pickLock();
          net.pickCategory(catKey).catch((e) => showToast(e.message, 'error'));
        }, {
          suggestMode,
          suggestion,
          onSuggest: (catKey) => {
            net.suggestCategory(catKey).catch((e) => showToast(e.message, 'error'));
          }
        });
      }
      const p2Key = makeSlotsKey(oppTeam?.slots, `${room.round}`);
      if (state.boardRenderKeys.p2 !== p2Key) {
        state.boardRenderKeys.p2 = p2Key;
        renderSlotsGrid('p2-slots-grid', oppTeam?.slots || createEmptySlots(), false, null, { enemyBoard: true });
      }
    }

    const activeChar = isSum ? (me?.currentChar || null) : (myTeam?.currentChar || me?.currentChar || null);
    if (room.phase === 'drafting') {
      hideRoundReveal();
      const spinKey = `${room.code}_r${room.round}_${room.spinEndsAt}`;
      if (state.onlineLastSpinKey !== spinKey && activeChar) {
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
        roulette.spin(pool.length >= 12 ? pool : state.characters, activeChar, dur).then(() => {
          const liveRoom = state.onlineRoom;
          if (!liveRoom || liveRoom.round !== room.round || liveRoom.phase !== 'drafting') return;
          const liveMe = liveRoom.players.find((p) => p?.isYou);
          const liveTeam = liveRoom.teams?.[liveMe?.team ?? 0];
          const liveSum = liveRoom.mode === '2v2_sum';
          const live2v2 = liveRoom.mode === '2v2';
          const livePicked = liveSum ? Boolean(liveMe?.pickedCurrent) : Boolean(liveTeam?.pickedCurrent);
          const liveTurn = liveSum ? true : Boolean(liveMe?.isActiveDrafter);
          const liveCanPick = liveTurn && !livePicked;
          const liveSuggest = live2v2 && !liveTurn && !livePicked;
          const livePrompt = livePicked
            ? 'Выбор сделан. Ждём остальных.'
            : (liveTurn ? 'Выберите свободную категорию ниже.' : `Ход союзника (${liveTeam?.activeName || ''}). Можно советовать слоты.`);
          document.getElementById('roulette-status-badge').className = 'roulette-status-badge landed';
          document.getElementById('roulette-status-badge').textContent = 'ВЫПАЛ ПЕРСОНАЖ';
          showSpotlight(liveSum ? (liveMe?.currentChar || activeChar) : (liveTeam?.currentChar || activeChar), livePrompt);
          renderSlotsGrid('p1-slots-grid', (liveSum ? liveMe?.slots : liveTeam?.slots) || createEmptySlots(), liveCanPick, (catKey) => {
            sound.pickLock();
            net.pickCategory(catKey).catch((e) => showToast(e.message, 'error'));
          }, {
            suggestMode: liveSuggest,
            suggestion: live2v2 ? (liveTeam?.suggestion || null) : null,
            onSuggest: (catKey) => {
              net.suggestCategory(catKey).catch((e) => showToast(e.message, 'error'));
            }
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
            const myT = r.teams?.[myP?.team ?? 0];
            const picked = r.mode === '2v2_sum' ? Boolean(myP?.pickedCurrent) : Boolean(myT?.pickedCurrent);
            const turn = r.mode === '2v2_sum' ? true : Boolean(myP?.isActiveDrafter);
            const cap = picked ? 'ЖДЁМ ОСТАЛЬНЫХ...' : (turn ? 'ОСТАЛОСЬ ВРЕМЕНИ' : 'ХОД СОЮЗНИКА');
            updateTimerVisual(rem, r.roundSeconds, cap);
            // Deadline watchdog: prevents stalling at 0 if a browser throttled timers
            if (rem <= -1.2 && now - state.lastDeadlinePingAt > 2000) {
              state.lastDeadlinePingAt = now;
              net.checkDeadline();
            }
          }
          return true;
        });
      } else if (serverNow() >= room.spinEndsAt && activeChar) {
        const prompt = myBoardPicked
          ? 'Выбор сделан. Ждём остальных.'
          : (myTurn ? 'Выберите свободную категорию ниже.' : `Ход союзника (${myTeam?.activeName || ''}). Можно советовать слоты.`);
        showSpotlight(activeChar, prompt);
      }
    } else if (room.phase === 'round_reveal') {
      stopDraftTimer();
      const last = room.roundHistory?.[room.roundHistory.length - 1];
      if (last) {
        if (isSum && Array.isArray(last.bySeat)) {
          const myEntry = last.bySeat[me?.slotIdx ?? 0];
          if (myEntry?.char) battleView.animator.loadImage(myEntry.char);
          showRoundReveal(
            last.round,
            me?.name || 'Вы', myEntry?.char, myEntry?.category,
            oppTeam?.name || 'Соперники', null, null,
            Boolean(myEntry?.autoPicked), false, true
          );
        } else {
          const myEntry = myTeamIdx === 0 ? last.t0 : last.t1;
          const oppEntry = myTeamIdx === 0 ? last.t1 : last.t0;
          if (myEntry?.char) battleView.animator.loadImage(myEntry.char);
          const oppLabel = isAnyTeam ? (oppTeam?.name || 'Соперники') : (opp?.name || 'Друг');
          showRoundReveal(
            last.round,
            myEntry?.who || me?.name || 'Вы', myEntry?.char, myEntry?.category,
            oppLabel, null, null,
            Boolean(myEntry?.autoPicked), Boolean(oppEntry?.autoPicked), true
          );
        }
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
      battleView.present(room.battle, myTeamIdx + 1);
    }

    // Rematch vote button status (count human players only)
    const rematchBtn = document.getElementById('btn-rematch');
    const votes = room.rematchVotes || [];
    const humanIndices = room.players.map((p, idx) => (p && !p.isBot ? idx : -1)).filter((i) => i >= 0);
    const totalHumans = Math.max(1, humanIndices.length);
    const count = humanIndices.filter((i) => Boolean(votes[i])).length;
    const myIdx = room.players.findIndex((p) => p?.isYou);
    if (myIdx >= 0 && votes[myIdx]) {
      rematchBtn.innerHTML = `${iconSvg('clock')}<span>ЖДЁМ ИГРОКОВ (${count}/${totalHumans})</span>`;
      rematchBtn.disabled = true;
    } else {
      rematchBtn.innerHTML = `${iconSvg('refresh')}<span>${count > 0 ? `ПРИНЯТЬ РЕВАНШ (${count}/${totalHumans})` : 'РЕВАНШ'}</span>`;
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

  const allBtn = document.getElementById('btn-filter-all');
  if (allBtn) allBtn.textContent = `Выбрать все (${state.animeList.length})`;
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
      showToast(`Выбраны все ${state.animeList.length} аниме, нужно хотя бы 12 персонажей`, 'gold');
    }
    document.getElementById('modal-anime-filter').classList.add('hidden');
    const amHost = Boolean(state.onlineRoom?.players?.find((p) => p?.isYou)?.isHost);
    if (state.mode === 'online' && state.onlineRoom?.phase === 'lobby' && amHost) {
      net.updateSettings({ selectedAnimeIds: [...state.selectedAnimeIds] }).catch((e) => showToast(e.message, 'error'));
    }
  });

  render();
}

function resetToHome(skipLeave = false) {
  stopDraftTimer();
  cancelBotCountdown();
  battleView.destroy();
  siegeView.destroy();
  hideBotPrep();
  hideRoundReveal();
  hideSpotlight();
  net.cancelRoomScan();
  if (!skipLeave) net.leaveRoom();
  state.botGame = null;
  state.onlineRoom = null;
  state.mode = null;
  state.onlineLastSpinKey = '';
  state.onlineBattleKey = '';
  state.lastSuggestionTs = 0;
  state.lastNoticeTs = 0;
  resetBoardRenderKeys();

  const rematchBtn = document.getElementById('btn-rematch');
  rematchBtn.innerHTML = `${iconSvg('refresh')}<span>РЕВАНШ</span>`;
  rematchBtn.disabled = false;

  if (window.location.search.includes('room=')) {
    window.history.replaceState({}, '', window.location.pathname);
  }
  showScreen('home');
}

function goHome() {
  resetToHome(false);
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
  const list = document.getElementById('changelog-list');
  const modal = document.getElementById('modal-changelog');
  if (!btn || !modal) return;

  if (txt) txt.textContent = `v${APP_VERSION}`;
  if (cur) cur.textContent = APP_VERSION;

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

function syncProfileUi(force = false) {
  const rev = getProfileRevision();
  const p = getProfile();
  const remaining = getRemainingNickChanges();
  const locked = Boolean(p.nickname) && remaining <= 0;

  const homeInput = document.getElementById('player-name-input');
  const homeSaveBtn = document.getElementById('btn-save-home-nick');
  const modalInput = document.getElementById('profile-nick-input');
  const modalSaveBtn = document.getElementById('btn-save-profile-nick');
  const hintEl = document.getElementById('profile-nick-hint');

  if (homeInput) {
    if (document.activeElement !== homeInput && homeInput.value !== p.nickname) homeInput.value = p.nickname;
    homeInput.disabled = locked;
    homeInput.title = locked ? `Лимит смены ника исчерпан (${MAX_NICK_CHANGES} из ${MAX_NICK_CHANGES})` : 'От 3 до 12 букв/цифр без спецсимволов';
  }
  if (homeSaveBtn) homeSaveBtn.disabled = locked;
  if (modalInput) {
    if (document.activeElement !== modalInput && modalInput.value !== p.nickname) modalInput.value = p.nickname;
    modalInput.disabled = locked;
  }
  if (modalSaveBtn) modalSaveBtn.disabled = locked;
  if (hintEl) {
    hintEl.textContent = locked
      ? `Лимит смены никнейма исчерпан (${MAX_NICK_CHANGES} из ${MAX_NICK_CHANGES}).`
      : `От 3 до 12 символов без спецсимволов и эмоджи. Осталось смен: ${remaining} из ${MAX_NICK_CHANGES}`;
    hintEl.classList.toggle('limit-reached', locked);
  }

  if (!force && state.lastProfileRev === rev) return;
  state.lastProfileRev = rev;

  const label = document.getElementById('topbar-profile-label');
  if (label) {
    const totalOnline = p.onlineWins + p.onlineLosses;
    const baseName = p.nickname || 'Профиль';
    label.textContent = totalOnline > 0 ? `${baseName} ${p.onlineWins}W/${p.onlineLosses}L` : baseName;
  }
  const avSrc = p.avatar || '';
  const topAv = document.getElementById('topbar-avatar-img');
  const topIco = document.getElementById('topbar-avatar-icon');
  if (topAv && topIco) {
    topAv.classList.toggle('hidden', !avSrc);
    topIco.classList.toggle('hidden', Boolean(avSrc));
    if (avSrc) topAv.src = avSrc;
  }
  const prevAv = document.getElementById('profile-avatar-preview');
  const clearAvBtn = document.getElementById('btn-clear-avatar');
  if (prevAv) {
    prevAv.src = avSrc || makeFallbackAvatar(p.nickname || 'P1', '#f4d000');
  }
  if (clearAvBtn) {
    clearAvBtn.classList.toggle('hidden', !avSrc);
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
        <span class="prof-stat-label">2 на 2 / Защита</span>
        <span class="prof-stat-val">${p.teamWins || 0}/${p.teamLosses || 0} • ${p.siegeWins || 0}/${p.siegeLosses || 0}</span>
        <span class="prof-stat-sub">${teamTotal + (p.siegeWins || 0) + (p.siegeLosses || 0) ? `Всего игр: ${onTotal + botTotal + teamTotal + (p.siegeWins || 0) + (p.siegeLosses || 0)}` : `Всего игр: ${onTotal + botTotal}`}</span>
      </div>
    `;
  }
  const histTitle = document.getElementById('profile-history-title');
  if (histTitle) {
    histTitle.textContent = p.recentMatches.length
      ? `История матчей (${p.recentMatches.length}, время ЯКТ)`
      : 'История матчей (время ЯКТ)';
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
  const homeSaveBtn = document.getElementById('btn-save-home-nick');
  const modalInput = document.getElementById('profile-nick-input');
  const saveBtn = document.getElementById('btn-save-profile-nick');
  const avatarInput = document.getElementById('profile-avatar-file');
  const uploadAvatarBtn = document.getElementById('btn-upload-avatar');
  const clearAvatarBtn = document.getElementById('btn-clear-avatar');

  syncProfileUi(true);

  uploadAvatarBtn?.addEventListener('click', () => avatarInput?.click());
  avatarInput?.addEventListener('change', async () => {
    const file = avatarInput.files?.[0];
    avatarInput.value = '';
    if (!file) return;
    try {
      const dataUrl = await processAvatarFile(file);
      const res = setAvatar(dataUrl);
      if (!res.ok) throw new Error(res.error);
      syncProfileUi(true);
      showToast('Аватар сохранён', 'gold');
    } catch (err) {
      showToast(err.message || 'Не удалось загрузить аватар', 'error');
    }
  });
  clearAvatarBtn?.addEventListener('click', () => {
    setAvatar('');
    syncProfileUi(true);
    showToast('Аватар удалён', 'info');
  });

  const commitNickname = (rawValue) => {
    const res = setNickname(rawValue);
    syncProfileUi(true);
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    if (!res.changed) {
      showToast(`Никнейм уже сохранён: ${res.nickname}`, 'info');
      return;
    }
    showToast(`Никнейм сохранён: ${res.nickname}. Осталось смен: ${res.remaining} из ${MAX_NICK_CHANGES}`, 'gold');
  };

  homeSaveBtn?.addEventListener('click', () => commitNickname(homeInput?.value || ''));
  homeInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commitNickname(homeInput.value);
  });

  saveBtn?.addEventListener('click', () => commitNickname(modalInput?.value || ''));
  modalInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') commitNickname(modalInput.value);
  });

  openBtn?.addEventListener('click', () => {
    syncProfileUi(true);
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

  renderHomeShowcase(false);
  scheduleShowcaseCycle();
  document.getElementById('btn-shuffle-showcase')?.addEventListener('click', () => {
    showcaseIdx = (showcaseIdx + 1) % SHOWCASE_TRIOS.length;
    renderHomeShowcase(true);
    scheduleShowcaseCycle();
  });

  buildAnimeFilterModal();
  const catalogModal = initCatalogModal(data.anime, data.characters);

  // Network callbacks
  net.onState = (room) => handleOnlineState(room);
  net.onAvatar = ({ avatarKey, avatar }) => {
    if (!state.onlineRoom || !Array.isArray(state.onlineRoom.players)) return;
    let changed = false;
    for (const p of state.onlineRoom.players) {
      if (p && p.avatarKey === avatarKey && p.avatar !== avatar) {
        p.avatar = avatar;
        changed = true;
      }
    }
    if (changed) handleOnlineState(state.onlineRoom);
  };
  net.onEmoji = (evt) => spawnEmojiBurst(evt);
  net.onError = (msg) => {
    if (msg) showToast(msg, 'error');
  };
  net.onKicked = (info) => {
    const sec = info?.retryAfterSec || 30;
    resetToHome(true);
    showToast(`${info?.reason || 'Хост исключил вас из лобби'}. Повторный вход через ${sec} сек.`, 'error');
  };
  net.onHostLeft = (msg) => {
    resetToHome(true);
    showToast(msg || 'Хост вышел из комнаты', 'error');
  };

  // Topbar controls
  document.getElementById('btn-mute').addEventListener('click', () => {
    sound.toggleMute();
    syncVolSlider();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const openModals = [...document.querySelectorAll('.modal:not(.hidden)')];
      if (openModals.length) {
        const top = openModals[openModals.length - 1];
        top.classList.add('hidden');
        if (top.id === 'modal-online') net.cancelRoomScan();
      }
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
  document.getElementById('btn-create-anime-filter')?.addEventListener('click', () => {
    document.getElementById('modal-anime-filter').classList.remove('hidden');
  });
  document.getElementById('btn-prep-anime-filter')?.addEventListener('click', () => {
    document.getElementById('modal-anime-filter').classList.remove('hidden');
  });

  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.close;
      document.getElementById(id)?.classList.add('hidden');
      if (id === 'modal-online') net.cancelRoomScan();
    });
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', () => {
      const parent = bd.parentElement;
      parent?.classList.add('hidden');
      if (parent?.id === 'modal-online') net.cancelRoomScan();
    });
  });

  // Prep mode & role pills (Duel 1v1 vs Защита 5v10)
  let prepMode = 'duel';
  let siegeDraftRole = 'defender';
  const syncPrepModeUi = () => {
    const isSiegeMode = prepMode === 'siege';
    document.querySelectorAll('#prep-mode-pills .diff-pill').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === prepMode);
    });
    document.getElementById('prep-siege-role-row')?.classList.toggle('hidden', !isSiegeMode);
    document.getElementById('prep-time-group')?.classList.toggle('hidden', isSiegeMode);
    const chip = document.querySelector('.prep-rounds-chip');
    if (chip) chip.textContent = isSiegeMode ? '5 РАУНДОВ' : '8 РАУНДОВ';
    const p2Name = document.getElementById('prep-p2-name');
    if (p2Name && isSiegeMode) {
      p2Name.textContent = `Бот • ${siegeDraftRole === 'defender' ? 'Атака (10)' : 'Защита (5)'}`;
    } else {
      syncBotPrepUI();
    }
  };
  document.querySelectorAll('#prep-mode-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      prepMode = btn.dataset.mode === 'siege' ? 'siege' : 'duel';
      syncPrepModeUi();
    });
  });
  document.querySelectorAll('#prep-siege-role-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      siegeDraftRole = btn.dataset.role === 'attacker' ? 'attacker' : 'defender';
      document.querySelectorAll('#prep-siege-role-pills .diff-pill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      syncPrepModeUi();
    });
  });

  // Prep difficulty pills (all bot settings live in prep screen)
  document.querySelectorAll('#prep-difficulty-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.botDifficulty = btn.dataset.diff;
      syncBotDifficultyUI();
      if (prepMode === 'siege') syncPrepModeUi();
    });
  });

  // Prep screen controls
  document.querySelectorAll('#prep-time-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sec = Number(btn.dataset.sec) || 20;
      state.botRoundSeconds = sec;
      document.querySelectorAll('#prep-time-pills .diff-pill').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.sec) === sec);
      });
      if (state.mode === 'bot' && state.botGame?.inPrep) {
        state.botGame.roundSeconds = sec;
        updateTimerVisual(sec, sec, 'ПОДГОТОВКА');
      }
    });
  });

  document.getElementById('btn-prep-back')?.addEventListener('click', goHome);
  document.getElementById('btn-prep-start')?.addEventListener('click', () => {
    const g = state.botGame;
    if (state.mode !== 'bot' || !g || !g.inPrep) return;
    sound.ensureContext();
    if (prepMode === 'siege') {
      const pool = getActivePool();
      const uniqAnime = new Set(pool.map((c) => c.animeId));
      if (uniqAnime.size < 3) {
        showToast('Для режима Защита выберите минимум 3 вселенные аниме', 'error');
        return;
      }
      g.inPrep = false;
      hideBotPrep();
      state.mode = 'siege';
      showScreen('siege');
      siegeView.startBotSiege({
        pool,
        playerName: getPlayerName(),
        playerAvatar: getAvatar(),
        myRole: siegeDraftRole,
        difficulty: state.botDifficulty || 'tactic'
      });
      return;
    }
    g.inPrep = false;
    g.roundSeconds = state.botRoundSeconds || 20;
    hideBotPrep();
    runBotStartCountdown(g);
  });

  // Play vs Bot
  document.getElementById('btn-play-bot').addEventListener('click', () => {
    syncPrepModeUi();
    startBotMatch();
  });

  // ==================== SIEGE (ЗАЩИТА) HOOKS ====================
  siegeView.onExit = () => goHome();
  siegeView.onComplete = (entry) => {
    if (recordMatch(entry)) syncProfileUi();
  };
  siegeView.onOnlineAction = (action, payload) => {
    net.sendSiegeAction(action, payload).catch((err) => showToast(err.message, 'error'));
  };

  // Join online room (accepts bare code or pasted ?room=CODE invite URL)
  const extractRoomCode = (raw) => {
    const str = String(raw || '').trim();
    if (!str) return '';
    try {
      const m = str.match(/[?&]room=([A-Za-z0-9]{4,12})/i);
      if (m) return m[1].toUpperCase();
    } catch {}
    return str.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
  };

  const joinByCode = async (rawCode) => {
    const code = extractRoomCode(rawCode);
    if (code.length < 4) {
      showToast('Введите код комнаты', 'error');
      return false;
    }
    const inputEl = document.getElementById('join-code-input');
    if (inputEl && inputEl.value !== code) inputEl.value = code;
    sound.ensureContext();
    const joinBtn = document.getElementById('btn-join-room');
    const prevTxt = joinBtn.textContent;
    joinBtn.disabled = true;
    joinBtn.textContent = '...';
    try {
      net.cancelRoomScan();
      state.mode = 'online';
      state.onlineLastSpinKey = '';
      state.onlineBattleKey = '';
      const res = await net.joinRoom(code, getPlayerName(), getAvatar());
      document.getElementById('modal-online')?.classList.add('hidden');
      document.getElementById('modal-create-room')?.classList.add('hidden');
      window.history.replaceState({}, '', `${window.location.pathname}?room=${res.code}`);
      handleOnlineState(res.state);
      showToast(`Вы подключились к комнате ${res.code}`, 'gold');
      return true;
    } catch (err) {
      showToast(err.message, 'error');
      return false;
    } finally {
      joinBtn.disabled = false;
      joinBtn.textContent = prevTxt;
    }
  };

  // ==================== ONLINE COMMUNITY BROWSER ====================
  const modeMeta = (m) => {
    if (m === 'siege') return { label: 'ЗАЩИТА', cls: 'siege' };
    if (m === '2v2_sum') return { label: '2 НА 2 СУММА', cls: 'sum' };
    if (m === '2v2') return { label: '2 НА 2 ОБЩИЙ', cls: 'team' };
    return { label: '1 НА 1', cls: 'duel' };
  };

  const renderOnlineRoomsList = (isScanning = false) => {
    const wrap = document.getElementById('online-rooms-list');
    if (!wrap) return;
    wrap.innerHTML = '';
    const roomsArr = [...state.onlineFoundRooms.values()]
      .filter((r) => state.onlineFilterMode === 'all' || r.mode === state.onlineFilterMode)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    if (!roomsArr.length) {
      const empty = document.createElement('div');
      empty.className = 'online-empty';
      const title = document.createElement('div');
      title.className = 'online-empty-title';
      const relaysBlocked = !isScanning && net.isP2P() && Boolean(net.lastScanMeta?.relaysUnreachable);
      title.textContent = isScanning
        ? 'Ищем открытые лобби...'
        : relaysBlocked
          ? 'Не удалось подключиться к серверам поиска'
          : 'Свободных публичных комнат пока нет';
      const sub = document.createElement('div');
      sub.className = 'online-empty-sub';
      sub.textContent = isScanning
        ? 'Проверяем активные комнаты сообщества.'
        : relaysBlocked
          ? 'Сеть или провайдер ограничивает доступ к онлайн-серверам. Попробуйте сменить сеть (Wi-Fi или мобильный интернет) или включить VPN.'
          : 'Создайте свою комнату или переключите фильтр режима.';
      empty.append(title, sub);
      if (!isScanning) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cta-btn cta-orange compact';
        btn.innerHTML = relaysBlocked
          ? `${iconSvg('refresh')}<span>Повторить поиск</span>`
          : `${iconSvg('plus')}<span>Создать комнату</span>`;
        btn.addEventListener('click', () => {
          if (relaysBlocked) {
            scanPublicRooms();
          } else {
            document.getElementById('modal-online')?.classList.add('hidden');
            openCreateRoomModal();
          }
        });
        empty.appendChild(btn);
      }
      wrap.appendChild(empty);
      return;
    }

    for (const r of roomsArr) {
      const card = document.createElement('div');
      card.className = 'room-card';

      const main = document.createElement('div');
      main.className = 'room-card-main';

      const top = document.createElement('div');
      top.className = 'room-card-top';
      const meta = modeMeta(r.mode);
      const modeBadge = document.createElement('span');
      modeBadge.className = `room-mode-chip ${meta.cls}`;
      modeBadge.textContent = meta.label;
      const codeBadge = document.createElement('span');
      codeBadge.className = 'room-code-chip';
      codeBadge.textContent = r.code;
      const titleEl = document.createElement('span');
      titleEl.className = 'room-card-title';
      titleEl.textContent = r.title || `Комната ${r.hostName || r.code}`;
      top.append(modeBadge, titleEl, codeBadge);

      const sub = document.createElement('div');
      sub.className = 'room-card-meta';
      const parts = [
        `Хост: ${r.hostName || 'Игрок'}`,
        `${r.roundSeconds || 20} сек`,
        `${r.animeCount || state.animeList.length} аниме`
      ];
      if (r.mode === '2v2' || r.mode === '2v2_sum') {
        parts.push(`Боты: ${BOT_DIFFICULTY_LABELS[r.botDifficulty] || 'Мидл'}`);
      }
      sub.textContent = parts.join(' / ');
      main.append(top, sub);

      const side = document.createElement('div');
      side.className = 'room-card-side';
      const cap = document.createElement('span');
      cap.className = 'room-cap-badge';
      cap.textContent = `${r.playersCount || 1} / ${r.maxPlayers || 2}`;
      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = 'cta-btn cta-yellow compact';
      joinBtn.innerHTML = `<span>Войти</span>${iconSvg('arrowRight', 'btn-arrow')}`;
      joinBtn.addEventListener('click', async () => {
        joinBtn.disabled = true;
        const ok = await joinByCode(r.code);
        if (!ok) {
          joinBtn.disabled = false;
          scanPublicRooms();
        }
      });
      side.append(cap, joinBtn);

      card.append(main, side);
      wrap.appendChild(card);
    }
  };

  let scanInFlight = false;
  const updateScanStatusText = (progressText = '') => {
    const statusEl = document.getElementById('online-scan-status');
    if (!statusEl) return;
    const totalFound = state.onlineFoundRooms.size;
    const filteredCount = state.onlineFilterMode === 'all'
      ? totalFound
      : [...state.onlineFoundRooms.values()].filter((r) => r.mode === state.onlineFilterMode).length;
    if (progressText) {
      statusEl.textContent = state.onlineFilterMode === 'all'
        ? `${progressText} (найдено: ${totalFound})`
        : `${progressText} (показано: ${filteredCount} из ${totalFound})`;
    } else {
      statusEl.textContent = state.onlineFilterMode === 'all'
        ? `Найдено: ${totalFound}`
        : `Показано: ${filteredCount} из ${totalFound}`;
    }
  };

  let scanReqSeq = 0;
  const scanPublicRooms = async () => {
    const seq = ++scanReqSeq;
    scanInFlight = true;
    const statusEl = document.getElementById('online-scan-status');
    const noteEl = document.getElementById('online-discovery-note');
    const refreshBtn = document.getElementById('btn-refresh-rooms');
    if (noteEl) {
      noteEl.textContent = net.isP2P()
        ? 'Открытые лобби 1 на 1, 2 на 2 и Защита до старта матча. Работает с телефонов и ПК.'
        : 'Видны только публичные комнаты в ожидании. После старта матча комната скрывается.';
    }
    state.onlineFoundRooms.clear();
    if (statusEl) statusEl.textContent = net.isP2P() ? 'Поиск лобби...' : 'Загрузка...';
    if (refreshBtn) refreshBtn.disabled = true;
    renderOnlineRoomsList(true);

    try {
      const list = await net.listPublicRooms({
        mode: 'all',
        onRoom: (card) => {
          if (seq !== scanReqSeq) return;
          state.onlineFoundRooms.set(card.code, card);
          renderOnlineRoomsList(true);
          updateScanStatusText(net.isP2P() ? 'Идёт поиск' : '');
        },
        onProgress: (done, total) => {
          if (seq !== scanReqSeq) return;
          if (net.isP2P() && total > 0) {
            updateScanStatusText(`Поиск ${done}/${total}`);
          }
        }
      });
      if (seq !== scanReqSeq) return;
      for (const c of list) state.onlineFoundRooms.set(c.code, c);
      scanInFlight = false;
      renderOnlineRoomsList(false);
      if (net.isP2P() && net.lastScanMeta?.relaysUnreachable && state.onlineFoundRooms.size === 0) {
        if (statusEl) statusEl.textContent = 'Нет связи с серверами';
      } else {
        updateScanStatusText('');
      }
    } catch (err) {
      if (seq !== scanReqSeq) return;
      scanInFlight = false;
      renderOnlineRoomsList(false);
      if (statusEl) statusEl.textContent = 'Ошибка поиска';
      showToast(err.message, 'error');
    } finally {
      if (seq === scanReqSeq && refreshBtn) refreshBtn.disabled = false;
    }
  };

  // ==================== CREATE ROOM MODAL ====================
  const MODE_HINTS = {
    '1v1': 'Классическая дуэль на 8 раундов с туманом войны на 1 раунд.',
    '2v2': 'Общий состав на пару, ходы по очереди с советами союзнику. Пустые места займут боты.',
    '2v2_sum': 'У каждого свой состав, в бою статы пары складываются и HP x2. Пустые места займут боты.',
    'siege': '5 раундов по 3 героя из разных вселенных. Защитник (P1) берет 1 себе (HP x1.5), 2 идут атакующему (P2). Дуэли 1 на 1 с уникальными приемами и 1 отзывом.'
  };

  const syncCreateModalUi = () => {
    const d = state.createDraft;
    document.querySelectorAll('#create-room-mode-pills .diff-pill').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === d.mode);
    });
    const modeHint = document.getElementById('create-room-mode-hint');
    if (modeHint) modeHint.textContent = MODE_HINTS[d.mode] || MODE_HINTS['1v1'];
    const isTeam = d.mode === '2v2' || d.mode === '2v2_sum';
    document.getElementById('create-room-bot-wrap')?.classList.toggle('hidden', !isTeam);

    document.querySelectorAll('#create-room-vis-pills .diff-pill').forEach((b) => {
      b.classList.toggle('active', (b.dataset.pub === '1') === Boolean(d.isPublic));
    });
    const visHint = document.getElementById('create-room-vis-hint');
    if (visHint) {
      visHint.textContent = d.isPublic
        ? 'Появится во вкладке Онлайн, пока вы не нажмёте Старт.'
        : 'Скрыта из списка Онлайн. Вход только по коду или ссылке.';
    }

    document.querySelectorAll('#create-room-time-pills .diff-pill').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.sec) === d.roundSeconds);
    });
    document.querySelectorAll('#create-room-bot-pills .diff-pill').forEach((b) => {
      b.classList.toggle('active', b.dataset.diff === d.botDifficulty);
    });
    updateFilterCounters();
  };

  const openCreateRoomModal = () => {
    state.createDraft.botDifficulty = state.botDifficulty || 'tactic';
    const titleInput = document.getElementById('create-room-title');
    if (titleInput && !titleInput.value.trim()) {
      const nick = getProfile().nickname;
      titleInput.placeholder = nick ? `Комната ${nick}` : 'Например: Для своих или Без Годжо';
    }
    syncCreateModalUi();
    document.getElementById('modal-create-room')?.classList.remove('hidden');
  };

  const createOnlineRoom = async (roomMode, btn, opts = {}) => {
    sound.ensureContext();
    const prevHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Создаём...';
    try {
      net.cancelRoomScan();
      state.mode = 'online';
      state.onlineLastSpinKey = '';
      state.onlineBattleKey = '';
      state.lastSuggestionTs = 0;
      const ids = state.selectedAnimeIds.size === state.animeList.length ? [] : [...state.selectedAnimeIds];
      const roundSeconds = [15, 20, 30].includes(Number(opts.roundSeconds)) ? Number(opts.roundSeconds) : 20;
      const botDiff = opts.botDifficulty || state.botDifficulty;
      const res = await net.createRoom(getPlayerName(), roundSeconds, ids, roomMode, botDiff, {
        title: opts.title || '',
        isPublic: typeof opts.isPublic === 'boolean' ? opts.isPublic : true,
        avatar: getAvatar()
      });
      document.getElementById('modal-create-room')?.classList.add('hidden');
      document.getElementById('modal-online')?.classList.add('hidden');
      window.history.replaceState({}, '', `${window.location.pathname}?room=${res.code}`);
      handleOnlineState(res.state);
      const label = roomMode === 'siege' ? 'Защита' : roomMode === '2v2_sum' ? '2 на 2 сумма' : roomMode === '2v2' ? '2 на 2 общий' : '1 на 1';
      showToast(`Комната ${label} ${res.code} создана`, 'gold');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = prevHtml;
    }
  };

  document.getElementById('btn-open-online')?.addEventListener('click', () => {
    sound.ensureContext();
    document.getElementById('modal-online')?.classList.remove('hidden');
    scanPublicRooms();
  });
  document.getElementById('btn-open-create-room')?.addEventListener('click', openCreateRoomModal);
  document.getElementById('btn-online-go-create')?.addEventListener('click', () => {
    net.cancelRoomScan();
    document.getElementById('modal-online')?.classList.add('hidden');
    openCreateRoomModal();
  });
  document.getElementById('btn-refresh-rooms')?.addEventListener('click', scanPublicRooms);

  document.querySelectorAll('#online-mode-filters .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#online-mode-filters .diff-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.onlineFilterMode = btn.dataset.mode || 'all';
      renderOnlineRoomsList(scanInFlight);
      updateScanStatusText(scanInFlight && net.isP2P() ? 'Идёт поиск' : '');
    });
  });

  document.querySelectorAll('#create-room-mode-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.createDraft.mode = btn.dataset.mode || '1v1';
      syncCreateModalUi();
    });
  });
  document.querySelectorAll('#create-room-vis-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.createDraft.isPublic = btn.dataset.pub === '1';
      syncCreateModalUi();
    });
  });
  document.querySelectorAll('#create-room-time-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.createDraft.roundSeconds = Number(btn.dataset.sec) || 20;
      syncCreateModalUi();
    });
  });
  document.querySelectorAll('#create-room-bot-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.createDraft.botDifficulty = btn.dataset.diff || 'tactic';
      syncCreateModalUi();
    });
  });
  document.getElementById('btn-submit-create-room')?.addEventListener('click', (e) => {
    const title = document.getElementById('create-room-title')?.value || '';
    createOnlineRoom(state.createDraft.mode, e.currentTarget, {
      title,
      isPublic: state.createDraft.isPublic,
      roundSeconds: state.createDraft.roundSeconds,
      botDifficulty: state.createDraft.botDifficulty
    });
  });

  document.getElementById('btn-join-room').addEventListener('click', () => {
    joinByCode(document.getElementById('join-code-input').value);
  });
  document.getElementById('join-code-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinByCode(e.currentTarget.value);
  });
  document.getElementById('join-code-input').addEventListener('paste', () => {
    setTimeout(() => {
      const el = document.getElementById('join-code-input');
      if (!el) return;
      const extracted = extractRoomCode(el.value);
      if (extracted && el.value.trim().length > extracted.length) {
        el.value = extracted;
      }
    }, 0);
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

  document.querySelectorAll('#lobby-visibility-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const amHost = Boolean(state.onlineRoom?.players?.find((p) => p?.isYou)?.isHost);
      if (state.mode === 'online' && amHost) {
        net.updateSettings({ isPublic: btn.dataset.pub === '1' }).catch((e) => showToast(e.message, 'error'));
      }
    });
  });

  document.getElementById('btn-kick-p1')?.addEventListener('click', (e) => {
    const seat = Number(e.currentTarget.dataset.seat ?? 0);
    net.kickPlayer(seat).catch((err) => showToast(err.message, 'error'));
  });
  document.getElementById('btn-kick-p2')?.addEventListener('click', (e) => {
    const seat = Number(e.currentTarget.dataset.seat ?? 1);
    net.kickPlayer(seat).catch((err) => showToast(err.message, 'error'));
  });

  document.querySelectorAll('#lobby-time-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const amHost = Boolean(state.onlineRoom?.players?.find((p) => p?.isYou)?.isHost);
      if (state.mode === 'online' && amHost) {
        net.updateSettings({ roundSeconds: Number(btn.dataset.sec) }).catch((e) => showToast(e.message, 'error'));
      }
    });
  });

  document.querySelectorAll('#lobby-bot-diff-pills .diff-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const amHost = Boolean(state.onlineRoom?.players?.find((p) => p?.isYou)?.isHost);
      if (state.mode === 'online' && amHost) {
        net.updateSettings({ botDifficulty: btn.dataset.diff }).catch((e) => showToast(e.message, 'error'));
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
          else showToast('Комната уже заполнена', 'error');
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
