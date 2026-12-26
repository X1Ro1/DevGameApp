import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { BOT_DIFFICULTY_LABELS, CATEGORIES, OTAKU_DAMAGE_MULT, pickBotSlot, simulateBattle } from './shared/battleEngine.js';
import {
  SIEGE_MAX_DEF_SWAPS,
  SIEGE_MAX_RECALLS,
  SIEGE_PICK_SECONDS,
  SIEGE_ROUNDS,
  SIEGE_SPIN_MAX_MS,
  applySiegePostBoutFatigue,
  calcSiegeTeamBuffs,
  getSiegeRoundFirstPicker,
  makeSiegeUnit,
  rollSiegeTriple,
  simulateSiegeBout
} from './shared/siegeEngine.js';

const AVATAR_DATA_RE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
function sanitizeAvatar(raw) {
  if (typeof raw !== 'string') return '';
  return raw.length <= 45000 && AVATAR_DATA_RE.test(raw) ? raw : '';
}

function clearSiegePickTimer(room) {
  if (room.siegePickTimer) {
    clearTimeout(room.siegePickTimer);
    room.siegePickTimer = null;
  }
}

function scheduleSiegePickTimeout(room) {
  clearSiegePickTimer(room);
  const sg = room.siege;
  if (!sg || room.mode !== 'siege' || (sg.phase !== 'draft' && sg.phase !== 'select')) return;
  if (!sg.pickDeadlineAt) return;
  const delay = Math.max(250, sg.pickDeadlineAt - Date.now());
  const roundSnap = sg.round;
  const phaseSnap = sg.phase;
  const draftTurnSnap = sg.draftTurnRole || 'defender';
  const pickedAtkSnap = sg.pickedAtkIdx;
  const atkSnap = sg.activeAttackerId;
  const defSnap = sg.activeDefenderId;
  const matchSeqSnap = sg.matchSeq;
  room.siegePickTimer = setTimeout(() => {
    room.siegePickTimer = null;
    if (room.siege !== sg || sg.matchSeq !== matchSeqSnap || sg.phase !== phaseSnap) return;
    if (sg.phase === 'draft' && sg.round === roundSnap && (sg.draftTurnRole || 'defender') === draftTurnSnap && sg.pickedAtkIdx === pickedAtkSnap) {
      const autoSeat = draftTurnSnap === 'attacker' ? 1 : 0;
      const autoIdx = draftTurnSnap === 'defender' && typeof sg.pickedAtkIdx === 'number'
        ? ([0, 1, 2].find((i) => i !== sg.pickedAtkIdx) ?? 0)
        : 0;
      applySiegeAction(room, autoSeat, 'draft_pick', { index: autoIdx, round: roundSnap });
      broadcastRoom(room, 'state');
    } else if (sg.phase === 'select' && sg.activeAttackerId === atkSnap && sg.activeDefenderId === defSnap) {
      if (!sg.activeAttackerId) {
        const first = sg.attackers.find((u) => u && u.alive && u.hp > 0);
        if (first) {
          applySiegeAction(room, 1, 'select_unit', { unitId: first.id });
          broadcastRoom(room, 'state');
        }
      } else if (!sg.activeDefenderId) {
        const first = sg.defenders.find((u) => u && u.alive && u.hp > 0 && u.id !== sg.swappedOutId)
          || sg.defenders.find((u) => u && u.alive && u.hp > 0);
        if (first) {
          applySiegeAction(room, 0, 'select_unit', { unitId: first.id });
          broadcastRoom(room, 'state');
        }
      }
    }
  }, delay);
}

function initSiegeRoomState(room, matchSeq = 1) {
  clearSiegePickTimer(room);
  const pool = getFilteredPool(room.selectedAnimeIds);
  const usedIds = new Set();
  const triple = rollSiegeTriple(pool, usedIds);
  triple.forEach((c) => usedIds.add(c.id));
  const spinEndsAt = Date.now() + 4800;
  room.siege = {
    matchSeq,
    phase: 'draft',
    round: 1,
    spinEndsAt,
    pickDeadlineAt: spinEndsAt + SIEGE_PICK_SECONDS * 1000,
    usedIds: [...usedIds],
    triple,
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
    bout: null,
    resolvedSeeds: [],
    winner: null
  };
  scheduleSiegePickTimeout(room);
}

