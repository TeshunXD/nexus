// Nexus accounts + friends API — Cloudflare Pages Function backed by a D1 database bound as `DB`.
// Every route lives under /api/. Auth uses bearer tokens (works for the website and the desktop app).
//
// Routes
//   GET    /api/health
//   POST   /api/auth/register   { username, password, displayName? }
//   POST   /api/auth/login      { username, password }
//   POST   /api/auth/logout
//   GET    /api/me
//   PATCH  /api/me              { displayName?, avatarColor?, bio? }
//   PUT    /api/me/stats        { stats: { [gameId]: { playtime, lastPlayed, launches } } }
//   POST   /api/me/presence     { gameId? }            (heartbeat; gameId = what you're playing)
//   GET    /api/users/search?q=
//   GET    /api/users/:username
//   GET    /api/friends
//   POST   /api/friends/request { username }
//   POST   /api/friends/accept  { userId }
//   POST   /api/friends/decline { userId }
//   DELETE /api/friends/:userId                          (remove friend or cancel request)

const SESSION_DAYS = 60;
const ONLINE_WINDOW = 3 * 60 * 1000; // seen in the last 3 minutes = online
const PBKDF2_ITERATIONS = 100000;
const COLORS = ['#f5a524', '#4f8cff', '#e5484d', '#30a46c', '#8e4ec6', '#12a594', '#d6409f', '#f76b15'];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '',
    avatar_color TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_seen INTEGER NOT NULL DEFAULT 0,
    playing TEXT,
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS friendships (
    user_a INTEGER NOT NULL,
    user_b INTEGER NOT NULL,
    status TEXT NOT NULL,
    requested_by INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_a, user_b)
  )`,
  `CREATE INDEX IF NOT EXISTS friendships_b ON friendships(user_b)`,
  `CREATE TABLE IF NOT EXISTS playstats (
    user_id INTEGER NOT NULL,
    game_id TEXT NOT NULL,
    playtime REAL NOT NULL DEFAULT 0,
    last_played INTEGER NOT NULL DEFAULT 0,
    launches INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, game_id)
  )`,
];
let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  schemaReady = true;
}

// ---------------------------------------------------------------- helpers
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...CORS },
});
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256));
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function body(request) {
  try { return await request.json(); } catch { throw new HttpError(400, 'The request body must be JSON.'); }
}
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const pair = (x, y) => (x < y ? [x, y] : [y, x]);

function publicUser(u, now = Date.now()) {
  const online = now - u.last_seen < ONLINE_WINDOW;
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    avatarColor: u.avatar_color,
    bio: u.bio,
    createdAt: u.created_at,
    online,
    playing: online ? u.playing || null : null,
    lastSeen: u.last_seen || null,
  };
}

async function newSession(db, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(await sha256(token), userId, now, now + SESSION_DAYS * 864e5).run();
  return token;
}

async function currentUser(request, db, required = true) {
  const m = (request.headers.get('Authorization') || '').match(/^Bearer ([a-f0-9]{64})$/);
  if (m) {
    const row = await db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ?`).bind(await sha256(m[1]), Date.now()).first();
    if (row) return row;
  }
  if (required) throw new HttpError(401, 'Sign in to do that.');
  return null;
}

async function relationship(db, me, otherId) {
  if (me.id === otherId) return 'self';
  const [a, b] = pair(me.id, otherId);
  const f = await db.prepare('SELECT status, requested_by FROM friendships WHERE user_a = ? AND user_b = ?').bind(a, b).first();
  if (!f) return 'none';
  if (f.status === 'accepted') return 'friends';
  return f.requested_by === me.id ? 'outgoing' : 'incoming';
}

async function recentGames(db, userId, limit = 6) {
  const { results } = await db.prepare(`SELECT game_id, playtime, last_played, launches FROM playstats
    WHERE user_id = ? ORDER BY last_played DESC LIMIT ?`).bind(userId, limit).all();
  return results.map((r) => ({ gameId: r.game_id, playtime: r.playtime, lastPlayed: r.last_played, launches: r.launches }));
}

// ---------------------------------------------------------------- routes
const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`), fn });

route('GET', 'health', async () => json({ ok: true, service: 'nexus-accounts' }));

route('POST', 'auth/register', async ({ request, db }) => {
  const b = await body(request);
  const username = String(b.username || '').trim();
  const password = String(b.password || '');
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) throw new HttpError(400, 'Usernames are 3–20 letters, numbers or underscores.');
  if (password.length < 8) throw new HttpError(400, 'Passwords need at least 8 characters.');
  if (password.length > 200) throw new HttpError(400, 'That password is too long.');
  const exists = await db.prepare('SELECT 1 FROM users WHERE username = ?').bind(username).first();
  if (exists) throw new HttpError(409, 'That username is taken.');
  const salt = randomHex(16);
  const displayName = cleanText(b.displayName, 32) || username;
  const color = COLORS[Math.floor(Math.random() * COLORS.length)];
  const now = Date.now();
  const res = await db.prepare(`INSERT INTO users (username, display_name, avatar_color, password_hash, salt, created_at, last_seen)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(username, displayName, color, await hashPassword(password, salt), salt, now, now).run();
  const id = res.meta.last_row_id;
  const user = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  return json({ token: await newSession(db, id), user: publicUser(user) }, 201);
});

