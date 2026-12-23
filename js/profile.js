// Simple browser-local player profile (persisted in localStorage)

const STORAGE_KEY = 'animeBattleProfile_v1';
const LEGACY_NAME_KEY = 'animeBattleName';

function defaultProfile() {
  let legacyName = '';
  try {
    legacyName = localStorage.getItem(LEGACY_NAME_KEY) || '';
  } catch {}
  return {
    nickname: String(legacyName).trim().slice(0, 20),
    onlineWins: 0,
    onlineLosses: 0,
    onlineStreak: 0,
    onlineBestStreak: 0,
    botWins: 0,
    botLosses: 0,
    teamWins: 0,
    teamLosses: 0,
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
    return {
      ...defaultProfile(),
      ...parsed,
      recentMatches: Array.isArray(parsed.recentMatches) ? parsed.recentMatches.slice(0, 10) : [],
      recordedKeys: Array.isArray(parsed.recordedKeys) ? parsed.recordedKeys.slice(-40) : []
    };
  } catch {
    return defaultProfile();
  }
}

let cached = readProfile();

function persist() {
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

export function getDisplayNickname(fallback = 'Игрок') {
  return cached.nickname || fallback;
}

export function setNickname(rawName) {
  const clean = String(rawName ?? '').replace(/[<>]/g, '').trim().slice(0, 20);
  cached.nickname = clean;
  persist();
  return clean;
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
  if (cached.recordedKeys.length > 40) {
    cached.recordedKeys = cached.recordedKeys.slice(-40);
  }

  const isOnline = mode === 'online';
  const isTeam = mode === 'team';
  if (isOnline) {
    if (won) {
      cached.onlineWins += 1;
      cached.onlineStreak += 1;
      cached.onlineBestStreak = Math.max(cached.onlineBestStreak, cached.onlineStreak);
    } else {
      cached.onlineLosses += 1;
      cached.onlineStreak = 0;
    }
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
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  cached.recentMatches.unshift({
    mode: isOnline ? 'Онлайн' : isTeam ? '2 на 2' : 'Бот',
    opponent: String(opponent || 'Соперник').slice(0, 20),
    won: Boolean(won),
    score: String(score || ''),
    rating: Number(rating || 0),
    date: `${dd}.${mm}`
  });
  cached.recentMatches = cached.recentMatches.slice(0, 10);
  persist();
  return true;
}

export function resetProfileStats() {
  const keepName = cached.nickname;
  cached = defaultProfile();
  cached.nickname = keepName;
  persist();
  return cached;
}