function applySiegeAction(room, seatIdx, action, payload = {}) {
  const sg = room.siege;
  if (!sg) return { ok: false, error: 'Осада не запущена' };
  const isDefender = seatIdx === 0;
  const isAttacker = seatIdx === 1;

  if (action === 'surrender') {
    if (sg.phase === 'finished') return { ok: true };
    clearSiegePickTimer(room);
    sg.bout = null;
    sg.swappedOutId = null;
    sg.pickDeadlineAt = 0;
    sg.surrenderedBy = isDefender ? 'defender' : 'attacker';
    sg.winner = isDefender ? 'attacker' : 'defender';
    sg.phase = 'finished';
    room.phase = 'finished';
    return { ok: true };
  }

  if (action === 'draft_pick') {
    if (sg.phase !== 'draft') return { ok: false, error: 'Сейчас не фаза драфта' };
    if (payload.round !== undefined && Number(payload.round) !== sg.round) return { ok: false, error: 'Раунд уже сменился' };
    const turnRole = sg.draftTurnRole || 'defender';
    if ((turnRole === 'defender' && !isDefender) || (turnRole === 'attacker' && !isAttacker)) {
      return { ok: false, error: turnRole === 'attacker' ? 'Сейчас выбирает атакующий' : 'Сейчас выбирает защитник' };
    }
    const idx = Math.max(0, Math.min(sg.triple.length - 1, Number(payload.index) || 0));
    if (turnRole === 'attacker') {
      if (typeof sg.pickedAtkIdx === 'number') return { ok: false, error: 'Атакующий уже выбрал' };
      const chosen = sg.triple[idx];
      if (!chosen) return { ok: false, error: 'Герой недоступен' };
      sg.attackers.push(makeSiegeUnit(chosen, 'attacker'));
      sg.pickedAtkIdx = idx;
      sg.draftTurnRole = 'defender';
      sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
      scheduleSiegePickTimeout(room);
      return { ok: true };
    }
    if (typeof sg.pickedAtkIdx === 'number' && idx === sg.pickedAtkIdx) {
      return { ok: false, error: 'Этот герой уже взят в атаку' };
    }
    sg.triple.forEach((ch, i) => {
      if (i === sg.pickedAtkIdx) return;
      if (i === idx) sg.defenders.push(makeSiegeUnit(ch, 'defender'));
      else sg.attackers.push(makeSiegeUnit(ch, 'attacker'));
    });
    sg.pickedAtkIdx = null;
    if (sg.round >= SIEGE_ROUNDS) {
      sg.phase = 'select';
      sg.triple = [];
      sg.draftTurnRole = 'defender';
      sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
    } else {
      sg.round += 1;
      const usedSet = new Set(sg.usedIds);
      const next = rollSiegeTriple(getFilteredPool(room.selectedAnimeIds), usedSet);
      next.forEach((c) => usedSet.add(c.id));
      sg.usedIds = [...usedSet];
      sg.triple = next;
      sg.draftTurnRole = getSiegeRoundFirstPicker(sg.round);
      sg.spinEndsAt = Date.now() + 4800;
      sg.pickDeadlineAt = sg.spinEndsAt + SIEGE_PICK_SECONDS * 1000;
    }
    scheduleSiegePickTimeout(room);
    return { ok: true };
  }

  if (action === 'select_unit') {
    if (sg.phase !== 'select') return { ok: false, error: 'Сейчас нельзя выбирать бойца' };
    const unitId = String(payload.unitId || '');
    if (!sg.activeAttackerId) {
      if (!isAttacker) return { ok: false, error: 'Сейчас атакующий выбирает бойца' };
      const u = sg.attackers.find((x) => x.id === unitId && x.alive && x.hp > 0);
      if (!u) return { ok: false, error: 'Боец недоступен' };
      sg.activeAttackerId = u.id;
      sg.swappedOutId = null;
      sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
      scheduleSiegePickTimeout(room);
      return { ok: true };
    }
    if (!sg.activeDefenderId) {
      if (!isDefender) return { ok: false, error: 'Сейчас защитник выбирает бойца' };
      const u = sg.defenders.find((x) => x.id === unitId && x.alive && x.hp > 0 && x.id !== sg.swappedOutId);
      if (!u) return { ok: false, error: 'Боец недоступен' };
      clearSiegePickTimer(room);
      sg.activeDefenderId = u.id;
      sg.swappedOutId = null;
      sg.pickDeadlineAt = 0;
      const atkU = sg.attackers.find((x) => x.id === sg.activeAttackerId);
      sg.bout = simulateSiegeBout(atkU, u, {
        seed: crypto.randomInt(1, 2147483640),
        atkTeamBuffs: calcSiegeTeamBuffs(sg.attackers),
        defTeamBuffs: calcSiegeTeamBuffs(sg.defenders)
      });
      sg.phase = 'bout';
      return { ok: true };
    }
    return { ok: false, error: 'Бойцы уже выбраны' };
  }

  if (action === 'recall') {
    const left = typeof sg.recallsLeft === 'number' ? sg.recallsLeft : (sg.recallUsed ? 0 : SIEGE_MAX_RECALLS);
    if (sg.phase !== 'bout' || !isAttacker || left <= 0 || !sg.bout) {
      return { ok: false, error: 'Отзыв недоступен' };
    }
    const atkU = sg.attackers.find((x) => x.id === sg.activeAttackerId);
    const defU = sg.defenders.find((x) => x.id === sg.activeDefenderId);
    if (atkU) atkU.hp = Math.max(1, Math.min(atkU.maxHp, Math.round(Number(payload.atkHp) || atkU.hp)));
    if (defU) defU.hp = Math.max(1, Math.min(defU.maxHp, Math.round(Number(payload.defHp) || defU.hp)));
    applySiegePostBoutFatigue(sg, sg.activeAttackerId, sg.activeDefenderId);
    sg.recallsLeft = left - 1;
    sg.recallUsed = sg.recallsLeft <= 0;
    sg.bout = null;
    sg.activeAttackerId = null;
    sg.activeDefenderId = null;
    sg.swappedOutId = null;
    sg.phase = 'select';
    sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
    scheduleSiegePickTimeout(room);
    return { ok: true };
  }

  if (action === 'defender_swap') {
    const swapsLeft = typeof sg.defSwapsLeft === 'number' ? sg.defSwapsLeft : SIEGE_MAX_DEF_SWAPS;
    if (sg.phase !== 'bout' || !isDefender || swapsLeft <= 0 || !sg.bout) {
      return { ok: false, error: 'Замена недоступна' };
    }
    const otherAlive = sg.defenders.some((x) => x && x.alive && x.hp > 0 && x.id !== sg.activeDefenderId);
    if (!otherAlive) return { ok: false, error: 'Нет другого живого защитника для замены' };
    const atkU = sg.attackers.find((x) => x.id === sg.activeAttackerId);
    const defU = sg.defenders.find((x) => x.id === sg.activeDefenderId);
    if (atkU) atkU.hp = Math.max(1, Math.min(atkU.maxHp, Math.round(Number(payload.atkHp) || atkU.hp)));
    if (defU) defU.hp = Math.max(1, Math.min(defU.maxHp, Math.round(Number(payload.defHp) || defU.hp)));
    applySiegePostBoutFatigue(sg, sg.activeAttackerId, sg.activeDefenderId);
    sg.defSwapsLeft = swapsLeft - 1;
    sg.swappedOutId = sg.activeDefenderId;
    sg.bout = null;
    sg.activeDefenderId = null;
    sg.phase = 'select';
    sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
    scheduleSiegePickTimeout(room);
    return { ok: true };
  }

  if (action === 'bout_done') {
    if (sg.phase !== 'bout' || !sg.bout) return { ok: true };
    const seed = Number(payload.seed);
    if (seed && seed !== sg.bout.seed) return { ok: true };
    if (sg.resolvedSeeds.includes(sg.bout.seed)) return { ok: true };
    sg.resolvedSeeds.push(sg.bout.seed);
    const atkU = sg.attackers.find((x) => x.id === sg.bout.attackerId);
    const defU = sg.defenders.find((x) => x.id === sg.bout.defenderId);
    if (atkU) atkU.hp = sg.bout.attackerEndHp;
    if (defU) defU.hp = sg.bout.defenderEndHp;
    if (atkU && atkU.hp <= 0) {
      atkU.alive = false;
      if (defU) defU.kills += 1;
      sg.activeAttackerId = null;
      sg.activeDefenderId = null;
    }
    if (defU && defU.hp <= 0) {
      defU.alive = false;
      if (atkU) atkU.kills += 1;
      sg.activeDefenderId = null;
    }
    applySiegePostBoutFatigue(sg, sg.bout.attackerId, sg.bout.defenderId);
    sg.swappedOutId = null;
    sg.bout = null;
    const defAlive = sg.defenders.some((u) => u.alive);
    const atkAlive = sg.attackers.some((u) => u.alive);
    if (!defAlive || !atkAlive) {
      clearSiegePickTimer(room);
      sg.pickDeadlineAt = 0;
      sg.winner = defAlive ? 'defender' : 'attacker';
      sg.phase = 'finished';
      room.phase = 'finished';
    } else {
      sg.phase = 'select';
      sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
      scheduleSiegePickTimeout(room);
    }
    return { ok: true };
  }

  return { ok: false, error: 'Неизвестное действие осады' };
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_DIR = __dirname;
const DATA_DIR = path.join(__dirname, 'data');
const SHARED_DIR = path.join(__dirname, 'shared');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const SPIN_DURATION_MS = 2700;
const ROUND_BUFFER_MS = 500;
const INTER_ROUND_PAUSE_MS = 1600;
const PRE_BATTLE_PAUSE_MS = 1500;
const ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const KICK_BAN_MS = 30 * 1000;

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function loadCharacters() {
  const compiled = path.join(DATA_DIR, 'characters.json');
  if (fs.existsSync(compiled)) {
    return loadJson(compiled);
  }
  const animeList = loadJson(path.join(DATA_DIR, 'anime.json'));
  const animeMap = Object.fromEntries(animeList.map((a) => [a.id, a]));
  const raw = [];
  for (const part of ['roster_part1.json', 'roster_part2.json', 'roster_part3.json']) {
    const p = path.join(DATA_DIR, part);
    if (fs.existsSync(p)) raw.push(...loadJson(p));
  }
  return raw.map((c) => {
    const anime = animeMap[c.animeId];
    return {
      ...c,
      animeRu: anime?.ruTitle || c.animeId,
      animeShort: anime?.short || anime?.ruTitle || c.animeId,
      animeAccent: anime?.accent || '#d4a353',
      image: c.image || ''
    };
  });
}

let ANIME_LIST = loadJson(path.join(DATA_DIR, 'anime.json'));
let CHARACTERS = loadCharacters();
let CHAR_MAP = new Map(CHARACTERS.map((c) => [c.id, c]));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[crypto.randomInt(0, alphabet.length)];
  }
  return code;
}

