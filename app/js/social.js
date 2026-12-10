// Community (clips + discussions), clip and post pages, and the clip Studio.
import { $, $$, esc, timeAgo, formatBytes, formatDate } from './util.js';
import { games, getGame } from './catalog.js';
import * as account from './account.js';
import * as clips from './clips.js';
import * as state from './state.js';
import * as transcode from './transcode.js';
import { I, toast, confirmModal, avatarHTML, authModal, renderNow, currentRoute, view } from './main.js';

const dur = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const durFine = (s) => { s = Math.max(0, s || 0); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gameOptions = (sel, none = 'No game') => `<option value="">${none}</option>${[...games].sort((a, b) => a.title.localeCompare(b.title)).map((g) => `<option value="${g.id}" ${g.id === sel ? 'selected' : ''}>${esc(g.title)}</option>`).join('')}`;
const thumbSrc = (c) => (c.hasThumb ? account.mediaUrl(`clips/${c.id}/thumb`) : getGame(c.gameId)?.media.capsule || '');
const unavailable = (what) => `<div class="page empty"><div class="empty-icon">${I.users}</div><h2>${what} isn’t available</h2>
  <p class="muted narrow">Nexus can’t reach its community server. Check your connection and try again.</p></div>`;
function textHTML(s) {
  return esc(s).replace(/(https?:\/\/[^\s<]+[^\s<.,!?)])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>').replace(/\n/g, '<br>');
}

// ---------------------------------------------------------------- feeds (cached, painted in place)
const feeds = new Map(); // key -> { items, more, page, loading, error, at }
export const invalidateFeeds = () => feeds.clear();
const feedKey = (q) => JSON.stringify(q);

function loadFeed(q, { more = false } = {}) {
  const key = feedKey(q);
  let f = feeds.get(key);
  if (f?.loading) return f;
  if (f && !more && !f.error && Date.now() - f.at < 60e3) return f;
  f = f && more ? f : { items: [], more: false, page: -1 };
  f.loading = true; f.error = null;
  feeds.set(key, f);
  const page = more ? f.page + 1 : 0;
  const params = new URLSearchParams(Object.entries({ ...q, page }).filter(([, v]) => v !== '' && v != null));
  account.api(`community/feed?${params}`)
    .then((r) => { f.items = more ? [...f.items, ...r.items] : r.items; f.more = r.more; f.page = page; })
    .catch((e) => { f.error = e.message; })
    .finally(() => { f.loading = false; f.at = Date.now(); paintFeeds(); });
  return f;
}

// <div data-feed='{"type":"clips",...}' data-kind="grid|mini|list" data-empty="...">
function feedBox(q, kind, empty, extra = '') {
  return `<div class="feed-box" data-feed="${esc(feedKey(q))}" data-kind="${kind}" data-empty="${esc(empty)}" ${extra}></div>`;
}
export function paintFeeds() {
  $$('[data-feed]').forEach((el) => {
    const q = JSON.parse(el.dataset.feed);
    const f = loadFeed(q);
    const kind = el.dataset.kind;
    if (!f.items.length && f.loading) { el.innerHTML = kind === 'mini' ? '' : '<div class="people-note">Loading…</div>'; return; }
    if (f.error && !f.items.length) { el.innerHTML = kind === 'mini' ? '' : `<div class="people-note err">${esc(f.error)}</div>`; return; }
    if (!f.items.length) { el.innerHTML = el.dataset.empty ? `<div class="dl-empty">${el.dataset.empty}</div>` : ''; el.closest('[data-hide-empty]')?.setAttribute('hidden', ''); return; }
    el.closest('[data-hide-empty]')?.removeAttribute('hidden');
    const items = kind === 'mini' ? f.items.slice(0, 4) : f.items;
    el.innerHTML = (q.type === 'posts' ? `<div class="post-list">${items.map(postRow).join('')}</div>` : `<div class="clip-grid ${kind}">${items.map(clipCard).join('')}</div>`)
      + (f.more && kind !== 'mini' ? `<div class="more-row"><button class="btn ghost" data-action="feedmore" ${f.loading ? 'disabled' : ''}>${f.loading ? 'Loading…' : 'Load more'}</button></div>` : '');
  });
}

function clipCard(c) {
  const g = getGame(c.gameId);
  return `
  <a class="clip-card" href="#/clip/${c.id}">
    <div class="clip-thumb"><img src="${esc(thumbSrc(c))}" alt="" loading="lazy"><span class="clip-dur">${dur(c.duration)}</span>${c.visibility === 'unlisted' ? '<span class="clip-flag">Unlisted</span>' : ''}</div>
    <div class="clip-info">
      ${avatarHTML(c.author, 32)}
      <div class="clip-text">
        <b>${esc(c.title)}</b>
        <span>${esc(c.author.displayName)}</span>
        <span class="clip-stats">${g ? `<em>${esc(g.title)}</em>` : ''}<em>${count(c.views, 'view')}</em><em>${timeAgo(c.createdAt).toLowerCase()}</em></span>
      </div>
    </div>
  </a>`;
}

function postRow(p) {
  const g = getGame(p.gameId);
  return `
  <a class="post-row" href="#/post/${p.id}">
    ${avatarHTML(p.author, 36)}
    <div class="pr-main">
      <b>${esc(p.title)}</b>
      ${p.body ? `<p>${esc(p.body.replace(/\s+/g, ' ').slice(0, 180))}</p>` : ''}
      <div class="pr-meta"><span>${esc(p.author.displayName)}</span>${g ? `<span>${esc(g.title)}</span>` : ''}<span>${timeAgo(p.createdAt)}</span></div>
    </div>
    <div class="pr-counts"><span class="${p.liked ? 'on' : ''}">${I.heart}${p.likes}</span><span>${I.comment}${p.comments}</span></div>
  </a>`;
}

// ---------------------------------------------------------------- COMMUNITY
const comm = { tab: 'clips', sort: 'new', scope: 'all' };
export function renderCommunity(gameId) {
  if (!account.available) { view.innerHTML = unavailable('The community'); return; }
  const g = gameId ? getGame(gameId) : null;
  if (comm.scope === 'friends' && !account.me) comm.scope = 'all';
  const q = { type: comm.tab, sort: comm.sort, game: g?.id || '', scope: comm.scope === 'friends' ? 'friends' : '' };
  const chip = (group, k, label) => `<button class="chip ${comm[group] === k ? 'on' : ''}" data-action="comm" data-k="${group}" data-v="${k}">${label}</button>`;
  view.innerHTML = `
  <div class="page community">
    ${g ? `<div class="comm-hero" style="--accent:${esc(g.accent)}"><img src="${esc(g.media.hero)}" alt=""><div class="comm-hero-shade"></div>
      <div class="comm-hero-copy"><span>Community hub</span><h1>${esc(g.title)}</h1></div>
      <a class="btn glass" href="#/game/${g.id}">Store page</a></div>` : ''}
    <div class="page-head">${g ? '' : '<h1>Community</h1>'}
      <div class="row gap ${g ? 'push' : ''}">
        <button class="btn" data-action="newpost">${I.edit}New post</button>
        <a class="btn primary" href="#/studio">${I.upload}Share a clip</a>
      </div>
    </div>
    <div class="ld-tabs comm-tabs">
      <button class="ld-tab ${comm.tab === 'clips' ? 'on' : ''}" data-action="comm" data-k="tab" data-v="clips">Clips</button>
      <button class="ld-tab ${comm.tab === 'posts' ? 'on' : ''}" data-action="comm" data-k="tab" data-v="posts">Discussions</button>
    </div>
    <div class="comm-filters">
      <div class="chips">${chip('sort', 'new', 'Newest')}${chip('sort', 'top', 'Most liked')}</div>
      <div class="chips">${chip('scope', 'all', 'Everyone')}${account.me ? chip('scope', 'friends', 'Friends') : ''}</div>
      <select class="input select" id="comm-game" aria-label="Game">${gameOptions(g?.id || '', 'All games')}</select>
    </div>
    ${feedBox(q, 'grid', comm.tab === 'clips'
      ? (comm.scope === 'friends' ? 'Your friends haven’t shared any clips yet.' : 'No clips yet. Press F8 while playing to save the last 30 seconds, then share it from the Studio.')
      : (comm.scope === 'friends' ? 'Your friends haven’t posted yet.' : 'No discussions yet. Start one with New post.'))}
  </div>`;
  paintFeeds();
}

function newPostModal() {
  if (!account.me) { authModal('signin'); return; }
  const route = currentRoute();
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-backdrop"><form class="modal auth wide" role="dialog" aria-modal="true">
      <h3>New post</h3>
      <label class="field"><span>Title</span><input class="input" name="title" maxlength="120" required></label>
      <label class="field"><span>Game <em>optional</em></span><select class="input select" name="gameId">${gameOptions(route.name === 'community' ? route.arg : '')}</select></label>
      <label class="field"><span>Post</span><textarea class="input" name="body" rows="7" maxlength="4000" placeholder="Share a tip, a high score, a question…"></textarea></label>
      <p class="form-error" role="alert" hidden></p>
      <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">Post</button></div>
    </form></div>`;
  const form = root.querySelector('form');
  form.title.focus();
  form.querySelector('[data-close]').onclick = () => { root.innerHTML = ''; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    try {
      const { id } = await account.api('posts', { method: 'POST', body: { title: form.title.value, body: form.body.value, gameId: form.gameId.value } });
      root.innerHTML = '';
      invalidateFeeds();
      toast('Posted', { kind: 'ok', icon: I.check });
      location.hash = `#/post/${id}`;
    } catch (ex) { const err = form.querySelector('.form-error'); err.textContent = ex.message; err.hidden = false; btn.disabled = false; }
  };
}

