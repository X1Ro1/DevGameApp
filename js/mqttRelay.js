// Lightweight WebSocket MQTT 3.1.1 client and multi-broker pool for serverless lobby discovery and room relay.
// Zero dependencies, browser-native WebSocket + TextEncoder/TextDecoder.

const TEXT_ENC = new TextEncoder();
const TEXT_DEC = new TextDecoder();

// Independent public anonymous WSS MQTT brokers across different providers and regions.
// Connecting concurrently lets players behind different ISPs/firewalls still meet on any shared broker.
export const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
  'wss://broker-cn.emqx.io:8084/mqtt'
];

export const MQTT_TOPIC_PREFIX = 'dotn_ab_v1';

function encodeVarLen(len) {
  const bytes = [];
  let n = len;
  do {
    let d = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) d |= 128;
    bytes.push(d);
  } while (n > 0);
  return bytes;
}

function encodeUtf8Str(str) {
  const b = TEXT_ENC.encode(String(str ?? ''));
  return [(b.length >> 8) & 255, b.length & 255, ...b];
}

function buildPacket(firstByte, bodyBytes) {
  const vl = encodeVarLen(bodyBytes.length);
  const out = new Uint8Array(1 + vl.length + bodyBytes.length);
  out[0] = firstByte;
  out.set(vl, 1);
  out.set(bodyBytes, 1 + vl.length);
  return out;
}

function pktConnect(clientId, keepAliveSec = 25) {
  const vh = [
    0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, // "MQTT"
    0x04, // protocol level 3.1.1
    0x02, // CleanSession
    (keepAliveSec >> 8) & 255,
    keepAliveSec & 255
  ];
  const pl = encodeUtf8Str(clientId);
  return buildPacket(0x10, [...vh, ...pl]);
}

function pktSubscribe(pid, topics) {
  const body = [(pid >> 8) & 255, pid & 255];
  for (const t of topics) {
    body.push(...encodeUtf8Str(t), 0x00); // QoS 0
  }
  return buildPacket(0x82, body);
}

function pktUnsubscribe(pid, topics) {
  const body = [(pid >> 8) & 255, pid & 255];
  for (const t of topics) {
    body.push(...encodeUtf8Str(t));
  }
  return buildPacket(0xa2, body);
}

function pktPublish(topic, payloadStr, retain = false) {
  const tb = encodeUtf8Str(topic);
  const pb = TEXT_ENC.encode(payloadStr);
  const body = new Uint8Array(tb.length + pb.length);
  body.set(tb, 0);
  body.set(pb, tb.length);
  return buildPacket(retain ? 0x31 : 0x30, body);
}

const PKT_PINGREQ = new Uint8Array([0xc0, 0x00]);
const PKT_DISCONNECT = new Uint8Array([0xe0, 0x00]);

