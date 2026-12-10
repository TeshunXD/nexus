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
//
// Community (clips need an R2 bucket bound as `CLIPS`)
//   GET    /api/community/feed?type=clips|posts&sort=new|top&game=&user=&scope=all|friends&page=
//   POST   /api/clips             { title, description?, gameId?, duration, size, mime, visibility }
//   PUT    /api/clips/:id/video   (raw video body)       PUT /api/clips/:id/thumb (raw jpeg body)
//   GET    /api/clips/:id         GET /api/clips/:id/video (Range)   GET /api/clips/:id/thumb
//   POST   /api/clips/:id/view    DELETE /api/clips/:id
//   POST   /api/posts { title, body, gameId? }   GET /api/posts/:id   DELETE /api/posts/:id
//   POST   /api/like { type: clip|post, id }     (toggle)
//   GET    /api/comments?type=&id=   POST /api/comments { type, id, body }   DELETE /api/comments/:id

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
  `CREATE TABLE IF NOT EXISTS clips (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    game_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    duration REAL NOT NULL DEFAULT 0,
    size INTEGER NOT NULL DEFAULT 0,
    mime TEXT NOT NULL DEFAULT 'video/webm',
    visibility TEXT NOT NULL DEFAULT 'public',
    status TEXT NOT NULL DEFAULT 'uploading',
    has_thumb INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS clips_feed ON clips(status, visibility, created_at)`,
  `CREATE INDEX IF NOT EXISTS clips_user ON clips(user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    game_id TEXT,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    likes INTEGER NOT NULL DEFAULT 0,
    comments INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS posts_feed ON posts(created_at)`,
  `CREATE TABLE IF NOT EXISTS likes (
    user_id INTEGER NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, target_type, target_id)
  )`,
  `CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS comments_target ON comments(target_type, target_id, created_at)`,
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

// ---------------------------------------------------------------- community
const MAX_CLIP_BYTES = 80 * 1024 * 1024;
const MAX_CLIP_SECONDS = 300;
const MAX_THUMB_BYTES = 400 * 1024;
const PAGE = 24;
const GAME_ID = /^[a-z0-9][a-z0-9-_]{0,63}$/i;
const VIDEO_TYPES = ['video/webm', 'video/mp4'];
const cleanGame = (g) => (g && GAME_ID.test(g) ? g : null);
const cleanBlock = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

function author(r) {
  return { id: r.user_id, username: r.a_username, displayName: r.a_display_name, avatarColor: r.a_avatar_color };
}
function clipOut(r) {
  return {
    type: 'clip', id: r.id, title: r.title, description: r.description, gameId: r.game_id, duration: r.duration, size: r.size,
    mime: r.mime, visibility: r.visibility, hasThumb: !!r.has_thumb, views: r.views, likes: r.likes, comments: r.comments,
    createdAt: r.created_at, liked: !!r.liked, author: author(r),
  };
}
function postOut(r, full = false) {
  return {
    type: 'post', id: r.id, title: r.title, body: full ? r.body : r.body.slice(0, 280), gameId: r.game_id,
    likes: r.likes, comments: r.comments, createdAt: r.created_at, liked: !!r.liked, author: author(r),
  };
}
const AUTHOR_COLS = 'u.username AS a_username, u.display_name AS a_display_name, u.avatar_color AS a_avatar_color';

async function rateLimit(db, sql, binds, max, message) {
  const { n } = await db.prepare(sql).bind(...binds).first();
  if (n >= max) throw new HttpError(429, message);
}
function needBucket(env) {
  if (!env.CLIPS) throw new HttpError(503, 'Clip uploads aren’t set up on this server yet. Bind an R2 bucket named CLIPS.');
  return env.CLIPS;
}