// ---------------------------------------------------------------- CLIP + POST pages
const items = new Map();     // 'clip:id' | 'post:id' -> { data, error }
const comments = new Map();  // 'clip:id' -> { list, error }
const viewed = new Set();

function loadItem(type, id) {
  const key = `${type}:${id}`;
  if (items.has(key)) return items.get(key);
  const entry = { loading: true };
  items.set(key, entry);
  account.api(`${type}s/${id}`)
    .then((r) => { entry.data = r[type]; })
    .catch((e) => { entry.error = e.message; })
    .finally(() => { entry.loading = false; const r = currentRoute(); if (r.name === type && r.arg === id) renderNow(); });
  return entry;
}
function loadComments(type, id) {
  const key = `${type}:${id}`;
  if (!comments.has(key)) {
    const entry = { loading: true, list: [] };
    comments.set(key, entry);
    account.api(`comments?type=${type}&id=${encodeURIComponent(id)}`)
      .then((r) => { entry.list = r.comments; })
      .catch((e) => { entry.error = e.message; })
      .finally(() => { entry.loading = false; paintComments(type, id); });
  }
  return comments.get(key);
}

function likeButton(type, x) {
  return `<button class="btn like-btn ${x.liked ? 'on' : ''}" data-action="like" data-type="${type}" data-id="${x.id}" data-like="${type}:${x.id}" aria-pressed="${x.liked}">${I.heart}<span>${x.likes}</span></button>`;
}

