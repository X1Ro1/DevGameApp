import { BOT_DIFFICULTY_LABELS, CATEGORIES, OTAKU_DAMAGE_MULT, pickBotSlot, simulateBattle } from '../shared/battleEngine.js';
import { SIEGE_ROUNDS, makeSiegeUnit, rollSiegeTriple, simulateSiegeBout } from '../shared/siegeEngine.js';

const AVATAR_DATA_RE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
function sanitizeAvatar(raw) {
  if (typeof raw !== 'string') return '';
  return raw.length <= 45000 && AVATAR_DATA_RE.test(raw) ? raw : '';
}

const PEER_PREFIX = 'animebattle-v1-';
const PUB_DIR_PREFIX = 'animebattle-v1-pub-';
const PUB_DIR_SLOTS = 20;
const BC_CHANNEL_NAME = 'ab_public_rooms_v1';
const KICK_BAN_MS = 30 * 1000;
const SPIN_DURATION_MS = 2700;
const ROUND_BUFFER_MS = 500;
const INTER_ROUND_PAUSE_MS = 1600;
const PRE_BATTLE_PAUSE_MS = 1500;
const ALLOWED_EMOJIS = ['fire', 'shock', 'skull', 'mind', 'crown', 'bolt', 'gg'];

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  {
    urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'],
    username: 'peerjs',
    credential: 'peerjsp'
  }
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