function concatBytes(a, b) {
  if (!a || a.length === 0) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export class MqttRelayClient {
  constructor(url = MQTT_BROKERS[0]) {
    this.url = Array.isArray(url) ? (url[0] || MQTT_BROKERS[0]) : (url || MQTT_BROKERS[0]);
    this.ws = null;
    this.connected = false;
    this.everConnected = false;
    this.destroyed = false;
    this.connecting = false;
    this.autoReconnect = true;
    this.lastError = '';
    this.clientId = `ab_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36).slice(-4)}`;
    this.pidSeq = 1;
    this.rxBuf = new Uint8Array(0);
    this.subscriptions = new Set();
    this.pendingSubAcks = new Map(); // pid -> resolve
    this.handlers = new Set(); // fn(topic, payload, client)
    this.onStateChange = null;
    this.pingTimer = null;
    this.reconnectTimer = null;
    this.connectPromise = null;
    this.reconnectAttempts = 0;
  }

  nextPid() {
    this.pidSeq = (this.pidSeq % 65000) + 1;
    return this.pidSeq;
  }

  isOpen() {
    return this.connected && this.ws && this.ws.readyState === 1;
  }

  addMessageHandler(fn) {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }

  connect(timeoutMs = 5500) {
    if (this.destroyed) return Promise.reject(new Error('MQTT relay destroyed'));
    if (this.isOpen()) return Promise.resolve(this);
    if (this.connectPromise) return this.connectPromise;

    this.connecting = true;
    this.lastError = '';

    this.connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok, err) => {
        if (settled) return;
        settled = true;
        this.connecting = false;
        this.connectPromise = null;
        clearTimeout(timer);
        if (ok) resolve(this);
        else {
          this.lastError = err?.message || 'MQTT connect failed';
          reject(err || new Error(this.lastError));
        }
      };

      const timer = setTimeout(() => {
        try { ws?.close(); } catch {}
        done(false, new Error('MQTT connect timeout'));
      }, timeoutMs);

      let ws;
      try {
        const WS = typeof WebSocket !== 'undefined' ? WebSocket : null;
        if (!WS) return done(false, new Error('WebSocket unavailable'));
        ws = new WS(this.url, 'mqtt');
      } catch (e) {
        return done(false, e);
      }

      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      this.rxBuf = new Uint8Array(0);

      ws.onopen = () => {
        if (this.ws !== ws || this.destroyed) {
          try { ws.close(); } catch {}
          return done(false, new Error('MQTT aborted'));
        }
        try {
          ws.send(pktConnect(this.clientId, 25));
        } catch (e) {
          done(false, e);
        }
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        try {
          const chunk = ev.data instanceof ArrayBuffer
            ? new Uint8Array(ev.data)
            : (ev.data?.buffer ? new Uint8Array(ev.data.buffer, ev.data.byteOffset || 0, ev.data.byteLength || ev.data.length || 0) : new Uint8Array(0));
          this.handleBytes(chunk, (code) => {
            if (code === 0) {
              const wasReconnect = this.everConnected;
              this.connected = true;
              this.everConnected = true;
              this.reconnectAttempts = 0;
              this.startPing();
              this.resubscribeAll();
              this.onStateChange?.(wasReconnect ? 'reconnect' : 'open', this);
              done(true);
            } else {
              try { ws.close(); } catch {}
              done(false, new Error(`MQTT connack ${code}`));
            }
          });
        } catch {}
      };

      ws.onerror = () => {
        if (!settled) done(false, new Error('MQTT socket error'));
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
          this.connected = false;
          this.stopPing();
          for (const res of this.pendingSubAcks.values()) res(false);
          this.pendingSubAcks.clear();
          this.onStateChange?.('close', this);
          if (!settled) {
            done(false, new Error('MQTT socket closed'));
          } else if (!this.destroyed && this.autoReconnect && this.subscriptions.size > 0) {
            this.scheduleReconnect();
          }
        }
      };
    });

    return this.connectPromise;
  }

  handleBytes(chunk, onConnAck) {
    this.rxBuf = concatBytes(this.rxBuf, chunk);
    while (this.rxBuf.length >= 2) {
      const header = this.rxBuf[0];
      const type = header >> 4;
      let idx = 1;
      let mul = 1;
      let remLen = 0;
      let complete = false;
      while (idx < this.rxBuf.length) {
        const b = this.rxBuf[idx++];
        remLen += (b & 0x7f) * mul;
        mul *= 128;
        if ((b & 0x80) === 0) {
          complete = true;
          break;
        }
        if (mul > 128 * 128 * 128) {
          // Corrupt framing; reset buffer
          this.rxBuf = new Uint8Array(0);
          return;
        }
      }
      if (!complete || this.rxBuf.length < idx + remLen) break;

      const payload = this.rxBuf.subarray(idx, idx + remLen);
      this.rxBuf = this.rxBuf.subarray(idx + remLen);

      if (type === 2 && payload.length >= 2) {
        onConnAck?.(payload[1]);
      } else if (type === 9 && payload.length >= 2) {
        const pid = (payload[0] << 8) | payload[1];
        const fn = this.pendingSubAcks.get(pid);
        if (fn) {
          this.pendingSubAcks.delete(pid);
          fn(true);
        }
      } else if (type === 3 && payload.length >= 2) {
        const qos = (header >> 1) & 0x03;
        const tLen = (payload[0] << 8) | payload[1];
        let pos = 2 + tLen;
        if (pos > payload.length) continue;
        const topic = TEXT_DEC.decode(payload.subarray(2, pos));
        if (qos > 0) pos += 2; // skip packet identifier if any
        if (pos > payload.length) continue;
        const text = TEXT_DEC.decode(payload.subarray(pos));
        for (const fn of [...this.handlers]) {
          try { fn(topic, text, this); } catch {}
        }
      }
      // type 13 = PINGRESP (ignore)
    }
  }

  startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (this.isOpen()) {
        try { this.ws.send(PKT_PINGREQ); } catch {}
      }
    }, 15000);
  }

  stopPing() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  scheduleReconnect() {
    if (this.destroyed || !this.autoReconnect || this.reconnectTimer || this.connecting || this.isOpen()) return;
    this.reconnectAttempts = Math.min(6, this.reconnectAttempts + 1);
    const delay = Math.min(9000, 750 * Math.pow(1.45, this.reconnectAttempts - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed && this.autoReconnect && !this.isOpen() && this.subscriptions.size > 0) {
        this.connect(5500).catch(() => this.scheduleReconnect());
      }
    }, delay);
  }

  reconnectNow() {
    if (this.destroyed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (!this.isOpen() && !this.connecting) {
      this.connect(5000).catch(() => this.scheduleReconnect());
    }
  }

  resubscribeAll() {
    if (!this.isOpen() || this.subscriptions.size === 0) return;
    const topics = [...this.subscriptions];
    try {
      this.ws.send(pktSubscribe(this.nextPid(), topics));
    } catch {}
  }

  subscribe(topicOrList, waitMs = 2500) {
    const list = (Array.isArray(topicOrList) ? topicOrList : [topicOrList]).filter(Boolean);
    if (!list.length) return Promise.resolve(true);
    for (const t of list) this.subscriptions.add(t);
    if (!this.isOpen()) return Promise.resolve(false);
    const pid = this.nextPid();
    return new Promise((resolve) => {
      const tm = setTimeout(() => {
        this.pendingSubAcks.delete(pid);
        resolve(false);
      }, waitMs);
      this.pendingSubAcks.set(pid, (ok) => {
        clearTimeout(tm);
        resolve(ok);
      });
      try {
        this.ws.send(pktSubscribe(pid, list));
      } catch {
        clearTimeout(tm);
        this.pendingSubAcks.delete(pid);
        resolve(false);
      }
    });
  }

  unsubscribe(topicOrList) {
    const list = (Array.isArray(topicOrList) ? topicOrList : [topicOrList]).filter(Boolean);
    for (const t of list) this.subscriptions.delete(t);
    if (!this.isOpen() || !list.length) return;
    try {
      this.ws.send(pktUnsubscribe(this.nextPid(), list));
    } catch {}
  }

  publish(topic, payload, retain = false) {
    if (!this.isOpen() || !topic) return false;
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    try {
      this.ws.send(pktPublish(topic, text, retain));
      return true;
    } catch {
      return false;
    }
  }

  destroy() {
    this.destroyed = true;
    this.autoReconnect = false;
    this.stopPing();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.subscriptions.clear();
    this.handlers.clear();
    for (const res of this.pendingSubAcks.values()) res(false);
    this.pendingSubAcks.clear();
    if (this.ws) {
      try {
        if (this.ws.readyState === 1) this.ws.send(PKT_DISCONNECT);
        this.ws.close();
      } catch {}
      this.ws = null;
    }
    this.connected = false;
  }
}