function commentsSection(type, id) {
  return `<section class="block comments"><h3>Comments</h3>
    ${account.me ? `<form class="comment-form" data-type="${type}" data-id="${id}">
      ${avatarHTML(account.me, 36)}
      <textarea class="input" name="body" rows="2" maxlength="1000" placeholder="Add a comment"></textarea>
      <button class="btn primary" type="submit">Comment</button>
    </form>` : `<div class="callout">${I.comment}<div><b>Join the conversation</b><span>Sign in to like and comment.</span></div><button class="btn sm primary" data-action="signin">Sign in</button></div>`}
    <div id="comment-list"></div></section>`;
}
function paintComments(type, id) {
  const el = $('#comment-list');
  const r = currentRoute();
  if (!el || r.name !== type || r.arg !== id) return;
  const c = loadComments(type, id);
  if (c.loading) { el.innerHTML = '<div class="people-note">Loading comments…</div>'; return; }
  if (c.error) { el.innerHTML = `<div class="people-note err">${esc(c.error)}</div>`; return; }
  el.innerHTML = c.list.length ? c.list.map((m) => `
    <div class="comment">
      <a href="#/profile/${encodeURIComponent(m.author.username)}">${avatarHTML(m.author, 36)}</a>
      <div class="cm-body">
        <div class="cm-head"><a href="#/profile/${encodeURIComponent(m.author.username)}"><b>${esc(m.author.displayName)}</b></a><span>${timeAgo(m.createdAt)}</span>
          ${m.canDelete ? `<button class="cm-del" data-action="cmtdel" data-cid="${m.id}" data-type="${type}" data-id="${id}" title="Delete comment">${I.trash}</button>` : ''}</div>
        <p>${textHTML(m.body)}</p>
      </div>
    </div>`).join('') : '<div class="people-note">No comments yet.</div>';
}

function authorRow(x, extra = '') {
  return `<div class="author-row">
    <a class="author" href="#/profile/${encodeURIComponent(x.author.username)}">${avatarHTML(x.author, 40)}<span><b>${esc(x.author.displayName)}</b><span>@${esc(x.author.username)}</span></span></a>
    ${extra}</div>`;
}

export function renderClip(id) {
  if (!account.available) { view.innerHTML = unavailable('This clip'); return; }
  const e = loadItem('clip', id);
  if (e.loading) { view.innerHTML = '<div class="boot"><div class="spinner"></div></div>'; return; }
  if (e.error) { view.innerHTML = `<div class="page empty"><h2>${esc(e.error)}</h2><a class="btn" href="#/community">Back to community</a></div>`; return; }
  const c = e.data;
  const g = getGame(c.gameId);
  const mine = account.me?.id === c.author.id;
  if (!viewed.has(id)) { viewed.add(id); account.api(`clips/${id}/view`, { method: 'POST', body: {} }).catch(() => {}); c.views++; }
  view.innerHTML = `
  <div class="page clip-page">
    <div class="cp-video"><video src="${esc(account.mediaUrl(`clips/${c.id}/video`))}" poster="${esc(thumbSrc(c))}" controls autoplay playsinline preload="auto"></video></div>
    <div class="cp-head">
      <div class="cp-title">
        <h1>${esc(c.title)}</h1>
        <div class="cp-meta">${g ? `<a href="#/community/${g.id}">${esc(g.title)}</a>` : ''}<span>${count(c.views, 'view')}</span><span>${formatDate(new Date(c.createdAt).toISOString().slice(0, 10))}</span>${c.visibility === 'unlisted' ? '<span>Unlisted</span>' : ''}</div>
      </div>
      <div class="cp-actions">
        ${likeButton('clip', c)}
        <button class="btn" data-action="share" data-hash="#/clip/${c.id}">${I.link}Copy link</button>
        ${mine ? `<button class="icon-btn square" data-action="delclip" data-id="${c.id}" title="Delete clip">${I.trash}</button>` : ''}
      </div>
    </div>
    ${authorRow(c)}
    ${c.description ? `<p class="cp-desc">${textHTML(c.description)}</p>` : ''}
    <div class="cp-cols">
      <div>${commentsSection('clip', c.id)}</div>
      ${g ? `<aside class="block" data-hide-empty hidden><h3>More from ${esc(g.title)}</h3>${feedBox({ type: 'clips', sort: 'top', game: g.id }, 'mini', '', '')}</aside>` : '<aside></aside>'}
    </div>
  </div>`;
  paintComments('clip', c.id);
  paintFeeds();
  // hide this clip from its own "more" list
  $$('.cp-cols .clip-card').forEach((a) => { if (a.getAttribute('href') === `#/clip/${c.id}`) a.remove(); });
}