function makeToken() {
  return crypto.randomBytes(12).toString('hex');
}

function sanitizeName(name, fallback) {
  const clean = String(name ?? '')
    .replace(/[^A-Za-zА-Яа-яЁё0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12);
  return clean.length >= 3 ? clean : fallback;
}

function sanitizeTitle(title, hostName) {
  const clean = String(title ?? '').replace(/[<>]/g, '').trim().slice(0, 32);
  return clean || `Комната ${hostName}`;
}

function sanitizeClientId(raw) {
  return String(raw ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
}

function teamOtakuDamageMult(room, seatIndices) {
  if (room.botDifficulty !== 'otaku') return 1;
  const count = seatIndices.filter((i) => room.players[i]?.isBot).length;
  if (count <= 0) return 1;
  return count >= 2 ? OTAKU_DAMAGE_MULT : 1.07;
}

function buildRoomCard(room) {
  const host = room.players.find((p) => p && p.id === room.hostId) || room.players.find((p) => p && !p.isBot) || room.players[0];
  const playersCount = room.players.filter(Boolean).length;
  const maxPlayers = room.players.length;
  return {
    code: room.code,
    title: room.title,
    mode: room.mode,
    isPublic: Boolean(room.isPublic),
    phase: room.phase,
    hostName: host?.name || 'Хост',
    playersCount,
    maxPlayers,
    full: playersCount >= maxPlayers,
    roundSeconds: room.roundSeconds,
    botDifficulty: room.botDifficulty,
    animeCount: room.selectedAnimeIds?.length || ANIME_LIST.length,
    createdAt: room.createdAt || room.updatedAt || Date.now()
  };
}

function getKickBanRemainingSec(room, keys) {
  if (!room?.kickedBans) return 0;
  const now = Date.now();
  for (const [k, exp] of room.kickedBans.entries()) {
    if (exp <= now) room.kickedBans.delete(k);
  }
  let maxRem = 0;
  for (const k of keys) {
    if (!k) continue;
    const exp = room.kickedBans.get(k);
    if (exp && exp > now) {
      maxRem = Math.max(maxRem, Math.ceil((exp - now) / 1000));
    }
  }
  return maxRem;
}

function getLocalLanUrls(port) {
  const urls = [];
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(net.address);
      }
    }
  }
  const rank = (ip) => {
    if (ip.startsWith('192.168.')) return 0;
    if (ip.startsWith('10.')) return 1;
    if (ip.startsWith('172.')) return 2;
    return 3;
  };
  return urls.sort((a, b) => rank(a) - rank(b)).map((ip) => `http://${ip}:${port}`);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 100_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

// ---------- Multiplayer Rooms (SSE + POST) ----------
const rooms = new Map();

function createEmptySlots() {
  return { str: null, spd: null, agi: null, abl: null, iq: null, sta: null, lck: null, wil: null };
}

function getFilteredPool(selectedAnimeIds) {
  if (!Array.isArray(selectedAnimeIds) || selectedAnimeIds.length === 0) {
    return CHARACTERS;
  }
  const allowed = new Set(selectedAnimeIds);
  const filtered = CHARACTERS.filter((c) => allowed.has(c.animeId));
  return filtered.length >= 12 ? filtered : CHARACTERS;
}

function rollDistinctN(room, count) {
  const pool = getFilteredPool(room.selectedAnimeIds);
  const picked = [];
  for (let i = 0; i < count; i++) {
    let avail = pool.filter((c) => !room.usedCharIds.has(c.id));
    if (!avail.length) {
      room.usedCharIds.clear();
      avail = [...pool];
    }
    const idx = crypto.randomInt(0, avail.length);
    const ch = avail[idx];
    room.usedCharIds.add(ch.id);
    picked.push(ch);
  }
  return picked;
}

function isTeamMode(mode) {
  return mode === '2v2' || mode === '2v2_sum';
}

function normalizeMode(mode) {
  if (mode === 'siege') return 'siege';
  if (mode === '2v2') return '2v2';
  if (mode === '2v2_sum') return '2v2_sum';
  return '1v1';
}

function teamOfSeat(mode, seatIdx) {
  if (isTeamMode(mode)) return seatIdx < 2 ? 0 : 1;
  return seatIdx === 0 ? 0 : 1;
}

function activeSeatsForRound(mode, roundNum) {
  if (mode === '2v2_sum') return [0, 1, 2, 3];
  if (mode === '2v2') return roundNum % 2 === 1 ? [0, 2] : [1, 3];
  return [0, 1];
}

function teamDisplayName(room, tIdx) {
  if (room.mode === '1v1') return room.players[tIdx]?.name || `Игрок ${tIdx + 1}`;
  const seats = tIdx === 0 ? [0, 1] : [2, 3];
  const names = seats.map((i) => room.players[i]?.name).filter(Boolean);
  return names.length ? names.join(' + ') : `Команда ${tIdx + 1}`;
}

function redactBoardForRound(slots, slotRounds, currentRound, fullReveal) {
  const srcSlots = slots || createEmptySlots();
  if (fullReveal) {
    return { slots: { ...srcSlots }, fogPending: false };
  }
  const out = createEmptySlots();
  let fogPending = false;
  for (const cat of CATEGORIES) {
    const k = cat.key;
    if (!srcSlots[k]) continue;
    const placedRound = slotRounds?.[k] ?? 0;
    if (placedRound < currentRound) {
      out[k] = srcSlots[k];
    } else {
      fogPending = true;
    }
  }
  return { slots: out, fogPending };
}

