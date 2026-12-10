// Nexus accounts + friends (client). Talks to the API in functions/api (Cloudflare Pages + D1).
// The API is found automatically: config.apiBase, then the site this page is served from,
// then each remoteBases mirror (desktop app). If none answers, accounts are simply unavailable.
import { Emitter } from './util.js';
import * as state from './state.js';

const KEY = 'nexus.session.v1';
export const events = new Emitter();

export let apiBase = null;        // e.g. https://nexus.pages.dev/api/
export let available = false;     // an API answered
export let me = null;             // signed-in user
export let friends = { friends: [], incoming: [], outgoing: [] };
let token = null;
let playing = null;
let heartbeat = null;

export const signedIn = () => !!me;
const changed = () => events.emit('change');

class ApiError extends Error { constructor(status, message) { super(message); this.status = status; } }

async function api(path, { method = 'GET', body, base = apiBase } = {}) {
  if (!base) throw new ApiError(0, 'Accounts are not available right now.');
  let res;
  try {
    res = await fetch(new URL(path, base), {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(0, 'Can’t reach the Nexus servers. Check your connection.');
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('auth/')) signedOut();
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  }
  return data;
}

async function probe(base) {
  try {
    const res = await fetch(new URL('health', base), { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) return false;
    return (await res.json()).service === 'nexus-accounts';
  } catch { return false; }
}

function persist() {
  if (token && me) localStorage.setItem(KEY, JSON.stringify({ token, user: me, base: apiBase }));
  else localStorage.removeItem(KEY);
}

function signedOut() {
  token = null; me = null;
  friends = { friends: [], incoming: [], outgoing: [] };
  clearInterval(heartbeat); heartbeat = null;
  persist(); changed();
}

export async function init(config) {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  if (saved?.token) { token = saved.token; me = saved.user; } // show the cached account immediately

  const candidates = [];
  if (config.apiBase) candidates.push(config.apiBase);
  if (saved?.base) candidates.push(saved.base);
  if (/^https?:$/.test(location.protocol)) candidates.push(new URL('api/', location.href).href);
  if (window.txd) for (const b of [].concat(config.remoteBases || config.remoteBase || [])) candidates.push(new URL('api/', b).href);
  for (const base of [...new Set(candidates.map((c) => (c.endsWith('/') ? c : `${c}/`)))]) {
    if (await probe(base)) { apiBase = base; available = true; break; }
  }
  if (!available) { changed(); return; }
  if (token) {
    try {
      me = (await api('me')).user;
      persist();
      startSession();
    } catch (e) {
      if (e.status !== 401) startSession(); // offline: keep the cached account
    }
  }
  changed();
}

function startSession() {
  clearInterval(heartbeat);
  const beat = async () => {
    if (!me || document.hidden) return;
    try {
      await api('me/presence', { method: 'POST', body: { gameId: playing } });
      await refreshFriends();
    } catch {}
  };
  beat();
  syncStats();
  heartbeat = setInterval(beat, 60e3);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) refreshFriends().catch(() => {}); });

async function signedInWith(data) {
  token = data.token; me = data.user;
  persist();
  startSession();
  changed();
  return me;
}

export const register = (username, password, displayName) =>
  api('auth/register', { method: 'POST', body: { username, password, displayName } }).then(signedInWith);
export const signIn = (username, password) =>
  api('auth/login', { method: 'POST', body: { username, password } }).then(signedInWith);
export async function signOut() {
  try { await api('auth/logout', { method: 'POST', body: {} }); } catch {}
  signedOut();
}

export async function updateProfile(fields) {
  me = (await api('me', { method: 'PATCH', body: fields })).user;
  persist(); changed();
  return me;
}

export async function refreshFriends() {
  if (!me) return friends;
  friends = await api('friends');
  changed();
  return friends;
}

// Upload local play stats; adopt the larger numbers from other devices.
export async function syncStats() {
  if (!me) return;
  try {
    const { games } = await api('me/stats', { method: 'PUT', body: { stats: state.get().stats } });
    state.mergeStats(games);
  } catch {}
}

export function setPlaying(gameId) {
  playing = gameId || null;
  if (me) api('me/presence', { method: 'POST', body: { gameId: playing } }).catch(() => {});
}

export const searchUsers = (q) => api(`users/search?q=${encodeURIComponent(q)}`).then((r) => r.users);
export const getProfile = (username) => api(`users/${encodeURIComponent(username)}`);

async function friendAction(path, opts) {
  const r = await api(path, opts);
  await refreshFriends();
  return r;
}
export const sendRequest = (username) => friendAction('friends/request', { method: 'POST', body: { username } });
export const accept = (userId) => friendAction('friends/accept', { method: 'POST', body: { userId } });
export const decline = (userId) => friendAction('friends/decline', { method: 'POST', body: { userId } });
export const removeFriend = (userId) => friendAction(`friends/${userId}`, { method: 'DELETE' });

export const friendsWhoPlay = (gameId) => friends.friends.filter((f) => f.playing === gameId || f.games?.some((g) => g.gameId === gameId));
export const pendingCount = () => friends.incoming.length;
export const onlineCount = () => friends.friends.filter((f) => f.online).length;

// ---------------------------------------------------------------- community helpers
export { api };
export const mediaUrl = (path) => (apiBase ? new URL(path, apiBase).href : '');
// Public link to a page of the website (for sharing clips and posts).
export const shareUrl = (hash) => `${apiBase ? new URL('../', apiBase).href : location.href.split('#')[0]}${hash}`;

// PUT a file with upload progress (fetch can't report upload progress).
export function upload(path, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', new URL(path, apiBase));
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try { data = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ApiError(xhr.status, data.error || `Upload failed (${xhr.status})`));
    };
    xhr.onerror = () => reject(new ApiError(0, 'The upload was interrupted. Check your connection and try again.'));
    xhr.send(blob);
  });
}