export function renderPost(id) {
  if (!account.available) { view.innerHTML = unavailable('This post'); return; }
  const e = loadItem('post', id);
  if (e.loading) { view.innerHTML = '<div class="boot"><div class="spinner"></div></div>'; return; }
  if (e.error) { view.innerHTML = `<div class="page empty"><h2>${esc(e.error)}</h2><a class="btn" href="#/community">Back to community</a></div>`; return; }
  const p = e.data;
  const g = getGame(p.gameId);
  const mine = account.me?.id === p.author.id;
  view.innerHTML = `
  <div class="page post-page">
    <a class="back-link" href="#/community${g ? `/${g.id}` : ''}">${I.chevL}${g ? `${esc(g.title)} community` : 'Community'}</a>
    <article class="post-card">
      ${authorRow(p, `<span class="muted">${timeAgo(p.createdAt)}</span>`)}
      <h1>${esc(p.title)}</h1>
      ${p.body ? `<div class="post-body">${textHTML(p.body)}</div>` : ''}
      <div class="post-actions">${likeButton('post', p)}
        ${g ? `<a class="tag" href="#/community/${g.id}">${esc(g.title)}</a>` : ''}
        <span class="grow"></span>
        <button class="btn ghost" data-action="share" data-hash="#/post/${p.id}">${I.link}Copy link</button>
        ${mine ? `<button class="btn ghost" data-action="delpost" data-id="${p.id}">${I.trash}Delete</button>` : ''}</div>
    </article>
    ${commentsSection('post', p.id)}
  </div>`;
  paintComments('post', p.id);
}

// ---------------------------------------------------------------- STUDIO
let studioGame = '';
export function renderStudio(id) {
  if (id) { renderEditor(id); return; }
  const list = clips.cached();
  if (!list) { view.innerHTML = '<div class="boot"><div class="spinner"></div></div>'; clips.list().then(() => renderNow()); return; }
  const shown = list.filter((m) => !studioGame || m.gameId === studioGame);
  const total = list.reduce((n, m) => n + (m.size || 0), 0);
  view.innerHTML = `
  <div class="page studio">
    <div class="page-head"><h1>Studio</h1>
      <div class="row gap"><label class="btn">${I.upload}Import video<input type="file" id="studio-import" accept="video/webm,video/mp4,video/quicktime,.mov,.mkv" hidden></label></div>
    </div>
    <div class="studio-tips">
      <div><kbd>F8</kbd><span>Save the last ${clipSeconds()} seconds while playing</span></div>
      <div><kbd>F9</kbd><span>Start or stop a recording</span></div>
      <div class="muted">${count(list.length, 'clip')}, ${formatBytes(total)} on this device</div>
    </div>
    ${list.length ? `<div class="comm-filters"><select class="input select" id="studio-game" aria-label="Game">${gameOptions(studioGame, 'All games')}</select></div>` : ''}
    ${shown.length ? `<div class="clip-grid grid">${shown.map((m) => {
      const g = getGame(m.gameId);
      return `<a class="clip-card" href="#/studio/${m.id}">
        <div class="clip-thumb"><img data-thumb="${m.id}" src="${esc(clips.thumbUrlSync(m.id) || '')}" alt=""><span class="clip-dur">${dur(m.trimEnd - m.trimStart)}</span>${m.uploadedId ? '<span class="clip-flag ok">Shared</span>' : ''}</div>
        <div class="clip-info"><div class="clip-text"><b>${esc(m.title)}</b><span class="clip-stats">${g ? `<em>${esc(g.title)}</em>` : ''}<em>${timeAgo(m.createdAt)}</em><em>${formatBytes(m.size)}</em></span></div></div>
      </a>`; }).join('')}</div>`
    : `<div class="studio-empty">
        <div class="empty-icon">${I.film2}</div>
        <h2>${list.length ? 'No clips for this game' : 'Your clips will show up here'}</h2>
        <p class="muted narrow">Play any game and press <kbd>F8</kbd> to keep the last ${clipSeconds()} seconds, or <kbd>F9</kbd> to record. You can also import a video file.</p>
        <a class="btn primary" href="#/library">Go to library</a>
      </div>`}
  </div>`;
  $$('img[data-thumb]').forEach(async (img) => { if (!img.getAttribute('src')) img.src = await clips.thumbUrl(img.dataset.thumb); });
}
const clipSeconds = () => state.get().settings.replaySeconds || 30;

// ---- editor
let ed = null; // { id, url, video, start, end, duration, thumbAt, dirty }
function closeEditor() {
  if (!ed) return;
  ed.video?.pause();
  URL.revokeObjectURL(ed.url);
  ed.strip?.forEach((u) => URL.revokeObjectURL(u));
  ed = null;
}
export function leaveStudio(route) { if (ed && !(route.name === 'studio' && route.arg === ed.id)) closeEditor(); }