function buildPublicRoomState(room, viewerPlayerId = null) {
  const now = Date.now();
  const viewerIdx = room.players.findIndex((p) => p && p.id === viewerPlayerId);
  const viewerTeam = viewerIdx >= 0 ? teamOfSeat(room.mode, viewerIdx) : 0;
  const fullReveal = room.phase === 'battle' || room.phase === 'finished';
  const isSum = room.mode === '2v2_sum';
  const activeSeats = room.phase === 'drafting' || room.phase === 'round_reveal'
    ? activeSeatsForRound(room.mode, room.round)
    : [];

  const teamsView = room.teams.map((t, tIdx) => {
    const isMyTeam = tIdx === viewerTeam;
    if (isSum) {
      const seatIndices = tIdx === 0 ? [0, 1] : [2, 3];
      let anyFog = false;
      let allPicked = true;
      const memberBoards = seatIndices.map((sIdx) => {
        const pl = room.players[sIdx];
        if (!pl?.pickedCurrent) allPicked = false;
        const red = redactBoardForRound(pl?.slots, pl?.slotRounds, room.round, isMyTeam || fullReveal);
        if (!isMyTeam && !fullReveal && red.fogPending) anyFog = true;
        return {
          seat: sIdx + 1,
          slotIdx: sIdx,
          name: pl?.name || `Игрок ${sIdx + 1}`,
          isBot: Boolean(pl?.isBot),
          isYou: sIdx === viewerIdx,
          pickedCurrent: Boolean(pl?.pickedCurrent),
          slots: red.slots,
          fogPending: !isMyTeam && !fullReveal && red.fogPending
        };
      });
      return {
        teamIdx: tIdx,
        name: t.name,
        slots: memberBoards[0]?.slots || createEmptySlots(),
        memberBoards,
        fogPending: !isMyTeam && !fullReveal && anyFog,
        activeSeat: null,
        activeName: '',
        pickedCurrent: allPicked,
        currentChar: null,
        suggestion: null
      };
    }

    const red = redactBoardForRound(t.slots, t.slotRounds, room.round, isMyTeam || fullReveal);
    const actSeat = activeSeats[tIdx] ?? null;
    const actPlayer = actSeat !== null ? room.players[actSeat] : null;
    return {
      teamIdx: tIdx,
      name: t.name,
      slots: red.slots,
      memberBoards: null,
      fogPending: !isMyTeam && !fullReveal && red.fogPending,
      activeSeat: actSeat,
      activeName: actPlayer?.name || '',
      pickedCurrent: Boolean(actPlayer?.pickedCurrent),
      currentChar: (isMyTeam || fullReveal) ? (actPlayer?.currentChar || null) : null,
      suggestion: isMyTeam && room.mode === '2v2' ? (t.suggestion || null) : null
    };
  });

  const playersView = room.players.map((p, idx) => {
    if (!p) return null;
    const tIdx = teamOfSeat(room.mode, idx);
    const isMe = idx === viewerIdx;
    const sameTeam = tIdx === viewerTeam;
    const showNow = sameTeam || fullReveal;
    const red = isSum
      ? redactBoardForRound(p.slots, p.slotRounds, room.round, showNow)
      : redactBoardForRound(room.teams[tIdx].slots, room.teams[tIdx].slotRounds, room.round, showNow);
    return {
      seat: idx + 1,
      slotIdx: idx,
      team: tIdx,
      name: p.name,
      avatar: p.avatar || '',
      isBot: Boolean(p.isBot),
      connected: Boolean(p.connected),
      ready: true,
      pickedCurrent: Boolean(p.pickedCurrent),
      pickedCategory: showNow ? p.pickedCategory : null,
      autoPicked: Boolean(p.autoPicked),
      isActiveDrafter: activeSeats.includes(idx),
      slots: red.slots,
      fogPending: !showNow && red.fogPending,
      fogged: !showNow,
      currentChar: showNow ? p.currentChar : null,
      isYou: isMe,
      isHost: p.id === room.hostId
    };
  });

  const historyView = (room.roundHistory || []).map((h) => {
    const hideEnemy = !fullReveal && h.round === room.round;
    if (isSum && Array.isArray(h.bySeat)) {
      return {
        round: h.round,
        bySeat: h.bySeat.map((entry, sIdx) => {
          const sameTeam = teamOfSeat(room.mode, sIdx) === viewerTeam;
          return (sameTeam || !hideEnemy) ? entry : { hidden: true, autoPicked: Boolean(entry?.autoPicked) };
        })
      };
    }
    return {
      round: h.round,
      t0: (viewerTeam === 0 || !hideEnemy) ? h.t0 : { hidden: true, autoPicked: Boolean(h.t0?.autoPicked) },
      t1: (viewerTeam === 1 || !hideEnemy) ? h.t1 : { hidden: true, autoPicked: Boolean(h.t1?.autoPicked) }
    };
  });

  return {
    code: room.code,
    title: room.title,
    isPublic: Boolean(room.isPublic),
    createdAt: room.createdAt,
    mode: room.mode,
    botDifficulty: room.botDifficulty,
    hostId: room.hostId,
    phase: room.phase,
    round: room.round,
    totalRounds: CATEGORIES.length,
    roundSeconds: room.roundSeconds,
    selectedAnimeIds: room.selectedAnimeIds,
    serverNow: now,
    spinEndsAt: room.spinEndsAt,
    deadlineAt: room.deadlineAt,
    revealEndsAt: room.revealEndsAt,
    players: playersView,
    teams: teamsView,
    activeSeats,
    battle: room.battle,
    siege: room.siege || null,
    lastEmoji: room.lastEmoji,
    rematchVotes: room.rematchVotes,
    roundHistory: historyView
  };
}