route('GET', 'community/feed', async ({ request, db, url }) => {
  const me = await currentUser(request, db, false);
  const type = url.searchParams.get('type') === 'posts' ? 'posts' : 'clips';
  const sort = url.searchParams.get('sort') === 'top' ? 'top' : 'new';
  const game = cleanGame(url.searchParams.get('game'));
  const username = url.searchParams.get('user');
  const scope = url.searchParams.get('scope');
  const page = Math.max(0, Math.min(200, parseInt(url.searchParams.get('page') || '0', 10) || 0));
  const where = [], binds = [me ? me.id : -1];
  if (type === 'clips') where.push(`t.status = 'ready'`);
  if (game) { where.push('t.game_id = ?'); binds.push(game); }
  let owner = false;
  if (username) {
    const u = await db.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (!u) return json({ items: [], more: false });
    where.push('t.user_id = ?'); binds.push(u.id);
    owner = me && me.id === u.id;
  }
  if (type === 'clips' && !owner) where.push(`t.visibility = 'public'`);
  if (scope === 'friends') {
    if (!me) throw new HttpError(401, 'Sign in to see what your friends posted.');
    where.push(`t.user_id IN (SELECT CASE WHEN user_a = ?1 THEN user_b ELSE user_a END FROM friendships WHERE status = 'accepted' AND (user_a = ?1 OR user_b = ?1))`);
  }
  const order = sort === 'top'
    ? (type === 'clips' ? 't.likes DESC, t.views DESC, t.created_at DESC' : 't.likes DESC, t.comments DESC, t.created_at DESC')
    : 't.created_at DESC';
  const kind = type === 'clips' ? 'clip' : 'post';
  const sql = `SELECT t.*, ${AUTHOR_COLS}, (l.user_id IS NOT NULL) AS liked FROM ${type} t
    JOIN users u ON u.id = t.user_id
    LEFT JOIN likes l ON l.user_id = ?1 AND l.target_type = '${kind}' AND l.target_id = t.id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY ${order} LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`;
  const { results } = await db.prepare(sql).bind(...binds).all();
  const items = results.slice(0, PAGE).map((r) => (type === 'clips' ? clipOut(r) : postOut(r)));
  return json({ items, more: results.length > PAGE });
});

// --- clips
route('POST', 'clips', async ({ request, db, env }) => {
  const me = await currentUser(request, db);
  needBucket(env);
  const b = await body(request);
  const title = cleanText(b.title, 80);
  if (!title) throw new HttpError(400, 'Give your clip a title.');
  const size = Math.floor(+b.size || 0);
  if (size <= 0) throw new HttpError(400, 'The clip is empty.');
  if (size > MAX_CLIP_BYTES) throw new HttpError(413, `Clips can be up to ${MAX_CLIP_BYTES / 1048576} MB. Trim it shorter and try again.`);
  const duration = Math.max(0, +b.duration || 0);
  if (duration > MAX_CLIP_SECONDS) throw new HttpError(413, `Clips can be up to ${MAX_CLIP_SECONDS / 60} minutes long.`);
  const mime = VIDEO_TYPES.includes(String(b.mime).split(';')[0]) ? String(b.mime).split(';')[0] : null;
  if (!mime) throw new HttpError(415, 'Upload a WebM or MP4 video.');
  const now = Date.now();
  await rateLimit(db, 'SELECT COUNT(*) AS n FROM clips WHERE user_id = ? AND created_at > ?', [me.id, now - 864e5], 30, 'You’ve uploaded a lot of clips today. Try again tomorrow.');
  // forget this user's abandoned uploads
  await db.prepare(`DELETE FROM clips WHERE user_id = ? AND status = 'uploading' AND created_at < ?`).bind(me.id, now - 3600e3).run();
  const id = randomHex(6);
  await db.prepare(`INSERT INTO clips (id, user_id, game_id, title, description, duration, size, mime, visibility, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, me.id, cleanGame(b.gameId), title, cleanBlock(b.description, 1000), duration, size, mime, b.visibility === 'unlisted' ? 'unlisted' : 'public', now).run();
  return json({ id }, 201);
});

async function ownClip(request, db, id) {
  const me = await currentUser(request, db);
  const clip = await db.prepare('SELECT * FROM clips WHERE id = ?').bind(id).first();
  if (!clip) throw new HttpError(404, 'That clip doesn’t exist.');
  if (clip.user_id !== me.id) throw new HttpError(403, 'That isn’t your clip.');
  return clip;
}

route('PUT', 'clips/:id/video', async ({ request, db, env, params }) => {
  const bucket = needBucket(env);
  const clip = await ownClip(request, db, params.id);
  if (clip.status !== 'uploading') throw new HttpError(409, 'This clip was already uploaded.');
  const len = +(request.headers.get('Content-Length') || 0);
  if (len > MAX_CLIP_BYTES) throw new HttpError(413, 'That clip is too large.');
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) throw new HttpError(400, 'The upload was empty.');
  if (buf.byteLength > MAX_CLIP_BYTES) throw new HttpError(413, 'That clip is too large.');
  await bucket.put(`clips/${clip.id}`, buf, { httpMetadata: { contentType: clip.mime } });
  await db.prepare(`UPDATE clips SET status = 'ready', size = ? WHERE id = ?`).bind(buf.byteLength, clip.id).run();
  return json({ ok: true, id: clip.id });
});

route('PUT', 'clips/:id/thumb', async ({ request, db, env, params }) => {
  const bucket = needBucket(env);
  const clip = await ownClip(request, db, params.id);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_THUMB_BYTES) throw new HttpError(413, 'Thumbnails can be up to 400 KB.');
  const head = new Uint8Array(buf.slice(0, 4));
  const isJpeg = head[0] === 0xff && head[1] === 0xd8, isPng = head[0] === 0x89 && head[1] === 0x50, isWebp = head[0] === 0x52 && head[1] === 0x49;
  if (!isJpeg && !isPng && !isWebp) throw new HttpError(415, 'Thumbnails must be JPEG, PNG or WebP.');
  await bucket.put(`thumbs/${clip.id}`, buf, { httpMetadata: { contentType: isJpeg ? 'image/jpeg' : isPng ? 'image/png' : 'image/webp' } });
  await db.prepare('UPDATE clips SET has_thumb = 1 WHERE id = ?').bind(clip.id).run();
  return json({ ok: true });
});

async function serveObject(request, bucket, key) {
  const range = (request.headers.get('Range') || '').match(/^bytes=(\d*)-(\d*)$/);
  let obj;
  if (range && (range[1] || range[2])) {
    const head = await bucket.head(key);
    if (!head) return null;
    const size = head.size;
    let start, end;
    if (range[1]) { start = +range[1]; end = range[2] ? Math.min(+range[2], size - 1) : size - 1; }
    else { start = Math.max(0, size - +range[2]); end = size - 1; }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}`, ...CORS } });
    }
    obj = await bucket.get(key, { range: { offset: start, length: end - start + 1 } });
    if (!obj) return null;
    return new Response(obj.body, { status: 206, headers: {
      'Content-Type': head.httpMetadata?.contentType || 'application/octet-stream', 'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', ...CORS,
    } });
  }
  obj = await bucket.get(key);
  if (!obj) return null;
  return new Response(obj.body, { headers: {
    'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream', 'Content-Length': String(obj.size),
    'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400', ...CORS,
  } });
}