function renderEditor(id) {
  const meta = clips.get(id);
  if (!meta) {
    if (!clips.cached()) { view.innerHTML = '<div class="boot"><div class="spinner"></div></div>'; clips.list().then(() => renderNow()); return; }
    view.innerHTML = '<div class="page empty"><h2>That clip isn’t on this device</h2><a class="btn" href="#/studio">Back to Studio</a></div>';
    return;
  }
  if (ed?.id !== id) { closeEditor(); ed = { id, start: meta.trimStart, end: meta.trimEnd, duration: meta.duration, thumbAt: null }; }
  const g = getGame(meta.gameId);
  view.innerHTML = `
  <div class="page editor">
    <a class="back-link" href="#/studio">${I.chevL}Studio</a>
    <div class="ed-cols">
      <div class="ed-main">
        <div class="ed-stage"><video id="ed-video" playsinline preload="auto"></video><button class="ed-bigplay" data-action="edplay" aria-label="Play">${I.play}</button></div>
        <div class="ed-transport">
          <button class="icon-btn square" data-action="edplay" id="ed-playbtn" title="Play selection (Space)">${I.play}</button>
          <span class="ed-time mono"><b id="ed-cur">0:00.0</b> / <span id="ed-len">${durFine(ed.end - ed.start)}</span></span>
          <span class="grow"></span>
          <button class="btn sm" data-action="edmark" data-which="start" title="Shortcut: I">Set start</button>
          <button class="btn sm" data-action="edmark" data-which="end" title="Shortcut: O">Set end</button>
          <button class="btn sm ghost" data-action="edreset">Reset</button>
        </div>
        <div class="tl" id="tl">
          <div class="tl-strip" id="tl-strip"></div>
          <div class="tl-dim l"></div><div class="tl-dim r"></div>
          <div class="tl-sel"></div>
          <button class="tl-h start" data-h="start" aria-label="Trim start"></button>
          <button class="tl-h end" data-h="end" aria-label="Trim end"></button>
          <div class="tl-head"></div>
        </div>
        <div class="tl-labels"><span>Start <b id="ed-start">${durFine(ed.start)}</b></span><span>End <b id="ed-end">${durFine(ed.end)}</b></span><span>Full video ${durFine(meta.duration)}</span></div>
      </div>
      <aside class="ed-side">
        <div class="side-card">
          <h5>Details</h5>
          <label class="field"><span>Title</span><input class="input" id="ed-title" maxlength="80" value="${esc(meta.title)}"></label>
          <label class="field"><span>Game</span><select class="input select" id="ed-game">${gameOptions(meta.gameId)}</select></label>
          <button class="btn block ghost" data-action="edthumb">${I.image}Use current frame as thumbnail</button>
          <button class="btn block" data-action="edsave" id="ed-save">Save changes</button>
        </div>
        <div class="side-card buy">
          <h5>Share</h5>
          ${meta.uploadedId ? `<a class="callout tight" href="#/clip/${meta.uploadedId}">${I.check}<div><b>Shared to the community</b><span>View the clip</span></div></a>` : ''}
          <button class="btn block primary lg" data-action="edupload">${I.upload}${meta.uploadedId ? 'Share again' : 'Share to community'}</button>
          <button class="btn block" data-action="edexport">${I.download}Download video</button>
          <p class="ed-note">Exports as ${esc(exportLabel())}. <a href="#/settings">Change</a></p>
          <p class="ed-note" id="ed-note">Original: ${meta.width}×${meta.height}, ${formatBytes(meta.size)}, saved ${timeAgo(meta.createdAt).toLowerCase()}.</p>
        </div>
        <button class="btn block danger" data-action="eddelete">${I.trash}Delete clip</button>
      </aside>
    </div>
  </div>`;
  setupEditor(meta);
}

async function setupEditor(meta) {
  const v = $('#ed-video');
  const blob = await clips.getVideo(meta.id);
  if (!v || !ed || ed.id !== meta.id) return;
  if (!blob) { toast('The video file for this clip is missing.', { kind: 'error' }); return; }
  ed.blob = blob;
  if (!ed.url) ed.url = URL.createObjectURL(blob);
  v.src = ed.url;
  ed.video = v;
  await new Promise((r) => v.addEventListener('loadedmetadata', r, { once: true }));
  if (!Number.isFinite(v.duration)) { v.currentTime = 1e7; await new Promise((r) => setTimeout(r, 300)); }
  v.currentTime = ed.start;
  paintTimeline();
  const tick = () => {
    if (!ed || ed.video !== v) return;
    if (!v.paused && v.currentTime >= ed.end) { v.pause(); v.currentTime = ed.end; }
    const cur = $('#ed-cur'); if (cur) cur.textContent = durFine(Math.max(0, v.currentTime - ed.start));
    const head = $('.tl-head'); if (head) head.style.left = `${(v.currentTime / ed.duration) * 100}%`;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const syncPlay = () => {
    $('.ed-stage')?.classList.toggle('playing', !v.paused);
    const b = $('#ed-playbtn'); if (b) b.innerHTML = v.paused ? I.play : I.pause;
  };
  v.addEventListener('play', syncPlay); v.addEventListener('pause', syncPlay);
  v.addEventListener('click', () => edPlay());
  // timeline: click to seek, drag handles to trim
  const tl = $('#tl');
  const timeAt = (x) => { const r = tl.getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)) * ed.duration; };
  tl.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('.tl-h')?.dataset.h;
    tl.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const t = timeAt(ev.clientX);
      if (h === 'start') { ed.start = Math.min(t, ed.end - 0.5); v.currentTime = ed.start; }
      else if (h === 'end') { ed.end = Math.max(t, ed.start + 0.5); v.currentTime = ed.end; }
      else v.currentTime = Math.max(ed.start, Math.min(t, ed.end));
      if (h) ed.dirty = true;
      paintTimeline();
    };
    move(e);
    const up = () => { tl.removeEventListener('pointermove', move); tl.removeEventListener('pointerup', up); };
    tl.addEventListener('pointermove', move); tl.addEventListener('pointerup', up);
  });
  // filmstrip
  const strip = $('#tl-strip');
  const probe = await clips.loadVideo(ed.url).catch(() => null);
  if (!probe) return;
  const n = 10;
  ed.strip = [];
  for (let i = 0; i < n && ed && ed.video === v; i++) {
    const blobT = await clips.frameAt(probe, (ed.duration * (i + 0.5)) / n, 160).catch(() => null);
    if (!blobT || !strip.isConnected) break;
    const u = URL.createObjectURL(blobT); ed.strip.push(u);
    strip.insertAdjacentHTML('beforeend', `<img src="${u}" alt="">`);
  }
}