// Concurrent multi-broker pool: connects to all reachable brokers in parallel so players on different ISPs
// can discover and play via any broker they have in common.
export class MqttBrokerPool {
  constructor(urls = MQTT_BROKERS, { autoReconnect = true } = {}) {
    const list = Array.isArray(urls) && urls.length ? urls : MQTT_BROKERS;
    this.urls = [...new Set(list)];
    this.destroyed = false;
    this.autoReconnect = autoReconnect;
    this.subscriptions = new Set();
    this.handlers = new Set(); // fn(topic, text, client)
    this.onClientState = null; // fn(state, client)
    this.clients = this.urls.map((url) => {
      const c = new MqttRelayClient(url);
      c.autoReconnect = autoReconnect;
      c.addMessageHandler((topic, text, client) => {
        for (const fn of [...this.handlers]) {
          try { fn(topic, text, client); } catch {}
        }
      });
      c.onStateChange = (state, client) => {
        if (this.destroyed) return;
        if ((state === 'open' || state === 'reconnect') && this.subscriptions.size > 0) {
          client.subscribe([...this.subscriptions], 2500);
        }
        this.onClientState?.(state, client);
      };
      return c;
    });
  }

  getOpenClients() {
    return this.clients.filter((c) => c.isOpen());
  }

  openCount() {
    return this.getOpenClients().length;
  }

  totalCount() {
    return this.clients.length;
  }

  isOpen() {
    return this.openCount() > 0;
  }

  addMessageHandler(fn) {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }

  // Starts connecting to every broker in parallel.
  // Resolves as soon as the first broker connects; remaining brokers keep connecting in the background.
  // onEachConnect(client) fires for every broker that connects, onEachSettled() fires when all initial attempts finish.
  connectParallel(timeoutMs = 5000, { onEachConnect = null, onAllSettled = null } = {}) {
    if (this.destroyed) return Promise.reject(new Error('MQTT pool destroyed'));
    if (this.isOpen()) {
      for (const c of this.getOpenClients()) onEachConnect?.(c);
      onAllSettled?.(this.openCount(), this.totalCount());
      return Promise.resolve(this.getOpenClients()[0]);
    }

    return new Promise((resolve, reject) => {
      let resolved = false;
      let remaining = this.clients.length;

      const checkDone = () => {
        remaining -= 1;
        if (remaining <= 0) {
          const open = this.openCount();
          onAllSettled?.(open, this.totalCount());
          if (!resolved) {
            reject(new Error('Не удалось подключиться ни к одному онлайн-серверу'));
          }
        }
      };

      for (const c of this.clients) {
        c.connect(timeoutMs)
          .then(() => {
            if (this.destroyed) return;
            onEachConnect?.(c);
            if (!resolved) {
              resolved = true;
              resolve(c);
            }
          })
          .catch(() => {})
          .finally(() => {
            if (!this.destroyed) checkDone();
          });
      }
    });
  }

