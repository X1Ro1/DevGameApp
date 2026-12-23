import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CATEGORIES, simulateBattle } from './shared/battleEngine.js';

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
  const clean = String(name ?? '').replace(/[<>]/g, '').trim().slice(0, 20);
  return clean || fallback;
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

function rollDistinctPair(room) {
  const pool = getFilteredPool(room.selectedAnimeIds);
  let avail = pool.filter((c) => !room.usedCharIds.has(c.id));
  if (avail.length < 2) {
    room.usedCharIds.clear();
    avail = [...pool];
  }
  const i1 = crypto.randomInt(0, avail.length);
  const c1 = avail.splice(i1, 1)[0];
  const i2 = crypto.randomInt(0, avail.length);
  const c2 = avail[i2];
  room.usedCharIds.add(c1.id);
  room.usedCharIds.add(c2.id);
  return [c1, c2];
}

function redactSlotsForFog(slots) {
  const count = Object.values(slots || {}).filter(Boolean).length;
  return { slots: createEmptySlots(), hiddenCount: count };
}

function buildPublicRoomState(room, viewerPlayerId = null) {
  const now = Date.now();
  const viewerIdx = room.players.findIndex((p) => p && p.id === viewerPlayerId);
  const fullReveal = room.phase === 'battle' || room.phase === 'finished';
  const playersView = room.players.map((p, idx) => {
    if (!p) return null;
    const isMe = idx === viewerIdx;
    const showDetails = isMe || fullReveal;
    const fog = showDetails ? { slots: p.slots, hiddenCount: 0 } : redactSlotsForFog(p.slots);
    return {
      seat: idx + 1,
      name: p.name,
      connected: p.connected,
      ready: p.ready,
      pickedCurrent: Boolean(p.pickedCurrent),
      pickedCategory: showDetails ? p.pickedCategory : null,
      autoPicked: Boolean(p.autoPicked),
      slots: fog.slots,
      hiddenCount: fog.hiddenCount,
      fogged: !showDetails,
      currentChar: showDetails ? p.currentChar : null,
      isYou: isMe,
      isHost: idx === 0
    };
  });

  const historyView = fullReveal
    ? room.roundHistory
    : (room.roundHistory || []).map((h) => ({
        round: h.round,
        p1: viewerIdx === 0 ? h.p1 : { hidden: true, autoPicked: Boolean(h.p1?.autoPicked) },
        p2: viewerIdx === 1 ? h.p2 : { hidden: true, autoPicked: Boolean(h.p2?.autoPicked) }
      }));

  return {
    code: room.code,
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
    battle: room.battle,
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
}

function startNextRound(room) {
  clearRoomTimers(room);
  room.round += 1;
  const [c1, c2] = rollDistinctPair(room);
  const now = Date.now();
  room.phase = 'drafting';
  room.spinEndsAt = now + SPIN_DURATION_MS;
  room.deadlineAt = room.spinEndsAt + room.roundSeconds * 1000 + ROUND_BUFFER_MS;
  room.revealEndsAt = 0;

  room.players[0].currentChar = c1;
  room.players[0].pickedCurrent = false;
  room.players[0].pickedCategory = null;
  room.players[0].autoPicked = false;

  room.players[1].currentChar = c2;
  room.players[1].pickedCurrent = false;
  room.players[1].pickedCategory = null;
  room.players[1].autoPicked = false;

  broadcastRoom(room, 'state');

  room.timer = setTimeout(() => {
    forceAutoPickRemaining(room);
  }, Math.max(500, room.deadlineAt - Date.now()));
}

function commitPick(room, seatIndex, category, isAuto = false) {
  const player = room.players[seatIndex];
  if (!player || player.pickedCurrent) return false;
  if (!CATEGORIES.some((c) => c.key === category)) return false;
  if (player.slots[category]) return false;

  player.slots[category] = player.currentChar;
  player.pickedCurrent = true;
  player.pickedCategory = category;
  player.autoPicked = isAuto;
  return true;
}

function forceAutoPickRemaining(room) {
  if (room.phase !== 'drafting') return;
  for (let i = 0; i < 2; i++) {
    const p = room.players[i];
    if (p && !p.pickedCurrent) {
      const open = CATEGORIES.map((c) => c.key).filter((k) => !p.slots[k]);
      const pick = open[0];
      commitPick(room, i, pick, true);
    }
  }
  finishRound(room);
}

function finishRound(room) {
  clearRoomTimers(room);
  room.phase = 'round_reveal';
  room.roundHistory.push({
    round: room.round,
    p1: { char: room.players[0].currentChar, category: room.players[0].pickedCategory, autoPicked: room.players[0].autoPicked },
    p2: { char: room.players[1].currentChar, category: room.players[1].pickedCategory, autoPicked: room.players[1].autoPicked }
  });

  const isFinal = room.round >= CATEGORIES.length;
  room.revealEndsAt = Date.now() + (isFinal ? PRE_BATTLE_PAUSE_MS : INTER_ROUND_PAUSE_MS);
  broadcastRoom(room, 'state');

  room.timer = setTimeout(() => {
    if (isFinal) {
      const seed = crypto.randomInt(1, 2147483640);
      room.battle = simulateBattle(
        { name: room.players[0].name, slots: room.players[0].slots },
        { name: room.players[1].name, slots: room.players[1].slots },
        { seed }
      );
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
  room.phase = 'lobby';
  room.spinEndsAt = 0;
  room.deadlineAt = 0;
  room.revealEndsAt = 0;
  room.battle = null;
  room.rematchVotes = [false, false];
  room.roundHistory = [];
  room.usedCharIds.clear();
  for (const p of room.players) {
    if (!p) continue;
    p.slots = createEmptySlots();
    p.currentChar = null;
    p.pickedCurrent = false;
    p.pickedCategory = null;
    p.autoPicked = false;
    p.ready = true;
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
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stat.size,
      'Cache-Control': isStaticAsset ? 'public, max-age=86400' : 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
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

    // Create room
    if (req.method === 'POST' && pathname === '/api/rooms') {
      const body = await readJsonBody(req);
      let code = makeRoomCode();
      while (rooms.has(code)) code = makeRoomCode();

      const playerId = makeToken();
      const roundSeconds = [15, 20, 30].includes(Number(body.roundSeconds)) ? Number(body.roundSeconds) : 20;
      const validAnimeSet = new Set(ANIME_LIST.map((a) => a.id));
      const selectedAnimeIds = Array.isArray(body.selectedAnimeIds)
        ? body.selectedAnimeIds.filter((id) => validAnimeSet.has(id))
        : [];

      const room = {
        code,
        phase: 'lobby',
        round: 0,
        roundSeconds,
        selectedAnimeIds,
        spinEndsAt: 0,
        deadlineAt: 0,
        revealEndsAt: 0,
        players: [
          {
            id: playerId,
            name: sanitizeName(body.name, 'Игрок 1'),
            connected: false,
            ready: true,
            slots: createEmptySlots(),
            currentChar: null,
            pickedCurrent: false,
            pickedCategory: null,
            autoPicked: false
          },
          null
        ],
        usedCharIds: new Set(),
        roundHistory: [],
        battle: null,
        lastEmoji: null,
        rematchVotes: [false, false],
        streams: new Map(),
        timer: null,
        updatedAt: Date.now()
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
        return sendJson(res, 200, {
          code: room.code,
          phase: room.phase,
          full: Boolean(room.players[0] && room.players[1]),
          hostName: room.players[0]?.name || 'Игрок 1',
          roundSeconds: room.roundSeconds
        });
      }

      if (req.method === 'POST' && action === 'join') {
        const body = await readJsonBody(req);
        if (body.playerId) {
          const existingIdx = room.players.findIndex((p) => p && p.id === body.playerId);
          if (existingIdx !== -1) {
            return sendJson(res, 200, {
              code: room.code,
              playerId: body.playerId,
              seat: existingIdx + 1,
              state: buildPublicRoomState(room, body.playerId)
            });
          }
        }
        if (room.players[1]) {
          return sendJson(res, 409, { error: 'В комнате уже есть два игрока' });
        }
        const playerId = makeToken();
        room.players[1] = {
          id: playerId,
          name: sanitizeName(body.name, 'Игрок 2'),
          connected: false,
          ready: true,
          slots: createEmptySlots(),
          currentChar: null,
          pickedCurrent: false,
          pickedCategory: null,
          autoPicked: false
        };
        broadcastRoom(room, 'state');
        return sendJson(res, 200, {
          code: room.code,
          playerId,
          seat: 2,
          state: buildPublicRoomState(room, playerId)
        });
      }

      if (req.method === 'GET' && action === 'stream') {
        const playerId = urlObj.searchParams.get('playerId') || '';
        const idx = room.players.findIndex((p) => p && p.id === playerId);
        if (idx === -1) {
          return sendJson(res, 403, { error: 'Недействительный токен игрока' });
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no'
        });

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
            if (room.players[idx]) {
              room.players[idx].connected = false;
              broadcastRoom(room, 'state');
            }
          }
        });
        return;
      }

      if (req.method === 'POST' && action === 'settings') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && p.id === body.playerId);
        if (idx !== 0 || room.phase !== 'lobby') {
          return sendJson(res, 403, { error: 'Настройки доступны только хосту в лобби' });
        }
        if ([15, 20, 30].includes(Number(body.roundSeconds))) {
          room.roundSeconds = Number(body.roundSeconds);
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
        const idx = room.players.findIndex((p) => p && p.id === body.playerId);
        if (idx !== 0) return sendJson(res, 403, { error: 'Только создатель комнаты может начать бой' });
        if (!room.players[1]) return sendJson(res, 400, { error: 'Дождитесь подключения друга' });
        if (room.phase !== 'lobby') return sendJson(res, 400, { error: 'Матч уже идёт' });
        startNextRound(room);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'pick') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        if (room.phase !== 'drafting') return sendJson(res, 400, { error: 'Сейчас нельзя выбирать' });
        const ok = commitPick(room, idx, body.category, false);
        if (!ok) return sendJson(res, 400, { error: 'Категория занята или недоступна' });

        if (room.players[0].pickedCurrent && room.players[1].pickedCurrent) {
          finishRound(room);
        } else {
          broadcastRoom(room, 'state');
        }
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'emoji') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        const allowed = ['fire', 'shock', 'skull', 'mind', 'crown', 'bolt', 'gg'];
        const emoji = allowed.includes(body.emoji) ? body.emoji : 'fire';
        const evt = { seat: idx + 1, name: room.players[idx].name, emoji, ts: Date.now() };
        room.lastEmoji = evt;
        broadcastRawEvent(room, 'emoji', evt);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && action === 'rematch') {
        const body = await readJsonBody(req);
        const idx = room.players.findIndex((p) => p && p.id === body.playerId);
        if (idx === -1) return sendJson(res, 403, { error: 'Неизвестный игрок' });
        room.rematchVotes[idx] = true;
        if (room.rematchVotes[0] && room.rematchVotes[1]) {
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
