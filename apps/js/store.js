/**
 * Persistent personal library store (localStorage).
 * Saves Favorite Songs, Listening History, Shuffle & Repeat mode.
 */

const STORAGE_KEY = 'am_glass_store_v1';

const defaultState = {
  favorites: [], // array of videoIds
  history: [],   // array of track objects (most recent first, max 30)
  shuffle: false,
  repeat: 'off', // 'off' | 'all' | 'one'
};

let state = loadState();
const listeners = new Set();

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...defaultState };
    const parsed = JSON.parse(raw);
    return {
      favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
      shuffle: Boolean(parsed.shuffle),
      repeat: ['off', 'all', 'one'].includes(parsed.repeat) ? parsed.repeat : 'off',
    };
  } catch (_) {
    return { ...defaultState };
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (_) {}
}

function emit() {
  saveState();
  for (const fn of listeners) fn(state);
}

export function getStore() {
  return state;
}

export function subscribeStore(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isFavorite(videoId) {
  return state.favorites.includes(videoId);
}

export function toggleFavorite(videoId) {
  if (!videoId) return false;
  if (state.favorites.includes(videoId)) {
    state.favorites = state.favorites.filter((id) => id !== videoId);
    emit();
    return false;
  }
  state.favorites = [videoId, ...state.favorites];
  emit();
  return true;
}

export function recordHistory(track) {
  if (!track || !track.id) return;
  state.history = [
    { ...track, playedAt: Date.now() },
    ...state.history.filter((t) => t.id !== track.id),
  ].slice(0, 30);
  emit();
}

export function clearHistory() {
  state.history = [];
  emit();
}

export function toggleShuffle() {
  state.shuffle = !state.shuffle;
  emit();
  return state.shuffle;
}

export function cycleRepeat() {
  const order = ['off', 'all', 'one'];
  state.repeat = order[(order.indexOf(state.repeat) + 1) % order.length];
  emit();
  return state.repeat;
}