route('POST', 'auth/login', async ({ request, db }) => {
  const b = await body(request);
  const user = await db.prepare('SELECT * FROM users WHERE username = ?').bind(String(b.username || '').trim()).first();
  const bad = new HttpError(401, 'Wrong username or password.');
  if (!user) throw bad;
  const now = Date.now();
  if (user.locked_until > now) throw new HttpError(429, 'Too many failed attempts. Try again in a few minutes.');
  const ok = safeEqual(await hashPassword(String(b.password || ''), user.salt), user.password_hash);
  if (!ok) {
    const fails = user.failed_logins + 1;
    await db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?')
      .bind(fails >= 8 ? 0 : fails, fails >= 8 ? now + 10 * 60e3 : 0, user.id).run();
    throw bad;
  }
  await db.prepare('UPDATE users SET failed_logins = 0, locked_until = 0, last_seen = ? WHERE id = ?').bind(now, user.id).run();
  return json({ token: await newSession(db, user.id), user: publicUser({ ...user, last_seen: now }) });
});

route('POST', 'auth/logout', async ({ request, db }) => {
  const m = (request.headers.get('Authorization') || '').match(/^Bearer ([a-f0-9]{64})$/);
  if (m) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(m[1])).run();
  return json({ ok: true });
});

route('GET', 'me', async ({ request, db }) => {
  const me = await currentUser(request, db);
  return json({ user: publicUser(me), games: await recentGames(db, me.id, 100) });
});

route('PATCH', 'me', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const b = await body(request);
  const displayName = b.displayName !== undefined ? cleanText(b.displayName, 32) || me.username : me.display_name;
  const bio = b.bio !== undefined ? cleanText(b.bio, 160) : me.bio;
  const avatarColor = COLORS.includes(b.avatarColor) ? b.avatarColor : me.avatar_color;
  await db.prepare('UPDATE users SET display_name = ?, bio = ?, avatar_color = ? WHERE id = ?').bind(displayName, bio, avatarColor, me.id).run();
  return json({ user: publicUser({ ...me, display_name: displayName, bio, avatar_color: avatarColor }) });
});

// Merge local play stats into the account (keeps the larger play time / latest date / more launches).
route('PUT', 'me/stats', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const { stats } = await body(request);
  const entries = Object.entries(stats || {}).filter(([id]) => /^[a-z0-9][a-z0-9-_]{0,63}$/i.test(id)).slice(0, 500);
  if (entries.length) {
    await db.batch(entries.map(([id, s]) => db.prepare(`INSERT INTO playstats (user_id, game_id, playtime, last_played, launches)
      VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (user_id, game_id) DO UPDATE SET
        playtime = MAX(playtime, excluded.playtime),
        last_played = MAX(last_played, excluded.last_played),
        launches = MAX(launches, excluded.launches)`)
      .bind(me.id, id, Math.max(0, +s.playtime || 0), Math.max(0, +s.lastPlayed || 0), Math.max(0, Math.floor(+s.launches || 0)))));
  }
  return json({ games: await recentGames(db, me.id, 100) });
});

route('POST', 'me/presence', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const b = await body(request).catch(() => ({}));
  const playing = b.gameId && /^[a-z0-9][a-z0-9-_]{0,63}$/i.test(b.gameId) ? b.gameId : null;
  await db.prepare('UPDATE users SET last_seen = ?, playing = ? WHERE id = ?').bind(Date.now(), playing, me.id).run();
  return json({ ok: true });
});

route('GET', 'users/search', async ({ request, db, url }) => {
  const me = await currentUser(request, db);
  const q = cleanText(url.searchParams.get('q'), 32).replace(/[%_\\]/g, '\\$&');
  if (q.length < 2) return json({ users: [] });
  const { results } = await db.prepare(`SELECT * FROM users WHERE (username LIKE ?1 ESCAPE '\\' OR display_name LIKE ?1 ESCAPE '\\') AND id != ?2
    ORDER BY (username = ?3 COLLATE NOCASE) DESC, username LIMIT 20`).bind(`%${q}%`, me.id, q).all();
  const users = await Promise.all(results.map(async (u) => ({ ...publicUser(u), relationship: await relationship(db, me, u.id) })));
  return json({ users });
});