route('GET', 'clips/:id/video', async ({ request, env, params }) => {
  const res = await serveObject(request, needBucket(env), `clips/${params.id}`);
  if (!res) throw new HttpError(404, 'That clip doesn’t exist.');
  return res;
});
route('GET', 'clips/:id/thumb', async ({ request, env, params }) => {
  const res = await serveObject(request, needBucket(env), `thumbs/${params.id}`);
  if (!res) throw new HttpError(404, 'No thumbnail.');
  return res;
});

route('GET', 'clips/:id', async ({ request, db, params }) => {
  const me = await currentUser(request, db, false);
  const r = await db.prepare(`SELECT t.*, ${AUTHOR_COLS}, (l.user_id IS NOT NULL) AS liked FROM clips t JOIN users u ON u.id = t.user_id
    LEFT JOIN likes l ON l.user_id = ? AND l.target_type = 'clip' AND l.target_id = t.id WHERE t.id = ?`).bind(me ? me.id : -1, params.id).first();
  if (!r || (r.status !== 'ready' && (!me || me.id !== r.user_id))) throw new HttpError(404, 'That clip doesn’t exist or was deleted.');
  return json({ clip: clipOut(r) });
});

route('POST', 'clips/:id/view', async ({ db, params }) => {
  await db.prepare(`UPDATE clips SET views = views + 1 WHERE id = ? AND status = 'ready'`).bind(params.id).run();
  return json({ ok: true });
});

async function deleteTarget(db, type, id) {
  await db.batch([
    db.prepare(`DELETE FROM ${type === 'clip' ? 'clips' : 'posts'} WHERE id = ?`).bind(id),
    db.prepare('DELETE FROM likes WHERE target_type = ? AND target_id = ?').bind(type, id),
    db.prepare('DELETE FROM comments WHERE target_type = ? AND target_id = ?').bind(type, id),
  ]);
}

route('DELETE', 'clips/:id', async ({ request, db, env, params }) => {
  const clip = await ownClip(request, db, params.id);
  if (env.CLIPS) await env.CLIPS.delete([`clips/${clip.id}`, `thumbs/${clip.id}`]);
  await deleteTarget(db, 'clip', clip.id);
  return json({ ok: true });
});

// --- posts
route('POST', 'posts', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const b = await body(request);
  const title = cleanText(b.title, 120);
  const text = cleanBlock(b.body, 4000);
  if (!title) throw new HttpError(400, 'Give your post a title.');
  const now = Date.now();
  await rateLimit(db, 'SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND created_at > ?', [me.id, now - 3600e3], 10, 'You’re posting very fast. Wait a bit and try again.');
  const id = randomHex(6);
  await db.prepare('INSERT INTO posts (id, user_id, game_id, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, me.id, cleanGame(b.gameId), title, text, now).run();
  return json({ id }, 201);
});

route('GET', 'posts/:id', async ({ request, db, params }) => {
  const me = await currentUser(request, db, false);
  const r = await db.prepare(`SELECT t.*, ${AUTHOR_COLS}, (l.user_id IS NOT NULL) AS liked FROM posts t JOIN users u ON u.id = t.user_id
    LEFT JOIN likes l ON l.user_id = ? AND l.target_type = 'post' AND l.target_id = t.id WHERE t.id = ?`).bind(me ? me.id : -1, params.id).first();
  if (!r) throw new HttpError(404, 'That post doesn’t exist or was deleted.');
  return json({ post: postOut(r, true) });
});