function paintTimeline() {
  if (!ed) return;
  const pct = (t) => `${(t / ed.duration) * 100}%`;
  const tl = $('#tl'); if (!tl) return;
  tl.querySelector('.tl-sel').style.cssText = `left:${pct(ed.start)};right:calc(100% - ${pct(ed.end)})`;
  tl.querySelector('.tl-dim.l').style.width = pct(ed.start);
  tl.querySelector('.tl-dim.r').style.left = pct(ed.end);
  tl.querySelector('.tl-h.start').style.left = pct(ed.start);
  tl.querySelector('.tl-h.end').style.left = pct(ed.end);
  $('#ed-start').textContent = durFine(ed.start);
  $('#ed-end').textContent = durFine(ed.end);
  $('#ed-len').textContent = durFine(ed.end - ed.start);
}

function edPlay() {
  const v = ed?.video; if (!v) return;
  if (!v.paused) { v.pause(); return; }
  if (v.currentTime < ed.start || v.currentTime >= ed.end - 0.05) v.currentTime = ed.start;
  v.play();
}

async function edSave({ quiet = false } = {}) {
  const meta = clips.get(ed.id);
  let thumb = null;
  if (ed.thumbAt != null) {
    const probe = await clips.loadVideo(ed.url);
    thumb = await clips.frameAt(probe, ed.thumbAt).catch(() => null);
    ed.thumbAt = null;
  }
  await clips.update(ed.id, { title: $('#ed-title').value.trim() || meta.title, gameId: $('#ed-game').value || null, trimStart: ed.start, trimEnd: ed.end }, thumb);
  ed.dirty = false;
  if (!quiet) toast('Changes saved', { kind: 'ok', icon: I.check });
}

const exportPrefs = () => ({ format: state.get().settings.clipFormat || 'mp4', quality: state.get().settings.clipQuality || 'best' });
const exportLabel = () => { const p = exportPrefs(); return `${transcode.FORMATS[p.format]?.label || 'MP4'}, ${(transcode.QUALITIES[p.quality]?.label || 'Best').toLowerCase()} quality`; };

// The final file: the selected part of the master recording, encoded once in the chosen format.
// Falls back to a real-time WebM render where the browser has no video encoder.
async function finalVideo({ onProgress, signal } = {}) {
  try {
    const out = await transcode.convert(ed.blob, { start: ed.start, end: ed.end, ...exportPrefs(), onProgress, signal });
    return out.blob;
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    console.warn('Conversion failed, falling back to WebM:', e);
    return clips.renderTrim(ed.blob, ed.start, ed.end, { onProgress, signal });
  }
}

