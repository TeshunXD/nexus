// Small persistent state: play stats, favorites, settings, profile name.
const KEY = 'txd.state.v1';
const defaults = {
  profile: { name: 'Player' },
  settings: { autoUpdate: true, notifyUpdates: true, launchFullscreen: false, showFps: false, reduceMotion: false, instantReplay: true, replaySeconds: 30, clipFormat: 'mp4', clipQuality: 'best' },
  stats: {},      // id -> { playtime, lastPlayed, launches }
  favorites: [],
  seenVersions: {}, // id -> last version the user saw patch notes for
};

let state;
try { state = { ...defaults, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { state = { ...defaults }; }
state.settings = { ...defaults.settings, ...state.settings };

const listeners = new Set();
export const onState = (fn) => (listeners.add(fn), () => listeners.delete(fn));
export function save() {
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach((fn) => fn(state));
}
export const get = () => state;

export const stats = (id) => state.stats[id] || { playtime: 0, lastPlayed: 0, launches: 0 };
export function recordSession(id, seconds) {
  const s = stats(id);
  state.stats[id] = { playtime: s.playtime + seconds, lastPlayed: Date.now(), launches: s.launches };
  save();
}
export function recordLaunch(id) {
  const s = stats(id);
  state.stats[id] = { ...s, lastPlayed: Date.now(), launches: s.launches + 1 };
  save();
}
export const isFavorite = (id) => state.favorites.includes(id);
export function toggleFavorite(id) {
  state.favorites = isFavorite(id) ? state.favorites.filter((x) => x !== id) : [...state.favorites, id];
  save();
}
export function setSetting(k, v) { state.settings[k] = v; save(); }
export function setProfileName(name) { state.profile.name = name.trim().slice(0, 24) || 'Player'; save(); }
export function resetAll() { localStorage.removeItem(KEY); }
// Adopt play stats saved on the account (from other devices): keep the larger numbers.
export function mergeStats(games = []) {
  let dirty = false;
  for (const g of games) {
    const s = stats(g.gameId);
    const next = { playtime: Math.max(s.playtime, g.playtime || 0), lastPlayed: Math.max(s.lastPlayed, g.lastPlayed || 0), launches: Math.max(s.launches, g.launches || 0) };
    if (next.playtime !== s.playtime || next.lastPlayed !== s.lastPlayed || next.launches !== s.launches) { state.stats[g.gameId] = next; dirty = true; }
  }
  if (dirty) save();
}
