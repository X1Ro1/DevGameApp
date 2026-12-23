import { CATEGORIES, simulateBattle } from '../shared/battleEngine.js';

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
    this.guestConn = null; // used by Guest to talk to Host
    this.hostGuestConn = null; // used by Host to talk to Guest
    this.p2pRoom = null; // authoritative room state held by Host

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

  async createRoom(name, roundSeconds, selectedAnimeIds) {
    if (this.mode === 'p2p') {
      return this.p2pCreateRoom(name, roundSeconds, selectedAnimeIds);
    }
    const data = await this.post('./api/rooms', { name, roundSeconds, selectedAnimeIds });
    this.roomCode = data.code;
    this.playerId = data.playerId;
    this.seat = data.seat;
    this.saveSession();
    this.connectStream();
    return data;
  }

  async getRoomInfo(code) {
    if (this.mode === 'p2p') {
      // Direct P2P rooms do not have a separate info endpoint — return optimistic descriptor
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
    this.p2pRoom = null;
    try { this.guestConn?.close(); } catch {}
    try { this.hostGuestConn?.close(); } catch {}
    this.guestConn = null;
    this.hostGuestConn = null;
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
    if (this.mode === 'p2p') {
      return this.p2pHostUpdateSettings(settings);
    }
    return this.post(`./api/rooms/${this.roomCode}/settings`, { playerId: this.playerId, ...settings });
  }

  async startMatch() {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      return this.p2pHostStartMatch();
    }
    return this.post(`./api/rooms/${this.roomCode}/start`, { playerId: this.playerId });
  }

  async pickCategory(category) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      if (this.seat === 1) return this.p2pHostPick(0, category, false);
      this.guestSend({ type: 'pick', playerId: this.playerId, category });
      return { ok: true };
    }
    return this.post(`./api/rooms/${this.roomCode}/pick`, { playerId: this.playerId, category });
  }

  async sendEmoji(emoji) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      const safe = ALLOWED_EMOJIS.includes(emoji) ? emoji : 'fire';
      if (this.seat === 1) {
        this.p2pBroadcastEmoji(0, safe);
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
      if (this.seat === 1) return this.p2pHostRematch(0);
      this.guestSend({ type: 'rematch', playerId: this.playerId });
      return { ok: true };
    }
    return this.post(`./api/rooms/${this.roomCode}/rematch`, { playerId: this.playerId });
  }

  // ==================== PEERJS WEBRTC P2P ====================
  ensurePeerJs() {
    if (!window.Peer) {
      throw new Error('Модуль P2P (PeerJS) не загрузился. Обновите страницу.');
    }
    return window.Peer;
  }

  p2pGetPool(selectedAnimeIds) {
    if (!Array.isArray(selectedAnimeIds) || selectedAnimeIds.length === 0) {
      return this.characters;
    }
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
    const fullReveal = room.phase === 'battle' || room.phase === 'finished';
    const playersView = room.players.map((p, idx) => {
      if (!p) return null;
      const isMe = idx === viewerIdx;
      const showDetails = isMe || fullReveal;
      const hiddenCount = showDetails ? 0 : Object.values(p.slots || {}).filter(Boolean).length;
      return {
        seat: idx + 1,
        name: p.name,
        connected: p.connected,
        ready: p.ready,
        pickedCurrent: Boolean(p.pickedCurrent),
        pickedCategory: showDetails ? p.pickedCategory : null,
        autoPicked: Boolean(p.autoPicked),
        slots: showDetails ? p.slots : createEmptySlots(),
        hiddenCount,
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
      serverNow: Date.now(),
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

  p2pBroadcastState() {
    const room = this.p2pRoom;
    if (!room) return;
    // Push Host state locally
    const hostId = room.players[0].id;
    this.onState?.(this.p2pBuildPublicState(room, hostId));
    // Push Guest state over WebRTC DataChannel
    if (room.players[1] && this.hostGuestConn?.open) {
      try {
        this.hostGuestConn.send({
          type: 'state',
          state: this.p2pBuildPublicState(room, room.players[1].id)
        });
      } catch {}
    }
  }

  p2pBroadcastEmoji(seatIdx, emoji) {
    const room = this.p2pRoom;
    if (!room) return;
    const evt = {
      seat: seatIdx + 1,
      name: room.players[seatIdx]?.name || 'Игрок',
      emoji,
      ts: Date.now()
    };
    room.lastEmoji = evt;
    this.onEmoji?.(evt);
    if (this.hostGuestConn?.open) {
      try {
        this.hostGuestConn.send({ type: 'emoji', evt });
      } catch {}
    }
  }

  p2pClearTimer() {
    if (this.p2pRoom?.timer) {
      clearTimeout(this.p2pRoom.timer);
      this.p2pRoom.timer = null;
    }
  }

  p2pStartNextRound() {
    const room = this.p2pRoom;
    if (!room) return;
    this.p2pClearTimer();
    room.round += 1;
    const [c1, c2] = this.p2pRollPair(room);
    const now = Date.now();
    room.phase = 'drafting';
    room.spinEndsAt = now + SPIN_DURATION_MS;
    room.deadlineAt = room.spinEndsAt + room.roundSeconds * 1000 + ROUND_BUFFER_MS;
    room.revealEndsAt = 0;

    for (let i = 0; i < 2; i++) {
      room.players[i].currentChar = i === 0 ? c1 : c2;
      room.players[i].pickedCurrent = false;
      room.players[i].pickedCategory = null;
      room.players[i].autoPicked = false;
    }

    this.p2pBroadcastState();
    room.timer = setTimeout(() => this.p2pForceAutoPick(), Math.max(500, room.deadlineAt - Date.now()));
  }

  p2pCommitPick(seatIdx, category, isAuto) {
    const room = this.p2pRoom;
    if (!room) return false;
    const p = room.players[seatIdx];
    if (!p || p.pickedCurrent) return false;
    if (!CATEGORIES.some((c) => c.key === category)) return false;
    if (p.slots[category]) return false;
    p.slots[category] = p.currentChar;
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
    if (room.players[0].pickedCurrent && room.players[1].pickedCurrent) {
      this.p2pFinishRound();
    } else {
      this.p2pBroadcastState();
    }
  }

  p2pForceAutoPick() {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'drafting') return;
    for (let i = 0; i < 2; i++) {
      const p = room.players[i];
      if (p && !p.pickedCurrent) {
        const open = CATEGORIES.map((c) => c.key).filter((k) => !p.slots[k]);
        const pick = open[0];
        this.p2pCommitPick(i, pick, true);
      }
    }
    this.p2pFinishRound();
  }

  p2pFinishRound() {
    const room = this.p2pRoom;
    if (!room) return;
    this.p2pClearTimer();
    room.phase = 'round_reveal';
    room.roundHistory.push({
      round: room.round,
      p1: { char: room.players[0].currentChar, category: room.players[0].pickedCategory, autoPicked: room.players[0].autoPicked },
      p2: { char: room.players[1].currentChar, category: room.players[1].pickedCategory, autoPicked: room.players[1].autoPicked }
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
          { name: room.players[0].name, slots: room.players[0].slots },
          { name: room.players[1].name, slots: room.players[1].slots },
          { seed }
        );
        room.phase = 'battle';
        this.p2pBroadcastState();
      } else {
        this.p2pStartNextRound();
      }
    }, wait);
  }

  p2pHostUpdateSettings(settings) {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'lobby') return;
    if ([15, 20, 30].includes(Number(settings.roundSeconds))) {
      room.roundSeconds = Number(settings.roundSeconds);
    }
    if (Array.isArray(settings.selectedAnimeIds)) {
      const valid = new Set(this.animeList.map((a) => a.id));
      room.selectedAnimeIds = settings.selectedAnimeIds.filter((id) => valid.has(id));
    }
    this.p2pBroadcastState();
  }

  p2pHostStartMatch() {
    const room = this.p2pRoom;
    if (!room) return;
    if (!room.players[1]) throw new Error('Дождитесь подключения друга');
    if (room.phase !== 'lobby') return;
    this.p2pStartNextRound();
  }

  p2pHostRematch(seatIdx) {
    const room = this.p2pRoom;
    if (!room) return;
    room.rematchVotes[seatIdx] = true;
    if (room.rematchVotes[0] && room.rematchVotes[1]) {
      this.p2pClearTimer();
      room.round = 0;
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
      this.p2pStartNextRound();
    } else {
      this.p2pBroadcastState();
    }
  }

  p2pHandleIncomingConn(conn) {
    conn.on('data', (msg) => {
      const room = this.p2pRoom;
      if (!room || !msg || typeof msg !== 'object') return;

      if (msg.type === 'join') {
        if (msg.playerId && room.players[1] && room.players[1].id === msg.playerId) {
          this.hostGuestConn = conn;
          room.players[1].connected = true;
          conn.send({
            type: 'welcome',
            code: room.code,
            playerId: room.players[1].id,
            seat: 2,
            state: this.p2pBuildPublicState(room, room.players[1].id)
          });
          this.p2pBroadcastState();
          return;
        }
        if (room.players[1] && room.players[1].connected) {
          conn.send({ type: 'error', error: 'В комнате уже есть два игрока' });
          setTimeout(() => conn.close(), 200);
          return;
        }
        const pid = makeToken();
        this.hostGuestConn = conn;
        room.players[1] = {
          id: pid,
          name: sanitizeName(msg.name, 'Игрок 2'),
          connected: true,
          ready: true,
          slots: createEmptySlots(),
          currentChar: null,
          pickedCurrent: false,
          pickedCategory: null,
          autoPicked: false
        };
        conn.send({
          type: 'welcome',
          code: room.code,
          playerId: pid,
          seat: 2,
          state: this.p2pBuildPublicState(room, pid)
        });
        this.p2pBroadcastState();
        return;
      }

      if (!room.players[1] || msg.playerId !== room.players[1].id) return;

      if (msg.type === 'pick') {
        this.p2pHostPick(1, msg.category, false);
      } else if (msg.type === 'emoji') {
        const safe = ALLOWED_EMOJIS.includes(msg.emoji) ? msg.emoji : 'fire';
        this.p2pBroadcastEmoji(1, safe);
      } else if (msg.type === 'rematch') {
        this.p2pHostRematch(1);
      }
    });

    conn.on('close', () => {
      if (this.hostGuestConn === conn) {
        this.hostGuestConn = null;
        if (this.p2pRoom?.players[1]) {
          this.p2pRoom.players[1].connected = false;
          this.p2pBroadcastState();
        }
      }
    });
  }

  p2pCreateRoom(name, roundSeconds, selectedAnimeIds, attempt = 0) {
    this.destroyPeer();
    const Peer = this.ensurePeerJs();
    const code = makeRoomCode();
    const playerId = makeToken();
    const validRound = [15, 20, 30].includes(Number(roundSeconds)) ? Number(roundSeconds) : 20;
    const validAnimeSet = new Set(this.animeList.map((a) => a.id));
    const filteredIds = Array.isArray(selectedAnimeIds)
      ? selectedAnimeIds.filter((id) => validAnimeSet.has(id))
      : [];

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new Peer(`${PEER_PREFIX}${code}`, {
        config: { iceServers: ICE_SERVERS }
      });
      this.peer = peer;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.destroyPeer();
        reject(new Error('Таймаут подключения к сигнальному серверу PeerJS. Попробуйте ещё раз.'));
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
          phase: 'lobby',
          round: 0,
          roundSeconds: validRound,
          selectedAnimeIds: filteredIds,
          spinEndsAt: 0,
          deadlineAt: 0,
          revealEndsAt: 0,
          players: [
            {
              id: playerId,
              name: sanitizeName(name, 'Игрок 1'),
              connected: true,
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
          timer: null
        };

        const pub = this.p2pBuildPublicState(this.p2pRoom, playerId);
        resolve({ code, playerId, seat: 1, state: pub });
      });

      peer.on('connection', (conn) => this.p2pHandleIncomingConn(conn));

      peer.on('error', (err) => {
        if (!settled) {
          clearTimeout(timer);
          if (err?.type === 'unavailable-id' && attempt < 4) {
            settled = true;
            this.p2pCreateRoom(name, roundSeconds, selectedAnimeIds, attempt + 1).then(resolve, reject);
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
      try {
        this.guestConn.send(msg);
      } catch {}
    }
  }

  p2pJoinRoom(code, name) {
    this.destroyPeer();
    const Peer = this.ensurePeerJs();
    const upper = String(code || '').trim().toUpperCase();
    const existingId = this.loadSession(upper);

    return new Promise((resolve, reject) => {
      let settled = false;
      const peer = new Peer({
        config: { iceServers: ICE_SERVERS }
      });
      this.peer = peer;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.destroyPeer();
        reject(new Error(`Не удалось подключиться к комнате ${upper}. Проверьте код или, что хост не закрыл вкладку.`));
      }, 16000);

      peer.on('open', () => {
        const conn = peer.connect(`${PEER_PREFIX}${upper}`, { reliable: true });
        this.guestConn = conn;

        conn.on('open', () => {
          conn.send({
            type: 'join',
            name: sanitizeName(name, 'Игрок 2'),
            playerId: existingId || undefined
          });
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
          if (settled) {
            this.onError?.('Связь с хостом прервана');
          }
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
          if (err?.type === 'peer-unavailable') {
            reject(new Error(`Комната ${upper} не найдена или хост уже закрыл страницу`));
          } else {
            reject(new Error(`Ошибка P2P: ${err?.message || err?.type || 'нет связи'}`));
          }
        }
      });
    });
  }
}
