import { BOT_DIFFICULTY_LABELS, CATEGORIES, pickBotSlot, simulateBattle } from '../shared/battleEngine.js';

const PEER_PREFIX = 'animebattle-v1-';
const SPIN_DURATION_MS = 2700;
const ROUND_BUFFER_MS = 500;
const INTER_ROUND_PAUSE_MS = 1600;
const PRE_BATTLE_PAUSE_MS = 1500;
const ALLOWED_EMOJIS = ['fire', 'shock', 'skull', 'mind', 'crown', 'bolt', 'gg'];

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' }
];

function makeRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

function makeToken() {
  const arr = new Uint8Array(12);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function sanitizeName(name, fallback) {
  const clean = String(name ?? '').replace(/[<>]/g, '').trim().slice(0, 20);
  return clean || fallback;
}

function createEmptySlots() {
  return { str: null, spd: null, agi: null, abl: null, iq: null, sta: null, lck: null, wil: null };
}

function teamOfSeat(mode, seatIdx) {
  if (mode === '2v2') return seatIdx < 2 ? 0 : 1;
  return seatIdx === 0 ? 0 : 1;
}

function activeSeatsForRound(mode, roundNum) {
  if (mode === '2v2') {
    return roundNum % 2 === 1 ? [0, 2] : [1, 3];
  }
  return [0, 1];
}

function redactTeamSlotsForRound(team, currentRound, fullReveal) {
  if (fullReveal) {
    return { slots: { ...team.slots }, fogPending: false };
  }
  const out = createEmptySlots();
  let fogPending = false;
  for (const cat of CATEGORIES) {
    const k = cat.key;
    if (!team.slots[k]) continue;
    const placedRound = team.slotRounds?.[k] ?? 0;
    if (placedRound < currentRound) {
      out[k] = team.slots[k];
    } else {
      fogPending = true;
    }
  }
  return { slots: out, fogPending };
}

export class NetworkClient {
  constructor() {
    this.mode = 'server'; // 'server' | 'p2p'
    this.animeList = [];
    this.characters = [];

    this.roomCode = null;
    this.playerId = null;
    this.seat = null;

    // Server (SSE) fields
    this.source = null;

    // PeerJS P2P fields
    this.peer = null;
    this.guestConn = null;
    this.hostGuestConns = new Map(); // playerId -> DataConnection
    this.p2pRoom = null;

    this.onState = null;
    this.onEmoji = null;
    this.onError = null;
  }

  configure(mode, { anime = [], characters = [] } = {}) {
    this.mode = mode;
    this.animeList = anime;
    this.characters = characters;
  }

  isP2P() {
    return this.mode === 'p2p';
  }

  saveSession() {
    if (this.roomCode && this.playerId) {
      sessionStorage.setItem(`ab_session_${this.roomCode}`, this.playerId);
    }
  }

  loadSession(code) {
    return sessionStorage.getItem(`ab_session_${String(code || '').toUpperCase()}`);
  }

  // ==================== SERVER (SSE + POST) ====================
  async post(url, body) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  }

  async createRoom(name, roundSeconds, selectedAnimeIds, roomMode = '1v1', botDifficulty = 'tactic') {
    if (this.mode === 'p2p') {
      return this.p2pCreateRoom(name, roundSeconds, selectedAnimeIds, roomMode, botDifficulty);
    }
    const data = await this.post('./api/rooms', { name, roundSeconds, selectedAnimeIds, mode: roomMode, botDifficulty });
    this.roomCode = data.code;
    this.playerId = data.playerId;
    this.seat = data.seat;
    this.saveSession();
    this.connectStream();
    return data;
  }

  async getRoomInfo(code) {
    if (this.mode === 'p2p') {
      return { code: code.toUpperCase(), full: false, hostName: 'Хост', p2p: true };
    }
    const resp = await fetch(`./api/rooms/${encodeURIComponent(code.toUpperCase())}/info`);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'Комната не найдена');
    return data;
  }

  async joinRoom(code, name) {
    if (this.mode === 'p2p') {
      return this.p2pJoinRoom(code, name);
    }
    const upper = code.toUpperCase();
    const existingId = this.loadSession(upper);
    const data = await this.post(`./api/rooms/${encodeURIComponent(upper)}/join`, {
      name,
      playerId: existingId || undefined
    });
    this.roomCode = data.code;
    this.playerId = data.playerId;
    this.seat = data.seat;
    this.saveSession();
    this.connectStream();
    return data;
  }

  connectStream() {
    this.closeStream();
    if (!this.roomCode || !this.playerId) return;
    const url = `./api/rooms/${encodeURIComponent(this.roomCode)}/stream?playerId=${encodeURIComponent(this.playerId)}`;
    const es = new EventSource(url);
    es.addEventListener('state', (ev) => {
      try {
        this.onState?.(JSON.parse(ev.data));
      } catch {}
    });
    es.addEventListener('emoji', (ev) => {
      try {
        this.onEmoji?.(JSON.parse(ev.data));
      } catch {}
    });
    es.onerror = () => {
      this.onError?.('Переподключение к комнате...');
    };
    this.source = es;
  }

  closeStream() {
    if (this.source) {
      this.source.close();
      this.source = null;
    }
  }

  destroyPeer() {
    if (this.p2pRoom?.timer) {
      clearTimeout(this.p2pRoom.timer);
      this.p2pRoom.timer = null;
    }
    if (this.p2pRoom?.botTimers) {
      for (const t of this.p2pRoom.botTimers) clearTimeout(t);
      this.p2pRoom.botTimers = [];
    }
    this.p2pRoom = null;
    try { this.guestConn?.close(); } catch {}
    for (const c of this.hostGuestConns.values()) {
      try { c.close(); } catch {}
    }
    this.guestConn = null;
    this.hostGuestConns.clear();
    if (this.peer) {
      try { this.peer.destroy(); } catch {}
      this.peer = null;
    }
  }

  disconnect() {
    this.closeStream();
    this.destroyPeer();
    this.roomCode = null;
    this.playerId = null;
    this.seat = null;
  }

  async updateSettings(settings) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') return this.p2pHostUpdateSettings(settings);
    return this.post(`./api/rooms/${this.roomCode}/settings`, { playerId: this.playerId, ...settings });
  }

  async switchSeat(targetSeat) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      if (this.playerId === this.p2pRoom?.hostId) return this.p2pSwitchSeat(this.playerId, targetSeat);
      this.guestSend({ type: 'team', playerId: this.playerId, targetSeat });
      return { ok: true };
    }
    const res = await this.post(`./api/rooms/${this.roomCode}/team`, { playerId: this.playerId, targetSeat });
    if (res.seat) this.seat = res.seat;
    return res;
  }

  async startMatch() {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') return this.p2pHostStartMatch();
    return this.post(`./api/rooms/${this.roomCode}/start`, { playerId: this.playerId });
  }

  async pickCategory(category) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      if (this.playerId === this.p2pRoom?.hostId) {
        const idx = this.p2pRoom.players.findIndex((p) => p && p.id === this.playerId);
        return this.p2pHostPick(idx, category, false);
      }
      this.guestSend({ type: 'pick', playerId: this.playerId, category });
      return { ok: true };
    }
    return this.post(`./api/rooms/${this.roomCode}/pick`, { playerId: this.playerId, category });
  }

  async sendEmoji(emoji) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      const safe = ALLOWED_EMOJIS.includes(emoji) ? emoji : 'fire';
      if (this.playerId === this.p2pRoom?.hostId) {
        const idx = this.p2pRoom.players.findIndex((p) => p && p.id === this.playerId);
        this.p2pBroadcastEmoji(Math.max(0, idx), safe);
      } else {
        this.guestSend({ type: 'emoji', playerId: this.playerId, emoji: safe });
      }
      return { ok: true };
    }
    return this.post(`./api/rooms/${this.roomCode}/emoji`, { playerId: this.playerId, emoji });
  }

  async requestRematch() {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      if (this.playerId === this.p2pRoom?.hostId) {
        const idx = this.p2pRoom.players.findIndex((p) => p && p.id === this.playerId);
        return this.p2pHostRematch(idx);
      }
      this.guestSend({ type: 'rematch', playerId: this.playerId });
      return { ok: true };
    }
    return this.post(`./api/rooms/${this.roomCode}/rematch`, { playerId: this.playerId });
  }

  // ==================== PEERJS WEBRTC P2P (1v1 & 2v2!) ====================
  ensurePeerJs() {
    if (!window.Peer) {
      throw new Error('Модуль P2P не загрузился. Обновите страницу.');
    }
    return window.Peer;
  }

  p2pGetPool(selectedAnimeIds) {
    if (!Array.isArray(selectedAnimeIds) || selectedAnimeIds.length === 0) return this.characters;
    const allowed = new Set(selectedAnimeIds);
    const filtered = this.characters.filter((c) => allowed.has(c.animeId));
    return filtered.length >= 12 ? filtered : this.characters;
  }

  p2pRollPair(room) {
    const pool = this.p2pGetPool(room.selectedAnimeIds);
    let avail = pool.filter((c) => !room.usedCharIds.has(c.id));
    if (avail.length < 2) {
      room.usedCharIds.clear();
      avail = [...pool];
    }
    const i1 = Math.floor(Math.random() * avail.length);
    const c1 = avail.splice(i1, 1)[0];
    const i2 = Math.floor(Math.random() * avail.length);
    const c2 = avail[i2];
    room.usedCharIds.add(c1.id);
    room.usedCharIds.add(c2.id);
    return [c1, c2];
  }

  p2pBuildPublicState(room, viewerPlayerId) {
    const viewerIdx = room.players.findIndex((p) => p && p.id === viewerPlayerId);
    const viewerTeam = viewerIdx >= 0 ? teamOfSeat(room.mode, viewerIdx) : 0;
    const fullReveal = room.phase === 'battle' || room.phase === 'finished';
    const activeSeats = room.phase === 'drafting' || room.phase === 'round_reveal'
      ? activeSeatsForRound(room.mode, room.round)
      : [];

    const teamsView = room.teams.map((t, tIdx) => {
      const isMyTeam = tIdx === viewerTeam;
      const red = redactTeamSlotsForRound(t, room.round, isMyTeam || fullReveal);
      const actSeat = activeSeats[tIdx] ?? null;
      const actPlayer = actSeat !== null ? room.players[actSeat] : null;
      return {
        teamIdx: tIdx,
        name: t.name,
        slots: red.slots,
        fogPending: !isMyTeam && !fullReveal && red.fogPending,
        activeSeat: actSeat,
        activeName: actPlayer?.name || '',
        pickedCurrent: Boolean(actPlayer?.pickedCurrent),
        currentChar: (isMyTeam || fullReveal) ? (actPlayer?.currentChar || null) : null
      };
    });

    const playersView = room.players.map((p, idx) => {
      if (!p) return null;
      const tIdx = teamOfSeat(room.mode, idx);
      const isMe = idx === viewerIdx;
      const sameTeam = tIdx === viewerTeam;
      const showNow = sameTeam || fullReveal;
      const red = redactTeamSlotsForRound(room.teams[tIdx], room.round, showNow);
      return {
        seat: idx + 1,
        slotIdx: idx,
        team: tIdx,
        name: p.name,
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
      return {
        round: h.round,
        t0: (viewerTeam === 0 || !hideEnemy) ? h.t0 : { hidden: true, autoPicked: Boolean(h.t0?.autoPicked) },
        t1: (viewerTeam === 1 || !hideEnemy) ? h.t1 : { hidden: true, autoPicked: Boolean(h.t1?.autoPicked) }
      };
    });

    return {
      code: room.code,
      mode: room.mode,
      botDifficulty: room.botDifficulty,
      hostId: room.hostId,
      phase: room.phase,
      round: room.round,
      totalRounds: CATEGORIES.length,
      roundSeconds: room.roundSeconds,
      selectedAnimeIds: room.selectedAnimeIds,
      serverNow: Date.now(),
      spinEndsAt: room.spinEndsAt,
      deadlineAt: room.deadlineAt,
      revealEndsAt: room.revealEndsAt,
      players: playersView,
      teams: teamsView,
      activeSeats,
      battle: room.battle,
      lastEmoji: room.lastEmoji,
      rematchVotes: room.rematchVotes,
      roundHistory: historyView
    };
  }

  p2pBroadcastState() {
    const room = this.p2pRoom;
    if (!room) return;
    if (this.playerId) {
      const pubHost = this.p2pBuildPublicState(room, this.playerId);
      const mySeat = pubHost.players.find((p) => p?.isYou)?.seat;
      if (mySeat) this.seat = mySeat;
      this.onState?.(pubHost);
    }
    for (const [pid, conn] of this.hostGuestConns.entries()) {
      if (!conn?.open) continue;
      try {
        conn.send({ type: 'state', state: this.p2pBuildPublicState(room, pid) });
      } catch {}
    }
  }

  p2pBroadcastEmoji(seatIdx, emoji) {
    const room = this.p2pRoom;
    if (!room) return;
    const evt = {
      seat: seatIdx + 1,
      team: teamOfSeat(room.mode, seatIdx),
      name: room.players[seatIdx]?.name || 'Игрок',
      emoji,
      ts: Date.now()
    };
    room.lastEmoji = evt;
    this.onEmoji?.(evt);
    for (const conn of this.hostGuestConns.values()) {
      if (!conn?.open) continue;
      try { conn.send({ type: 'emoji', evt }); } catch {}
    }
  }

  p2pClearTimers() {
    const room = this.p2pRoom;
    if (!room) return;
    if (room.timer) { clearTimeout(room.timer); room.timer = null; }
    if (room.botTimers) {
      for (const t of room.botTimers) clearTimeout(t);
      room.botTimers = [];
    }
  }

  p2pTeamDisplayName(room, tIdx) {
    if (room.mode === '1v1') return room.players[tIdx]?.name || `Игрок ${tIdx + 1}`;
    const seats = tIdx === 0 ? [0, 1] : [2, 3];
    const names = seats.map((i) => room.players[i]?.name).filter(Boolean);
    return names.length ? names.join(' + ') : `Команда ${tIdx + 1}`;
  }

  p2pStartNextRound() {
    const room = this.p2pRoom;
    if (!room) return;
    this.p2pClearTimers();
    room.round += 1;
    const [c0, c1] = this.p2pRollPair(room);
    const active = activeSeatsForRound(room.mode, room.round);
    const now = Date.now();
    room.phase = 'drafting';
    room.spinEndsAt = now + SPIN_DURATION_MS;
    room.deadlineAt = room.spinEndsAt + room.roundSeconds * 1000 + ROUND_BUFFER_MS;
    room.revealEndsAt = 0;

    for (const p of room.players) {
      if (!p) continue;
      p.currentChar = null;
      p.pickedCurrent = false;
      p.pickedCategory = null;
      p.autoPicked = false;
    }
    const p0 = room.players[active[0]];
    const p1 = room.players[active[1]];
    if (p0) p0.currentChar = c0;
    if (p1) p1.currentChar = c1;

    this.p2pBroadcastState();

    // Schedule bots if any active seat is AI
    [0, 1].forEach((tIdx) => {
      const sIdx = active[tIdx];
      const pl = room.players[sIdx];
      if (pl?.isBot) {
        const delay = SPIN_DURATION_MS + 900 + Math.floor(Math.random() * 1400);
        const bt = setTimeout(() => {
          if (!this.p2pRoom || this.p2pRoom !== room || room.phase !== 'drafting') return;
          const open = CATEGORIES.map((c) => c.key).filter((k) => !room.teams[tIdx].slots[k]);
          const pick = pickBotSlot(pl.currentChar, open, room.botDifficulty, room.teams[tIdx].slots);
          this.p2pHostPick(sIdx, pick, false);
        }, delay);
        room.botTimers.push(bt);
      }
    });

    room.timer = setTimeout(() => this.p2pForceAutoPick(), Math.max(500, room.deadlineAt - Date.now()));
  }

  p2pCommitPick(seatIdx, category, isAuto) {
    const room = this.p2pRoom;
    if (!room) return false;
    const active = activeSeatsForRound(room.mode, room.round);
    if (!active.includes(seatIdx)) return false;
    const p = room.players[seatIdx];
    const tIdx = teamOfSeat(room.mode, seatIdx);
    const team = room.teams[tIdx];
    if (!p || p.pickedCurrent) return false;
    if (!CATEGORIES.some((c) => c.key === category)) return false;
    if (team.slots[category]) return false;

    team.slots[category] = p.currentChar;
    team.slotRounds[category] = room.round;
    p.pickedCurrent = true;
    p.pickedCategory = category;
    p.autoPicked = isAuto;
    return true;
  }

  p2pHostPick(seatIdx, category, isAuto = false) {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'drafting') return;
    const ok = this.p2pCommitPick(seatIdx, category, isAuto);
    if (!ok) return;
    const active = activeSeatsForRound(room.mode, room.round);
    const allPicked = active.every((sIdx) => room.players[sIdx]?.pickedCurrent);
    if (allPicked) this.p2pFinishRound();
    else this.p2pBroadcastState();
  }

  p2pForceAutoPick() {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'drafting') return;
    const active = activeSeatsForRound(room.mode, room.round);
    for (const sIdx of active) {
      const p = room.players[sIdx];
      const tIdx = teamOfSeat(room.mode, sIdx);
      if (p && !p.pickedCurrent) {
        const open = CATEGORIES.map((c) => c.key).filter((k) => !room.teams[tIdx].slots[k]);
        this.p2pCommitPick(sIdx, open[0], true);
      }
    }
    this.p2pFinishRound();
  }

  p2pFinishRound() {
    const room = this.p2pRoom;
    if (!room) return;
    this.p2pClearTimers();
    room.phase = 'round_reveal';
    const active = activeSeatsForRound(room.mode, room.round);
    const p0 = room.players[active[0]];
    const p1 = room.players[active[1]];
    room.roundHistory.push({
      round: room.round,
      t0: { char: p0?.currentChar, category: p0?.pickedCategory, autoPicked: Boolean(p0?.autoPicked), who: p0?.name },
      t1: { char: p1?.currentChar, category: p1?.pickedCategory, autoPicked: Boolean(p1?.autoPicked), who: p1?.name }
    });
    const isFinal = room.round >= CATEGORIES.length;
    const wait = isFinal ? PRE_BATTLE_PAUSE_MS : INTER_ROUND_PAUSE_MS;
    room.revealEndsAt = Date.now() + wait;
    this.p2pBroadcastState();

    room.timer = setTimeout(() => {
      if (!this.p2pRoom || this.p2pRoom !== room) return;
      if (isFinal) {
        const seed = Math.floor(Math.random() * 2147483640) + 1;
        room.battle = simulateBattle(
          { name: this.p2pTeamDisplayName(room, 0), slots: room.teams[0].slots },
          { name: this.p2pTeamDisplayName(room, 1), slots: room.teams[1].slots },
          { seed }
        );
        room.phase = 'battle';
        this.p2pBroadcastState();
      } else {
        this.p2pStartNextRound();
      }
    }, wait);
  }

  p2pSwitchSeat(playerId, targetSeat) {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'lobby') return;
    const idx = room.players.findIndex((p) => p && p.id === playerId);
    const target = Number(targetSeat);
    if (idx === -1 || !Number.isInteger(target) || target < 0 || target >= room.players.length) return;
    if (idx === target || room.players[target]) return;
    room.players[target] = room.players[idx];
    room.players[idx] = null;
    this.p2pBroadcastState();
  }

  p2pHostUpdateSettings(settings) {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'lobby') return;
    if ([15, 20, 30].includes(Number(settings.roundSeconds))) {
      room.roundSeconds = Number(settings.roundSeconds);
    }
    if (['novice', 'tactic', 'master', 'otaku'].includes(settings.botDifficulty)) {
      room.botDifficulty = settings.botDifficulty;
    }
    if (Array.isArray(settings.selectedAnimeIds)) {
      const valid = new Set(this.animeList.map((a) => a.id));
      room.selectedAnimeIds = settings.selectedAnimeIds.filter((id) => valid.has(id));
    }
    this.p2pBroadcastState();
  }

  p2pHostStartMatch() {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'lobby') return;
    if (room.mode === '1v1') {
      if (!room.players[0] || !room.players[1]) throw new Error('Дождитесь подключения друга');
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
            autoPicked: false
          };
        }
      }
    }
    room.teams[0].name = this.p2pTeamDisplayName(room, 0);
    room.teams[1].name = this.p2pTeamDisplayName(room, 1);
    room.teams[0].slots = createEmptySlots();
    room.teams[0].slotRounds = {};
    room.teams[1].slots = createEmptySlots();
    room.teams[1].slotRounds = {};
    room.round = 0;
    room.roundHistory = [];
    room.usedCharIds.clear();
    room.rematchVotes = new Array(room.players.length).fill(false);
    this.p2pStartNextRound();
  }

  p2pHostRematch(seatIdx) {
    const room = this.p2pRoom;
    if (!room || seatIdx < 0) return;
    room.rematchVotes[seatIdx] = true;
    const humans = room.players.map((p, idx) => (p && !p.isBot ? idx : -1)).filter((i) => i >= 0);
    if (humans.every((i) => room.rematchVotes[i])) {
      this.p2pClearTimers();
      room.round = 0;
      room.battle = null;
      room.roundHistory = [];
      room.usedCharIds.clear();
      room.rematchVotes = new Array(room.players.length).fill(false);
      room.teams[0].slots = createEmptySlots();
      room.teams[0].slotRounds = {};
      room.teams[1].slots = createEmptySlots();
      room.teams[1].slotRounds = {};
      this.p2pStartNextRound();
    } else {
      this.p2pBroadcastState();
    }
  }

  p2pHandleIncomingConn(conn) {
    let boundPlayerId = null;
    conn.on('data', (msg) => {
      const room = this.p2pRoom;
      if (!room || !msg || typeof msg !== 'object') return;

      if (msg.type === 'join') {
        if (msg.playerId) {
          const exIdx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId);
          if (exIdx !== -1) {
            boundPlayerId = msg.playerId;
            this.hostGuestConns.set(boundPlayerId, conn);
            room.players[exIdx].connected = true;
            conn.send({
              type: 'welcome',
              code: room.code,
              playerId: boundPlayerId,
              seat: exIdx + 1,
              state: this.p2pBuildPublicState(room, boundPlayerId)
            });
            this.p2pBroadcastState();
            return;
          }
        }
        const emptyIdx = room.players.findIndex((p) => !p);
        if (emptyIdx === -1) {
          conn.send({ type: 'error', error: 'Комната уже заполнена' });
          setTimeout(() => conn.close(), 200);
          return;
        }
        const pid = makeToken();
        boundPlayerId = pid;
        this.hostGuestConns.set(pid, conn);
        room.players[emptyIdx] = {
          id: pid,
          name: sanitizeName(msg.name, `Игрок ${emptyIdx + 1}`),
          isBot: false,
          connected: true,
          ready: true,
          currentChar: null,
          pickedCurrent: false,
          pickedCategory: null,
          autoPicked: false
        };
        conn.send({
          type: 'welcome',
          code: room.code,
          playerId: pid,
          seat: emptyIdx + 1,
          state: this.p2pBuildPublicState(room, pid)
        });
        this.p2pBroadcastState();
        return;
      }

      const idx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId);
      if (idx === -1) return;

      if (msg.type === 'team') this.p2pSwitchSeat(msg.playerId, msg.targetSeat);
      else if (msg.type === 'pick') this.p2pHostPick(idx, msg.category, false);
      else if (msg.type === 'emoji') this.p2pBroadcastEmoji(idx, ALLOWED_EMOJIS.includes(msg.emoji) ? msg.emoji : 'fire');
      else if (msg.type === 'rematch') this.p2pHostRematch(idx);
    });

    conn.on('close', () => {
      if (!boundPlayerId) return;
      this.hostGuestConns.delete(boundPlayerId);
      const room = this.p2pRoom;
      const idx = room?.players.findIndex((p) => p && p.id === boundPlayerId);
      if (room && idx >= 0) {
        room.players[idx].connected = false;
        this.p2pBroadcastState();
      }
    });
  }

  p2pCreateRoom(name, roundSeconds, selectedAnimeIds, roomMode = '1v1', botDifficulty = 'tactic', attempt = 0) {
    this.destroyPeer();
    const Peer = this.ensurePeerJs();
    const code = makeRoomCode();
    const playerId = makeToken();
    const validRound = [15, 20, 30].includes(Number(roundSeconds)) ? Number(roundSeconds) : 20;
    const mode = roomMode === '2v2' ? '2v2' : '1v1';
    const validAnimeSet = new Set(this.animeList.map((a) => a.id));
    const filteredIds = Array.isArray(selectedAnimeIds) ? selectedAnimeIds.filter((id) => validAnimeSet.has(id)) : [];
    const seatCount = mode === '2v2' ? 4 : 2;
    const players = new Array(seatCount).fill(null);
    players[0] = {
      id: playerId,
      name: sanitizeName(name, 'Игрок 1'),
      isBot: false,
      connected: true,
      ready: true,
      currentChar: null,
      pickedCurrent: false,
      pickedCategory: null,
      autoPicked: false
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new Peer(`${PEER_PREFIX}${code}`, { config: { iceServers: ICE_SERVERS } });
      this.peer = peer;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.destroyPeer();
        reject(new Error('Таймаут подключения к PeerJS. Попробуйте ещё раз.'));
      }, 14000);

      peer.on('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.roomCode = code;
        this.playerId = playerId;
        this.seat = 1;
        this.saveSession();

        this.p2pRoom = {
          code,
          mode,
          hostId: playerId,
          botDifficulty: ['novice', 'tactic', 'master', 'otaku'].includes(botDifficulty) ? botDifficulty : 'tactic',
          phase: 'lobby',
          round: 0,
          roundSeconds: validRound,
          selectedAnimeIds: filteredIds,
          spinEndsAt: 0,
          deadlineAt: 0,
          revealEndsAt: 0,
          players,
          teams: [
            { name: 'Команда 1', slots: createEmptySlots(), slotRounds: {} },
            { name: 'Команда 2', slots: createEmptySlots(), slotRounds: {} }
          ],
          usedCharIds: new Set(),
          roundHistory: [],
          battle: null,
          lastEmoji: null,
          rematchVotes: new Array(seatCount).fill(false),
          timer: null,
          botTimers: []
        };

        resolve({ code, playerId, seat: 1, state: this.p2pBuildPublicState(this.p2pRoom, playerId) });
      });

      peer.on('connection', (conn) => this.p2pHandleIncomingConn(conn));

      peer.on('error', (err) => {
        if (!settled) {
          clearTimeout(timer);
          if (err?.type === 'unavailable-id' && attempt < 4) {
            settled = true;
            this.p2pCreateRoom(name, roundSeconds, selectedAnimeIds, mode, botDifficulty, attempt + 1).then(resolve, reject);
            return;
          }
          settled = true;
          this.destroyPeer();
          reject(new Error(`Ошибка P2P: ${err?.message || err?.type || 'нет связи'}`));
        } else {
          this.onError?.('Проблема P2P соединения');
        }
      });
    });
  }

  guestSend(msg) {
    if (this.guestConn?.open) {
      try { this.guestConn.send(msg); } catch {}
    }
  }

  p2pJoinRoom(code, name) {
    this.destroyPeer();
    const Peer = this.ensurePeerJs();
    const upper = String(code || '').trim().toUpperCase();
    const existingId = this.loadSession(upper);

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new Peer({ config: { iceServers: ICE_SERVERS } });
      this.peer = peer;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.destroyPeer();
        reject(new Error(`Не удалось подключиться к комнате ${upper}.`));
      }, 16000);

      peer.on('open', () => {
        const conn = peer.connect(`${PEER_PREFIX}${upper}`, { reliable: true });
        this.guestConn = conn;

        conn.on('open', () => {
          conn.send({ type: 'join', name: sanitizeName(name, 'Игрок'), playerId: existingId || undefined });
        });

        conn.on('data', (msg) => {
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'welcome') {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              this.roomCode = msg.code;
              this.playerId = msg.playerId;
              this.seat = msg.seat;
              this.saveSession();
              resolve({ code: msg.code, playerId: msg.playerId, seat: msg.seat, state: msg.state });
            }
          } else if (msg.type === 'state') {
            const my = msg.state?.players?.find((p) => p?.isYou);
            if (my?.seat) this.seat = my.seat;
            this.onState?.(msg.state);
          } else if (msg.type === 'emoji') {
            this.onEmoji?.(msg.evt);
          } else if (msg.type === 'error') {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              this.destroyPeer();
              reject(new Error(msg.error || 'Ошибка входа в комнату'));
            } else {
              this.onError?.(msg.error);
            }
          }
        });

        conn.on('close', () => {
          if (settled) this.onError?.('Связь с хостом прервана');
        });

        conn.on('error', () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this.destroyPeer();
            reject(new Error(`Не удалось открыть соединение с комнатой ${upper}`));
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          this.destroyPeer();
          reject(new Error(`Ошибка P2P: ${err?.message || err?.type || 'нет связи'}`));
        }
      });
    });
  }
}