function progressModal(title) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true"><h3>${esc(title)}</h3>
    <div class="modal-body"><p id="pm-text">Starting…</p><div class="bar lg pm-bar"><i id="pm-bar" style="width:0%"></i></div></div></div></div>`;
  return {
    set(text, p) { const t = $('#pm-text'); if (t) t.textContent = text; const b = $('#pm-bar'); if (b && p != null) b.style.width = `${Math.round(p * 100)}%`; },
    close() { root.innerHTML = ''; },
  };
}

async function edExport() {
  await edSave({ quiet: true });
  const meta = clips.get(ed.id);
  const pm = progressModal('Preparing your video');
  try {
    const blob = await finalVideo({ onProgress: (p) => pm.set(`Encoding ${exportLabel()}… ${Math.round(p * 100)}%`, p) });
    pm.close();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${meta.title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'clip'}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
    toast(`Downloaded ${esc(a.download)} (${formatBytes(blob.size)})`, { kind: 'ok', icon: I.download });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
  } catch (e) { pm.close(); toast(esc(e.message), { kind: 'error' }); }
}

function uploadModal() {
  if (!account.available) { toast('Sharing needs the Nexus community server, which can’t be reached right now.', { kind: 'error' }); return; }
  if (!account.me) { authModal('signin'); return; }
  const meta = clips.get(ed.id);
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-backdrop"><form class="modal auth wide" role="dialog" aria-modal="true">
      <h3>Share to community</h3>
      <label class="field"><span>Title</span><input class="input" name="title" maxlength="80" value="${esc($('#ed-title')?.value || meta.title)}" required></label>
      <label class="field"><span>Description <em>optional</em></span><textarea class="input" name="description" rows="3" maxlength="1000"></textarea></label>
      <div class="field"><span>Who can see it</span>
        <label class="radio"><input type="radio" name="visibility" value="public" checked><span><b>Public</b><em>Shows in the community and on your profile.</em></span></label>
        <label class="radio"><input type="radio" name="visibility" value="unlisted"><span><b>Unlisted</b><em>Only people with the link can watch it.</em></span></label>
      </div>
      <div class="upload-progress" hidden><p id="up-text"></p><div class="bar lg"><i id="up-bar" style="width:0%"></i></div></div>
      <p class="form-error" role="alert" hidden></p>
      <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn primary" type="submit">${I.upload}Share clip</button></div>
    </form></div>`;
  const form = root.querySelector('form');
  form.title.focus();
  let abort = null;
  form.querySelector('[data-close]').onclick = () => { abort?.abort(); root.innerHTML = ''; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); btn.disabled = true;
    const err = form.querySelector('.form-error'); err.hidden = true;
    const prog = form.querySelector('.upload-progress'); prog.hidden = false;
    const set = (t, p) => { $('#up-text').textContent = t; $('#up-bar').style.width = `${Math.round(p * 100)}%`; };
    abort = new AbortController();
    try {
      await edSave({ quiet: true });
      set('Encoding video…', 0);
      const video = await finalVideo({ signal: abort.signal, onProgress: (p) => set(`Encoding ${exportLabel()}… ${Math.round(p * 100)}%`, p) });
      const { id } = await account.api('clips', { method: 'POST', body: {
        title: form.title.value, description: form.description.value, visibility: form.visibility.value,
        gameId: clips.get(ed.id).gameId, duration: ed.end - ed.start, size: video.size, mime: video.type || meta.mime,
      } });
      await account.upload(`clips/${id}/video`, video, (p) => set(`Uploading… ${Math.round(p * 100)}%`, p));
      set('Finishing…', 1);
      const thumb = await clips.getThumb(ed.id);
      if (thumb) await account.upload(`clips/${id}/thumb`, thumb).catch(() => {});
      await clips.update(ed.id, { uploadedId: id });
      root.innerHTML = '';
      invalidateFeeds();
      toast('Your clip is live in the community', { kind: 'ok', icon: I.check, action: { label: 'Copy link', run: () => copyLink(`#/clip/${id}`) } });
      location.hash = `#/clip/${id}`;
    } catch (ex) {
      if (ex.name === 'AbortError') return;
      err.textContent = ex.message; err.hidden = false; btn.disabled = false; prog.hidden = true;
    }
  };
}

