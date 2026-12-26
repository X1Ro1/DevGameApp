import { BOT_DIFFICULTY_LABELS, CATEGORIES, OTAKU_DAMAGE_MULT, pickBotSlot, simulateBattle } from '../shared/battleEngine.js';
import {
  SIEGE_MAX_DEF_SWAPS,
  SIEGE_MAX_RECALLS,
  SIEGE_PICK_SECONDS,
  SIEGE_ROUNDS,
  applySiegePostBoutFatigue,
  calcSiegeTeamBuffs,
  getSiegeRoundFirstPicker,
  makeSiegeUnit,
  pickSiegeBotAttackerTripleIndex,
  pickSiegeBotTripleIndex,
  pickSiegeBotUnitId,
  rollSiegeTriple,
  simulateSiegeBout
} from '../shared/siegeEngine.js?v=1.5.0.8';
import { ChunkReassembler, MQTT_TOPIC_PREFIX, MqttBrokerPool, makeChunkPackets } from './mqttRelay.js?v=1.5.0.5';

const AVATAR_DATA_RE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
function sanitizeAvatar(raw) {
  if (typeof raw !== 'string') return '';
  return raw.length <= 45000 && AVATAR_DATA_RE.test(raw) ? raw : '';
}

function avatarHash(raw) {
  if (!raw) return '';
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `av_${raw.length}_${(h >>> 0).toString(16)}`;
}

const PEER_PREFIX = 'animebattle-v1-';
const PUB_DIR_PREFIX = 'animebattle-v1-pub-';
const PUB_DIR_SLOTS = 8;
const BC_CHANNEL_NAME = 'ab_public_rooms_v1';
const KICK_BAN_MS = 30 * 1000;
const SPIN_DURATION_MS = 2700;
const ROUND_BUFFER_MS = 500;
const INTER_ROUND_PAUSE_MS = 1600;
const PRE_BATTLE_PAUSE_MS = 1500;
const ALLOWED_EMOJIS = ['fire', 'shock', 'skull', 'mind', 'crown', 'bolt', 'gg'];

