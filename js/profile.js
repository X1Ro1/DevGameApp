// Browser-local player profile (persisted in localStorage, stats are permanent)

const STORAGE_KEY = 'animeBattleProfile_v1';
const LEGACY_NAME_KEY = 'animeBattleName';
export const MAX_NICK_CHANGES = 3;
export const NICK_MIN_LEN = 3;
export const NICK_MAX_LEN = 12;
export const MAX_RECENT_MATCHES = 200;
export const MAX_AVATAR_BYTES = 45000;
const MAX_RECORDED_KEYS = 250;
const NICK_ALLOWED_RE = /^[A-Za-zА-Яа-яЁё0-9]+(?: [A-Za-zА-Яа-яЁё0-9]+)*$/;
const AVATAR_DATA_RE = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

const YKT_FORMATTER = (() => {
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      timeZone: 'Asia/Yakutsk',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  } catch {
    return null;
  }
})();

export function formatMatchDateYakutsk(date = new Date()) {
  if (YKT_FORMATTER) {
    const parts = {};
    for (const p of YKT_FORMATTER.formatToParts(date)) {
      if (p.type !== 'literal') parts[p.type] = p.value;
    }
    if (parts.day && parts.month && parts.year && parts.hour && parts.minute) {
      const hh = parts.hour === '24' ? '00' : parts.hour;
      return `${hh}:${parts.minute} ${parts.day}.${parts.month}.${parts.year}`;
    }
  }
  // Fallback manual UTC+9 offset if Intl timeZone is unavailable
  const ykt = new Date(date.getTime() + 9 * 3600 * 1000);
  const dd = String(ykt.getUTCDate()).padStart(2, '0');
  const mm = String(ykt.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = ykt.getUTCFullYear();
  const hh = String(ykt.getUTCHours()).padStart(2, '0');
  const mi = String(ykt.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mi} ${dd}.${mm}.${yyyy}`;
}

export function validateNickname(rawName) {
  const normalized = String(rawName ?? '').replace(/\s+/g, ' ').trim();
  if (normalized.length < NICK_MIN_LEN) {
    return { ok: false, error: `Никнейм должен быть не короче ${NICK_MIN_LEN} символов` };
  }
  if (normalized.length > NICK_MAX_LEN) {
    return { ok: false, error: `Никнейм должен быть не длиннее ${NICK_MAX_LEN} символов` };
  }
  if (!NICK_ALLOWED_RE.test(normalized)) {
    return { ok: false, error: 'Запрещены спецсимволы и эмоджи. Можно только буквы и цифры' };
  }
  return { ok: true, value: normalized };
}

function defaultProfile() {
  let legacyName = '';
  try {
    legacyName = localStorage.getItem(LEGACY_NAME_KEY) || '';
  } catch {}
  return {
    nickname: String(legacyName).trim().slice(0, 20),
    avatar: '',
    nickChangesUsed: 0,
    onlineWins: 0,
    onlineLosses: 0,
    onlineStreak: 0,
    onlineBestStreak: 0,
    botWins: 0,
    botLosses: 0,
    teamWins: 0,
    teamLosses: 0,
    siegeWins: 0,
    siegeLosses: 0,
    bestWinRating: 0,
    recentMatches: [],
    recordedKeys: []
  };
}

function readProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProfile();
    const parsed = JSON.parse(raw);
    const usedRaw = Number(parsed.nickChangesUsed);
    const rawAvatar = typeof parsed.avatar === 'string' && AVATAR_DATA_RE.test(parsed.avatar) && parsed.avatar.length <= MAX_AVATAR_BYTES
      ? parsed.avatar
      : '';
    // Preserve ALL existing stats, match history and saved nickname untouched when migrating
    return {
      ...defaultProfile(),
      ...parsed,
      avatar: rawAvatar,
      siegeWins: Number(parsed.siegeWins) || 0,
      siegeLosses: Number(parsed.siegeLosses) || 0,
      nickChangesUsed: Number.isFinite(usedRaw) && usedRaw >= 0 ? Math.min(MAX_NICK_CHANGES, Math.floor(usedRaw)) : 0,
      recentMatches: Array.isArray(parsed.recentMatches) ? parsed.recentMatches.slice(0, MAX_RECENT_MATCHES) : [],
      recordedKeys: Array.isArray(parsed.recordedKeys) ? parsed.recordedKeys.slice(-MAX_RECORDED_KEYS) : []
    };
  } catch {
    return defaultProfile();
  }
}

let cached = readProfile();
let profileRev = 1;

function persist() {
  profileRev += 1;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cached));
    if (cached.nickname) {
      localStorage.setItem(LEGACY_NAME_KEY, cached.nickname);
    } else {
      localStorage.removeItem(LEGACY_NAME_KEY);
    }
  } catch {}
}

export function getProfile() {
  return cached;
}

export function getProfileRevision() {
  return profileRev;
}

export function getRemainingNickChanges() {
  return Math.max(0, MAX_NICK_CHANGES - (cached.nickChangesUsed || 0));
}

export function getDisplayNickname(fallback = 'Игрок') {
  return cached.nickname || fallback;
}

export function getAvatar() {
  return cached.avatar || '';
}

export function sanitizeAvatarDataUrl(raw) {
  if (typeof raw !== 'string') return '';
  if (!AVATAR_DATA_RE.test(raw) || raw.length > MAX_AVATAR_BYTES) return '';
  return raw;
}

export function setAvatar(dataUrl) {
  const safe = sanitizeAvatarDataUrl(dataUrl);
  if (dataUrl && !safe) {
    return { ok: false, error: 'Неподходящий формат или слишком большой размер аватарки' };
  }
  cached.avatar = safe;
  persist();
  return { ok: true, avatar: safe };
}

export async function processAvatarFile(file) {
  if (!file || !String(file.type || '').startsWith('image/')) {
    throw new Error('Выберите изображение (PNG, JPG или WebP)');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Файл слишком большой (максимум 12 МБ)');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      el.src = objectUrl;
    });
    const size = 144;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    const side = Math.min(sw, sh);
    const sx = Math.floor((sw - side) / 2);
    const sy = Math.floor((sh - side) / 2);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

    let out = canvas.toDataURL('image/webp', 0.80);
    if (!out.startsWith('data:image/webp') || out.length > MAX_AVATAR_BYTES) {
      out = canvas.toDataURL('image/jpeg', 0.78);
    }
    if (out.length > MAX_AVATAR_BYTES) {
      out = canvas.toDataURL('image/jpeg', 0.56);
    }
    if (out.length > MAX_AVATAR_BYTES) {
      throw new Error('Не удалось сжать изображение для сохранения');
    }
    return out;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function setNickname(rawName) {
  const check = validateNickname(rawName);
  if (!check.ok) {
    return {
      ok: false,
      changed: false,
      error: check.error,
      nickname: cached.nickname,
      remaining: getRemainingNickChanges()
    };
  }
  const value = check.value;
  if (value === cached.nickname) {
    return {
      ok: true,
      changed: false,
      nickname: cached.nickname,
      remaining: getRemainingNickChanges()
    };
  }
  // Only count as a rename if player already had a saved nickname
  if (cached.nickname) {
    if (getRemainingNickChanges() <= 0) {
      return {
        ok: false,
        changed: false,
        error: `Лимит смены никнейма исчерпан (${MAX_NICK_CHANGES} из ${MAX_NICK_CHANGES})`,
        nickname: cached.nickname,
        remaining: 0
      };
    }
    cached.nickChangesUsed = Math.min(MAX_NICK_CHANGES, (cached.nickChangesUsed || 0) + 1);
  }
  cached.nickname = value;
  persist();
  return {
    ok: true,
    changed: true,
    nickname: value,
    remaining: getRemainingNickChanges()
  };
}

export function formatWinrate(wins, losses) {
  const total = wins + losses;
  if (total <= 0) return '0%';
  return `${Math.round((wins / total) * 100)}%`;
}

export function recordMatch({ key, mode, opponent, won, score, rating }) {
  const dedupeKey = String(key || `${mode}_${Date.now()}`);
  if (cached.recordedKeys.includes(dedupeKey)) {
    return false;
  }
  cached.recordedKeys.push(dedupeKey);
  if (cached.recordedKeys.length > MAX_RECORDED_KEYS) {
    cached.recordedKeys = cached.recordedKeys.slice(-MAX_RECORDED_KEYS);
  }

  const isOnline = mode === 'online';
  const isTeam = mode === 'team';
  const isSiege = mode === 'siege';
  if (isOnline) {
    if (won) {
      cached.onlineWins += 1;
      cached.onlineStreak += 1;
      cached.onlineBestStreak = Math.max(cached.onlineBestStreak, cached.onlineStreak);
    } else {
      cached.onlineLosses += 1;
      cached.onlineStreak = 0;
    }
  } else if (isSiege) {
    if (won) cached.siegeWins = (cached.siegeWins || 0) + 1;
    else cached.siegeLosses = (cached.siegeLosses || 0) + 1;
  } else if (isTeam) {
    if (won) cached.teamWins += 1;
    else cached.teamLosses += 1;
  } else {
    if (won) cached.botWins += 1;
    else cached.botLosses += 1;
  }

  if (won && Number(rating) > cached.bestWinRating) {
    cached.bestWinRating = Number(rating);
  }

  const now = new Date();
  cached.recentMatches.unshift({
    mode: isOnline ? 'Онлайн' : isSiege ? 'Защита' : isTeam ? '2 на 2' : 'Бот',
    opponent: String(opponent || 'Соперник').slice(0, 34),
    won: Boolean(won),
    score: String(score || ''),
    rating: Number(rating || 0),
    date: formatMatchDateYakutsk(now),
    ts: now.getTime()
  });
  cached.recentMatches = cached.recentMatches.slice(0, MAX_RECENT_MATCHES);
  persist();
  return true;
}