function getOrCreateClientId() {
  const key = 'ab_client_id_v1';
  try {
    let id = localStorage.getItem(key);
    if (!id || id.length < 8) {
      id = `c_${makeToken()}`;
      localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `c_${makeToken()}`;
  }
}

function teamOtakuDamageMult(room, seatIndices) {
  if (room.botDifficulty !== 'otaku') return 1;
  const count = seatIndices.filter((i) => room.players[i]?.isBot).length;
  if (count <= 0) return 1;
  return count >= 2 ? OTAKU_DAMAGE_MULT : 1.07;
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

function createEmptySlots() {
  return { str: null, spd: null, agi: null, abl: null, iq: null, sta: null, lck: null, wil: null };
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
    this.disconnectTimers = new Map(); // playerId -> timeout
    this.p2pRoom = null;

    // Public room directory fields (GitHub Pages serverless PeerJS + BroadcastChannel)
    this.clientId = getOrCreateClientId();
    this.listingPeer = null;
    this.listingSlot = null;
    this.listingClaiming = false;
    this.listingRetryTimer = null;
    this.listingKeepaliveTimer = null;
    this.listingFailCount = 0;
    this.scanPeer = null;
    this.scanToken = 0;
    this.bc = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        this.bc = new BroadcastChannel(BC_CHANNEL_NAME);
        this.bc.onmessage = (ev) => this.handleBroadcastMsg(ev?.data);
      }
    } catch {}

    this.onState = null;
    this.onEmoji = null;
    this.onError = null;
    this.onKicked = null;
    this.onHostLeft = null;
    this.visibilityBound = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        if (this.peer && this.peer.disconnected && !this.peer.destroyed) {
          try { this.peer.reconnect(); } catch {}
        }
        if (this.p2pRoom && this.p2pRoom.isPublic && this.p2pRoom.phase === 'lobby') {
          this.p2pSyncListing();
        }
        // If returning to tab during active match and timer passed, check deadline immediately
        if (this.p2pRoom && this.p2pRoom.phase === 'drafting' && Date.now() >= this.p2pRoom.deadlineAt) {
          this.p2pForceAutoPick();
        }
      }
    };
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', this.visibilityBound);
    }
  }

  handleBroadcastMsg(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'query' && this.p2pRoom && this.p2pRoom.isPublic && this.p2pRoom.phase === 'lobby') {
      const card = this.buildP2PRoomCard(this.p2pRoom);
      if (!card.full) {
        try { this.bc?.postMessage({ type: 'card', card }); } catch {}
      }
    }
  }

  buildP2PRoomCard(room) {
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
      animeCount: room.selectedAnimeIds?.length || this.animeList.length,
      createdAt: room.createdAt || Date.now()
    };
  }

  saveKickCooldown(code, retryAfterSec = 30) {
    try {
      const exp = Date.now() + Math.max(1, retryAfterSec) * 1000;
      sessionStorage.setItem(`ab_kick_${String(code || '').toUpperCase()}`, String(exp));
    } catch {}
  }

  getLocalKickCooldownSec(code) {
    try {
      const raw = Number(sessionStorage.getItem(`ab_kick_${String(code || '').toUpperCase()}`) || 0);
      if (!raw) return 0;
      const rem = Math.ceil((raw - Date.now()) / 1000);
      if (rem <= 0) {
        sessionStorage.removeItem(`ab_kick_${String(code || '').toUpperCase()}`);
        return 0;
      }
      return rem;
    } catch {
      return 0;
    }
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

  clearSession(code = this.roomCode) {
    if (code) sessionStorage.removeItem(`ab_session_${String(code).toUpperCase()}`);
  }

  loadSession(code) {
    return sessionStorage.getItem(`ab_session_${String(code || '').toUpperCase()}`);
  }

  // ==================== SERVER (SSE + POST) ====================
  async post(url, body, opts = {}) {
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      ...opts
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  }

  async createRoom(name, roundSeconds, selectedAnimeIds, roomMode = '1v1', botDifficulty = 'tactic', opts = {}) {
    const mode = normalizeMode(roomMode);
    const title = String(opts?.title ?? '').trim();
    const isPublic = typeof opts?.isPublic === 'boolean' ? opts.isPublic : true;
    const avatar = sanitizeAvatar(opts?.avatar);
    if (this.mode === 'p2p') {
      return this.p2pCreateRoom(name, roundSeconds, selectedAnimeIds, mode, botDifficulty, { title, isPublic, avatar });
    }
    const data = await this.post('./api/rooms', {
      name,
      title,
      isPublic,
      avatar,
      roundSeconds,
      selectedAnimeIds,
      mode,
      botDifficulty,
      clientId: this.clientId
    });
    this.roomCode = data.code;
    this.playerId = data.playerId;
    this.seat = data.seat;
    this.saveSession();
    this.connectStream();
    return data;
  }

  async listPublicRooms({ mode = 'all', onRoom = null, onProgress = null } = {}) {
    if (this.mode === 'server') {
      const resp = await fetch(`./api/rooms?mode=${encodeURIComponent(mode)}`, { cache: 'no-store' });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || 'Не удалось загрузить список комнат');
      const list = Array.isArray(data.rooms) ? data.rooms : [];
      if (onRoom) list.forEach((c) => onRoom(c));
      if (onProgress) onProgress(list.length, list.length);
      return list;
    }
    return this.p2pScanPublicRooms({ mode, onRoom, onProgress });
  }

  cancelRoomScan() {
    this.scanToken += 1;
    if (this.scanPeer) {
      try { this.scanPeer.destroy(); } catch {}
      this.scanPeer = null;
    }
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

  async joinRoom(code, name, avatar = '') {
    const upper = String(code || '').trim().toUpperCase();
    const safeAv = sanitizeAvatar(avatar);
    const localCd = this.getLocalKickCooldownSec(upper);
    if (localCd > 0) {
      throw new Error(`Вы были исключены из лобби. Повторный вход через ${localCd} сек.`);
    }
    if (this.mode === 'p2p') {
      return this.p2pJoinRoom(upper, name, safeAv);
    }
    const existingId = this.loadSession(upper);
    const data = await this.post(`./api/rooms/${encodeURIComponent(upper)}/join`, {
      name,
      avatar: safeAv,
      playerId: existingId || undefined,
      clientId: this.clientId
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
        const st = JSON.parse(ev.data);
        const my = st?.players?.find((p) => p?.isYou);
        if (my?.seat) this.seat = my.seat;
        this.onState?.(st);
      } catch {}
    });
    es.addEventListener('emoji', (ev) => {
      try {
        this.onEmoji?.(JSON.parse(ev.data));
      } catch {}
    });
    es.addEventListener('kicked', (ev) => {
      let info = { reason: 'Хост исключил вас из лобби', retryAfterSec: 30 };
      try { info = { ...info, ...JSON.parse(ev.data) }; } catch {}
      const kickedCode = this.roomCode;
      this.clearSession(kickedCode);
      this.saveKickCooldown(kickedCode, info.retryAfterSec || 30);
      this.disconnect();
      this.onKicked?.(info);
    });
    es.onerror = () => {
      if (this.roomCode) this.onError?.('Переподключение к комнате...');
    };
    this.source = es;
  }

  closeStream() {
    if (this.source) {
      this.source.close();
      this.source = null;
    }
  }

  clearDisconnectTimers() {
    for (const t of this.disconnectTimers.values()) clearTimeout(t);
    this.disconnectTimers.clear();
  }

  p2pStopListing() {
    this.listingClaiming = false;
    this.listingSlot = null;
    this.listingFailCount = 0;
    if (this.listingRetryTimer) {
      clearTimeout(this.listingRetryTimer);
      this.listingRetryTimer = null;
    }
    if (this.listingKeepaliveTimer) {
      clearInterval(this.listingKeepaliveTimer);
      this.listingKeepaliveTimer = null;
    }
    if (this.listingPeer) {
      try { this.listingPeer.destroy(); } catch {}
      this.listingPeer = null;
    }
  }

  p2pEnsureListingKeepalive() {
    if (this.listingKeepaliveTimer) return;
    this.listingKeepaliveTimer = setInterval(() => {
      const room = this.p2pRoom;
      if (!room || !room.isPublic || room.phase !== 'lobby') {
        this.p2pStopListing();
        return;
      }
      this.p2pBroadcastDirUpdate('update');
      if (!this.listingPeer || this.listingPeer.destroyed) {
        if (!this.listingClaiming) this.p2pClaimListingSlot(0);
      } else if (this.listingPeer.disconnected) {
        try { this.listingPeer.reconnect(); } catch {}
      }
    }, 18000);
  }

  p2pScheduleListingRetry(delayMs = 1800) {
    if (this.listingRetryTimer) return;
    this.listingRetryTimer = setTimeout(() => {
      this.listingRetryTimer = null;
      const room = this.p2pRoom;
      if (room && room.isPublic && room.phase === 'lobby' && !this.listingPeer && !this.listingClaiming) {
        this.p2pClaimListingSlot(0);
      }
    }, delayMs);
  }

  p2pBroadcastDirUpdate(action) {
    if (!this.bc || !this.p2pRoom) return;
    try {
      if (action === 'remove') {
        this.bc.postMessage({ type: 'remove', code: this.p2pRoom.code });
      } else {
        const card = this.buildP2PRoomCard(this.p2pRoom);
        if (card.isPublic && card.phase === 'lobby' && !card.full) {
          this.bc.postMessage({ type: 'card', card });
        } else {
          this.bc.postMessage({ type: 'remove', code: card.code });
        }
      }
    } catch {}
  }

  p2pSyncListing() {
    const room = this.p2pRoom;
    if (!room || !room.isPublic || room.phase !== 'lobby') {
      this.p2pBroadcastDirUpdate('remove');
      this.p2pStopListing();
      return;
    }
    this.p2pBroadcastDirUpdate('update');
    this.p2pEnsureListingKeepalive();
    if (this.listingPeer && !this.listingPeer.destroyed) {
      if (this.listingPeer.disconnected) {
        try { this.listingPeer.reconnect(); } catch {}
      }
      return;
    }
    if (this.listingClaiming) return;
    this.p2pClaimListingSlot(0);
  }

  p2pClaimListingSlot(slotIdx) {
    const room = this.p2pRoom;
    if (!room || !room.isPublic || room.phase !== 'lobby') {
      this.listingClaiming = false;
      return;
    }
    if (slotIdx >= PUB_DIR_SLOTS) {
      this.listingClaiming = false;
      this.listingFailCount = Math.min(6, (this.listingFailCount || 0) + 1);
      this.p2pScheduleListingRetry(Math.min(10000, 2200 * this.listingFailCount));
      return;
    }
    this.listingClaiming = true;
    const Peer = typeof window !== 'undefined' ? window.Peer : null;
    if (!Peer) {
      this.listingClaiming = false;
      return;
    }
    const id = `${PUB_DIR_PREFIX}${slotIdx}`;
    const lp = new Peer(id, { config: { iceServers: ICE_SERVERS, iceCandidatePoolSize: 2 } });
    this.listingPeer = lp;
    let opened = false;
    let openTimer = setTimeout(() => {
      if (opened || this.listingPeer !== lp) return;
      try { lp.destroy(); } catch {}
      this.listingPeer = null;
      this.listingClaiming = false;
      this.listingFailCount = Math.min(6, (this.listingFailCount || 0) + 1);
      this.p2pScheduleListingRetry(Math.min(8000, 1500 * this.listingFailCount));
    }, 9000);

    const clearOpenTimer = () => {
      if (openTimer) {
        clearTimeout(openTimer);
        openTimer = null;
      }
    };

    lp.on('open', () => {
      clearOpenTimer();
      if (this.listingPeer !== lp || !this.p2pRoom || !this.p2pRoom.isPublic || this.p2pRoom.phase !== 'lobby') {
        try { lp.destroy(); } catch {}
        if (this.listingPeer === lp) this.listingPeer = null;
        this.listingClaiming = false;
        return;
      }
      opened = true;
      this.listingSlot = slotIdx;
      this.listingClaiming = false;
      this.listingFailCount = 0;
    });

    lp.on('disconnected', () => {
      if (this.listingPeer !== lp || lp.destroyed) return;
      if (this.p2pRoom && this.p2pRoom.isPublic && this.p2pRoom.phase === 'lobby') {
        setTimeout(() => {
          if (this.listingPeer === lp && !lp.destroyed && lp.disconnected) {
            try { lp.reconnect(); } catch {}
          }
        }, 800);
      }
    });

    lp.on('close', () => {
      clearOpenTimer();
      if (this.listingPeer !== lp) return;
      this.listingPeer = null;
      this.listingSlot = null;
      this.listingClaiming = false;
      if (this.p2pRoom && this.p2pRoom.isPublic && this.p2pRoom.phase === 'lobby') {
        this.p2pScheduleListingRetry(1800);
      }
    });

    lp.on('connection', (conn) => {
      let sentCloseTimer = null;
      const clearCloseTimer = () => {
        if (sentCloseTimer) { clearTimeout(sentCloseTimer); sentCloseTimer = null; }
      };
      const sendCard = () => {
        const live = this.p2pRoom;
        let card = null;
        if (live && live.isPublic && live.phase === 'lobby') {
          const built = this.buildP2PRoomCard(live);
          if (!built.full) card = built;
        }
        try { conn.send({ type: 'room_card', card }); } catch {}
        if (!sentCloseTimer) {
          sentCloseTimer = setTimeout(() => { try { conn.close(); } catch {} }, 4000);
        }
      };
      conn.on('open', sendCard);
      conn.on('data', (msg) => {
        if (msg?.type === 'get_card') sendCard();
        else if (msg?.type === 'ack') {
          clearCloseTimer();
          try { conn.close(); } catch {}
        }
      });
      conn.on('close', clearCloseTimer);
      conn.on('error', clearCloseTimer);
    });

    lp.on('error', (err) => {
      if (this.listingPeer !== lp) return;
      clearOpenTimer();
      if (!opened && err?.type === 'unavailable-id') {
        try { lp.destroy(); } catch {}
        this.listingPeer = null;
        this.p2pClaimListingSlot(slotIdx + 1);
      } else if (!opened) {
        try { lp.destroy(); } catch {}
        this.listingPeer = null;
        this.listingClaiming = false;
        this.listingFailCount = Math.min(6, (this.listingFailCount || 0) + 1);
        this.p2pScheduleListingRetry(Math.min(9000, 1600 * this.listingFailCount));
      } else if (err?.type === 'network' || err?.type === 'socket-error' || err?.type === 'socket-closed' || err?.type === 'server-error') {
        try { lp.destroy(); } catch {}
        this.listingPeer = null;
        this.listingSlot = null;
        this.listingClaiming = false;
        this.p2pScheduleListingRetry(1600);
      }
    });
  }

  p2pScanPublicRooms({ mode = 'all', onRoom = null, onProgress = null } = {}) {
    this.cancelRoomScan();
    const token = this.scanToken;
    const found = new Map();

    const acceptCard = (card) => {
      if (token !== this.scanToken || !card || !card.code || card.full || !card.isPublic || card.phase !== 'lobby') return;
      if (mode !== 'all' && card.mode !== mode) return;
      const isNew = !found.has(card.code);
      found.set(card.code, card);
      if (isNew && onRoom) onRoom(card);
    };

    // Instant same-browser discovery via BroadcastChannel
    let tempBc = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        tempBc = new BroadcastChannel(BC_CHANNEL_NAME);
        tempBc.onmessage = (ev) => {
          if (ev?.data?.type === 'card') acceptCard(ev.data.card);
        };
        tempBc.postMessage({ type: 'query' });
      }
    } catch {}

    // If current tab itself hosts a matching room, include it right away
    if (this.p2pRoom && this.p2pRoom.isPublic && this.p2pRoom.phase === 'lobby') {
      acceptCard(this.buildP2PRoomCard(this.p2pRoom));
    }

    const cleanup = () => {
      try { tempBc?.close(); } catch {}
      if (this.scanPeer) {
        try { this.scanPeer.destroy(); } catch {}
        this.scanPeer = null;
      }
    };

    let Peer = null;
    try { Peer = this.ensurePeerJs(); } catch {
      cleanup();
      const list = [...found.values()].sort((a, b) => b.createdAt - a.createdAt);
      if (onProgress) onProgress(PUB_DIR_SLOTS, PUB_DIR_SLOTS);
      return Promise.resolve(list);
    }

    return new Promise((resolve) => {
      const peer = new Peer({ config: { iceServers: ICE_SERVERS, iceCandidatePoolSize: 2 } });
      this.scanPeer = peer;
      const pending = new Map(); // slotPeerId -> doneFn
      let doneCount = 0;
      let finished = false;
      let openTimer = null;

      const finishAll = () => {
        if (finished) return;
        finished = true;
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        clearTimeout(overallTimer);
        for (const fn of [...pending.values()]) fn();
        pending.clear();
        cleanup();
        const list = [...found.values()].sort((a, b) => b.createdAt - a.createdAt);
        resolve(list);
      };

      const overallTimer = setTimeout(finishAll, 21000);
      openTimer = setTimeout(finishAll, 7000);

      peer.on('error', (err) => {
        if (token !== this.scanToken) return;
        if (err?.type === 'peer-unavailable') {
          const msg = String(err?.message || '');
          const match = msg.match(/animebattle-v1-pub-\d+/);
          if (match && pending.has(match[0])) {
            pending.get(match[0])();
            return;
          }
          for (const [id, fn] of pending.entries()) {
            if (msg.includes(id)) {
              fn();
              return;
            }
          }
        }
        if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err?.type)) {
          finishAll();
        }
      });

      const probeSlot = (slotIdx) => new Promise((resSlot) => {
        if (token !== this.scanToken || finished) return resSlot();
        const targetId = `${PUB_DIR_PREFIX}${slotIdx}`;
        let settled = false;
        let conn = null;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(t);
          pending.delete(targetId);
          try { conn?.close(); } catch {}
          doneCount += 1;
          if (token === this.scanToken && onProgress) onProgress(doneCount, PUB_DIR_SLOTS);
          resSlot();
        };
        pending.set(targetId, done);
        const t = setTimeout(done, 2800);
        try {
          conn = peer.connect(targetId, { reliable: true, serialization: 'json' });
          conn.on('open', () => {
            try { conn.send({ type: 'get_card' }); } catch {}
          });
          conn.on('data', (msg) => {
            if (msg?.type === 'room_card') {
              if (msg.card) acceptCard(msg.card);
              try { conn.send({ type: 'ack' }); } catch {}
              setTimeout(done, 40);
            }
          });
          conn.on('close', done);
          conn.on('error', done);
        } catch {
          done();
        }
      });

      peer.on('open', async () => {
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        if (token !== this.scanToken || finished) return;
        const isMobile = typeof window !== 'undefined' && window.innerWidth < 720;
        const batchSize = isMobile ? 4 : 5;
        for (let i = 0; i < PUB_DIR_SLOTS; i += batchSize) {
          if (token !== this.scanToken || finished) break;
          const batch = [];
          for (let j = i; j < Math.min(PUB_DIR_SLOTS, i + batchSize); j++) {
            batch.push(probeSlot(j));
          }
          await Promise.all(batch);
        }
        finishAll();
      });
    });
  }

  destroyPeer() {
    this.clearDisconnectTimers();
    this.p2pBroadcastDirUpdate('remove');
    this.p2pStopListing();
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

  leaveRoom() {
    const code = this.roomCode;
    const pid = this.playerId;
    if (code && pid) {
      this.clearSession(code);
      if (this.mode === 'p2p') {
        if (this.p2pRoom && pid === this.p2pRoom.hostId) {
          for (const conn of this.hostGuestConns.values()) {
            if (conn?.open) {
              try { conn.send({ type: 'host_left', error: 'Хост вышел из комнаты' }); } catch {}
            }
          }
        } else {
          this.guestSend({ type: 'leave', playerId: pid });
        }
      } else {
        this.post(`./api/rooms/${encodeURIComponent(code)}/leave`, { playerId: pid }, { keepalive: true }).catch(() => {});
      }
    }
    this.disconnect();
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

  async kickPlayer(targetSeat) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') return this.p2pHostKick(targetSeat);
    return this.post(`./api/rooms/${this.roomCode}/kick`, { playerId: this.playerId, targetSeat });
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

  async suggestCategory(category) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      if (this.playerId === this.p2pRoom?.hostId) {
        const idx = this.p2pRoom.players.findIndex((p) => p && p.id === this.playerId);
        return this.p2pHostSuggest(idx, category);
      }
      this.guestSend({ type: 'suggest', playerId: this.playerId, category });
      return { ok: true };
    }
    return this.post(`./api/rooms/${this.roomCode}/suggest`, { playerId: this.playerId, category });
  }

  async startMatch() {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') return this.p2pHostStartMatch();
    return this.post(`./api/rooms/${this.roomCode}/start`, { playerId: this.playerId });
  }

  async sendSiegeAction(action, payload = {}) {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      if (this.playerId === this.p2pRoom?.hostId) {
        const idx = this.p2pRoom.players.findIndex((p) => p && p.id === this.playerId);
        return this.p2pHostSiegeAction(idx, action, payload);
      }
      this.guestSend({ type: 'siege', playerId: this.playerId, action, payload });
      return { ok: true };
    }
    return this.post(`./api/rooms/${this.roomCode}/siege`, { playerId: this.playerId, action, payload });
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

  checkDeadline() {
    if (!this.roomCode) return;
    if (this.mode === 'p2p') {
      if (this.p2pRoom && this.playerId === this.p2pRoom.hostId) {
        if (this.p2pRoom.phase === 'drafting' && Date.now() >= this.p2pRoom.deadlineAt) {
          this.p2pForceAutoPick();
        }
      } else {
        this.guestSend({ type: 'check_deadline', playerId: this.playerId });
      }
    }
  }

  p2pScheduleBotPickForSeat(room, sIdx, customDelayMs = null) {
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
      if (!this.p2pRoom || this.p2pRoom !== room || room.phase !== 'drafting') return;
      const live = room.players[sIdx];
      if (!live || !live.isBot || live.pickedCurrent) return;
      const board = isSum ? live.slots : room.teams[tIdx].slots;
      const open = CATEGORIES.map((c) => c.key).filter((k) => !board[k]);
      const pick = pickBotSlot(live.currentChar, open, room.botDifficulty, board, this.p2pGetPool(room.selectedAnimeIds));
      this.p2pHostPick(sIdx, pick, false);
    }, delay);
    if (!room.botTimers) room.botTimers = [];
    room.botTimers.push(bt);
  }

  p2pConvertPlayerToBot(room, idx) {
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
    if (room.phase === 'drafting' && !room.players[idx].pickedCurrent) {
      const waitSpin = Math.max(0, (room.spinEndsAt || 0) - Date.now());
      this.p2pScheduleBotPickForSeat(room, idx, waitSpin + 500 + Math.floor(Math.random() * 500));
    }
    if (room.phase === 'battle') {
      const humans = room.players.map((p, i) => (p && !p.isBot ? i : -1)).filter((i) => i >= 0);
      if (humans.length > 0 && humans.every((i) => room.rematchVotes[i])) {
        this.p2pClearTimers();
        room.round = 0;
        room.battle = null;
        room.roundHistory = [];
        room.usedCharIds.clear();
        room.rematchVotes = new Array(room.players.length).fill(false);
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
        this.p2pStartNextRound();
        return true;
      }
    }
    return true;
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

  // ==================== PEERJS WEBRTC P2P (1v1, 2v2, 2v2_sum) ====================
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

  p2pRollN(room, count) {
    const pool = this.p2pGetPool(room.selectedAnimeIds);
    const picked = [];
    for (let i = 0; i < count; i++) {
      let avail = pool.filter((c) => !room.usedCharIds.has(c.id));
      if (!avail.length) {
        room.usedCharIds.clear();
        avail = [...pool];
      }
      const idx = Math.floor(Math.random() * avail.length);
      const ch = avail[idx];
      room.usedCharIds.add(ch.id);
      picked.push(ch);
    }
    return picked;
  }

  p2pBuildPublicState(room, viewerPlayerId) {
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
      serverNow: Date.now(),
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
    this.p2pSyncListing();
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
    const active = activeSeatsForRound(room.mode, room.round);
    const isSum = room.mode === '2v2_sum';
    const rolled = this.p2pRollN(room, active.length);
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

    this.p2pBroadcastState();

    active.forEach((sIdx) => {
      const pl = room.players[sIdx];
      if (pl?.isBot) {
        this.p2pScheduleBotPickForSeat(room, sIdx);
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
    const isSum = room.mode === '2v2_sum';
    if (!p || p.pickedCurrent) return false;
    if (!CATEGORIES.some((c) => c.key === category)) return false;

    const targetSlots = isSum ? p.slots : team.slots;
    const targetRounds = isSum ? p.slotRounds : team.slotRounds;
    if (!targetSlots || targetSlots[category]) return false;

    targetSlots[category] = p.currentChar;
    targetRounds[category] = room.round;
    p.pickedCurrent = true;
    p.pickedCategory = category;
    p.autoPicked = isAuto;
    if (!isSum) team.suggestion = null;
    return true;
  }

  p2pHostSuggest(seatIdx, category) {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'drafting' || room.mode !== '2v2') return;
    const active = activeSeatsForRound(room.mode, room.round);
    if (seatIdx < 0 || active.includes(seatIdx)) return;
    const p = room.players[seatIdx];
    const tIdx = teamOfSeat(room.mode, seatIdx);
    const team = room.teams[tIdx];
    if (!p || !CATEGORIES.some((c) => c.key === category) || team.slots[category]) return;
    if (team.suggestion?.category === category && team.suggestion?.fromSeat === seatIdx + 1) {
      team.suggestion = null;
    } else {
      team.suggestion = { category, fromName: p.name, fromSeat: seatIdx + 1, ts: Date.now() };
    }
    this.p2pBroadcastState();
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
    const isSum = room.mode === '2v2_sum';
    for (const sIdx of active) {
      const p = room.players[sIdx];
      const tIdx = teamOfSeat(room.mode, sIdx);
      if (p && !p.pickedCurrent) {
        const board = isSum ? p.slots : room.teams[tIdx].slots;
        const open = CATEGORIES.map((c) => c.key).filter((k) => !board[k]);
        const chosen = p.isBot
          ? pickBotSlot(p.currentChar, open, room.botDifficulty, board, this.p2pGetPool(room.selectedAnimeIds))
          : open[0];
        this.p2pCommitPick(sIdx, chosen, !p.isBot);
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
    const wait = isFinal ? PRE_BATTLE_PAUSE_MS : INTER_ROUND_PAUSE_MS;
    room.revealEndsAt = Date.now() + wait;
    this.p2pBroadcastState();

    room.timer = setTimeout(() => {
      if (!this.p2pRoom || this.p2pRoom !== room) return;
      if (isFinal) {
        const seed = Math.floor(Math.random() * 2147483640) + 1;
        if (room.mode === '2v2_sum') {
          room.battle = simulateBattle(
            {
              name: this.p2pTeamDisplayName(room, 0),
              slots: room.players[0].slots,
              partnerSlots: room.players[1].slots,
              memberNames: [room.players[0].name, room.players[1].name],
              damageMult: teamOtakuDamageMult(room, [0, 1])
            },
            {
              name: this.p2pTeamDisplayName(room, 1),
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
              name: this.p2pTeamDisplayName(room, 0),
              slots: room.teams[0].slots,
              damageMult: room.mode === '2v2' ? teamOtakuDamageMult(room, [0, 1]) : teamOtakuDamageMult(room, [0])
            },
            {
              name: this.p2pTeamDisplayName(room, 1),
              slots: room.teams[1].slots,
              damageMult: room.mode === '2v2' ? teamOtakuDamageMult(room, [2, 3]) : teamOtakuDamageMult(room, [1])
            },
            { seed }
          );
        }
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

  p2pRemoveGuestInLobby(playerId) {
    const room = this.p2pRoom;
    if (!room) return;
    const t = this.disconnectTimers.get(playerId);
    if (t) { clearTimeout(t); this.disconnectTimers.delete(playerId); }
    this.hostGuestConns.delete(playerId);
    const idx = room.players.findIndex((p) => p && !p.isBot && p.id === playerId);
    if (idx === -1) return;
    if (room.phase === 'lobby') {
      room.players[idx] = null;
      if (idx < room.rematchVotes.length) room.rematchVotes[idx] = false;
    } else {
      this.p2pConvertPlayerToBot(room, idx);
    }
    this.p2pBroadcastState();
  }

  p2pHostKick(targetSeat) {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'lobby') return;
    if (this.playerId !== room.hostId) throw new Error('Исключать игроков может только хост');
    const idx = Number(targetSeat);
    if (!Number.isInteger(idx) || idx < 0 || idx >= room.players.length) return;
    const target = room.players[idx];
    if (!target || target.isBot || target.id === room.hostId) return;

    const now = Date.now();
    if (target.id) room.kickedBans.set(target.id, now + KICK_BAN_MS);
    if (target.clientId) room.kickedBans.set(target.clientId, now + KICK_BAN_MS);

    const oldT = this.disconnectTimers.get(target.id);
    if (oldT) { clearTimeout(oldT); this.disconnectTimers.delete(target.id); }
    const conn = this.hostGuestConns.get(target.id);
    if (conn) {
      this.hostGuestConns.delete(target.id);
      if (conn.open) {
        try { conn.send({ type: 'kicked', reason: 'Хост исключил вас из лобби', retryAfterSec: 30 }); } catch {}
      }
      setTimeout(() => { try { conn.close(); } catch {} }, 150);
    }
    room.players[idx] = null;
    if (idx < room.rematchVotes.length) room.rematchVotes[idx] = false;
    this.p2pBroadcastState();
  }

  p2pHostUpdateSettings(settings) {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'lobby') return;
    if (typeof settings.isPublic === 'boolean') {
      room.isPublic = settings.isPublic;
    }
    if (typeof settings.title === 'string') {
      const host = room.players.find((p) => p && p.id === room.hostId);
      room.title = sanitizeTitle(settings.title, host?.name || 'Игрок 1');
    }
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

  p2pInitSiege(room, matchSeq = 1) {
    const pool = this.p2pGetPool(room.selectedAnimeIds);
    const usedSet = new Set();
    const triple = rollSiegeTriple(pool, usedSet);
    triple.forEach((c) => usedSet.add(c.id));
    room.siege = {
      matchSeq,
      phase: 'draft',
      round: 1,
      spinEndsAt: Date.now() + 4800,
      usedIds: [...usedSet],
      triple,
      defenders: [],
      attackers: [],
      activeAttackerId: null,
      activeDefenderId: null,
      recallUsed: false,
      bout: null,
      resolvedSeeds: [],
      winner: null
    };
  }

  p2pHostSiegeAction(seatIdx, action, payload = {}) {
    const room = this.p2pRoom;
    if (!room || room.mode !== 'siege') return;
    if (action === 'rematch') {
      return this.p2pHostRematch(seatIdx);
    }
    const sg = room.siege;
    if (!sg) return;
    const isDefender = seatIdx === 0;
    const isAttacker = seatIdx === 1;
    if (action === 'draft_pick') {
      if (sg.phase !== 'draft' || !isDefender) return;
      const idx = Math.max(0, Math.min(sg.triple.length - 1, Number(payload.index) || 0));
      sg.triple.forEach((ch, i) => {
        if (i === idx) sg.defenders.push(makeSiegeUnit(ch, 'defender'));
        else sg.attackers.push(makeSiegeUnit(ch, 'attacker'));
      });
      if (sg.round >= SIEGE_ROUNDS) {
        sg.phase = 'select';
        sg.triple = [];
      } else {
        sg.round += 1;
        const usedSet = new Set(sg.usedIds);
        const next = rollSiegeTriple(this.p2pGetPool(room.selectedAnimeIds), usedSet);
        next.forEach((c) => usedSet.add(c.id));
        sg.usedIds = [...usedSet];
        sg.triple = next;
        sg.spinEndsAt = Date.now() + 4800;
      }
      this.p2pBroadcastState();
      return;
    }
    if (action === 'select_unit') {
      if (sg.phase !== 'select') return;
      const unitId = String(payload.unitId || '');
      if (!sg.activeAttackerId && isAttacker) {
        const u = sg.attackers.find((x) => x.id === unitId && x.alive && x.hp > 0);
        if (!u) return;
        sg.activeAttackerId = u.id;
        this.p2pBroadcastState();
      } else if (sg.activeAttackerId && !sg.activeDefenderId && isDefender) {
        const u = sg.defenders.find((x) => x.id === unitId && x.alive && x.hp > 0);
        if (!u) return;
        sg.activeDefenderId = u.id;
        const atkU = sg.attackers.find((x) => x.id === sg.activeAttackerId);
        sg.bout = simulateSiegeBout(atkU, u, { seed: Math.floor(Math.random() * 2147483640) + 1 });
        sg.phase = 'bout';
        this.p2pBroadcastState();
      }
      return;
    }
    if (action === 'recall') {
      if (sg.phase !== 'bout' || !isAttacker || sg.recallUsed || !sg.bout) return;
      const atkU = sg.attackers.find((x) => x.id === sg.activeAttackerId);
      const defU = sg.defenders.find((x) => x.id === sg.activeDefenderId);
      if (atkU) atkU.hp = Math.max(1, Math.min(atkU.maxHp, Math.round(Number(payload.atkHp) || atkU.hp)));
      if (defU) defU.hp = Math.max(1, Math.min(defU.maxHp, Math.round(Number(payload.defHp) || defU.hp)));
      sg.recallUsed = true;
      sg.bout = null;
      sg.activeAttackerId = null;
      sg.activeDefenderId = null;
      sg.phase = 'select';
      this.p2pBroadcastState();
      return;
    }
    if (action === 'bout_done') {
      if (sg.phase !== 'bout' || !sg.bout) return;
      const seed = Number(payload.seed);
      if (seed && seed !== sg.bout.seed) return;
      if (sg.resolvedSeeds.includes(sg.bout.seed)) return;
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
      sg.bout = null;
      const defAlive = sg.defenders.some((u) => u.alive);
      const atkAlive = sg.attackers.some((u) => u.alive);
      if (!defAlive || !atkAlive) {
        sg.winner = defAlive ? 'defender' : 'attacker';
        sg.phase = 'finished';
        room.phase = 'finished';
      } else {
        sg.phase = 'select';
      }
      this.p2pBroadcastState();
    }
  }

  p2pHostStartMatch() {
    const room = this.p2pRoom;
    if (!room || room.phase !== 'lobby') return;
    if (room.mode === '1v1' || room.mode === 'siege') {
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
            autoPicked: false,
            slots: createEmptySlots(),
            slotRounds: {}
          };
        }
      }
    }
    room.teams[0].name = this.p2pTeamDisplayName(room, 0);
    room.teams[1].name = this.p2pTeamDisplayName(room, 1);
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
      this.p2pInitSiege(room, 1);
      room.phase = 'siege';
      this.p2pBroadcastState();
      return;
    }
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
      if (room.mode === 'siege') {
        this.p2pInitSiege(room, (room.siege?.matchSeq || 1) + 1);
        room.phase = 'siege';
        this.p2pBroadcastState();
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
        const clientId = sanitizeClientId(msg.clientId);
        const banRem = getKickBanRemainingSec(room, [clientId, msg.playerId]);
        if (banRem > 0) {
          conn.send({
            type: 'error',
            code: 'kicked',
            retryAfterSec: banRem,
            error: `Вы были исключены из лобби. Повторный вход через ${banRem} сек.`
          });
          setTimeout(() => { try { conn.close(); } catch {} }, 200);
          return;
        }
        if (msg.playerId) {
          const exIdx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId);
          if (exIdx !== -1) {
            const oldT = this.disconnectTimers.get(msg.playerId);
            if (oldT) { clearTimeout(oldT); this.disconnectTimers.delete(msg.playerId); }
            boundPlayerId = msg.playerId;
            if (clientId && !room.players[exIdx].clientId) room.players[exIdx].clientId = clientId;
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
        if (room.phase !== 'lobby') {
          conn.send({ type: 'error', error: 'Матч в этой комнате уже начался' });
          setTimeout(() => { try { conn.close(); } catch {} }, 200);
          return;
        }
        const emptyIdx = room.players.findIndex((p) => !p);
        if (emptyIdx === -1) {
          conn.send({ type: 'error', error: 'Комната уже заполнена' });
          setTimeout(() => { try { conn.close(); } catch {} }, 200);
          return;
        }
        const pid = makeToken();
        boundPlayerId = pid;
        this.hostGuestConns.set(pid, conn);
        room.players[emptyIdx] = {
          id: pid,
          clientId,
          name: sanitizeName(msg.name, `Игрок ${emptyIdx + 1}`),
          avatar: sanitizeAvatar(msg.avatar),
          isBot: false,
          connected: true,
          ready: true,
          currentChar: null,
          pickedCurrent: false,
          pickedCategory: null,
          autoPicked: false,
          slots: createEmptySlots(),
          slotRounds: {}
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

      if (msg.type === 'leave' && msg.playerId) {
        this.p2pRemoveGuestInLobby(msg.playerId);
        try { conn.close(); } catch {}
        return;
      }

      const idx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId);
      if (idx === -1) return;

      if (msg.type === 'team') this.p2pSwitchSeat(msg.playerId, msg.targetSeat);
      else if (msg.type === 'suggest') this.p2pHostSuggest(idx, msg.category);
      else if (msg.type === 'pick') this.p2pHostPick(idx, msg.category, false);
      else if (msg.type === 'siege') this.p2pHostSiegeAction(idx, msg.action, msg.payload || {});
      else if (msg.type === 'emoji') this.p2pBroadcastEmoji(idx, ALLOWED_EMOJIS.includes(msg.emoji) ? msg.emoji : 'fire');
      else if (msg.type === 'rematch') this.p2pHostRematch(idx);
      else if (msg.type === 'check_deadline') {
        if (room.phase === 'drafting' && Date.now() >= room.deadlineAt) this.p2pForceAutoPick();
      }
    });

    conn.on('close', () => {
      if (!boundPlayerId) return;
      this.hostGuestConns.delete(boundPlayerId);
      const room = this.p2pRoom;
      const idx = room?.players.findIndex((p) => p && !p.isBot && p.id === boundPlayerId);
      if (room && idx >= 0) {
        room.players[idx].connected = false;
        this.p2pBroadcastState();
        const oldT = this.disconnectTimers.get(boundPlayerId);
        if (oldT) clearTimeout(oldT);
        const pid = boundPlayerId;
        const graceMs = room.phase === 'lobby' ? 5000 : 4000;
        const t = setTimeout(() => {
          if (this.p2pRoom === room && !this.hostGuestConns.has(pid)) {
            this.p2pRemoveGuestInLobby(pid);
          }
        }, graceMs);
        this.disconnectTimers.set(pid, t);
      }
    });
  }

  p2pCreateRoom(name, roundSeconds, selectedAnimeIds, roomMode = '1v1', botDifficulty = 'tactic', opts = {}, attempt = 0) {
    this.destroyPeer();
    const Peer = this.ensurePeerJs();
    const code = makeRoomCode();
    const playerId = makeToken();
    const hostName = sanitizeName(name, 'Игрок 1');
    const title = sanitizeTitle(opts?.title, hostName);
    const isPublic = typeof opts?.isPublic === 'boolean' ? opts.isPublic : true;
    const validRound = [15, 20, 30].includes(Number(roundSeconds)) ? Number(roundSeconds) : 20;
    const mode = normalizeMode(roomMode);
    const validAnimeSet = new Set(this.animeList.map((a) => a.id));
    const filteredIds = Array.isArray(selectedAnimeIds) ? selectedAnimeIds.filter((id) => validAnimeSet.has(id)) : [];
    const seatCount = isTeamMode(mode) ? 4 : 2;
    const players = new Array(seatCount).fill(null);
    players[0] = {
      id: playerId,
      clientId: this.clientId,
      name: hostName,
      avatar: sanitizeAvatar(opts?.avatar),
      isBot: false,
      connected: true,
      ready: true,
      currentChar: null,
      pickedCurrent: false,
      pickedCategory: null,
      autoPicked: false,
      slots: createEmptySlots(),
      slotRounds: {}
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
          title,
          isPublic,
          createdAt: Date.now(),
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
            { name: 'Команда 1', slots: createEmptySlots(), slotRounds: {}, suggestion: null },
            { name: 'Команда 2', slots: createEmptySlots(), slotRounds: {}, suggestion: null }
          ],
          usedCharIds: new Set(),
          roundHistory: [],
          battle: null,
          lastEmoji: null,
          rematchVotes: new Array(seatCount).fill(false),
          kickedBans: new Map(),
          timer: null,
          botTimers: []
        };

        this.p2pSyncListing();
        resolve({ code, playerId, seat: 1, state: this.p2pBuildPublicState(this.p2pRoom, playerId) });
      });

      peer.on('connection', (conn) => this.p2pHandleIncomingConn(conn));

      peer.on('disconnected', () => {
        if (this.peer === peer && !peer.destroyed) {
          setTimeout(() => {
            if (this.peer === peer && !peer.destroyed && peer.disconnected) {
              try { peer.reconnect(); } catch {}
            }
          }, 800);
        }
      });

      peer.on('error', (err) => {
        if (!settled) {
          clearTimeout(timer);
          if (err?.type === 'unavailable-id' && attempt < 4) {
            settled = true;
            this.p2pCreateRoom(name, roundSeconds, selectedAnimeIds, mode, botDifficulty, opts, attempt + 1).then(resolve, reject);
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

  p2pJoinRoom(code, name, avatar = '') {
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
          conn.send({
            type: 'join',
            name: sanitizeName(name, 'Игрок'),
            avatar: sanitizeAvatar(avatar),
            playerId: existingId || undefined,
            clientId: this.clientId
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
            const my = msg.state?.players?.find((p) => p?.isYou);
            if (my?.seat) this.seat = my.seat;
            this.onState?.(msg.state);
          } else if (msg.type === 'emoji') {
            this.onEmoji?.(msg.evt);
          } else if (msg.type === 'host_left') {
            const leftCode = this.roomCode || upper;
            this.clearSession(leftCode);
            this.disconnect();
            this.onHostLeft?.(msg.error || 'Хост вышел из комнаты');
          } else if (msg.type === 'kicked') {
            const kickedCode = this.roomCode || upper;
            this.clearSession(kickedCode);
            this.saveKickCooldown(kickedCode, msg.retryAfterSec || 30);
            this.disconnect();
            this.onKicked?.({
              reason: msg.reason || 'Хост исключил вас из лобби',
              retryAfterSec: msg.retryAfterSec || 30
            });
          } else if (msg.type === 'error') {
            if (msg.code === 'kicked') {
              this.saveKickCooldown(upper, msg.retryAfterSec || 30);
            }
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
          if (settled && this.roomCode) this.onError?.('Связь с хостом прервана');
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