const MQTT_LOBBY_QUERY_TOPIC = `${MQTT_TOPIC_PREFIX}/lobby/q`;
const mqttLobbyRespTopic = (scanId) => `${MQTT_TOPIC_PREFIX}/lobby/r/${scanId}`;
const mqttRoomInTopic = (code) => `${MQTT_TOPIC_PREFIX}/room/${code}/in`;
const mqttRoomInWildcard = (code) => `${MQTT_TOPIC_PREFIX}/room/${code}/in/+`;
const mqttRoomInSenderTopic = (code, routeId) => `${MQTT_TOPIC_PREFIX}/room/${code}/in/${routeId}`;
const mqttRoomOutTopic = (code, clientId) => `${MQTT_TOPIC_PREFIX}/room/${code}/out/${clientId}`;

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.stunprotocol.org:3478' },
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

    // Serverless WSS MQTT multi-broker relay fields (primary transport for static/GitHub Pages mode)
    this.mqtt = null; // MqttBrokerPool
    this.mqttUnsub = null;
    this.mqttLobbySubscribed = false;
    this.mqttHostGuests = new Map(); // playerId -> { clientId, broker, lastSeen }
    this.mqttActiveBroker = null;
    this.hostMqttOfflineSince = 0;
    this.guestMqttOfflineSince = 0;
    this.peerReconnectAttempts = 0;
    this.peerReconnectTimer = null;
    this.lastHostSeen = 0;
    this.hostWarnedOffline = false;
    this.lastStateSeq = -1;
    this.stateSeqRoom = '';
    this.mqttGuestHeartbeat = null;
    this.mqttHostWatchdog = null;
    this.mqttScanClient = null;
    this.lastScanMeta = null;
    this.guestTransport = null; // 'mqtt' | 'peer'
    this.guestReassembler = new ChunkReassembler();
    this.hostReassemblers = new Map(); // key -> ChunkReassembler
    this.avatarCache = new Map(); // avatarHash -> dataUrl
    this.myAvatar = '';
    this.myAvatarHash = '';
    this.seenAvatarsSent = new Set(); // `${targetKey}:${hash}`

    // Public room directory fields (BroadcastChannel + MQTT relay + PeerJS fallback)
    this.clientId = getOrCreateClientId();
    this.routeId = `r_${makeToken().slice(0, 10)}`;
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
        if (this.mqtt && !this.mqtt.destroyed) {
          this.mqtt.reconnectNow();
        }
        if (this.peer && this.peer.disconnected && !this.peer.destroyed) {
          try { this.peer.reconnect(); } catch {}
        }
        if (this.p2pRoom && this.p2pRoom.isPublic && this.p2pRoom.phase === 'lobby') {
          this.p2pSyncListing();
        }
        if (this.roomCode && this.playerId && this.guestTransport === 'mqtt' && !this.p2pRoom) {
          this.guestSend({ type: 'request_state', playerId: this.playerId, clientId: this.clientId });
          this.guestSend({ type: 'ping', playerId: this.playerId, clientId: this.clientId });
          this.guestSend({ type: 'check_deadline', playerId: this.playerId });
        }
        // If returning to tab during active match and timer passed, check deadline immediately
        if (this.p2pRoom && this.p2pRoom.phase === 'drafting' && Date.now() >= this.p2pRoom.deadlineAt) {
          this.p2pForceAutoPick();
        }
      }
    };
    this.pagehideBound = (ev) => {
      if (ev?.persisted) return;
      if (this.mode === 'p2p' && this.roomCode && this.playerId && this.mqtt?.isOpen()) {
        if (this.p2pRoom && this.playerId === this.p2pRoom.hostId) {
          for (const pid of this.getHostGuestIds()) {
            this.hostSendToGuest(pid, { type: 'host_left', error: 'Хост закрыл комнату' });
          }
        } else if (this.guestTransport === 'mqtt') {
          this.mqtt.publishAll(mqttRoomInSenderTopic(this.roomCode, this.routeId), {
            type: 'leave',
            playerId: this.playerId,
            clientId: this.clientId,
            routeId: this.routeId
          });
        }
      }
    };
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', this.visibilityBound);
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('pagehide', this.pagehideBound);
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
    if (this.mqttScanClient) {
      try { this.mqttScanClient.destroy(); } catch {}
      this.mqttScanClient = null;
    }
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
      if (this.mqtt && !this.mqtt.destroyed) {
        this.mqtt.reconnectNow();
        if (this.mqtt.isOpen() && !this.mqttLobbySubscribed && !this.buildP2PRoomCard(room).full) {
          this.mqtt.subscribe(MQTT_LOBBY_QUERY_TOPIC, 2500).then((ok) => {
            if (ok && this.p2pRoom === room) this.mqttLobbySubscribed = true;
          });
        }
      }
      if (!this.listingPeer || this.listingPeer.destroyed) {
        if (!this.listingClaiming) this.p2pClaimListingSlot(0);
      } else if (this.listingPeer.disconnected) {
        try { this.listingPeer.reconnect(); } catch {}
      }
    }, 14000);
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
      if (this.mqtt && this.mqttLobbySubscribed) {
        this.mqtt.unsubscribe(MQTT_LOBBY_QUERY_TOPIC);
        this.mqttLobbySubscribed = false;
      }
      this.p2pStopListing();
      return;
    }
    const card = this.buildP2PRoomCard(room);
    if (card.full) {
      this.p2pBroadcastDirUpdate('remove');
      if (this.mqtt && this.mqttLobbySubscribed) {
        this.mqtt.unsubscribe(MQTT_LOBBY_QUERY_TOPIC);
        this.mqttLobbySubscribed = false;
      }
      this.p2pStopListing();
      return;
    }
    this.p2pBroadcastDirUpdate('update');
    this.p2pEnsureListingKeepalive();
    if (this.mqtt && !this.mqtt.destroyed) {
      if (this.mqtt.isOpen() && !this.mqttLobbySubscribed) {
        this.mqtt.subscribe(MQTT_LOBBY_QUERY_TOPIC, 2500).then((ok) => {
          if (ok && this.p2pRoom === room) this.mqttLobbySubscribed = true;
        });
      } else if (!this.mqttLobbySubscribed) {
        this.mqtt.subscriptions.add(MQTT_LOBBY_QUERY_TOPIC);
      }
    }
    // Keep PeerJS directory slot active alongside MQTT while waiting in lobby so players
    // whose ISP blocks MQTT brokers can still discover the room. Destroyed immediately on start/full.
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

  async p2pScanPublicRooms({ mode = 'all', onRoom = null, onProgress = null } = {}) {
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

    if (this.p2pRoom && this.p2pRoom.isPublic && this.p2pRoom.phase === 'lobby') {
      acceptCard(this.buildP2PRoomCard(this.p2pRoom));
    }

    const closeBc = () => {
      try { tempBc?.close(); } catch {}
      tempBc = null;
    };

    // Primary cross-device discovery via concurrent multi-broker WSS MQTT pool
    let mqttOpen = 0;
    let mqttTotal = 0;
    let peerOk = false;
    const pool = new MqttBrokerPool(undefined, { autoReconnect: false });
    this.mqttScanClient = pool;
    mqttTotal = pool.totalCount();
    const scanId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const respTopic = mqttLobbyRespTopic(scanId);
    const queryMsg = { type: 'query', scanId, ts: Date.now() };
    let queriedCount = 0;

    if (onProgress) onProgress(0, mqttTotal);

    pool.addMessageHandler((topic, raw) => {
      if (topic !== respTopic || token !== this.scanToken) return;
      try {
        const msg = JSON.parse(raw);
        if (msg?.type === 'room_card' && msg.card) acceptCard(msg.card);
      } catch {}
    });

    const queryBroker = async (client) => {
      if (token !== this.scanToken || this.mqttScanClient !== pool || !client.isOpen()) return;
      const ok = await client.subscribe(respTopic, 2200);
      if (!ok || token !== this.scanToken || this.mqttScanClient !== pool || !client.isOpen()) return;
      queriedCount += 1;
      client.publish(MQTT_LOBBY_QUERY_TOPIC, queryMsg);
      if (onProgress && token === this.scanToken) onProgress(Math.min(queriedCount, mqttTotal), mqttTotal);
    };

    try {
      let firstOpenAt = 0;
      let retryTimer = null;
      await new Promise((resolve) => {
        let done = false;
        let allSettled = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(maxTimer);
          clearTimeout(postOpenTimer);
          clearTimeout(retryTimer);
          clearInterval(chk);
          resolve();
        };
        let postOpenTimer = null;
        const maxTimer = setTimeout(finish, 5600);
        const chk = setInterval(() => {
          if (token !== this.scanToken || this.mqttScanClient !== pool) finish();
        }, 120);

        pool.connectParallel(4800, {
          onEachConnect: (client) => {
            mqttOpen = pool.openCount();
            if (!firstOpenAt) {
              firstOpenAt = Date.now();
              retryTimer = setTimeout(() => {
                if (token !== this.scanToken || this.mqttScanClient !== pool) return;
                pool.publishAll(MQTT_LOBBY_QUERY_TOPIC, queryMsg);
              }, 1100);
              postOpenTimer = setTimeout(() => {
                if (allSettled || Date.now() - firstOpenAt >= 2800) finish();
              }, 2900);
            }
            queryBroker(client);
          },
          onAllSettled: (openCnt) => {
            allSettled = true;
            mqttOpen = openCnt;
            if (openCnt === 0) {
              finish();
            } else if (firstOpenAt && Date.now() - firstOpenAt >= 2000) {
              finish();
            }
          }
        }).catch(() => {
          finish();
        });
      });

      mqttOpen = pool.openCount();
      if (this.mqttScanClient === pool) {
        this.mqttScanClient = null;
      }
      pool.destroy();
    } catch {
      if (this.mqttScanClient === pool) {
        this.mqttScanClient = null;
      }
      try { pool.destroy(); } catch {}
    }

    if (token !== this.scanToken) {
      closeBc();
      return [...found.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }

    // Run PeerJS directory slot scan when MQTT failed, only 1 broker answered, or 0 rooms were found
    if (mqttOpen < 2 || found.size === 0) {
      const peerRes = await this.p2pScanPeerSlots({
        slotLimit: PUB_DIR_SLOTS,
        token,
        acceptCard,
        onProgress: mqttOpen === 0 ? onProgress : null
      });
      peerOk = Boolean(peerRes.peerOpened);
      for (const card of peerRes.rooms) acceptCard(card);
    }

    this.lastScanMeta = {
      mqttOpen,
      mqttTotal,
      peerOk,
      foundCount: found.size,
      relaysUnreachable: mqttOpen === 0 && !peerOk
    };

    closeBc();
    return [...found.values()].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  p2pScanPeerSlots({ slotLimit = PUB_DIR_SLOTS, token, acceptCard, onProgress = null } = {}) {
    let Peer = null;
    try { Peer = this.ensurePeerJs(); } catch {
      if (onProgress) onProgress(slotLimit, slotLimit);
      return Promise.resolve({ rooms: [], peerOpened: false });
    }

    const collected = [];
    return new Promise((resolve) => {
      const peer = new Peer({ config: { iceServers: ICE_SERVERS, iceCandidatePoolSize: 2 } });
      this.scanPeer = peer;
      const pending = new Map();
      let doneCount = 0;
      let finished = false;
      let peerOpened = false;
      let openTimer = null;

      const finishAll = () => {
        if (finished) return;
        finished = true;
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        clearTimeout(overallTimer);
        for (const fn of [...pending.values()]) fn();
        pending.clear();
        if (this.scanPeer === peer) {
          try { peer.destroy(); } catch {}
          this.scanPeer = null;
        }
        resolve({ rooms: collected, peerOpened });
      };

      const overallTimer = setTimeout(finishAll, 13000);
      openTimer = setTimeout(finishAll, 5800);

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
          if (token === this.scanToken && onProgress) onProgress(doneCount, slotLimit);
          resSlot();
        };
        pending.set(targetId, done);
        const t = setTimeout(done, 5200);
        try {
          conn = peer.connect(targetId, { reliable: true, serialization: 'json' });
          conn.on('open', () => {
            try { conn.send({ type: 'get_card' }); } catch {}
          });
          conn.on('data', (msg) => {
            if (msg?.type === 'room_card') {
              if (msg.card) {
                collected.push(msg.card);
                acceptCard?.(msg.card);
              }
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
        peerOpened = true;
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        if (token !== this.scanToken || finished) return;
        const batch = [];
        for (let i = 0; i < slotLimit; i++) {
          batch.push(probeSlot(i));
        }
        await Promise.all(batch);
        finishAll();
      });
    });
  }

  stopMqttTimers() {
    if (this.mqttGuestHeartbeat) {
      clearInterval(this.mqttGuestHeartbeat);
      this.mqttGuestHeartbeat = null;
    }
    if (this.mqttHostWatchdog) {
      clearInterval(this.mqttHostWatchdog);
      this.mqttHostWatchdog = null;
    }
  }

  destroyPeer() {
    this.clearDisconnectTimers();
    this.stopMqttTimers();
    this.p2pBroadcastDirUpdate('remove');
    this.p2pStopListing();
    if (this.mqttUnsub) {
      try { this.mqttUnsub(); } catch {}
      this.mqttUnsub = null;
    }
    this.mqttLobbySubscribed = false;
    this.mqttHostGuests.clear();
    if (this.peerReconnectTimer) {
      clearTimeout(this.peerReconnectTimer);
      this.peerReconnectTimer = null;
    }
    this.peerReconnectAttempts = 0;
    this.hostMqttOfflineSince = 0;
    this.guestMqttOfflineSince = 0;
    this.mqttActiveBroker = null;
    this.lastHostSeen = 0;
    this.hostWarnedOffline = false;
    this.lastStateSeq = -1;
    this.stateSeqRoom = '';
    if (this.mqtt) {
      try { this.mqtt.destroy(); } catch {}
      this.mqtt = null;
    }
    this.guestTransport = null;
    this.guestReassembler.clear();
    this.hostReassemblers.clear();
    this.seenAvatarsSent.clear();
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
          for (const gPid of this.getHostGuestIds()) {
            this.hostSendToGuest(gPid, { type: 'host_left', error: 'Хост вышел из комнаты' });
          }
        } else {
          this.guestSend({ type: 'leave', playerId: pid, clientId: this.clientId });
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
    room.lastNotice = { ts: Date.now(), text: `${prevName} вышел, его заменил бот (${botLbl})` };
    if (room.mode === 'siege') {
      if (room.phase === 'finished') {
        const humans = room.players.map((p, i) => (p && !p.isBot ? i : -1)).filter((i) => i >= 0);
        if (humans.length > 0 && humans.every((i) => room.rematchVotes[i])) {
          this.p2pClearTimers();
          room.rematchVotes = new Array(room.players.length).fill(false);
          this.p2pInitSiege(room, (room.siege?.matchSeq || 1) + 1);
          room.phase = 'siege';
          this.p2pScheduleSiegeBotAction(room);
          return true;
        }
      } else {
        this.p2pScheduleSiegeBotAction(room);
      }
      return true;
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

  getHostGuestIds() {
    const ids = new Set();
    for (const pid of this.hostGuestConns.keys()) ids.add(pid);
    for (const pid of this.mqttHostGuests.keys()) ids.add(pid);
    return [...ids];
  }

  isGuestOnlineOnHost(pid) {
    const conn = this.hostGuestConns.get(pid);
    if (conn?.open) return true;
    const mq = this.mqttHostGuests.get(pid);
    return Boolean(mq && this.mqtt?.isOpen());
  }

  sendChunkedViaConn(conn, obj) {
    if (!conn?.open) return false;
    const packets = makeChunkPackets(obj);
    for (const pkt of packets) {
      try { conn.send(pkt); } catch { return false; }
    }
    return true;
  }

  sendChunkedViaMqtt(topic, obj, brokerClient = null, meta = null, broadcastAll = false) {
    const pool = this.mqtt;
    if (!pool?.isOpen() || !topic) return false;
    const packets = makeChunkPackets(obj, null, meta);
    const sendOne = (pkt) => {
      if (this.mqtt !== pool || pool.destroyed) return false;
      if (broadcastAll) return pool.publishAll(topic, pkt) > 0;
      return pool.publishOn(brokerClient, topic, pkt);
    };
    if (!sendOne(packets[0])) return false;
    for (let i = 1; i < packets.length; i++) {
      const pkt = packets[i];
      setTimeout(() => sendOne(pkt), i * 35);
    }
    return true;
  }

  clearSeenAvatarsFor(pid) {
    const prefix = `${pid}:`;
    for (const k of [...this.seenAvatarsSent]) {
      if (k.startsWith(prefix)) this.seenAvatarsSent.delete(k);
    }
  }

  hostSendDirect(target, obj) {
    if (!target) return false;
    if (target.kind === 'mqtt' && this.p2pRoom) {
      return this.sendChunkedViaMqtt(mqttRoomOutTopic(this.p2pRoom.code, target.clientId), obj, target.broker || null);
    }
    if (target.kind === 'peer') {
      return this.sendChunkedViaConn(target.conn, obj);
    }
    return false;
  }

  hostSendToGuest(pid, obj) {
    const room = this.p2pRoom;
    if (!room) return false;
    const mq = this.mqttHostGuests.get(pid);
    if (mq && this.mqtt?.isOpen()) {
      return this.sendChunkedViaMqtt(mqttRoomOutTopic(room.code, mq.clientId), obj, mq.broker || null);
    }
    const conn = this.hostGuestConns.get(pid);
    if (conn?.open) {
      return this.sendChunkedViaConn(conn, obj);
    }
    return false;
  }

  applyAvatarsToState(st) {
    if (!st || !Array.isArray(st.players)) return st;
    for (const p of st.players) {
      if (!p) continue;
      if (p.avatarKey && this.avatarCache.has(p.avatarKey)) {
        p.avatar = this.avatarCache.get(p.avatarKey);
      } else if (p.isYou && this.myAvatar && !p.avatar) {
        p.avatar = this.myAvatar;
      }
    }
    return st;
  }

  pushAvatarsToGuest(pid) {
    const room = this.p2pRoom;
    if (!room) return;
    const entries = [];
    for (const p of room.players) {
      if (!p || !p.avatarHash) continue;
      const dataUrl = this.avatarCache.get(p.avatarHash);
      if (!dataUrl) continue;
      const sentKey = `${pid}:${p.avatarHash}`;
      if (this.seenAvatarsSent.has(sentKey)) continue;
      this.seenAvatarsSent.add(sentKey);
      entries.push({ avatarKey: p.avatarHash, dataUrl });
    }
    entries.forEach((entry, i) => {
      setTimeout(() => {
        if (this.p2pRoom !== room) return;
        this.hostSendToGuest(pid, { type: 'avatar_data', avatarKey: entry.avatarKey, dataUrl: entry.dataUrl });
      }, 80 + i * 220);
    });
  }

  p2pBroadcastAvatar(avatarKey, dataUrl, excludePid = null) {
    const room = this.p2pRoom;
    if (!room || !avatarKey || !dataUrl) return;
    for (const pid of this.getHostGuestIds()) {
      if (excludePid && pid === excludePid) continue;
      const sentKey = `${pid}:${avatarKey}`;
      if (this.seenAvatarsSent.has(sentKey)) continue;
      this.seenAvatarsSent.add(sentKey);
      setTimeout(() => {
        if (this.p2pRoom !== room) return;
        this.hostSendToGuest(pid, { type: 'avatar_data', avatarKey, dataUrl });
      }, 60);
    }
  }

  guestPushMyAvatar() {
    if (!this.myAvatar || !this.myAvatarHash || !this.roomCode || !this.playerId) return;
    setTimeout(() => {
      if (!this.roomCode || !this.playerId) return;
      this.guestSend({
        type: 'avatar_data',
        playerId: this.playerId,
        clientId: this.clientId,
        avatarKey: this.myAvatarHash,
        dataUrl: this.myAvatar
      });
    }, 120);
  }

  // Build compact wire state without raw base64 avatars (sent separately in safe chunks)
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
        avatar: '',
        avatarKey: p.avatarHash || '',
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

    let siegeView = null;
    if (room.siege) {
      const stripUnit = (u) => (u ? {
        id: u.id,
        char: u.char,
        role: u.role,
        maxHp: u.maxHp,
        hp: u.hp,
        alive: Boolean(u.alive),
        kills: u.kills || 0,
        staminaPct: typeof u.staminaPct === 'number' ? u.staminaPct : 100,
        fatigueLevel: u.fatigueLevel || 0
      } : u);
      siegeView = {
        matchSeq: room.siege.matchSeq,
        phase: room.siege.phase,
        round: room.siege.round,
        spinEndsAt: room.siege.spinEndsAt,
        pickDeadlineAt: room.siege.pickDeadlineAt || 0,
        triple: room.siege.triple || [],
        draftTurnRole: room.siege.draftTurnRole || 'defender',
        pickedAtkIdx: typeof room.siege.pickedAtkIdx === 'number' ? room.siege.pickedAtkIdx : null,
        defenders: (room.siege.defenders || []).map(stripUnit),
        attackers: (room.siege.attackers || []).map(stripUnit),
        activeAttackerId: room.siege.activeAttackerId || null,
        activeDefenderId: room.siege.activeDefenderId || null,
        swappedOutId: room.siege.swappedOutId || null,
        recallsLeft: typeof room.siege.recallsLeft === 'number' ? room.siege.recallsLeft : (room.siege.recallUsed ? 0 : SIEGE_MAX_RECALLS),
        recallUsed: Boolean(room.siege.recallUsed),
        defSwapsLeft: typeof room.siege.defSwapsLeft === 'number' ? room.siege.defSwapsLeft : SIEGE_MAX_DEF_SWAPS,
        surrenderedBy: room.siege.surrenderedBy || null,
        bout: room.siege.bout || null,
        winner: room.siege.winner || null
      };
    }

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
      stateSeq: room.stateSeq || 0,
      serverNow: Date.now(),
      spinEndsAt: room.spinEndsAt,
      deadlineAt: room.deadlineAt,
      revealEndsAt: room.revealEndsAt,
      players: playersView,
      teams: teamsView,
      activeSeats,
      battle: room.battle,
      siege: siegeView,
      lastNotice: room.lastNotice || null,
      lastEmoji: room.lastEmoji,
      rematchVotes: room.rematchVotes,
      roundHistory: historyView
    };
  }

  p2pBroadcastState() {
    const room = this.p2pRoom;
    if (!room) return;
    room.stateSeq = (room.stateSeq || 0) + 1;
    if (this.playerId) {
      const pubHost = this.applyAvatarsToState(this.p2pBuildPublicState(room, this.playerId));
      const mySeat = pubHost.players.find((p) => p?.isYou)?.seat;
      if (mySeat) this.seat = mySeat;
      this.onState?.(pubHost);
    }
    for (const pid of this.getHostGuestIds()) {
      this.hostSendToGuest(pid, { type: 'state', state: this.p2pBuildPublicState(room, pid) });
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
    for (const pid of this.getHostGuestIds()) {
      this.hostSendToGuest(pid, { type: 'emoji', evt });
    }
  }

  p2pClearTimers() {
    const room = this.p2pRoom;
    if (!room) return;
    if (room.timer) { clearTimeout(room.timer); room.timer = null; }
    if (room.siegeBotTimer) { clearTimeout(room.siegeBotTimer); room.siegeBotTimer = null; }
    if (room.siegeBoutTimer) { clearTimeout(room.siegeBoutTimer); room.siegeBoutTimer = null; }
    if (room.siegePickTimer) { clearTimeout(room.siegePickTimer); room.siegePickTimer = null; }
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
    this.mqttHostGuests.delete(playerId);
    this.clearSeenAvatarsFor(playerId);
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
    this.hostSendToGuest(target.id, { type: 'kicked', reason: 'Хост исключил вас из лобби', retryAfterSec: 30 });
    this.mqttHostGuests.delete(target.id);
    const conn = this.hostGuestConns.get(target.id);
    if (conn) {
      this.hostGuestConns.delete(target.id);
      setTimeout(() => { try { conn.close(); } catch {} }, 180);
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

  p2pScheduleSiegeBotAction(room) {
    if (!room || room.mode !== 'siege' || !room.siege || this.p2pRoom !== room) return;
    if (room.siegeBotTimer) {
      clearTimeout(room.siegeBotTimer);
      room.siegeBotTimer = null;
    }
    const sg = room.siege;
    if (sg.phase === 'draft' && sg.triple?.length) {
      const turnRole = sg.draftTurnRole || 'defender';
      const isBotTurn = (turnRole === 'defender' && room.players[0]?.isBot)
        || (turnRole === 'attacker' && room.players[1]?.isBot);
      if (isBotTurn) {
        const waitMs = Math.max(800, (sg.spinEndsAt || 0) - Date.now() + 700);
        const roundSnap = sg.round;
        const turnSnap = turnRole;
        const pickedSnap = sg.pickedAtkIdx;
        room.siegeBotTimer = setTimeout(() => {
          room.siegeBotTimer = null;
          if (this.p2pRoom !== room || room.siege !== sg || sg.phase !== 'draft' || sg.round !== roundSnap) return;
          if ((sg.draftTurnRole || 'defender') !== turnSnap || sg.pickedAtkIdx !== pickedSnap) return;
          const seatIdx = turnSnap === 'attacker' ? 1 : 0;
          if (!room.players[seatIdx]?.isBot) return;
          const pickIdx = turnSnap === 'attacker'
            ? pickSiegeBotAttackerTripleIndex(sg.triple, room.botDifficulty)
            : pickSiegeBotTripleIndex(sg.triple, room.botDifficulty, sg.pickedAtkIdx);
          this.p2pHostSiegeAction(seatIdx, 'draft_pick', { index: pickIdx, round: roundSnap });
        }, waitMs);
      }
    } else if (sg.phase === 'select') {
      if (!sg.activeAttackerId && room.players[1]?.isBot) {
        room.siegeBotTimer = setTimeout(() => {
          room.siegeBotTimer = null;
          if (this.p2pRoom !== room || room.siege !== sg || sg.phase !== 'select' || sg.activeAttackerId) return;
          if (!room.players[1]?.isBot) return;
          const unitId = pickSiegeBotUnitId(sg.attackers, null, room.botDifficulty);
          if (unitId) this.p2pHostSiegeAction(1, 'select_unit', { unitId });
        }, 850);
      } else if (sg.activeAttackerId && !sg.activeDefenderId && room.players[0]?.isBot) {
        room.siegeBotTimer = setTimeout(() => {
          room.siegeBotTimer = null;
          if (this.p2pRoom !== room || room.siege !== sg || sg.phase !== 'select' || sg.activeDefenderId) return;
          if (!room.players[0]?.isBot) return;
          const atkU = sg.attackers.find((x) => x.id === sg.activeAttackerId);
          const unitId = pickSiegeBotUnitId(sg.defenders, atkU?.char || null, room.botDifficulty);
          if (unitId) this.p2pHostSiegeAction(0, 'select_unit', { unitId });
        }, 850);
      }
    }
  }

  p2pScheduleSiegePickTimeout(room) {
    if (!room || room.mode !== 'siege' || !room.siege || this.p2pRoom !== room) return;
    if (room.siegePickTimer) {
      clearTimeout(room.siegePickTimer);
      room.siegePickTimer = null;
    }
    const sg = room.siege;
    if ((sg.phase !== 'draft' && sg.phase !== 'select') || !sg.pickDeadlineAt) return;
    const delay = Math.max(250, sg.pickDeadlineAt - Date.now());
    const matchSeqSnap = sg.matchSeq;
    const phaseSnap = sg.phase;
    const roundSnap = sg.round;
    const draftTurnSnap = sg.draftTurnRole || 'defender';
    const pickedAtkSnap = sg.pickedAtkIdx;
    const atkSnap = sg.activeAttackerId;
    const defSnap = sg.activeDefenderId;
    room.siegePickTimer = setTimeout(() => {
      room.siegePickTimer = null;
      if (this.p2pRoom !== room || room.siege !== sg || sg.matchSeq !== matchSeqSnap || sg.phase !== phaseSnap) return;
      if (sg.phase === 'draft' && sg.round === roundSnap && (sg.draftTurnRole || 'defender') === draftTurnSnap && sg.pickedAtkIdx === pickedAtkSnap) {
        // Auto-pick leftmost available character on timeout
        const autoSeat = draftTurnSnap === 'attacker' ? 1 : 0;
        const autoIdx = draftTurnSnap === 'defender' && typeof sg.pickedAtkIdx === 'number'
          ? ([0, 1, 2].find((i) => i !== sg.pickedAtkIdx) ?? 0)
          : 0;
        this.p2pHostSiegeAction(autoSeat, 'draft_pick', { index: autoIdx, round: roundSnap });
      } else if (sg.phase === 'select' && sg.activeAttackerId === atkSnap && sg.activeDefenderId === defSnap) {
        if (!sg.activeAttackerId) {
          const first = sg.attackers.find((u) => u && u.alive && u.hp > 0);
          if (first) this.p2pHostSiegeAction(1, 'select_unit', { unitId: first.id });
        } else if (!sg.activeDefenderId) {
          const first = sg.defenders.find((u) => u && u.alive && u.hp > 0 && u.id !== sg.swappedOutId)
            || sg.defenders.find((u) => u && u.alive && u.hp > 0);
          if (first) this.p2pHostSiegeAction(0, 'select_unit', { unitId: first.id });
        }
      }
    }, delay);
  }

  p2pInitSiege(room, matchSeq = 1) {
    if (room.siegeBotTimer) { clearTimeout(room.siegeBotTimer); room.siegeBotTimer = null; }
    if (room.siegeBoutTimer) { clearTimeout(room.siegeBoutTimer); room.siegeBoutTimer = null; }
    if (room.siegePickTimer) { clearTimeout(room.siegePickTimer); room.siegePickTimer = null; }
    const pool = this.p2pGetPool(room.selectedAnimeIds);
    const usedSet = new Set();
    const triple = rollSiegeTriple(pool, usedSet);
    triple.forEach((c) => usedSet.add(c.id));
    const spinEndsAt = Date.now() + 4800;
    room.siege = {
      matchSeq,
      phase: 'draft',
      round: 1,
      spinEndsAt,
      pickDeadlineAt: spinEndsAt + SIEGE_PICK_SECONDS * 1000,
      usedIds: [...usedSet],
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
    this.p2pScheduleSiegePickTimeout(room);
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

    if (action === 'check_pick_deadline') {
      if ((sg.phase === 'draft' || sg.phase === 'select') && sg.pickDeadlineAt && Date.now() >= sg.pickDeadlineAt) {
        if (sg.phase === 'draft') {
          const turnRole = sg.draftTurnRole || 'defender';
          const autoSeat = turnRole === 'attacker' ? 1 : 0;
          const autoIdx = turnRole === 'defender' && typeof sg.pickedAtkIdx === 'number'
            ? ([0, 1, 2].find((i) => i !== sg.pickedAtkIdx) ?? 0)
            : 0;
          this.p2pHostSiegeAction(autoSeat, 'draft_pick', { index: autoIdx, round: sg.round });
        } else if (!sg.activeAttackerId) {
          const first = sg.attackers.find((u) => u && u.alive && u.hp > 0);
          if (first) this.p2pHostSiegeAction(1, 'select_unit', { unitId: first.id });
        } else if (!sg.activeDefenderId) {
          const first = sg.defenders.find((u) => u && u.alive && u.hp > 0 && u.id !== sg.swappedOutId)
            || sg.defenders.find((u) => u && u.alive && u.hp > 0);
          if (first) this.p2pHostSiegeAction(0, 'select_unit', { unitId: first.id });
        }
      }
      return;
    }

    if (action === 'surrender') {
      if (sg.phase === 'finished') return;
      if (room.siegeBotTimer) { clearTimeout(room.siegeBotTimer); room.siegeBotTimer = null; }
      if (room.siegeBoutTimer) { clearTimeout(room.siegeBoutTimer); room.siegeBoutTimer = null; }
      if (room.siegePickTimer) { clearTimeout(room.siegePickTimer); room.siegePickTimer = null; }
      const loserName = room.players[seatIdx]?.name || (isDefender ? 'Защитник' : 'Атакующий');
      sg.bout = null;
      sg.swappedOutId = null;
      sg.pickDeadlineAt = 0;
      sg.surrenderedBy = isDefender ? 'defender' : 'attacker';
      sg.winner = isDefender ? 'attacker' : 'defender';
      sg.phase = 'finished';
      room.phase = 'finished';
      room.lastNotice = { ts: Date.now(), text: `${loserName} сдался` };
      this.p2pBroadcastState();
      return;
    }

    if (action === 'draft_pick') {
      if (sg.phase !== 'draft') return;
      if (payload.round !== undefined && Number(payload.round) !== sg.round) return;
      const turnRole = sg.draftTurnRole || 'defender';
      if ((turnRole === 'defender' && !isDefender) || (turnRole === 'attacker' && !isAttacker)) return;

      const idx = Math.max(0, Math.min(sg.triple.length - 1, Number(payload.index) || 0));
      if (turnRole === 'attacker') {
        if (typeof sg.pickedAtkIdx === 'number') return;
        const chosen = sg.triple[idx];
        if (!chosen) return;
        sg.attackers.push(makeSiegeUnit(chosen, 'attacker'));
        sg.pickedAtkIdx = idx;
        sg.draftTurnRole = 'defender';
        sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
        this.p2pScheduleSiegePickTimeout(room);
        this.p2pBroadcastState();
        this.p2pScheduleSiegeBotAction(room);
        return;
      }

      if (typeof sg.pickedAtkIdx === 'number' && idx === sg.pickedAtkIdx) return;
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
        const next = rollSiegeTriple(this.p2pGetPool(room.selectedAnimeIds), usedSet);
        next.forEach((c) => usedSet.add(c.id));
        sg.usedIds = [...usedSet];
        sg.triple = next;
        sg.draftTurnRole = getSiegeRoundFirstPicker(sg.round);
        sg.spinEndsAt = Date.now() + 4800;
        sg.pickDeadlineAt = sg.spinEndsAt + SIEGE_PICK_SECONDS * 1000;
      }
      this.p2pScheduleSiegePickTimeout(room);
      this.p2pBroadcastState();
      this.p2pScheduleSiegeBotAction(room);
      return;
    }
    if (action === 'select_unit') {
      if (sg.phase !== 'select') return;
      const unitId = String(payload.unitId || '');
      if (!sg.activeAttackerId && isAttacker) {
        const u = sg.attackers.find((x) => x.id === unitId && x.alive && x.hp > 0);
        if (!u) return;
        sg.activeAttackerId = u.id;
        sg.swappedOutId = null;
        sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
        this.p2pScheduleSiegePickTimeout(room);
        this.p2pBroadcastState();
        this.p2pScheduleSiegeBotAction(room);
      } else if (sg.activeAttackerId && !sg.activeDefenderId && isDefender) {
        const u = sg.defenders.find((x) => x.id === unitId && x.alive && x.hp > 0 && x.id !== sg.swappedOutId);
        if (!u) return;
        if (room.siegePickTimer) { clearTimeout(room.siegePickTimer); room.siegePickTimer = null; }
        sg.activeDefenderId = u.id;
        sg.swappedOutId = null;
        sg.pickDeadlineAt = 0;
        const atkU = sg.attackers.find((x) => x.id === sg.activeAttackerId);
        sg.bout = simulateSiegeBout(atkU, u, {
          seed: Math.floor(Math.random() * 2147483640) + 1,
          atkTeamBuffs: calcSiegeTeamBuffs(sg.attackers),
          defTeamBuffs: calcSiegeTeamBuffs(sg.defenders)
        });
        sg.phase = 'bout';
        if (room.siegeBoutTimer) clearTimeout(room.siegeBoutTimer);
        const boutSeed = sg.bout.seed;
        // Safety resolver if both browsers throttle rAF in background
        room.siegeBoutTimer = setTimeout(() => {
          room.siegeBoutTimer = null;
          if (this.p2pRoom === room && room.siege === sg && sg.phase === 'bout' && sg.bout?.seed === boutSeed) {
            this.p2pHostSiegeAction(0, 'bout_done', { seed: boutSeed });
          }
        }, Math.max(8000, (sg.bout.durationMs || 15000) + 5500));
        this.p2pBroadcastState();
      }
      return;
    }
    if (action === 'recall') {
      const left = typeof sg.recallsLeft === 'number' ? sg.recallsLeft : (sg.recallUsed ? 0 : SIEGE_MAX_RECALLS);
      if (sg.phase !== 'bout' || !isAttacker || left <= 0 || !sg.bout) return;
      if (room.siegeBoutTimer) { clearTimeout(room.siegeBoutTimer); room.siegeBoutTimer = null; }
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
      this.p2pScheduleSiegePickTimeout(room);
      this.p2pBroadcastState();
      this.p2pScheduleSiegeBotAction(room);
      return;
    }
    if (action === 'defender_swap') {
      const swapsLeft = typeof sg.defSwapsLeft === 'number' ? sg.defSwapsLeft : SIEGE_MAX_DEF_SWAPS;
      if (sg.phase !== 'bout' || !isDefender || swapsLeft <= 0 || !sg.bout) return;
      const otherAlive = sg.defenders.some((x) => x && x.alive && x.hp > 0 && x.id !== sg.activeDefenderId);
      if (!otherAlive) return;
      if (room.siegeBoutTimer) { clearTimeout(room.siegeBoutTimer); room.siegeBoutTimer = null; }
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
      room.lastNotice = { ts: Date.now(), text: 'Защитник объявил замену бойца!' };
      this.p2pScheduleSiegePickTimeout(room);
      this.p2pBroadcastState();
      this.p2pScheduleSiegeBotAction(room);
      return;
    }
    if (action === 'bout_done') {
      if (sg.phase !== 'bout' || !sg.bout) return;
      const seed = Number(payload.seed);
      if (seed && seed !== sg.bout.seed) return;
      if (sg.resolvedSeeds.includes(sg.bout.seed)) return;
      if (room.siegeBoutTimer) { clearTimeout(room.siegeBoutTimer); room.siegeBoutTimer = null; }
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
        if (room.siegePickTimer) { clearTimeout(room.siegePickTimer); room.siegePickTimer = null; }
        sg.pickDeadlineAt = 0;
        sg.winner = defAlive ? 'defender' : 'attacker';
        sg.phase = 'finished';
        room.phase = 'finished';
      } else {
        sg.phase = 'select';
        sg.pickDeadlineAt = Date.now() + SIEGE_PICK_SECONDS * 1000;
        this.p2pScheduleSiegePickTimeout(room);
      }
      this.p2pBroadcastState();
      this.p2pScheduleSiegeBotAction(room);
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
    room.lastNotice = null;
    if (room.mode === 'siege') {
      this.p2pInitSiege(room, 1);
      room.phase = 'siege';
      this.p2pBroadcastState();
      this.p2pScheduleSiegeBotAction(room);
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
      room.lastNotice = null;
      if (room.mode === 'siege') {
        this.p2pInitSiege(room, (room.siege?.matchSeq || 1) + 1);
        room.phase = 'siege';
        this.p2pBroadcastState();
        this.p2pScheduleSiegeBotAction(room);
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

  p2pRegisterHostGuestTransport(pid, transport) {
    if (!pid || !transport) return;
    const oldT = this.disconnectTimers.get(pid);
    if (oldT) { clearTimeout(oldT); this.disconnectTimers.delete(pid); }
    if (transport.kind === 'mqtt' && transport.clientId) {
      this.mqttHostGuests.set(pid, {
        clientId: transport.clientId,
        broker: transport.broker || null,
        lastSeen: Date.now()
      });
    } else if (transport.kind === 'peer' && transport.conn) {
      this.hostGuestConns.set(pid, transport.conn);
    }
  }

  p2pHandleRoomMessage(rawMsg, transport) {
    const room = this.p2pRoom;
    if (!room || !rawMsg || typeof rawMsg !== 'object') return null;

    const rKey = transport.kind === 'mqtt' ? `mq_${transport.clientId}` : `peer_${transport.connKey || 'x'}`;
    let reasm = this.hostReassemblers.get(rKey);
    if (!reasm) {
      reasm = new ChunkReassembler();
      this.hostReassemblers.set(rKey, reasm);
    }
    const msg = reasm.feed(rawMsg);
    if (!msg || typeof msg !== 'object') return null;

    if (msg.type === 'join') {
      const clientId = sanitizeClientId(msg.clientId || transport.clientId);
      const banRem = getKickBanRemainingSec(room, [clientId, msg.playerId]);
      if (banRem > 0) {
        this.hostSendDirect(transport, {
          type: 'error',
          code: 'kicked',
          retryAfterSec: banRem,
          error: `Вы были исключены из лобби. Повторный вход через ${banRem} сек.`
        });
        if (transport.kind === 'peer') setTimeout(() => { try { transport.conn.close(); } catch {} }, 200);
        return null;
      }

      // Reconnect by playerId OR dedupe retry from same routeId (per-tab)
      let exIdx = -1;
      if (msg.playerId) {
        exIdx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId && p.id !== room.hostId);
      }
      const routeId = sanitizeClientId(msg.routeId || transport.clientId);
      if (exIdx === -1 && routeId) {
        exIdx = room.players.findIndex((p) => p && !p.isBot && p.routeId && p.routeId === routeId && p.id !== room.hostId);
      }
      if (exIdx !== -1) {
        const existingPid = room.players[exIdx].id;
        if (clientId && !room.players[exIdx].clientId) room.players[exIdx].clientId = clientId;
        if (routeId) room.players[exIdx].routeId = routeId;
        room.players[exIdx].connected = true;
        this.clearSeenAvatarsFor(existingPid);
        this.p2pRegisterHostGuestTransport(existingPid, transport);
        this.hostSendDirect(transport, {
          type: 'welcome',
          code: room.code,
          playerId: existingPid,
          seat: exIdx + 1,
          state: this.p2pBuildPublicState(room, existingPid)
        });
        this.pushAvatarsToGuest(existingPid);
        this.p2pBroadcastState();
        return existingPid;
      }

      if (room.phase !== 'lobby') {
        this.hostSendDirect(transport, { type: 'error', error: 'Матч в этой комнате уже начался' });
        if (transport.kind === 'peer') setTimeout(() => { try { transport.conn.close(); } catch {} }, 200);
        return null;
      }
      const emptyIdx = room.players.findIndex((p) => !p);
      if (emptyIdx === -1) {
        this.hostSendDirect(transport, { type: 'error', error: 'Комната уже заполнена' });
        if (transport.kind === 'peer') setTimeout(() => { try { transport.conn.close(); } catch {} }, 200);
        return null;
      }

      const pid = makeToken();
      this.p2pRegisterHostGuestTransport(pid, transport);
      room.players[emptyIdx] = {
        id: pid,
        clientId,
        routeId,
        name: sanitizeName(msg.name, `Игрок ${emptyIdx + 1}`),
        avatarHash: '',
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
      this.hostSendDirect(transport, {
        type: 'welcome',
        code: room.code,
        playerId: pid,
        seat: emptyIdx + 1,
        state: this.p2pBuildPublicState(room, pid)
      });
      this.pushAvatarsToGuest(pid);
      this.p2pBroadcastState();
      return pid;
    }

    if (msg.type === 'ping' && msg.playerId) {
      const idx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId);
      if (idx !== -1) {
        if (transport.kind === 'mqtt') {
          this.mqttHostGuests.set(msg.playerId, {
            clientId: transport.clientId,
            broker: transport.broker || this.mqttHostGuests.get(msg.playerId)?.broker || null,
            lastSeen: Date.now()
          });
        }
        if (!room.players[idx].connected) {
          room.players[idx].connected = true;
          this.p2pBroadcastState();
        }
      }
      this.hostSendDirect(transport, { type: 'pong', ts: Date.now(), stateSeq: room.stateSeq || 0 });
      return msg.playerId;
    }

    if (msg.type === 'request_state' && msg.playerId) {
      const idx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId);
      if (idx !== -1) {
        if (transport.kind === 'mqtt') {
          this.mqttHostGuests.set(msg.playerId, {
            clientId: transport.clientId,
            broker: transport.broker || this.mqttHostGuests.get(msg.playerId)?.broker || null,
            lastSeen: Date.now()
          });
        }
        if (!room.players[idx].connected) {
          room.players[idx].connected = true;
          this.p2pBroadcastState();
        }
        this.hostSendDirect(transport, {
          type: 'state',
          forceSync: true,
          state: this.p2pBuildPublicState(room, msg.playerId)
        });
        this.pushAvatarsToGuest(msg.playerId);
      }
      return msg.playerId;
    }

    if (msg.type === 'leave' && msg.playerId) {
      this.p2pRemoveGuestInLobby(msg.playerId);
      if (transport.kind === 'peer') {
        try { transport.conn.close(); } catch {}
      }
      return null;
    }

    const idx = room.players.findIndex((p) => p && !p.isBot && p.id === msg.playerId);
    if (idx === -1) return null;

    if (transport.kind === 'mqtt') {
      this.mqttHostGuests.set(msg.playerId, {
        clientId: transport.clientId,
        broker: transport.broker || this.mqttHostGuests.get(msg.playerId)?.broker || null,
        lastSeen: Date.now()
      });
    }

    if (msg.type === 'avatar_data') {
      const safeAv = sanitizeAvatar(msg.dataUrl);
      if (safeAv) {
        const hash = avatarHash(safeAv);
        this.avatarCache.set(hash, safeAv);
        if (room.players[idx].avatarHash !== hash) {
          room.players[idx].avatarHash = hash;
          this.seenAvatarsSent.add(`${msg.playerId}:${hash}`);
          this.p2pBroadcastState();
          this.p2pBroadcastAvatar(hash, safeAv, msg.playerId);
        }
      }
      return msg.playerId;
    }

    if (msg.type === 'team') this.p2pSwitchSeat(msg.playerId, msg.targetSeat);
    else if (msg.type === 'suggest') this.p2pHostSuggest(idx, msg.category);
    else if (msg.type === 'pick') this.p2pHostPick(idx, msg.category, false);
    else if (msg.type === 'siege') this.p2pHostSiegeAction(idx, msg.action, msg.payload || {});
    else if (msg.type === 'emoji') this.p2pBroadcastEmoji(idx, ALLOWED_EMOJIS.includes(msg.emoji) ? msg.emoji : 'fire');
    else if (msg.type === 'rematch') this.p2pHostRematch(idx);
    else if (msg.type === 'check_deadline') {
      if (room.phase === 'drafting' && Date.now() >= room.deadlineAt) this.p2pForceAutoPick();
    }
    return msg.playerId;
  }

  p2pHandleIncomingConn(conn) {
    let boundPlayerId = null;
    const connKey = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const transport = { kind: 'peer', conn, connKey };

    conn.on('data', (msg) => {
      const pid = this.p2pHandleRoomMessage(msg, transport);
      if (pid) boundPlayerId = pid;
    });

    conn.on('close', () => {
      this.hostReassemblers.delete(`peer_${connKey}`);
      if (!boundPlayerId) return;
      if (this.hostGuestConns.get(boundPlayerId) === conn) {
        this.hostGuestConns.delete(boundPlayerId);
      }
      if (this.isGuestOnlineOnHost(boundPlayerId)) return;
      const room = this.p2pRoom;
      const idx = room?.players.findIndex((p) => p && !p.isBot && p.id === boundPlayerId);
      if (room && idx >= 0) {
        room.players[idx].connected = false;
        this.p2pBroadcastState();
        const oldT = this.disconnectTimers.get(boundPlayerId);
        if (oldT) clearTimeout(oldT);
        const pid = boundPlayerId;
        const graceMs = room.phase === 'lobby' ? 15000 : 25000;
        const t = setTimeout(() => {
          if (this.p2pRoom === room && !this.isGuestOnlineOnHost(pid)) {
            this.p2pRemoveGuestInLobby(pid);
          }
        }, graceMs);
        this.disconnectTimers.set(pid, t);
      }
    });
  }

  startMqttHostWatchdog() {
    if (this.mqttHostWatchdog) clearInterval(this.mqttHostWatchdog);
    this.hostMqttOfflineSince = 0;
    this.mqttHostWatchdog = setInterval(() => {
      const room = this.p2pRoom;
      if (!room) {
        this.stopMqttTimers();
        return;
      }
      const now = Date.now();
      // If Host itself lost all MQTT brokers, do NOT blame or drop guests during Host's outage!
      if (!this.mqtt?.isOpen()) {
        if (!this.hostMqttOfflineSince) this.hostMqttOfflineSince = now;
        this.mqtt?.reconnectNow();
        return;
      }
      if (this.hostMqttOfflineSince) {
        // Host just came back online: reset guest timers so guests get a chance to ping back.
        this.hostMqttOfflineSince = 0;
        for (const info of this.mqttHostGuests.values()) {
          info.lastSeen = now;
        }
        return;
      }
      for (const [pid, info] of [...this.mqttHostGuests.entries()]) {
        if (this.hostGuestConns.get(pid)?.open) {
          info.lastSeen = now;
          continue;
        }
        const idleMs = now - info.lastSeen;
        const idx = room.players.findIndex((p) => p && !p.isBot && p.id === pid);
        if (idx === -1) {
          this.mqttHostGuests.delete(pid);
          continue;
        }
        const dropMs = room.phase === 'lobby' ? 60000 : 55000;
        const offlineMs = 25000;
        if (idleMs > dropMs) {
          this.p2pRemoveGuestInLobby(pid);
        } else if (idleMs > offlineMs && room.players[idx].connected) {
          room.players[idx].connected = false;
          this.p2pBroadcastState();
        }
      }
    }, 5000);
  }

  attemptPeerGuestReconnect() {
    if (this.peerReconnectTimer || this.guestTransport !== 'peer' || !this.roomCode || !this.playerId) return;
    if (this.peerReconnectAttempts >= 3) {
      this.onError?.('Связь с хостом прервана');
      return;
    }
    this.peerReconnectAttempts += 1;
    const code = this.roomCode;
    const pid = this.playerId;
    const delay = 1000 * this.peerReconnectAttempts;
    this.onError?.('Переподключение к комнате...');
    this.peerReconnectTimer = setTimeout(() => {
      this.peerReconnectTimer = null;
      if (this.guestTransport !== 'peer' || this.roomCode !== code || this.playerId !== pid) return;
      if (!this.peer || this.peer.destroyed) return;
      try {
        if (this.peer.disconnected) this.peer.reconnect();
        const conn = this.peer.connect(`${PEER_PREFIX}${code}`, { reliable: true, serialization: 'json' });
        this.guestConn = conn;
        conn.on('open', () => {
          this.peerReconnectAttempts = 0;
          this.sendChunkedViaConn(conn, {
            type: 'join',
            name: 'Игрок',
            playerId: pid,
            clientId: this.clientId,
            routeId: this.routeId
          });
        });
        conn.on('data', (raw) => {
          this.handleGuestWireMessage(raw, () => {
            this.peerReconnectAttempts = 0;
          });
        });
        conn.on('close', () => {
          if (this.guestConn === conn && this.guestTransport === 'peer' && this.roomCode === code) {
            this.attemptPeerGuestReconnect();
          }
        });
      } catch {
        this.attemptPeerGuestReconnect();
      }
    }, delay);
  }

  startGuestHeartbeat() {
    if (this.mqttGuestHeartbeat) clearInterval(this.mqttGuestHeartbeat);
    this.lastHostSeen = Date.now();
    this.hostWarnedOffline = false;
    this.guestMqttOfflineSince = 0;
    this.mqttGuestHeartbeat = setInterval(() => {
      if (!this.roomCode || !this.playerId || this.guestTransport !== 'mqtt' || this.p2pRoom) {
        this.stopMqttTimers();
        return;
      }
      const now = Date.now();
      if (this.mqtt && !this.mqtt.destroyed) {
        this.mqtt.reconnectNow();
      }
      if (!this.mqtt?.isOpen()) {
        if (!this.guestMqttOfflineSince) this.guestMqttOfflineSince = now;
        if (now - this.guestMqttOfflineSince > 18000 && !this.hostWarnedOffline) {
          this.hostWarnedOffline = true;
          this.onError?.('Переподключение к серверу...');
        }
        return;
      }
      if (this.guestMqttOfflineSince) {
        this.guestMqttOfflineSince = 0;
        this.lastHostSeen = now;
        this.hostWarnedOffline = false;
        this.guestSend({ type: 'request_state', playerId: this.playerId, clientId: this.clientId });
      }
      const silenceMs = this.lastHostSeen ? (now - this.lastHostSeen) : 0;
      if (silenceMs > 75000) {
        const leftCode = this.roomCode;
        this.clearSession(leftCode);
        this.disconnect();
        this.onHostLeft?.('Связь с хостом потеряна');
        return;
      }
      if (silenceMs > 22000) {
        if (!this.hostWarnedOffline) {
          this.hostWarnedOffline = true;
          this.onError?.('Переподключение к хосту...');
        }
        this.guestSend({ type: 'request_state', playerId: this.playerId, clientId: this.clientId });
      } else if (silenceMs > 14000) {
        this.guestSend({ type: 'request_state', playerId: this.playerId, clientId: this.clientId });
      }
      this.guestSend({ type: 'ping', playerId: this.playerId, clientId: this.clientId });
    }, 7000);
  }

  p2pCreateRoom(name, roundSeconds, selectedAnimeIds, roomMode = '1v1', botDifficulty = 'tactic', opts = {}, attempt = 0) {
    this.destroyPeer();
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
    const safeAv = sanitizeAvatar(opts?.avatar);
    const avHash = avatarHash(safeAv);
    this.myAvatar = safeAv;
    this.myAvatarHash = avHash;
    if (safeAv && avHash) this.avatarCache.set(avHash, safeAv);

    const players = new Array(seatCount).fill(null);
    players[0] = {
      id: playerId,
      clientId: this.clientId,
      name: hostName,
      avatarHash: avHash,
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

    const initRoomState = () => {
      if (this.p2pRoom) return;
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
        stateSeq: 0,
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
      this.startMqttHostWatchdog();
      this.p2pSyncListing();
    };

    return new Promise((resolve, reject) => {
      let settled = false;
      let mqttDone = false;
      let peerDone = false;
      let mqttOk = false;
      let peerOk = false;

      const finishOk = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        initRoomState();
        const st = this.applyAvatarsToState(this.p2pBuildPublicState(this.p2pRoom, playerId));
        resolve({ code, playerId, seat: 1, state: st });
      };

      const checkBothFailed = () => {
        if (settled || !mqttDone || !peerDone || mqttOk || peerOk) return;
        settled = true;
        clearTimeout(timer);
        this.destroyPeer();
        reject(new Error('Не удалось подключиться к онлайн-серверу. Проверьте интернет и попробуйте снова.'));
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.destroyPeer();
        reject(new Error('Таймаут создания комнаты. Проверьте интернет и попробуйте ещё раз.'));
      }, 13000);

      // Channel 1 (primary): concurrent multi-broker WSS MQTT pool
      const mqtt = new MqttBrokerPool(undefined, { autoReconnect: true });
      this.mqtt = mqtt;
      const roomInTopic = mqttRoomInTopic(code);
      const roomInWild = mqttRoomInWildcard(code);
      const roomInPrefix = `${roomInTopic}/`;
      const baseTopics = [roomInTopic, roomInWild];
      if (isPublic) baseTopics.push(MQTT_LOBBY_QUERY_TOPIC);
      for (const t of baseTopics) mqtt.subscriptions.add(t);

      this.mqttUnsub = mqtt.addMessageHandler((topic, raw, client) => {
        const room = this.p2pRoom;
        if (!room || room.code !== code) return;
        if (topic === MQTT_LOBBY_QUERY_TOPIC) {
          if (!room.isPublic || room.phase !== 'lobby') return;
          let q = null;
          try { q = JSON.parse(raw); } catch { return; }
          if (!q?.scanId) return;
          const card = this.buildP2PRoomCard(room);
          if (!card.full) {
            client.publish(mqttLobbyRespTopic(sanitizeClientId(q.scanId)), { type: 'room_card', card });
          }
          return;
        }
        if (topic === roomInTopic || topic.startsWith(roomInPrefix)) {
          let parsed = null;
          try { parsed = JSON.parse(raw); } catch { return; }
          const topicRoute = topic.startsWith(roomInPrefix) ? sanitizeClientId(topic.slice(roomInPrefix.length)) : '';
          const senderRoute = topicRoute || sanitizeClientId(parsed?.routeId || parsed?.clientId || '') || 'guest';
          this.p2pHandleRoomMessage(parsed, { kind: 'mqtt', clientId: senderRoute, broker: client });
        }
      });

      mqtt.onClientState = (st) => {
        if (this.mqtt !== mqtt) return;
        if ((st === 'open' || st === 'reconnect') && this.p2pRoom) {
          this.mqttLobbySubscribed = false;
          this.p2pSyncListing();
        }
      };

      mqtt.connectParallel(5500, {
        onEachConnect: async (client) => {
          if (this.mqtt !== mqtt || mqtt.destroyed) return;
          const liveRoom = this.p2pRoom;
          const wantPub = liveRoom ? (Boolean(liveRoom.isPublic) && liveRoom.phase === 'lobby') : isPublic;
          const topicsNow = wantPub ? [roomInTopic, roomInWild, MQTT_LOBBY_QUERY_TOPIC] : [roomInTopic, roomInWild];
          const ok = await client.subscribe(topicsNow, 2500);
          if (ok && wantPub && this.mqtt === mqtt) this.mqttLobbySubscribed = true;
        }
      })
        .then(() => {
          if (this.mqtt !== mqtt || mqtt.destroyed) return;
          mqttOk = true;
          mqttDone = true;
          if (!settled) finishOk();
          else if (this.p2pRoom) this.p2pSyncListing();
        })
        .catch(() => {
          mqttDone = true;
          // Keep pool alive so keepalive timer can retry in the background if network recovers.
          checkBothFailed();
        });

      // Channel 2 (parallel fallback): PeerJS WebRTC
      let Peer = null;
      try { Peer = this.ensurePeerJs(); } catch {}
      if (!Peer) {
        peerDone = true;
        checkBothFailed();
        return;
      }

      const peer = new Peer(`${PEER_PREFIX}${code}`, { config: { iceServers: ICE_SERVERS, iceCandidatePoolSize: 2 } });
      this.peer = peer;

      peer.on('open', () => {
        if (this.peer !== peer) return;
        peerOk = true;
        peerDone = true;
        if (!settled) finishOk();
      });

      peer.on('connection', (conn) => this.p2pHandleIncomingConn(conn));

      peer.on('disconnected', () => {
        if (this.peer === peer && !peer.destroyed) {
          setTimeout(() => {
            if (this.peer === peer && !peer.destroyed && peer.disconnected) {
              try { peer.reconnect(); } catch {}
            }
          }, 900);
        }
      });

      peer.on('error', (err) => {
        if (this.peer !== peer) return;
        if (!peerOk) {
          if (err?.type === 'unavailable-id' && !mqttOk && attempt < 4) {
            settled = true;
            clearTimeout(timer);
            this.p2pCreateRoom(name, roundSeconds, selectedAnimeIds, mode, botDifficulty, opts, attempt + 1).then(resolve, reject);
            return;
          }
          peerDone = true;
          try { peer.destroy(); } catch {}
          if (this.peer === peer) this.peer = null;
          checkBothFailed();
        } else if (!this.mqtt?.isOpen()) {
          this.onError?.('Проблема P2P соединения');
        }
      });
    });
  }

  guestSend(msg) {
    if (!msg || typeof msg !== 'object') return;
    const payload = { ...msg, clientId: msg.clientId || this.clientId, routeId: msg.routeId || this.routeId };
    if (this.guestTransport === 'mqtt' && this.mqtt?.isOpen() && this.roomCode) {
      const topic = mqttRoomInSenderTopic(this.roomCode, this.routeId);
      const meta = { routeId: this.routeId, clientId: this.clientId };
      const broadcastAll = msg.type === 'request_state' || msg.type === 'leave' || !this.mqttActiveBroker?.isOpen();
      this.sendChunkedViaMqtt(topic, payload, broadcastAll ? null : this.mqttActiveBroker, meta, broadcastAll);
      return;
    }
    if (this.guestConn?.open) {
      this.sendChunkedViaConn(this.guestConn, payload);
    }
  }

  handleGuestWireMessage(rawMsg, onWelcome, brokerClient = null) {
    const msg = this.guestReassembler.feed(rawMsg);
    if (!msg || typeof msg !== 'object') return;

    if (brokerClient && (msg.type === 'welcome' || msg.type === 'state' || msg.type === 'pong')) {
      this.mqttActiveBroker = brokerClient;
    }
    if (msg.type === 'welcome' || msg.type === 'state' || msg.type === 'avatar_data' || msg.type === 'emoji' || msg.type === 'pong') {
      this.lastHostSeen = Date.now();
      this.hostWarnedOffline = false;
    }

    if (msg.type === 'pong') {
      if (typeof msg.stateSeq === 'number' && msg.stateSeq > this.lastStateSeq && this.roomCode && this.playerId) {
        this.guestSend({ type: 'request_state', playerId: this.playerId, clientId: this.clientId });
      }
      return;
    }

    if (msg.type === 'welcome') {
      this.roomCode = msg.code;
      this.playerId = msg.playerId;
      this.seat = msg.seat;
      if (typeof msg.state?.stateSeq === 'number') {
        this.stateSeqRoom = msg.code;
        this.lastStateSeq = msg.state.stateSeq;
      }
      this.saveSession();
      const hydrated = this.applyAvatarsToState(msg.state);
      onWelcome?.({ code: msg.code, playerId: msg.playerId, seat: msg.seat, state: hydrated });
      this.guestPushMyAvatar();
    } else if (msg.type === 'state') {
      const incomingSeq = typeof msg.state?.stateSeq === 'number' ? msg.state.stateSeq : -1;
      if (!msg.forceSync && incomingSeq >= 0 && this.stateSeqRoom === msg.state?.code && incomingSeq <= this.lastStateSeq) {
        return;
      }
      if (incomingSeq >= 0) {
        this.stateSeqRoom = msg.state?.code || this.roomCode;
        this.lastStateSeq = Math.max(this.lastStateSeq, incomingSeq);
      }
      const hydrated = this.applyAvatarsToState(msg.state);
      const my = hydrated?.players?.find((p) => p?.isYou);
      if (my?.seat) this.seat = my.seat;
      this.onState?.(hydrated);
    } else if (msg.type === 'avatar_data') {
      const safeAv = sanitizeAvatar(msg.dataUrl);
      if (safeAv && msg.avatarKey) {
        this.avatarCache.set(msg.avatarKey, safeAv);
        if (this.roomCode && this.onAvatar) {
          this.onAvatar({ avatarKey: msg.avatarKey, avatar: safeAv });
        }
      }
    } else if (msg.type === 'emoji') {
      this.onEmoji?.(msg.evt);
    } else if (msg.type === 'host_left') {
      const leftCode = this.roomCode;
      this.clearSession(leftCode);
      this.disconnect();
      this.onHostLeft?.(msg.error || 'Хост вышел из комнаты');
    } else if (msg.type === 'kicked') {
      const kickedCode = this.roomCode;
      this.clearSession(kickedCode);
      this.saveKickCooldown(kickedCode, msg.retryAfterSec || 30);
      this.disconnect();
      this.onKicked?.({
        reason: msg.reason || 'Хост исключил вас из лобби',
        retryAfterSec: msg.retryAfterSec || 30
      });
    } else if (msg.type === 'error') {
      if (this.onGuestError && !this.roomCode) {
        this.onGuestError(msg);
      } else {
        this.onError?.(msg.error);
      }
    }
  }

  p2pJoinRoom(code, name, avatar = '') {
    this.destroyPeer();
    const upper = String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    if (upper.length < 4) {
      return Promise.reject(new Error('Введите корректный код комнаты'));
    }
    const existingId = this.loadSession(upper);
    const safeAv = sanitizeAvatar(avatar);
    const avHash = avatarHash(safeAv);
    this.myAvatar = safeAv;
    this.myAvatarHash = avHash;
    if (safeAv && avHash) this.avatarCache.set(avHash, safeAv);
    const safeName = sanitizeName(name, 'Игрок');

    return new Promise((resolve, reject) => {
      let settled = false;
      let mqttAllSettled = false;
      let mqttAnyConnected = false;
      let peerStarted = false;
      let peerOpened = false;
      let peerUnavailable = false;
      let peerErrorMsg = '';
      let retryJoinTimer1 = null;
      let retryJoinTimer2 = null;
      let mqttFallbackTimer = null;
      let overallTimer = null;

      const clearAllTimers = () => {
        if (retryJoinTimer1) { clearTimeout(retryJoinTimer1); retryJoinTimer1 = null; }
        if (retryJoinTimer2) { clearTimeout(retryJoinTimer2); retryJoinTimer2 = null; }
        if (mqttFallbackTimer) { clearTimeout(mqttFallbackTimer); mqttFallbackTimer = null; }
        if (overallTimer) { clearTimeout(overallTimer); overallTimer = null; }
      };

      const finishSuccess = (transportKind, res) => {
        if (settled) return;
        settled = true;
        clearAllTimers();
        this.guestTransport = transportKind;
        this.onGuestError = null;
        if (transportKind === 'mqtt') {
          if (this.guestConn) {
            try { this.guestConn.close(); } catch {}
            this.guestConn = null;
          }
          if (this.peer) {
            try { this.peer.destroy(); } catch {}
            this.peer = null;
          }
          this.startGuestHeartbeat();
        } else {
          if (this.mqttUnsub) {
            try { this.mqttUnsub(); } catch {}
            this.mqttUnsub = null;
          }
          if (this.mqtt) {
            try { this.mqtt.destroy(); } catch {}
            this.mqtt = null;
          }
          this.mqttActiveBroker = null;
        }
        resolve(res);
      };

      const finishReject = (msg) => {
        if (settled) return;
        settled = true;
        clearAllTimers();
        this.onGuestError = null;
        this.destroyPeer();
        reject(new Error(msg));
      };

      const pickFailureMessage = () => {
        if (!mqttAnyConnected && !peerOpened) {
          return 'Не удалось подключиться к онлайн-серверам. Проверьте интернет или попробуйте сменить сеть/VPN.';
        }
        if (peerErrorMsg) return peerErrorMsg;
        return `Комната ${upper} не найдена или хост уже вышел.`;
      };

      this.onGuestError = (errObj) => {
        if (errObj?.code === 'kicked') {
          this.saveKickCooldown(upper, errObj.retryAfterSec || 30);
        }
        finishReject(errObj?.error || 'Ошибка входа в комнату');
      };

      overallTimer = setTimeout(() => {
        finishReject(pickFailureMessage());
      }, 15000);

      const startPeerFallback = () => {
        if (settled || peerStarted) return;
        peerStarted = true;
        let Peer = null;
        try { Peer = this.ensurePeerJs(); } catch {
          if (mqttAllSettled && !mqttAnyConnected) finishReject(pickFailureMessage());
          return;
        }
        const peer = new Peer({ config: { iceServers: ICE_SERVERS, iceCandidatePoolSize: 2 } });
        this.peer = peer;

        peer.on('open', () => {
          peerOpened = true;
          if (settled || this.peer !== peer) return;
          const conn = peer.connect(`${PEER_PREFIX}${upper}`, { reliable: true, serialization: 'json' });
          this.guestConn = conn;

          conn.on('open', () => {
            if (settled) {
              try { conn.close(); } catch {}
              return;
            }
            this.sendChunkedViaConn(conn, {
              type: 'join',
              name: safeName,
              playerId: existingId || undefined,
              clientId: this.clientId,
              routeId: this.routeId
            });
          });

          conn.on('data', (raw) => {
            this.handleGuestWireMessage(raw, (res) => finishSuccess('peer', res));
          });

          conn.on('iceStateChanged', (iceState) => {
            if (settled) return;
            if (iceState === 'failed') {
              peerErrorMsg = `Сеть заблокировала прямое соединение с комнатой ${upper}. Попробуйте сменить сеть или включить VPN.`;
            }
          });

          conn.on('close', () => {
            if (settled && this.guestTransport === 'peer' && this.roomCode && this.guestConn === conn) {
              this.attemptPeerGuestReconnect();
            }
          });

          conn.on('error', () => {
            peerErrorMsg = `Не удалось открыть P2P соединение с комнатой ${upper}.`;
          });
        });

        peer.on('error', (err) => {
          if (settled || this.peer !== peer) return;
          if (err?.type === 'peer-unavailable') {
            peerUnavailable = true;
            peerErrorMsg = `Комната ${upper} не найдена или хост уже вышел.`;
            if (mqttAllSettled && !mqttAnyConnected) finishReject(peerErrorMsg);
          } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err?.type)) {
            if (mqttAllSettled && !mqttAnyConnected) finishReject(pickFailureMessage());
          }
        });
      };

      // Primary channel: concurrent multi-broker WSS MQTT pool (works across ISPs, phones, LTE/5G, CGNAT, and PCs)
      const mqtt = new MqttBrokerPool(undefined, { autoReconnect: true });
      this.mqtt = mqtt;
      const outTopic = mqttRoomOutTopic(upper, this.routeId);
      const inSenderTopic = mqttRoomInSenderTopic(upper, this.routeId);
      const joinMsg = {
        type: 'join',
        name: safeName,
        playerId: existingId || undefined,
        clientId: this.clientId,
        routeId: this.routeId
      };
      mqtt.subscriptions.add(outTopic);

      this.mqttUnsub = mqtt.addMessageHandler((topic, raw, client) => {
        if (topic !== outTopic) return;
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch { return; }
        this.handleGuestWireMessage(parsed, (res) => finishSuccess('mqtt', res), client);
      });

      mqtt.onClientState = (st, client) => {
        if (this.mqtt !== mqtt || !settled || this.guestTransport !== 'mqtt') return;
        if ((st === 'open' || st === 'reconnect') && this.roomCode && this.playerId) {
          client.subscribe(outTopic, 2200).then((ok) => {
            if (ok && this.mqtt === mqtt && this.roomCode && this.playerId) {
              client.publish(inSenderTopic, {
                type: 'request_state',
                playerId: this.playerId,
                clientId: this.clientId,
                routeId: this.routeId
              });
            }
          });
        }
      };

      mqttFallbackTimer = setTimeout(() => {
        if (!settled) startPeerFallback();
      }, 2800);

      const sendJoinOn = async (client) => {
        if (settled || this.mqtt !== mqtt || mqtt.destroyed || !client.isOpen()) return;
        const ok = await client.subscribe(outTopic, 2200);
        if (!ok || settled || this.mqtt !== mqtt || mqtt.destroyed || !client.isOpen()) return;
        client.publish(inSenderTopic, joinMsg);
      };

      retryJoinTimer1 = setTimeout(() => {
        if (!settled && this.mqtt === mqtt && mqtt.isOpen()) {
          mqtt.publishAll(inSenderTopic, joinMsg);
        }
      }, 1500);

      retryJoinTimer2 = setTimeout(() => {
        if (!settled && this.mqtt === mqtt && mqtt.isOpen()) {
          mqtt.publishAll(inSenderTopic, joinMsg);
        }
      }, 3500);

      mqtt.connectParallel(5000, {
        onEachConnect: (client) => {
          mqttAnyConnected = true;
          sendJoinOn(client);
        },
        onAllSettled: (openCnt) => {
          mqttAllSettled = true;
          if (openCnt === 0 && !settled) {
            if (peerUnavailable) {
              finishReject(peerErrorMsg);
            } else {
              startPeerFallback();
            }
          }
        }
      }).catch(() => {
        mqttAllSettled = true;
        if (!settled) startPeerFallback();
      });
    });
  }
}