route('DELETE', 'posts/:id', async ({ request, db, params }) => {
  const me = await currentUser(request, db);
  const post = await db.prepare('SELECT user_id FROM posts WHERE id = ?').bind(params.id).first();
  if (!post) throw new HttpError(404, 'That post doesn’t exist.');
  if (post.user_id !== me.id) throw new HttpError(403, 'That isn’t your post.');
  await deleteTarget(db, 'post', params.id);
  return json({ ok: true });
});

// --- likes + comments (shared by clips and posts)
async function target(db, type, id) {
  if (type !== 'clip' && type !== 'post') throw new HttpError(400, 'Unknown item type.');
  const t = await db.prepare(`SELECT id, user_id FROM ${type === 'clip' ? 'clips' : 'posts'} WHERE id = ?`).bind(String(id)).first();
  if (!t) throw new HttpError(404, 'That item doesn’t exist anymore.');
  return { ...t, table: type === 'clip' ? 'clips' : 'posts' };
}

route('POST', 'like', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const b = await body(request);
  const t = await target(db, b.type, b.id);
  const had = await db.prepare('SELECT 1 FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ?').bind(me.id, b.type, t.id).first();
  if (had) {
    await db.batch([
      db.prepare('DELETE FROM likes WHERE user_id = ? AND target_type = ? AND target_id = ?').bind(me.id, b.type, t.id),
      db.prepare(`UPDATE ${t.table} SET likes = MAX(0, likes - 1) WHERE id = ?`).bind(t.id),
    ]);
  } else {
    await db.batch([
      db.prepare('INSERT INTO likes (user_id, target_type, target_id, created_at) VALUES (?, ?, ?, ?)').bind(me.id, b.type, t.id, Date.now()),
      db.prepare(`UPDATE ${t.table} SET likes = likes + 1 WHERE id = ?`).bind(t.id),
    ]);
  }
  const { likes } = await db.prepare(`SELECT likes FROM ${t.table} WHERE id = ?`).bind(t.id).first();
  return json({ liked: !had, likes });
});

route('GET', 'comments', async ({ request, db, url }) => {
  const me = await currentUser(request, db, false);
  const t = await target(db, url.searchParams.get('type'), url.searchParams.get('id'));
  const { results } = await db.prepare(`SELECT c.*, ${AUTHOR_COLS} FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.target_type = ? AND c.target_id = ? ORDER BY c.created_at ASC LIMIT 300`).bind(url.searchParams.get('type'), t.id).all();
  return json({ comments: results.map((c) => ({
    id: c.id, body: c.body, createdAt: c.created_at, author: author(c),
    canDelete: !!me && (me.id === c.user_id || me.id === t.user_id),
  })) });
});

route('POST', 'comments', async ({ request, db }) => {
  const me = await currentUser(request, db);
  const b = await body(request);
  const t = await target(db, b.type, b.id);
  const text = cleanBlock(b.body, 1000);
  if (!text) throw new HttpError(400, 'Write something first.');
  const now = Date.now();
  await rateLimit(db, 'SELECT COUNT(*) AS n FROM comments WHERE user_id = ? AND created_at > ?', [me.id, now - 60e3], 8, 'You’re commenting very fast. Wait a moment.');
  const res = await db.prepare('INSERT INTO comments (target_type, target_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)').bind(b.type, t.id, me.id, text, now).run();
  await db.prepare(`UPDATE ${t.table} SET comments = comments + 1 WHERE id = ?`).bind(t.id).run();
  return json({ comment: { id: res.meta.last_row_id, body: text, createdAt: now, canDelete: true,
    author: { id: me.id, username: me.username, displayName: me.display_name, avatarColor: me.avatar_color } } }, 201);
});

route('DELETE', 'comments/:id', async ({ request, db, params }) => {
  const me = await currentUser(request, db);
  const c = await db.prepare('SELECT * FROM comments WHERE id = ?').bind(+params.id).first();
  if (!c) throw new HttpError(404, 'That comment was already deleted.');
  const t = await target(db, c.target_type, c.target_id).catch(() => null);
  if (c.user_id !== me.id && (!t || t.user_id !== me.id)) throw new HttpError(403, 'You can only delete your own comments.');
  await db.prepare('DELETE FROM comments WHERE id = ?').bind(c.id).run();
  if (t) await db.prepare(`UPDATE ${t.table} SET comments = MAX(0, comments - 1) WHERE id = ?`).bind(t.id).run();
  return json({ ok: true });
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
      if (m) return await r.fn({ request, env, db: env.DB, url, params: m.groups || {} });
    }
    return json({ error: 'Not found' }, 404);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Something went wrong on the server.' }, 500);
  }
}