function broadcastRoom(room, eventName = 'state') {
  room.updatedAt = Date.now();
  for (const [playerId, clientSet] of room.streams.entries()) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(buildPublicRoomState(room, playerId))}\n\n`;
    for (const res of clientSet) {
      try {
        res.write(payload);
      } catch {
        clientSet.delete(res);
      }
    }
  }
}

function broadcastRawEvent(room, eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const clientSet of room.streams.values()) {
    for (const res of clientSet) {
      try {
        res.write(payload);
      } catch {
        clientSet.delete(res);
      }
    }
  }
}

function clearRoomTimers(room) {
  if (room.timer) {
    clearTimeout(room.timer);
    room.timer = null;
  }
  clearSiegePickTimer(room);
  if (room.botTimers) {
    for (const t of room.botTimers) clearTimeout(t);
    room.botTimers = [];
  }
}

function clearDisconnectTimer(room, playerId) {
  const t = room.disconnectTimers?.get(playerId);
  if (t) {
    clearTimeout(t);
    room.disconnectTimers.delete(playerId);
  }
}

function scheduleBotPickForSeat(room, sIdx, customDelayMs = null) {
  const pl = room.players[sIdx];
  if (!pl || !pl.isBot || pl.pickedCurrent || room.phase !== 'drafting') return;
  const active = activeSeatsForRound(room.mode, room.round);
  if (!active.includes(sIdx)) return;
  const isSum = room.mode === '2v2_sum';
  const tIdx = teamOfSeat(room.mode, sIdx);
  const delay = customDelayMs !== null
    ? Math.max(250, customDelayMs)
    : (SPIN_DURATION_MS + 800 + Math.floor(Math.random() * 1400));
  const bt = setTimeout(() => {
    if (room.phase !== 'drafting') return;
    const live = room.players[sIdx];
    if (!live || !live.isBot || live.pickedCurrent) return;
    const board = isSum ? live.slots : room.teams[tIdx].slots;
    const open = CATEGORIES.map((c) => c.key).filter((k) => !board[k]);
    const pick = pickBotSlot(live.currentChar, open, room.botDifficulty, board, getFilteredPool(room.selectedAnimeIds));
    if (commitPick(room, sIdx, pick, false)) {
      const allPicked = active.every((idx) => room.players[idx]?.pickedCurrent);
      if (allPicked) finishRound(room);
      else broadcastRoom(room, 'state');
    }
  }, delay);
  if (!room.botTimers) room.botTimers = [];
  room.botTimers.push(bt);
}

function convertPlayerToBot(room, idx) {
  const old = room.players[idx];
  if (!old || old.isBot) return false;
  const botLbl = BOT_DIFFICULTY_LABELS[room.botDifficulty] || 'Мидл';
  const prevName = String(old.name || `Игрок ${idx + 1}`).slice(0, 10);
  room.players[idx] = {
    ...old,
    id: `bot_${idx}_${makeToken().slice(0, 6)}`,
    name: `${prevName} (Бот ${botLbl})`,
    isBot: true,
    connected: true,
    ready: true
  };
  if (Array.isArray(room.rematchVotes) && idx < room.rematchVotes.length) {
    room.rematchVotes[idx] = false;
  }
  if (room.hostId === old.id) {
    const nextHuman = room.players.find((p) => p && !p.isBot);
    room.hostId = nextHuman ? nextHuman.id : null;
  }
  if (room.phase === 'drafting' && !room.players[idx].pickedCurrent) {
    const waitSpin = Math.max(0, (room.spinEndsAt || 0) - Date.now());
    scheduleBotPickForSeat(room, idx, waitSpin + 500 + Math.floor(Math.random() * 500));
  }
  if (room.phase === 'battle') {
    const humans = room.players.map((p, i) => (p && !p.isBot ? i : -1)).filter((i) => i >= 0);
    if (humans.length > 0 && humans.every((i) => room.rematchVotes[i])) {
      resetRoomForRematch(room);
      return true;
    }
  }
  return true;
}

function removePlayerFromLobby(room, playerId) {
  if (!room || !playerId) return;
  clearDisconnectTimer(room, playerId);
  const idx = room.players.findIndex((p) => p && !p.isBot && p.id === playerId);
  const clientSet = room.streams.get(playerId);
  if (clientSet) {
    for (const r of clientSet) {
      try { r.end(); } catch {}
    }
    room.streams.delete(playerId);
  }
  if (idx === -1) return;

  if (room.phase === 'lobby') {
    room.players[idx] = null;
    if (Array.isArray(room.rematchVotes) && idx < room.rematchVotes.length) {
      room.rematchVotes[idx] = false;
    }
    const nextHuman = room.players.find((p) => p && !p.isBot);
    if (!nextHuman) {
      clearRoomTimers(room);
      if (room.disconnectTimers) {
        for (const t of room.disconnectTimers.values()) clearTimeout(t);
        room.disconnectTimers.clear();
      }
      rooms.delete(room.code);
      return;
    }
    if (room.hostId === playerId) {
      room.hostId = nextHuman.id;
    }
    broadcastRoom(room, 'state');
  } else {
    convertPlayerToBot(room, idx);
    const hasHumans = room.players.some((p) => p && !p.isBot);
    if (!hasHumans) {
      clearRoomTimers(room);
      if (room.disconnectTimers) {
        for (const t of room.disconnectTimers.values()) clearTimeout(t);
        room.disconnectTimers.clear();
      }
      rooms.delete(room.code);
      return;
    }
    broadcastRoom(room, 'state');
  }
}

function startNextRound(room) {
  clearRoomTimers(room);
  room.round += 1;
  const active = activeSeatsForRound(room.mode, room.round);
  const isSum = room.mode === '2v2_sum';
  const rolled = rollDistinctN(room, active.length);
  const now = Date.now();
  room.phase = 'drafting';
  room.spinEndsAt = now + SPIN_DURATION_MS;
  room.deadlineAt = room.spinEndsAt + room.roundSeconds * 1000 + ROUND_BUFFER_MS;
  room.revealEndsAt = 0;

  for (const t of room.teams) t.suggestion = null;
  for (const p of room.players) {
    if (!p) continue;
    p.currentChar = null;
    p.pickedCurrent = false;
    p.pickedCategory = null;
    p.autoPicked = false;
  }
  active.forEach((sIdx, i) => {
    if (room.players[sIdx]) room.players[sIdx].currentChar = rolled[i];
  });

  broadcastRoom(room, 'state');

  active.forEach((sIdx) => {
    const pl = room.players[sIdx];
    if (pl?.isBot) {
      scheduleBotPickForSeat(room, sIdx);
    }
  });

  room.timer = setTimeout(() => {
    forceAutoPickRemaining(room);
  }, Math.max(500, room.deadlineAt - Date.now()));
}

function commitPick(room, seatIndex, category, isAuto = false) {
  const active = activeSeatsForRound(room.mode, room.round);
  if (!active.includes(seatIndex)) return false;
  const player = room.players[seatIndex];
  const tIdx = teamOfSeat(room.mode, seatIndex);
  const team = room.teams[tIdx];
  const isSum = room.mode === '2v2_sum';
  if (!player || player.pickedCurrent) return false;
  if (!CATEGORIES.some((c) => c.key === category)) return false;

  const targetSlots = isSum ? player.slots : team.slots;
  const targetRounds = isSum ? player.slotRounds : team.slotRounds;
  if (!targetSlots || targetSlots[category]) return false;

  targetSlots[category] = player.currentChar;
  targetRounds[category] = room.round;
  player.pickedCurrent = true;
  player.pickedCategory = category;
  player.autoPicked = isAuto;
  if (!isSum) team.suggestion = null;
  return true;
}

function forceAutoPickRemaining(room) {
  if (room.phase !== 'drafting') return;
  const active = activeSeatsForRound(room.mode, room.round);
  const isSum = room.mode === '2v2_sum';
  for (const sIdx of active) {
    const p = room.players[sIdx];
    const tIdx = teamOfSeat(room.mode, sIdx);
    if (p && !p.pickedCurrent) {
      const targetSlots = isSum ? p.slots : room.teams[tIdx].slots;
      const open = CATEGORIES.map((c) => c.key).filter((k) => !targetSlots[k]);
      const chosen = p.isBot
        ? pickBotSlot(p.currentChar, open, room.botDifficulty, targetSlots, getFilteredPool(room.selectedAnimeIds))
        : open[0];
      commitPick(room, sIdx, chosen, !p.isBot);
    }
  }
  finishRound(room);
}

function finishRound(room) {
  clearRoomTimers(room);
  room.phase = 'round_reveal';
  const active = activeSeatsForRound(room.mode, room.round);
  if (room.mode === '2v2_sum') {
    room.roundHistory.push({
      round: room.round,
      bySeat: room.players.map((p) => ({
        char: p?.currentChar,
        category: p?.pickedCategory,
        autoPicked: Boolean(p?.autoPicked),
        who: p?.name
      }))
    });
  } else {
    const p0 = room.players[active[0]];
    const p1 = room.players[active[1]];
    room.roundHistory.push({
      round: room.round,
      t0: { char: p0?.currentChar, category: p0?.pickedCategory, autoPicked: Boolean(p0?.autoPicked), who: p0?.name },
      t1: { char: p1?.currentChar, category: p1?.pickedCategory, autoPicked: Boolean(p1?.autoPicked), who: p1?.name }
    });
  }

  const isFinal = room.round >= CATEGORIES.length;
  room.revealEndsAt = Date.now() + (isFinal ? PRE_BATTLE_PAUSE_MS : INTER_ROUND_PAUSE_MS);
  broadcastRoom(room, 'state');

  room.timer = setTimeout(() => {
    if (isFinal) {
      const seed = crypto.randomInt(1, 2147483640);
      if (room.mode === '2v2_sum') {
        room.battle = simulateBattle(
          {
            name: teamDisplayName(room, 0),
            slots: room.players[0].slots,
            partnerSlots: room.players[1].slots,
            memberNames: [room.players[0].name, room.players[1].name],
            damageMult: teamOtakuDamageMult(room, [0, 1])
          },
          {
            name: teamDisplayName(room, 1),
            slots: room.players[2].slots,
            partnerSlots: room.players[3].slots,
            memberNames: [room.players[2].name, room.players[3].name],
            damageMult: teamOtakuDamageMult(room, [2, 3])
          },
          { seed, mode: '2v2_sum' }
        );
      } else {
        room.battle = simulateBattle(
          {
            name: teamDisplayName(room, 0),
            slots: room.teams[0].slots,
            damageMult: room.mode === '2v2' ? teamOtakuDamageMult(room, [0, 1]) : teamOtakuDamageMult(room, [0])
          },
          {
            name: teamDisplayName(room, 1),
            slots: room.teams[1].slots,
            damageMult: room.mode === '2v2' ? teamOtakuDamageMult(room, [2, 3]) : teamOtakuDamageMult(room, [1])
          },
          { seed }
        );
      }
      room.phase = 'battle';
      broadcastRoom(room, 'state');
    } else {
      startNextRound(room);
    }
  }, isFinal ? PRE_BATTLE_PAUSE_MS : INTER_ROUND_PAUSE_MS);
}

function resetRoomForRematch(room) {
  clearRoomTimers(room);
  room.round = 0;
  room.battle = null;
  room.rematchVotes = new Array(room.players.length).fill(false);
  room.roundHistory = [];
  room.usedCharIds.clear();
  if (room.mode === 'siege') {
    const seq = (room.siege?.matchSeq || 1) + 1;
    initSiegeRoomState(room, seq);
    room.phase = 'siege';
    broadcastRoom(room, 'state');
    return;
  }
  for (const t of room.teams) {
    t.slots = createEmptySlots();
    t.slotRounds = {};
    t.suggestion = null;
  }
  for (const p of room.players) {
    if (!p) continue;
    p.slots = createEmptySlots();
    p.slotRounds = {};
  }
  startNextRound(room);
}

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.updatedAt > ROOM_TTL_MS) {
      clearRoomTimers(room);
      for (const clientSet of room.streams.values()) {
        for (const res of clientSet) {
          try { res.end(); } catch {}
        }
      }
      rooms.delete(code);
    }
  }
}, 5 * 60 * 1000).unref();

// Heartbeat so proxies keep SSE alive
setInterval(() => {
  for (const room of rooms.values()) {
    for (const clientSet of room.streams.values()) {
      for (const res of clientSet) {
        try {
          res.write(': ping\n\n');
        } catch {
          clientSet.delete(res);
        }
      }
    }
  }
}, 20_000).unref();

function serveStatic(req, res, pathname) {
  let filePath = null;
  if (pathname === '/' || pathname === '/index.html') {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  } else if (pathname.startsWith('/shared/')) {
    const safe = path.normalize(pathname.replace(/^\/shared\//, '')).replace(/^(\.\.[/\\])+/, '');
    filePath = path.join(SHARED_DIR, safe);
    if (!filePath.startsWith(SHARED_DIR)) return sendJson(res, 403, { error: 'Forbidden' });
  } else if (pathname.startsWith('/data/')) {
    const safe = path.normalize(pathname.replace(/^\/data\//, '')).replace(/^(\.\.[/\\])+/, '');
    if (safe !== 'anime.json' && safe !== 'characters.json') return sendJson(res, 403, { error: 'Forbidden' });
    filePath = path.join(DATA_DIR, safe);
  } else if (pathname.startsWith('/css/') || pathname.startsWith('/js/') || pathname.startsWith('/images/') || pathname.startsWith('/audio/')) {
    const safe = path.normalize(decodeURIComponent(pathname).replace(/^[/\\]+/, '')).replace(/^(\.\.[/\\])+/, '');
    filePath = path.join(PUBLIC_DIR, safe);
    if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'Forbidden' });
  } else if (!path.extname(pathname)) {
    filePath = path.join(PUBLIC_DIR, 'index.html');
  } else {
    return sendJson(res, 404, { error: 'Not found' });
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // SPA fallback for unknown non-asset paths
      if (!path.extname(pathname)) {
        const indexPath = path.join(PUBLIC_DIR, 'index.html');
        fs.readFile(indexPath, (iErr, content) => {
          if (iErr) return sendJson(res, 404, { error: 'Not found' });
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(content);
        });
        return;
      }
      return sendJson(res, 404, { error: 'Not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const isStaticAsset = pathname.startsWith('/images/chars/') || pathname.startsWith('/audio/');
    const isCompressible = ['.html', '.css', '.js', '.mjs', '.json', '.svg'].includes(ext);
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    const cacheHeader = isStaticAsset
      ? 'public, max-age=86400'
      : pathname.startsWith('/data/')
        ? 'public, max-age=300'
        : 'no-cache';

    if (isCompressible && acceptEnc.includes('gzip') && stat.size > 512) {
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Encoding': 'gzip',
        'Vary': 'Accept-Encoding',
        'Cache-Control': cacheHeader
      });
      fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
    } else {
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': stat.size,
        'Cache-Control': cacheHeader
      });
      fs.createReadStream(filePath).pipe(res);
    }
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = urlObj.pathname;

    // Hot reload endpoint info
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, animeCount: ANIME_LIST.length, characterCount: CHARACTERS.length, rooms: rooms.size });
    }

    if (req.method === 'GET' && pathname === '/api/bootstrap') {
      return sendJson(res, 200, {
        anime: ANIME_LIST,
        characters: CHARACTERS,
        lanUrls: getLocalLanUrls(PORT)
      });
    }

    // List public rooms waiting in lobby
    if (req.method === 'GET' && pathname === '/api/rooms') {
      const modeFilter = urlObj.searchParams.get('mode') || 'all';
      const list = [];
      for (const room of rooms.values()) {
        if (!room.isPublic || room.phase !== 'lobby') continue;
        if (modeFilter !== 'all' && room.mode !== modeFilter) continue;
        const card = buildRoomCard(room);
        if (card.full) continue;
        list.push(card);
      }
      list.sort((a, b) => b.createdAt - a.createdAt);
      return sendJson(res, 200, { rooms: list });
    }

    // Create room (1v1, 2v2, or 2v2_sum)
    if (req.method === 'POST' && pathname === '/api/rooms') {
      const body = await readJsonBody(req);
      let code = makeRoomCode();
      while (rooms.has(code)) code = makeRoomCode();

      const playerId = makeToken();
      const hostName = sanitizeName(body.name, 'Игрок 1');
      const title = sanitizeTitle(body.title, hostName);
      const isPublic = typeof body.isPublic === 'boolean' ? body.isPublic : true;
      const clientId = sanitizeClientId(body.clientId);
      const mode = normalizeMode(body.mode);
      const botDifficulty = ['novice', 'tactic', 'master', 'otaku'].includes(body.botDifficulty) ? body.botDifficulty : 'tactic';
      const roundSeconds = [15, 20, 30].includes(Number(body.roundSeconds)) ? Number(body.roundSeconds) : 20;
      const validAnimeSet = new Set(ANIME_LIST.map((a) => a.id));
      const selectedAnimeIds = Array.isArray(body.selectedAnimeIds)
        ? body.selectedAnimeIds.filter((id) => validAnimeSet.has(id))
        : [];
      const seatCount = isTeamMode(mode) ? 4 : 2;
      const players = new Array(seatCount).fill(null);
      players[0] = {
        id: playerId,
        clientId,
        name: hostName,
        avatar: sanitizeAvatar(body.avatar),
        isBot: false,
        connected: false,
        ready: true,
        currentChar: null,
        pickedCurrent: false,
        pickedCategory: null,
        autoPicked: false,
        slots: createEmptySlots(),
        slotRounds: {}
      };

      const now = Date.now();
      const room = {
        code,
        title,
        isPublic,
        createdAt: now,
        mode,
        hostId: playerId,
        botDifficulty,
        phase: 'lobby',
        round: 0,
        roundSeconds,
        selectedAnimeIds,
        spinEndsAt: 0,
        deadlineAt: 0,
        revealEndsAt: 0,
        players,
        teams: [
          { name: 'Команда 1', slots: createEmptySlots(), slotRounds: {}, suggestion: null },
          { name: 'Команда 2', slots: createEmptySlots(), slotRounds: {}, suggestion: null }
        ],
        usedCharIds: new Set(),
        roundHistory: [],
        battle: null,
        lastEmoji: null,
        rematchVotes: new Array(seatCount).fill(false),
        streams: new Map(),
        disconnectTimers: new Map(),
        kickedBans: new Map(),
        timer: null,
        botTimers: [],
        updatedAt: now
      };
      rooms.set(code, room);

      return sendJson(res, 201, {
        code,
        playerId,
        seat: 1,
        state: buildPublicRoomState(room, playerId)
      });
    }

    // Room routes
    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]{4,10})(?:\/([a-z-]+))?$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const action = roomMatch[2] || 'info';
      const room = rooms.get(code);

      if (!room) {
        return sendJson(res, 404, { error: 'Комната не найдена или уже закрыта' });
      }

      if (req.method === 'GET' && action === 'info') {
        return sendJson(res, 200, buildRoomCard(room));
      }

      if (req.method === 'POST' && action === 'join') {
        const body = await readJsonBody(req);
        const clientId = sanitizeClientId(body.clientId);
        const banRem = getKickBanRemainingSec(room, [clientId, body.playerId]);
        if (banRem > 0) {
          return sendJson(res, 403, {
            error: `Вы были исключены из лобби. Повторный вход через ${banRem} сек.`,
            code: 'kicked',
            retryAfterSec: banRem
          });
        }
        if (body.playerId) {
          const existingIdx = room.players.findIndex((p) => p && !p.isBot && p.id === body.playerId);
          if (existingIdx !== -1) {
            if (clientId && !room.players[existingIdx].clientId) {
              room.players[existingIdx].clientId = clientId;
            }
            return sendJson(res, 200, {
              code: room.code,
              playerId: body.playerId,
              seat: existingIdx + 1,
              state: buildPublicRoomState(room, body.playerId)
            });
          }
        }
        if (room.phase !== 'lobby') {
          return sendJson(res, 409, { error: 'Матч в этой комнате уже начался' });
        }
        const emptyIdx = room.players.findIndex((p) => !p);
        if (emptyIdx === -1) {
          return sendJson(res, 409, { error: 'Комната уже заполнена' });
        }
        const playerId = makeToken();
        room.players[emptyIdx] = {
          id: playerId,
          clientId,
          name: sanitizeName(body.name, `Игрок ${emptyIdx + 1}`),
          avatar: sanitizeAvatar(body.avatar),
          isBot: false,
          connected: false,
          ready: true,
          currentChar: null,
          pickedCurrent: false,
          pickedCategory: null,
          autoPicked: false,
          slots: createEmptySlots(),
          slotRounds: {}
        };
        if (!room.hostId) room.hostId = playerId;
        broadcastRoom(room, 'state');
        return sendJson(res, 200, {
          code: room.code,
          playerId,
          seat: emptyIdx + 1,
          state: buildPublicRoomState(room, playerId)
        });
      }

      if (req.method === 'POST' && action === 'kick') {
        const body = await readJsonBody(req);
        if (body.playerId !== room.hostId || room.phase !== 'lobby') {
          return sendJson(res, 403, { error: 'Исключать игроков может только хост в лобби' });
        }
        const targetSeat = Number(body.targetSeat);
        if (!Number.isInteger(targetSeat) || targetSeat < 0 || targetSeat >= room.players.length) {
          return sendJson(res, 400, { error: 'Некорректный слот игрока' });
        }
        const target = room.players[targetSeat];
        if (!target || target.isBot || target.id === room.hostId) {
          return sendJson(res, 400, { error: 'Нельзя исключить этого участника' });
        }
        const now = Date.now();
        if (target.id) room.kickedBans.set(target.id, now + KICK_BAN_MS);
        if (target.clientId) room.kickedBans.set(target.clientId, now + KICK_BAN_MS);

        clearDisconnectTimer(room, target.id);
        const clientSet = room.streams.get(target.id);
        if (clientSet) {
          const payload = `event: kicked\ndata: ${JSON.stringify({ reason: 'Хост исключил вас из лобби', retryAfterSec: 30 })}\n\n`;
          for (const r of clientSet) {
            try { r.write(payload); } catch {}
            try { r.end(); } catch {}
          }
          room.streams.delete(target.id);
        }
        room.players[targetSeat] = null;
        if (Array.isArray(room.rematchVotes) && targetSeat < room.rematchVotes.length) {
          room.rematchVotes[targetSeat] = false;
        }
        broadcastRoom(room, 'state');
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'leave') {
        const body = await readJsonBody(req).catch(() => ({}));
        if (body.playerId) removePlayerFromLobby(room, body.playerId);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'suggest') {
        const body = await readJsonBody(req);
        if (room.phase !== 'drafting' || room.mode !== '2v2') {
          return sendJson(res, 400, { error: 'Советы доступны только в режиме 2 на 2 общий драфт' });
        }
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        const active = activeSeatsForRound(room.mode, room.round);
        if (active.includes(idx)) return sendJson(res, 400, { error: 'Сейчас ваш ход, ставьте героя сразу' });
        const tIdx = teamOfSeat(room.mode, idx);
        const team = room.teams[tIdx];
        const cat = body.category;
        if (!CATEGORIES.some((c) => c.key === cat) || team.slots[cat]) {
          return sendJson(res, 400, { error: 'Категория уже занята' });
        }
        if (team.suggestion?.category === cat && team.suggestion?.fromSeat === idx + 1) {
          team.suggestion = null;
        } else {
          team.suggestion = { category: cat, fromName: room.players[idx].name, fromSeat: idx + 1, ts: Date.now() };
        }
        broadcastRoom(room, 'state');
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'team') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === body.playerId);
        const target = Number(body.targetSeat);
        if (idx === -1 || room.phase !== 'lobby') {
          return sendJson(res, 403, { error: 'Сменить команду можно только в лобби' });
        }
        if (!Number.isInteger(target) || target < 0 || target >= room.players.length || room.players[target]) {
          return sendJson(res, 409, { error: 'Слот уже занят' });
        }
        room.players[target] = room.players[idx];
        room.players[idx] = null;
        broadcastRoom(room, 'state');
        return sendJson(res, 200, { ok: true, seat: target + 1 });
      }

      if (req.method === 'GET' && action === 'stream') {
        const playerId = urlObj.searchParams.get('playerId') || '';
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === playerId);
        if (idx === -1) {
          return sendJson(res, 403, { error: 'Недействительный токен игрока' });
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });

        clearDisconnectTimer(room, playerId);
        let set = room.streams.get(playerId);
        if (!set) {
          set = new Set();
          room.streams.set(playerId, set);
        }
        set.add(res);
        room.players[idx].connected = true;
        res.write(`event: state\ndata: ${JSON.stringify(buildPublicRoomState(room, playerId))}\n\n`);
        broadcastRoom(room, 'state');

        req.on('close', () => {
          set.delete(res);
          if (set.size === 0) {
            room.streams.delete(playerId);
            const curIdx = room.players.findIndex((p) => p && p.id === playerId);
            if (curIdx !== -1 && room.players[curIdx]) {
              room.players[curIdx].connected = false;
              broadcastRoom(room, 'state');
              clearDisconnectTimer(room, playerId);
              const graceMs = room.phase === 'lobby' ? 15000 : 25000;
              const t = setTimeout(() => {
                if (!room.streams.has(playerId)) {
                  removePlayerFromLobby(room, playerId);
                }
              }, graceMs);
              t.unref?.();
              room.disconnectTimers.set(playerId, t);
            }
          }
        });
        return;
      }

      if (req.method === 'POST' && action === 'settings') {
        const body = await readJsonBody(req);
        if (body.playerId !== room.hostId || room.phase !== 'lobby') {
          return sendJson(res, 403, { error: 'Настройки доступны только хосту в лобби' });
        }
        if (typeof body.isPublic === 'boolean') {
          room.isPublic = body.isPublic;
        }
        if (typeof body.title === 'string') {
          const host = room.players.find((p) => p && p.id === room.hostId);
          room.title = sanitizeTitle(body.title, host?.name || 'Игрок 1');
        }
        if ([15, 20, 30].includes(Number(body.roundSeconds))) {
          room.roundSeconds = Number(body.roundSeconds);
        }
        if (['novice', 'tactic', 'master', 'otaku'].includes(body.botDifficulty)) {
          room.botDifficulty = body.botDifficulty;
        }
        if (Array.isArray(body.selectedAnimeIds)) {
          const valid = new Set(ANIME_LIST.map((a) => a.id));
          room.selectedAnimeIds = body.selectedAnimeIds.filter((id) => valid.has(id));
        }
        broadcastRoom(room, 'state');
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'start') {
        const body = await readJsonBody(req);
        if (body.playerId !== room.hostId) return sendJson(res, 403, { error: 'Только создатель комнаты может начать бой' });
        if (room.phase !== 'lobby') return sendJson(res, 400, { error: 'Матч уже идёт' });
        if (room.mode === '1v1' || room.mode === 'siege') {
          if (!room.players[0] || !room.players[1]) return sendJson(res, 400, { error: 'Дождитесь подключения друга' });
        } else {
          const botLbl = BOT_DIFFICULTY_LABELS[room.botDifficulty] || 'Мидл';
          for (let i = 0; i < 4; i++) {
            if (!room.players[i]) {
              room.players[i] = {
                id: `bot_${i}_${makeToken().slice(0, 6)}`,
                name: `Бот ${botLbl} ${i + 1}`,
                isBot: true,
                connected: true,
                ready: true,
                currentChar: null,
                pickedCurrent: false,
                pickedCategory: null,
                autoPicked: false,
                slots: createEmptySlots(),
                slotRounds: {}
              };
            }
          }
        }
        room.teams[0].name = teamDisplayName(room, 0);
        room.teams[1].name = teamDisplayName(room, 1);
        for (const t of room.teams) {
          t.slots = createEmptySlots();
          t.slotRounds = {};
          t.suggestion = null;
        }
        for (const p of room.players) {
          if (!p) continue;
          p.slots = createEmptySlots();
          p.slotRounds = {};
        }
        room.round = 0;
        room.roundHistory = [];
        room.usedCharIds.clear();
        room.rematchVotes = new Array(room.players.length).fill(false);
        if (room.mode === 'siege') {
          initSiegeRoomState(room, 1);
          room.phase = 'siege';
          broadcastRoom(room, 'state');
          return sendJson(res, 200, { ok: true });
        }
        startNextRound(room);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'siege') {
        const body = await readJsonBody(req);
        if (room.mode !== 'siege') return sendJson(res, 400, { error: 'Комната не в режиме Осада' });
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        if (body.action === 'rematch') {
          room.rematchVotes[idx] = true;
          const humans = room.players.map((p, i) => (p && !p.isBot ? i : -1)).filter((i) => i >= 0);
          if (humans.every((i) => room.rematchVotes[i])) {
            resetRoomForRematch(room);
          } else {
            broadcastRoom(room, 'state');
          }
          return sendJson(res, 200, { ok: true });
        }
        const resAct = applySiegeAction(room, idx, body.action, body.payload || {});
        if (!resAct.ok) return sendJson(res, 400, { error: resAct.error });
        broadcastRoom(room, 'state');
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'pick') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        if (room.phase !== 'drafting') return sendJson(res, 400, { error: 'Сейчас нельзя выбирать' });
        const ok = commitPick(room, idx, body.category, false);
        if (!ok) return sendJson(res, 400, { error: 'Сейчас не ваш ход или категория занята' });

        const active = activeSeatsForRound(room.mode, room.round);
        if (active.every((sIdx) => room.players[sIdx]?.pickedCurrent)) {
          finishRound(room);
        } else {
          broadcastRoom(room, 'state');
        }
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'emoji') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        const allowed = ['fire', 'shock', 'skull', 'mind', 'crown', 'bolt', 'gg'];
        const emoji = allowed.includes(body.emoji) ? body.emoji : 'fire';
        const evt = { seat: idx + 1, team: teamOfSeat(room.mode, idx), name: room.players[idx].name, emoji, ts: Date.now() };
        room.lastEmoji = evt;
        broadcastRawEvent(room, 'emoji', evt);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'rematch') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        room.rematchVotes[idx] = true;
        const humans = room.players.map((p, i) => (p && !p.isBot ? i : -1)).filter((i) => i >= 0);
        if (humans.every((i) => room.rematchVotes[i])) {
          resetRoomForRematch(room);
        } else {
          broadcastRoom(room, 'state');
        }
        return sendJson(res, 200, { ok: true });
      }
    }

    serveStatic(req, res, pathname);
  } catch (err) {
    console.error('Server error:', err);
    sendJson(res, 500, { error: 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  const lan = getLocalLanUrls(PORT);
  console.log('===============================================');
  console.log('  ANIME BATTLE DRAFT — сервер запущен!');
  console.log(`  Локально:   http://localhost:${PORT}`);
  if (lan.length) {
    for (const u of lan) console.log(`  В сети LAN: ${u}`);
  }
  console.log(`  Аниме: ${ANIME_LIST.length} | Персонажей: ${CHARACTERS.length}`);
  console.log('===============================================');
});