async function importVideo(file) {
  if (!file) return;
  if (!/^video\//.test(file.type)) { toast('Choose a WebM or MP4 video file.', { kind: 'error' }); return; }
  if (file.size > 1024 ** 3) { toast('That video is larger than 1 GB. Trim it in another editor first.', { kind: 'error' }); return; }
  try {
    const meta = await clips.add({ blob: file, title: file.name.replace(/\.[^.]+$/, ''), source: 'import' });
    location.hash = `#/studio/${meta.id}`;
  } catch (e) { toast(`Couldn’t import that video: ${esc(e.message)}`, { kind: 'error' }); }
}

async function copyLink(hash) {
  const url = account.shareUrl(hash);
  try { await navigator.clipboard.writeText(url); toast('Link copied', { icon: I.link }); }
  catch { prompt('Copy this link', url); }
}

// ---------------------------------------------------------------- small embeds for other pages
export function gameCommunityHTML(gameId) {
  if (!account.available) return '';
  return `<section class="block" data-hide-empty hidden>
    <div class="shelf-head"><h3>Community clips</h3><a class="btn sm ghost" href="#/community/${gameId}">See all</a></div>
    ${feedBox({ type: 'clips', sort: 'top', game: gameId }, 'mini', '')}
  </section>`;
}
export function profileClipsHTML(username, self) {
  if (!account.available) return '';
  return `<section class="block"><h3>Clips</h3>${feedBox({ type: 'clips', sort: 'new', user: username }, 'grid', self ? 'Clips you share show up here. Make one in the Studio.' : 'No clips shared yet.')}</section>`;
}

// ---------------------------------------------------------------- actions + events
function updateLike(type, id, liked, likes) {
  const patch = (x) => { if (x && x.id === id) { x.liked = liked; x.likes = likes; } };
  feeds.forEach((f) => f.items.forEach(patch));
  patch(items.get(`${type}:${id}`)?.data);
  $$(`[data-like="${type}:${id}"]`).forEach((b) => { b.classList.toggle('on', liked); b.setAttribute('aria-pressed', liked); b.querySelector('span').textContent = likes; });
}

export const actions = {
  comm: (b) => { comm[b.dataset.k] = b.dataset.v; renderNow(); },
  feedmore: (b) => { const box = b.closest('[data-feed]'); loadFeed(JSON.parse(box.dataset.feed), { more: true }); paintFeeds(); },
  newpost: () => newPostModal(),
  like: async (b) => {
    if (!account.me) { authModal('signin'); return; }
    const { type, id } = b.dataset;
    const was = b.classList.contains('on');
    const n = +b.querySelector('span').textContent;
    updateLike(type, id, !was, n + (was ? -1 : 1));
    try { const r = await account.api('like', { method: 'POST', body: { type, id } }); updateLike(type, id, r.liked, r.likes); }
    catch (e) { updateLike(type, id, was, n); toast(esc(e.message), { kind: 'error' }); }
  },
  share: (b) => copyLink(b.dataset.hash),
  cmtdel: async (b) => {
    if (!(await confirmModal({ title: 'Delete comment?', body: '<p>This can’t be undone.</p>', confirm: 'Delete', danger: true }))) return;
    try {
      await account.api(`comments/${b.dataset.cid}`, { method: 'DELETE' });
      const c = comments.get(`${b.dataset.type}:${b.dataset.id}`);
      if (c) c.list = c.list.filter((m) => String(m.id) !== b.dataset.cid);
      paintComments(b.dataset.type, b.dataset.id);
    } catch (e) { toast(esc(e.message), { kind: 'error' }); }
  },
  delclip: async (b) => {
    if (!(await confirmModal({ title: 'Delete this clip?', body: '<p>It will be removed from the community for everyone, with its likes and comments. The copy in your Studio stays.</p>', confirm: 'Delete clip', danger: true }))) return;
    try {
      await account.api(`clips/${b.dataset.id}`, { method: 'DELETE' });
      items.delete(`clip:${b.dataset.id}`); invalidateFeeds();
      const local = (clips.cached() || []).find((m) => m.uploadedId === b.dataset.id);
      if (local) await clips.update(local.id, { uploadedId: null });
      toast('Clip deleted', { icon: I.trash });
      location.hash = '#/community';
    } catch (e) { toast(esc(e.message), { kind: 'error' }); }
  },
  delpost: async (b) => {
    if (!(await confirmModal({ title: 'Delete this post?', body: '<p>The post and its comments will be removed for everyone.</p>', confirm: 'Delete post', danger: true }))) return;
    try {
      await account.api(`posts/${b.dataset.id}`, { method: 'DELETE' });
      items.delete(`post:${b.dataset.id}`); invalidateFeeds();
      toast('Post deleted', { icon: I.trash });
      location.hash = '#/community';
    } catch (e) { toast(esc(e.message), { kind: 'error' }); }
  },
  edplay: () => edPlay(),
  edmark: (b) => {
    const t = ed?.video?.currentTime ?? 0;
    if (b.dataset.which === 'start') ed.start = Math.min(t, ed.end - 0.5); else ed.end = Math.max(t, ed.start + 0.5);
    ed.dirty = true; paintTimeline();
  },
  edreset: () => { ed.start = 0; ed.end = ed.duration; ed.dirty = true; paintTimeline(); },
  edthumb: () => { ed.thumbAt = ed.video?.currentTime || 0; ed.dirty = true; toast('Thumbnail will update when you save', { icon: I.image }); },
  edsave: () => edSave(),
  edexport: () => edExport(),
  edupload: () => uploadModal(),
  eddelete: async () => {
    const meta = clips.get(ed.id);
    if (!(await confirmModal({ title: `Delete “${meta.title}”?`, body: `<p>The video is removed from this device${meta.uploadedId ? '. The copy shared to the community stays up' : ''}.</p>`, confirm: 'Delete clip', danger: true }))) return;
    const id = ed.id; closeEditor();
    await clips.remove(id);
    toast('Clip deleted', { icon: I.trash });
    location.hash = '#/studio';
  },
};

document.addEventListener('submit', async (e) => {
  const form = e.target.closest('.comment-form');
  if (!form) return;
  e.preventDefault();
  const { type, id } = form.dataset;
  const btn = form.querySelector('[type=submit]'); btn.disabled = true;
  try {
    const { comment } = await account.api('comments', { method: 'POST', body: { type, id, body: form.body.value } });
    form.body.value = '';
    const c = comments.get(`${type}:${id}`);
    if (c) c.list.push(comment);
    const it = items.get(`${type}:${id}`)?.data; if (it) it.comments++;
    paintComments(type, id);
  } catch (ex) { toast(esc(ex.message), { kind: 'error' }); }
  btn.disabled = false;
});
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('.comment-form') && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.target.form.requestSubmit(); return; }
  if (!ed || currentRoute().name !== 'studio' || e.target.matches('input, textarea, select') || $('#modal-root').children.length) return;
  if (e.key === ' ') { e.preventDefault(); edPlay(); }
  if (e.key === 'i' || e.key === 'I') actions.edmark({ dataset: { which: 'start' } });
  if (e.key === 'o' || e.key === 'O') actions.edmark({ dataset: { which: 'end' } });
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'comm-game') location.hash = e.target.value ? `#/community/${e.target.value}` : '#/community';
  if (e.target.id === 'studio-game') { studioGame = e.target.value; renderNow(); }
  if (e.target.id === 'studio-import') importVideo(e.target.files[0]);
  if (e.target.id === 'ed-title' || e.target.id === 'ed-game') { if (ed) ed.dirty = true; }
});
window.addEventListener('beforeunload', (e) => { if (ed?.dirty) e.preventDefault(); });