  // Waits until all broker connect attempts either open or fail/timeout.
  async connectAll(timeoutMs = 4500, { onEachConnect = null } = {}) {
    if (this.destroyed) return 0;
    await Promise.all(
      this.clients.map((c) =>
        c.connect(timeoutMs)
          .then(() => {
            if (this.destroyed) return;
            onEachConnect?.(c);
          })
          .catch(() => {})
      )
    );
    return this.openCount();
  }

  reconnectNow() {
    if (this.destroyed) return;
    for (const c of this.clients) {
      if (!c.isOpen()) c.reconnectNow();
    }
  }

  async subscribe(topicOrList, waitMs = 2500) {
    const list = (Array.isArray(topicOrList) ? topicOrList : [topicOrList]).filter(Boolean);
    if (!list.length) return true;
    for (const t of list) this.subscriptions.add(t);
    const open = this.getOpenClients();
    if (!open.length) return false;
    const results = await Promise.all(open.map((c) => c.subscribe(list, waitMs)));
    return results.some(Boolean);
  }

  unsubscribe(topicOrList) {
    const list = (Array.isArray(topicOrList) ? topicOrList : [topicOrList]).filter(Boolean);
    for (const t of list) this.subscriptions.delete(t);
    if (!list.length) return;
    for (const c of this.clients) c.unsubscribe(list);
  }

  publishAll(topic, payload, retain = false) {
    if (!topic) return 0;
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
    let sent = 0;
    for (const c of this.getOpenClients()) {
      if (c.publish(topic, text, retain)) sent += 1;
    }
    return sent;
  }

  publishOn(client, topic, payload, retain = false) {
    if (client && client.isOpen()) {
      return client.publish(topic, payload, retain);
    }
    return this.publishAll(topic, payload, retain) > 0;
  }

  destroy() {
    this.destroyed = true;
    this.subscriptions.clear();
    this.handlers.clear();
    this.onClientState = null;
    for (const c of this.clients) {
      try { c.destroy(); } catch {}
    }
  }
}

// Safe JSON chunking helper (keeps every wire frame <= ~12 KB UTF-8 even for Cyrillic payloads)
export const WIRE_CHUNK_SIZE = 6000;

export function makeChunkPackets(obj, seqId, meta = null) {
  const json = JSON.stringify(obj);
  if (json.length <= WIRE_CHUNK_SIZE) return [obj];
  const total = Math.ceil(json.length / WIRE_CHUNK_SIZE);
  const id = seqId || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const packets = [];
  for (let i = 0; i < total; i++) {
    const pkt = {
      _abChunk: 1,
      id,
      idx: i,
      total,
      data: json.slice(i * WIRE_CHUNK_SIZE, (i + 1) * WIRE_CHUNK_SIZE)
    };
    if (meta && typeof meta === 'object') {
      if (meta.routeId) pkt.routeId = meta.routeId;
      if (meta.clientId) pkt.clientId = meta.clientId;
    }
    packets.push(pkt);
  }
  return packets;
}

export class ChunkReassembler {
  constructor() {
    this.buckets = new Map(); // id -> { total, parts, received, ts }
  }

  cleanup() {
    const now = Date.now();
    for (const [id, b] of this.buckets.entries()) {
      if (now - b.ts > 30000) this.buckets.delete(id);
    }
  }

  feed(msg) {
    if (!msg || typeof msg !== 'object') return null;
    if (!msg._abChunk) return msg;
    const { id, idx, total, data } = msg;
    if (!id || typeof idx !== 'number' || typeof total !== 'number' || total < 1 || total > 128 || typeof data !== 'string') {
      return null;
    }
    if (this.buckets.size > 32) this.cleanup();
    let bucket = this.buckets.get(id);
    if (!bucket) {
      bucket = { total, parts: new Array(total), received: 0, ts: Date.now() };
      this.buckets.set(id, bucket);
    }
    bucket.ts = Date.now();
    if (idx >= 0 && idx < bucket.total && bucket.parts[idx] === undefined) {
      bucket.parts[idx] = data;
      bucket.received += 1;
    }
    if (bucket.received === bucket.total) {
      this.buckets.delete(id);
      try {
        return JSON.parse(bucket.parts.join(''));
      } catch {
        return null;
      }
    }
    return null;
  }

  clear() {
    this.buckets.clear();
  }
}