route('GET', 'users/:username', async ({ request, db, params }) => {
  const me = await currentUser(request, db, false);
  const u = await db.prepare('SELECT * FROM users WHERE username = ?').bind(decodeURIComponent(params.username)).first();
  if (!u) throw new HttpError(404, 'There is no user with that name.');
  const { count } = await db.prepare(`SELECT COUNT(*) AS count FROM friendships WHERE status = 'accepted' AND (user_a = ?1 OR user_b = ?1)`).bind(u.id).first();
  return json({
    user: publicUser(u),
    relationship: me ? await relationship(db, me, u.id) : 'none',
    friendCount: count,
    games: await recentGames(db, u.id, 12),
  });
});

route('GET', 'friends', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const { results } = await db.prepare(`SELECT f.status, f.requested_by, f.created_at AS since, u.* FROM friendships f
    JOIN users u ON u.id = CASE WHEN f.user_a = ?1 THEN f.user_b ELSE f.user_a END
    WHERE f.user_a = ?1 OR f.user_b = ?1`).bind(me.id).all();
  const now = Date.now();
  const friends = [], incoming = [], outgoing = [];
  for (const r of results) {
    const u = { ...publicUser(r, now), since: r.since };
    if (r.status === 'accepted') friends.push(u);
    else if (r.requested_by === me.id) outgoing.push(u);
    else incoming.push(u);
  }
  // what each friend has been playing (for "friends who play" on game pages)
  if (friends.length) {
    const ids = friends.map((f) => f.id);
    const { results: stats } = await db.prepare(`SELECT user_id, game_id, playtime, last_played FROM playstats
      WHERE user_id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all();
    for (const f of friends) f.games = stats.filter((s) => s.user_id === f.id).map((s) => ({ gameId: s.game_id, playtime: s.playtime, lastPlayed: s.last_played }));
  }
  friends.sort((a, b) => (b.playing ? 2 : b.online ? 1 : 0) - (a.playing ? 2 : a.online ? 1 : 0) || a.displayName.localeCompare(b.displayName));
  return json({ friends, incoming, outgoing });
});

route('POST', 'friends/request', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const { username } = await body(request);
  const other = await db.prepare('SELECT * FROM users WHERE username = ?').bind(String(username || '').trim()).first();
  if (!other) throw new HttpError(404, 'There is no user with that name.');
  if (other.id === me.id) throw new HttpError(400, 'You can’t add yourself.');
  const rel = await relationship(db, me, other.id);
  const [a, b] = pair(me.id, other.id);
  if (rel === 'friends') throw new HttpError(409, `You’re already friends with ${other.display_name}.`);
  if (rel === 'outgoing') throw new HttpError(409, 'Friend request already sent.');
  if (rel === 'incoming') { // they already asked you: accept
    await db.prepare(`UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ?`).bind(a, b).run();
    return json({ relationship: 'friends', user: publicUser(other) });
  }
  const { pending } = await db.prepare(`SELECT COUNT(*) AS pending FROM friendships WHERE requested_by = ? AND status = 'pending'`).bind(me.id).first();
  if (pending >= 100) throw new HttpError(429, 'You have too many pending requests. Cancel some first.');
  await db.prepare(`INSERT INTO friendships (user_a, user_b, status, requested_by, created_at) VALUES (?, ?, 'pending', ?, ?)`)
    .bind(a, b, me.id, Date.now()).run();
  return json({ relationship: 'outgoing', user: publicUser(other) }, 201);
});

async function answerRequest({ request, db }, accept) {
  const me = await currentUser(request, db);
  const { userId } = await body(request);
  const [a, b] = pair(me.id, +userId);
  const f = await db.prepare('SELECT * FROM friendships WHERE user_a = ? AND user_b = ?').bind(a, b).first();
  if (!f || f.status !== 'pending' || f.requested_by === me.id) throw new HttpError(404, 'That friend request no longer exists.');
  if (accept) await db.prepare(`UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ?`).bind(a, b).run();
  else await db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').bind(a, b).run();
  return json({ relationship: accept ? 'friends' : 'none' });
}
route('POST', 'friends/accept', (c) => answerRequest(c, true));
route('POST', 'friends/decline', (c) => answerRequest(c, false));

route('DELETE', 'friends/:userId', async ({ request, db, params }) => {
  const me = await currentUser(request, db);
  const [a, b] = pair(me.id, +params.userId);
  await db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').bind(a, b).run();
  return json({ relationship: 'none' });
});

// ---------------------------------------------------------------- entry
export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '');
  if (!env.DB) return json({ error: 'The account database is not connected. Bind a D1 database named DB to this Pages project.' }, 503);
  try {
    await ensureSchema(env.DB);
    for (const r of routes) {
      const m = r.method === request.method && path.match(r.re);
      if (m) return await r.fn({ request, db: env.DB, url, params: m.groups || {} });
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
