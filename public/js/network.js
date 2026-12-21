export class NetworkClient {
  constructor() {
    this.roomCode = null;
    this.playerId = null;
    this.seat = null;
    this.source = null;
    this.onState = null;
    this.onEmoji = null;
    this.onError = null;
  }

  saveSession() {
    if (this.roomCode && this.playerId) {
      sessionStorage.setItem(`ab_session_${this.roomCode}`, this.playerId);
    }
  }

  loadSession(code) {
    return sessionStorage.getItem(`ab_session_${code.toUpperCase()}`);
  }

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
    const data = await this.post('/api/rooms', { name, roundSeconds, selectedAnimeIds });
    this.roomCode = data.code;
    this.playerId = data.playerId;
    this.seat = data.seat;
    this.saveSession();
    this.connectStream();
    return data;
  }

  async getRoomInfo(code) {
    const resp = await fetch(`/api/rooms/${encodeURIComponent(code.toUpperCase())}/info`);
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || 'Комната не найдена');
    return data;
  }

  async joinRoom(code, name) {
    const upper = code.toUpperCase();
    const existingId = this.loadSession(upper);
    const data = await this.post(`/api/rooms/${encodeURIComponent(upper)}/join`, {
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
    const url = `/api/rooms/${encodeURIComponent(this.roomCode)}/stream?playerId=${encodeURIComponent(this.playerId)}`;
    const es = new EventSource(url);
    es.addEventListener('state', (ev) => {
      try {
        const state = JSON.parse(ev.data);
        this.onState?.(state);
      } catch {}
    });
    es.addEventListener('emoji', (ev) => {
      try {
        const evt = JSON.parse(ev.data);
        this.onEmoji?.(evt);
      } catch {}
    });
    es.onerror = () => {
      // Browser EventSource auto-reconnects automatically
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

  disconnect() {
    this.closeStream();
    this.roomCode = null;
    this.playerId = null;
    this.seat = null;
  }

  async updateSettings(settings) {
    if (!this.roomCode) return;
    return this.post(`/api/rooms/${this.roomCode}/settings`, { playerId: this.playerId, ...settings });
  }

  async startMatch() {
    if (!this.roomCode) return;
    return this.post(`/api/rooms/${this.roomCode}/start`, { playerId: this.playerId });
  }

  async pickCategory(category) {
    if (!this.roomCode) return;
    return this.post(`/api/rooms/${this.roomCode}/pick`, { playerId: this.playerId, category });
  }

  async sendEmoji(emoji) {
    if (!this.roomCode) return;
    return this.post(`/api/rooms/${this.roomCode}/emoji`, { playerId: this.playerId, emoji });
  }

  async requestRematch() {
    if (!this.roomCode) return;
    return this.post(`/api/rooms/${this.roomCode}/rematch`, { playerId: this.playerId });
  }
}
