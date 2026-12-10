import { $, $$, esc, formatBytes, formatDuration, formatDate, timeAgo, richText, youtubeId } from './util.js';
import * as catalog from './catalog.js';
import { games, getGame } from './catalog.js';
import * as store from './storage.js';
import { installs } from './storage.js';
import * as inst from './installer.js';
import * as state from './state.js';
import * as player from './player.js';

const view = $('#view');
const I = {
  play: '<svg viewBox="0 0 24 24" class="fill"><path d="M7 4.5v15l13-7.5z"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14"/></svg>',
  update: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>',
  info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  box: '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/></svg>',
  disk: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 14h.01M11 14h6"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
  store: '<svg viewBox="0 0 24 24"><path d="M4 9l1.5-5h13L20 9M4 9v10h16V9M4 9h16"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 19V5m0 0l-6 6m6-6l6 6"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
  chevL: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  chevR: '<svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>',
  film: '<svg viewBox="0 0 24 24" class="fill"><path d="M8 5.5v13l11-6.5z"/></svg>',
};

// ---------------------------------------------------------------- toasts / modal
export function toast(html, { kind = '', icon = '', timeout = 4500, action } = {}) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon ? `<span class="toast-icon">${icon}</span>` : ''}<div class="toast-body">${html}</div>${action ? `<button class="btn sm">${esc(action.label)}</button>` : ''}`;
  if (action) el.querySelector('button').onclick = () => { action.run(); el.remove(); };
  $('#toasts').append(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 300); }, timeout);
}

function confirmModal({ title, body, confirm = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    $('#modal-root').innerHTML = `
      <div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">
        <h3>${esc(title)}</h3><div class="modal-body">${body}</div>
        <div class="modal-actions"><button class="btn ghost" data-m="0">Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-m="1">${esc(confirm)}</button></div>
      </div></div>`;
    const root = $('#modal-root');
    const done = (v) => { root.innerHTML = ''; resolve(v); };
    root.querySelector('.modal-backdrop').addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-backdrop')) done(false);
      const b = e.target.closest('[data-m]');
      if (b) done(b.dataset.m === '1');
    });
    root.querySelector('[data-m="1"]').focus();
  });
}

// ---------------------------------------------------------------- shared bits
function gameState(id) {
  const job = inst.jobFor(id);
  if (job) return { key: 'job', job };
  if (!inst.isInstalled(id)) return { key: 'install' };
  if (inst.hasUpdate(id)) return { key: 'update' };
  return { key: 'play' };
}

function actionButton(g, size = 'xl') {
  const s = gameState(g.id);
  if (s.key === 'job') {
    const pct = s.job.total ? Math.min(100, Math.round((s.job.received / s.job.total) * 100)) : 0;
    const label = s.job.state === 'queued' ? 'Queued' : s.job.state === 'downloading' ? `${pct}%` : s.job.state === 'verifying' ? 'Verifying' : 'Installing';
    return `<button class="btn ${size} progressbtn" data-job="${g.id}" data-action="goto" data-href="#/downloads" style="--p:${s.job.state === 'downloading' ? pct : 100}%">
      <span class="pb-fill"></span><span class="pb-label">${s.job.kind === 'update' ? 'Updating' : 'Installing'} ${label}</span></button>`;
  }
  if (s.key === 'install') return `<button class="btn ${size} install" data-action="install" data-id="${g.id}">${I.download}Install</button>`;
  if (s.key === 'update') return `<button class="btn ${size} update" data-action="update" data-id="${g.id}">${I.update}Update</button>`;
  return `<button class="btn ${size} play" data-action="play" data-id="${g.id}">${I.play}Play</button>`;
}

function tagList(g, max = 99) {
  return (g.tags || []).slice(0, max).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
}

function statusPill(id) {
  if (inst.jobFor(id)) return '<span class="pill blue">Downloading</span>';
  if (inst.hasUpdate(id)) return '<span class="pill green">Update available</span>';
  if (inst.isInstalled(id)) return '<span class="pill">Installed</span>';
  return '';
}

// ---------------------------------------------------------------- router
const routes = { store: renderStore, game: renderGamePage, library: renderLibrary, downloads: renderDownloads, settings: renderSettings, search: renderSearch };
let route = { name: 'store', arg: null };

function parseHash() {
  const [, name = 'store', arg = null] = (location.hash || '#/store').match(/^#\/([^/]*)\/?(.*)$/) || [];
  return { name: routes[name] ? name : 'store', arg: arg ? decodeURIComponent(arg) : null };
}

function render({ keepScroll = false } = {}) {
  const top = view.scrollTop;
  const libScroll = $('.lib-list')?.scrollTop;
  route = parseHash();
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === (route.name === 'game' ? 'store' : route.name)));
  routes[route.name](route.arg);
  if (keepScroll) { view.scrollTop = top; if (libScroll != null && $('.lib-list')) $('.lib-list').scrollTop = libScroll; }
  renderChrome();
}

// re-render the current view but keep scroll + focus (used on progress/state updates)
let rerenderQueued = false;
function refresh() {
  if (rerenderQueued) return;
  rerenderQueued = true;
  requestAnimationFrame(() => {
    rerenderQueued = false;
    if (document.activeElement?.matches?.('input[type="search"], input[type="text"]') && view.contains(document.activeElement)) {
      renderChrome(); return; // don't steal focus while typing
    }
    render({ keepScroll: true });
  });
}

// ---------------------------------------------------------------- chrome (sidebar etc.)
function renderChrome() {
  const recent = games
    .filter((g) => inst.isInstalled(g.id))
    .sort((a, b) => state.stats(b.id).lastPlayed - state.stats(a.id).lastPlayed)
    .slice(0, 6);
  $('#quick-launch').innerHTML = recent.length ? recent.map((g) => `
    <a class="ql-item ${route.name === 'library' && route.arg === g.id ? 'active' : ''}" href="#/library/${g.id}" title="${esc(g.title)}">
      <img src="${esc(g.media.icon || g.media.capsule)}" alt=""><span>${esc(g.title)}</span>
      ${inst.hasUpdate(g.id) ? '<i class="dot green"></i>' : ''}
    </a>`).join('') : '<div class="ql-empty">Installed games show up here.</div>';

  const active = inst.queue.find((j) => j.state !== 'queued') || inst.queue[0];
  const ups = inst.updatesAvailable().length;
  const n = inst.queue.length;
  $('#sidebar-download').innerHTML = active ? `
    <a class="sd-card" href="#/downloads">
      <img src="${esc(getGame(active.id)?.media.icon || '')}" alt="">
      <div class="sd-info"><div class="sd-row"><span>${active.kind === 'update' ? 'Updating' : 'Installing'}</span><span>${n > 1 ? `1 of ${n}` : ''}</span></div>
      <div class="bar"><i style="width:${active.total ? Math.round(active.received / active.total * 100) : 3}%"></i></div></div>
    </a>` : ups ? `<a class="sd-card updates" href="#/downloads">${I.update}<div class="sd-info"><div class="sd-row"><span>${ups} update${ups > 1 ? 's' : ''} available</span></div></div></a>` : '';
  const badge = n || ups;
  $('#dl-badge').hidden = !badge; $('#dl-badge').textContent = badge;
  $('#nav-dl-count').hidden = !badge; $('#nav-dl-count').textContent = badge;
  const name = state.get().profile.name;
  $('#profile-name').textContent = name; $('#avatar').textContent = name[0]?.toUpperCase() || 'P';
}

// ---------------------------------------------------------------- STORE
let heroIndex = 0, heroTimer = null;
function renderStore() {
  const feat = catalog.featured.length ? catalog.featured : games;
  heroIndex %= Math.max(1, feat.length);
  const recentlyUpdated = [...games].sort((a, b) => String(b.changelog[0]?.date || '').localeCompare(String(a.changelog[0]?.date || ''))).slice(0, 4);
  view.innerHTML = `
  <div class="page store">
    ${feat.length ? `<section class="featured">
      <div class="feat-main" id="feat-main"></div>
      <div class="feat-list">${feat.map((g, i) => `
        <button class="feat-item ${i === heroIndex ? 'active' : ''}" data-action="feat" data-i="${i}">
          <img src="${esc(g.media.capsule)}" alt=""><span>${esc(g.title)}</span><i class="feat-timer"></i>
        </button>`).join('')}</div>
    </section>` : ''}

    <section class="shelf">
      <div class="shelf-head"><h2>All games</h2><span class="muted">${games.length} game${games.length === 1 ? '' : 's'}</span></div>
      <div class="grid">${games.map(cardHTML).join('') || '<p class="muted">No games yet — add one with <code>npm run add-game</code>.</p>'}</div>
    </section>

    <section class="shelf">
      <div class="shelf-head"><h2>Latest updates</h2></div>
      <div class="news">${recentlyUpdated.map((g) => g.changelog[0] ? `
        <a class="news-item" href="#/game/${g.id}">
          <img src="${esc(g.media.screenshots[0] || g.media.hero)}" alt="">
          <div><div class="news-meta"><b>${esc(g.title)}</b><span>Version ${esc(g.changelog[0].version)}</span><span>${esc(formatDate(g.changelog[0].date))}</span></div>
          <h4>${esc(g.changelog[0].title || 'Patch notes')}</h4>
          <p>${esc((g.changelog[0].notes || []).slice(0, 2).join('. '))}</p></div>
        </a>` : '').join('')}</div>
    </section>
  </div>`;
  paintHero(feat);
}

function paintHero(feat) {
  const g = feat[heroIndex];
  const el = $('#feat-main');
  if (!g || !el) return;
  el.style.setProperty('--accent', g.accent);
  el.innerHTML = `
    <img class="feat-bg" src="${esc(g.media.hero)}" alt="">
    <div class="feat-shade"></div>
    <div class="feat-copy">
      ${g.media.logo ? `<img class="feat-logo" src="${esc(g.media.logo)}" alt="${esc(g.title)}">` : `<h1>${esc(g.title)}</h1>`}
      <div class="feat-kicker"><span class="pill">${inst.isInstalled(g.id) ? 'In your library' : 'Free'}</span><span class="pill">Version ${esc(g.version)}</span></div>
      <p>${esc(g.tagline)}</p>
      <div class="feat-actions">${actionButton(g, 'lg')}<a class="btn lg glass" href="#/game/${g.id}">${I.info}Details</a></div>
    </div>`;
  $$('.feat-item').forEach((b, i) => b.classList.toggle('active', i === heroIndex));
  clearTimeout(heroTimer);
  if (!state.get().settings.reduceMotion && feat.length > 1) {
    heroTimer = setTimeout(() => {
      if (route.name !== 'store' || !document.hasFocus()) { heroTimer = setTimeout(() => paintHero(feat), 2000); return; }
      heroIndex = (heroIndex + 1) % feat.length;
      paintHero(feat);
    }, 8000);
  }
}

function cardHTML(g) {
  return `
  <a class="card" href="#/game/${g.id}" style="--accent:${esc(g.accent)}">
    <div class="card-art"><img src="${esc(g.media.capsule)}" alt="" loading="lazy">${statusPill(g.id)}</div>
    <div class="card-meta">
      <div class="card-kicker">${esc(g.developer)}</div>
      <div class="card-title">${esc(g.title)}</div>
      <div class="card-sub">${inst.isInstalled(g.id) ? `<span class="owned">${I.check} In library</span>` : '<span>Free</span>'}<span class="muted">${formatBytes(g.size)}</span></div>
    </div>
  </a>`;
}

function renderSearch(q = '') {
  const res = catalog.searchGames(q);
  view.innerHTML = `<div class="page"><div class="shelf"><div class="shelf-head"><h2>Results for “${esc(q)}”</h2><span class="muted">${res.length} found</span></div>
    <div class="grid">${res.map(cardHTML).join('') || '<p class="muted">Nothing matched your search.</p>'}</div></div></div>`;
}

// ---------------------------------------------------------------- GAME (store page)
let mediaIndex = 0, mediaFor = null;
function renderGamePage(id) {
  const g = getGame(id);
  if (!g) { view.innerHTML = '<div class="page empty"><h2>Game not found</h2><a class="btn" href="#/store">Back to store</a></div>'; return; }
  if (mediaFor !== id) { mediaIndex = 0; mediaFor = id; }
  const media = [...(g.media.trailer ? [{ type: 'trailer', src: g.media.trailer, thumb: g.media.trailerPoster }] : []), ...g.media.screenshots.map((s) => ({ type: 'image', src: s, thumb: s }))];
  const st = state.stats(id);
  view.innerHTML = `
  <div class="page gamepage" style="--accent:${esc(g.accent)}">
    <div class="gp-backdrop" style="background-image:url('${esc(g.media.hero)}')"></div>
    <div class="gp-head">
      <h1>${esc(g.title)}</h1>
      <div class="gp-sub">${tagList(g, 5)}</div>
    </div>
    <div class="gp-cols">
      <div class="gp-main">
        <div class="gallery">
          <div class="gallery-view" id="gallery-view"></div>
          ${media.length > 1 ? `<div class="gallery-thumbs">${media.map((m, i) => `
            <button class="gthumb ${i === mediaIndex ? 'active' : ''}" data-action="media" data-i="${i}">
              <img src="${esc(m.thumb)}" alt="">${m.type === 'trailer' ? `<span class="gthumb-play">${I.film}</span>` : ''}
            </button>`).join('')}</div>` : ''}
        </div>
        <section class="block"><h3>About this game</h3><div class="rich">${richText(g.description)}</div></section>
        ${g.controls.length ? `<section class="block"><h3>Controls</h3><div class="controls">${g.controls.map((c) => `<div class="ctrl"><span class="keys">${(Array.isArray(c.keys) ? c.keys : [c.keys]).map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span><span>${esc(c.action)}</span></div>`).join('')}</div></section>` : ''}
        ${changelogHTML(g)}
      </div>
      <aside class="gp-side">
        <div class="side-card buy">
          ${g.media.logo ? `<img class="side-logo" src="${esc(g.media.logo)}" alt="">` : ''}
          <div class="price">${inst.isInstalled(id) ? 'In library' : 'Free'}</div>
          ${actionButton(g, 'xl block')}
          ${inst.isInstalled(id) ? `<a class="btn block ghost" href="#/library/${id}">View in library</a>` : ''}
          <button class="btn block ghost ${state.isFavorite(id) ? 'on' : ''}" data-action="fav" data-id="${id}">${I.star}${state.isFavorite(id) ? 'Favorited' : 'Add to favorites'}</button>
        </div>
        <div class="side-card">
          <dl class="facts">
            <div><dt>Developer</dt><dd>${esc(g.developer)}</dd></div>
            <div><dt>Release date</dt><dd>${esc(formatDate(g.releaseDate))}</dd></div>
            <div><dt>Latest version</dt><dd>${esc(g.version)}</dd></div>
            ${inst.isInstalled(id) ? `<div><dt>Installed</dt><dd>${esc(inst.installedVersion(id))}</dd></div>` : ''}
            <div><dt>Download size</dt><dd>${formatBytes(g.size)}</dd></div>
            <div><dt>Made with</dt><dd>${esc(g.engine || (g.source.type === 'html' ? 'TurboWarp Packager' : 'Scratch / TurboWarp'))}</dd></div>
            ${st.playtime ? `<div><dt>Your play time</dt><dd>${formatDuration(st.playtime)}</dd></div>` : ''}
          </dl>
        </div>
        <div class="side-card"><div class="tags">${tagList(g)}</div></div>
      </aside>
    </div>
  </div>`;
  paintMedia(media);
}

function paintMedia(media) {
  const el = $('#gallery-view');
  if (!el) return;
  const m = media[mediaIndex];
  if (!m) { el.innerHTML = ''; el.classList.add('empty'); return; }
  const yt = m.type === 'trailer' && youtubeId(m.src);
  el.innerHTML = m.type === 'image'
    ? `<img src="${esc(m.src)}" alt="">`
    : yt ? `<iframe src="https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&mute=1&rel=0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>`
    : `<video src="${esc(m.src)}" poster="${esc(m.thumb)}" controls autoplay muted playsinline></video>`;
  $$('.gthumb').forEach((b, i) => b.classList.toggle('active', i === mediaIndex));
  el._media = media;
}

function changelogHTML(g, limit = 99) {
  if (!g.changelog.length) return '';
  const installed = inst.installedVersion(g.id);
  return `<section class="block"><h3>Patch notes</h3><div class="changelog">${g.changelog.slice(0, limit).map((c) => `
    <article class="cl-item">
      <div class="cl-head"><span class="cl-ver">Version ${esc(c.version)}</span>${c.version === installed ? '<span class="pill">Installed</span>' : ''}<span class="muted">${esc(formatDate(c.date))}</span></div>
      ${c.title ? `<h4>${esc(c.title)}</h4>` : ''}
      <ul>${(c.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    </article>`).join('')}</div></section>`;
}

// ---------------------------------------------------------------- LIBRARY
let libFilter = 'all', libQuery = '', libTab = 'overview';
function renderLibrary(id) {
  const sorted = [...games].sort((a, b) => a.title.localeCompare(b.title));
  if (!id) {
    const first = [...games].filter((g) => inst.isInstalled(g.id)).sort((a, b) => state.stats(b.id).lastPlayed - state.stats(a.id).lastPlayed)[0] || sorted[0];
    if (first) { history.replaceState(null, '', `#/library/${first.id}`); id = first.id; route.arg = id; }
  }
  const list = sorted.filter((g) => {
    if (libFilter === 'installed' && !inst.isInstalled(g.id)) return false;
    if (libFilter === 'updates' && !inst.hasUpdate(g.id)) return false;
    if (libFilter === 'favorites' && !state.isFavorite(g.id)) return false;
    return !libQuery || g.title.toLowerCase().includes(libQuery.toLowerCase());
  });
  const recent = list.filter((g) => state.stats(g.id).lastPlayed).sort((a, b) => state.stats(b.id).lastPlayed - state.stats(a.id).lastPlayed);
  const rest = list.filter((g) => !recent.includes(g));
  const row = (g) => `
    <a class="lib-row ${g.id === id ? 'active' : ''} ${inst.isInstalled(g.id) ? 'installed' : ''}" href="#/library/${g.id}">
      <img src="${esc(g.media.icon || g.media.capsule)}" alt=""><span class="lib-name">${esc(g.title)}</span>
      ${inst.jobFor(g.id) ? '<span class="lib-state blue">⬇</span>' : inst.hasUpdate(g.id) ? '<span class="lib-state green">Update</span>' : ''}
    </a>`;
  view.innerHTML = `
  <div class="library">
    <div class="lib-side">
      <label class="lib-search">${'<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>'}<input type="search" id="lib-q" placeholder="Search library" value="${esc(libQuery)}"></label>
      <div class="chips">${[['all', 'All'], ['installed', 'Installed'], ['updates', 'Updates'], ['favorites', 'Favorites']].map(([k, l]) => `<button class="chip ${libFilter === k ? 'on' : ''}" data-action="libfilter" data-f="${k}">${l}</button>`).join('')}</div>
      <div class="lib-list">
        ${recent.length ? `<div class="lib-group">Recent <span>(${recent.length})</span></div>${recent.map(row).join('')}` : ''}
        ${rest.length ? `<div class="lib-group">${recent.length ? 'All games' : 'Games'} <span>(${rest.length})</span></div>${rest.map(row).join('')}` : ''}
        ${!list.length ? '<div class="ql-empty">No games match.</div>' : ''}
      </div>
    </div>
    <div class="lib-detail" id="lib-detail">${id && getGame(id) ? libraryDetail(getGame(id)) : '<div class="empty"><h2>Your library is empty</h2><a class="btn primary" href="#/store">Browse the store</a></div>'}</div>
  </div>`;
}

function libraryDetail(g) {
  const st = state.stats(g.id);
  const m = installs.get(g.id);
  const tabs = [['overview', 'Overview'], ['notes', 'Patch notes'], ['controls', 'Controls'], ['media', 'Media']];
  return `
  <div class="ld" style="--accent:${esc(g.accent)}">
    <div class="ld-hero">
      <img class="ld-hero-bg" src="${esc(g.media.hero)}" alt="">
      <div class="ld-hero-shade"></div>
      ${g.media.logo ? `<img class="ld-logo" src="${esc(g.media.logo)}" alt="${esc(g.title)}">` : `<h1 class="ld-title">${esc(g.title)}</h1>`}
      <div class="ld-badges">${m ? '<span>Installed locally</span>' : ''}${(g.tags || []).slice(0, 2).map((t) => `<span>${esc(t)}</span>`).join('')}</div>
    </div>
    <div class="ld-bar">
      ${actionButton(g, 'xl')}
      <div class="ld-stats">
        <div class="ld-stat">${I.box}<div><b>Version</b><span>${esc(m ? m.version : g.version)}${inst.hasUpdate(g.id) ? ` → ${esc(g.version)}` : ''}</span></div></div>
        <div class="ld-stat">${I.cal}<div><b>Last played</b><span>${timeAgo(st.lastPlayed)}</span></div></div>
        <div class="ld-stat">${I.clock}<div><b>Play time</b><span>${formatDuration(st.playtime)}</span></div></div>
        <div class="ld-stat">${I.disk}<div><b>${m ? 'On disk' : 'Download'}</b><span>${formatBytes(m?.size || g.size)}</span></div></div>
      </div>
      <div class="ld-tools">
        <div class="menu-wrap">
          <button class="icon-btn square" data-action="menu" title="Manage">${I.gear}</button>
          <div class="menu" hidden>
            ${m ? `<button data-action="play" data-id="${g.id}">${I.play}Play</button>
            <button data-action="check" data-id="${g.id}">${I.update}Check for updates</button>
            <button data-action="verify" data-id="${g.id}">${I.shield}Verify game files</button>
            ${window.txd ? `<button data-action="reveal" data-id="${g.id}">${I.disk}Browse local files</button>` : ''}
            <hr><button class="danger" data-action="uninstall" data-id="${g.id}">${I.trash}Uninstall</button>`
            : `<button data-action="install" data-id="${g.id}">${I.download}Install</button>`}
          </div>
        </div>
        <a class="icon-btn square" href="#/game/${g.id}" title="Store page">${I.info}</a>
        <button class="icon-btn square ${state.isFavorite(g.id) ? 'on' : ''}" data-action="fav" data-id="${g.id}" title="Favorite">${I.star}</button>
      </div>
    </div>
    <div class="ld-tabs">${tabs.map(([k, l]) => `<button class="ld-tab ${libTab === k ? 'on' : ''}" data-action="libtab" data-t="${k}">${l}</button>`).join('')}</div>
    <div class="ld-body">
      <div class="ld-main">${libTabBody(g)}</div>
      <aside class="ld-aside">
        <div class="side-card">
          <h5>Your stats</h5>
          <div class="statgrid">
            <div><b>${formatDuration(st.playtime)}</b><span>played</span></div>
            <div><b>${st.launches}</b><span>launch${st.launches === 1 ? '' : 'es'}</span></div>
          </div>
        </div>
        <div class="side-card">
          <h5>Details</h5>
          <dl class="facts">
            <div><dt>Developer</dt><dd>${esc(g.developer)}</dd></div>
            <div><dt>Released</dt><dd>${esc(formatDate(g.releaseDate))}</dd></div>
            ${m ? `<div><dt>Installed</dt><dd>${esc(formatDate(new Date(m.installedAt).toISOString().slice(0, 10)))}</dd></div>` : ''}
            <div><dt>Stage</dt><dd>${g.stage.width}×${g.stage.height} @ ${g.options.fps} FPS</dd></div>
          </dl>
        </div>
      </aside>
    </div>
  </div>`;
}

function libTabBody(g) {
  if (libTab === 'notes') return changelogHTML(g) || '<p class="muted">No patch notes yet.</p>';
  if (libTab === 'controls') return g.controls.length ? `<section class="block"><h3>Controls</h3><div class="controls">${g.controls.map((c) => `<div class="ctrl"><span class="keys">${(Array.isArray(c.keys) ? c.keys : [c.keys]).map((k) => `<kbd>${esc(k)}</kbd>`).join('')}</span><span>${esc(c.action)}</span></div>`).join('')}</div></section>` : '<p class="muted">No controls listed.</p>';
  if (libTab === 'media') return `<section class="block"><h3>Media</h3>
      ${g.media.trailer ? (youtubeId(g.media.trailer) ? `<div class="ld-video"><iframe src="https://www.youtube-nocookie.com/embed/${youtubeId(g.media.trailer)}?rel=0" allowfullscreen></iframe></div>` : `<video class="ld-video" src="${esc(g.media.trailer)}" poster="${esc(g.media.trailerPoster)}" controls muted playsinline></video>`) : ''}
      <div class="shots">${g.media.screenshots.map((s) => `<img src="${esc(s)}" alt="" loading="lazy">`).join('')}</div></section>`;
  const latest = g.changelog[0];
  return `
    ${inst.hasUpdate(g.id) && latest ? `<div class="callout green">${I.update}<div><b>Version ${esc(g.version)} is ready to install</b><span>${esc(latest.title || '')}</span></div><button class="btn sm update" data-action="update" data-id="${g.id}">Update now</button></div>` : ''}
    ${g.media.screenshots.length ? `<section class="block"><h3>Screenshots</h3><div class="shots">${g.media.screenshots.slice(0, 3).map((s) => `<img src="${esc(s)}" alt="" loading="lazy">`).join('')}</div></section>` : ''}
    <section class="block"><h3>About</h3><div class="rich">${richText(g.description)}</div></section>
    ${latest ? `<section class="block"><h3>Latest news</h3>${changelogHTML(g, 1).replace('<section class="block"><h3>Patch notes</h3>', '').replace(/<\/section>$/, '')}</section>` : ''}`;
}

// ---------------------------------------------------------------- DOWNLOADS
function renderDownloads() {
  const active = inst.queue.find((j) => j.state !== 'queued');
  const queued = inst.queue.filter((j) => j.state === 'queued');
  const ups = inst.updatesAvailable().filter((g) => !inst.jobFor(g.id));
  const jobRow = (j, big) => {
    const g = getGame(j.id);
    const pct = j.total ? Math.min(100, (j.received / j.total) * 100) : 0;
    return `
    <div class="dl-row ${big ? 'big' : ''}" style="--accent:${esc(g?.accent || '#4f7cff')}">
      <img class="dl-art" src="${esc(g?.media.capsule || '')}" alt="">
      <div class="dl-info">
        <div class="dl-title">${esc(j.title)}</div>
        <div class="dl-sub">${j.kind === 'update' ? `Update ${esc(j.fromVersion)} → ${esc(j.version)}` : `Install version ${esc(j.version)}`}</div>
        ${big ? `<div class="bar lg"><i data-jobbar="${j.id}" style="width:${j.state === 'downloading' ? pct.toFixed(1) : 100}%"></i></div>
        <div class="dl-sub mono" data-jobtext="${j.id}">${j.state === 'downloading' ? `${formatBytes(j.received)} of ${formatBytes(j.total)}, ${formatBytes(j.speed)}/s` : j.state === 'verifying' ? 'Verifying files…' : 'Installing…'}</div>` : ''}
      </div>
      <div class="dl-actions">
        ${!big ? `<button class="icon-btn" data-action="top" data-id="${j.id}" title="Move to top">${I.up}</button>` : ''}
        <button class="icon-btn" data-action="cancel" data-id="${j.id}" title="Cancel">${I.x}</button>
      </div>
    </div>`;
  };
  view.innerHTML = `
  <div class="page downloads">
    <div class="page-head"><h1>Downloads</h1>
      <div class="row gap">${ups.length ? `<button class="btn update" data-action="updateall">${I.update}Update all (${ups.length})</button>` : ''}<button class="btn ghost" data-action="checkall">${I.update}Check for updates</button></div></div>
    <section class="block"><h3>Downloading</h3>${active ? jobRow(active, true) : '<div class="dl-empty">Nothing downloading right now.</div>'}</section>
    ${queued.length ? `<section class="block"><h3>Up next <span class="muted">(${queued.length})</span></h3>${queued.map((j) => jobRow(j)).join('')}</section>` : ''}
    ${ups.length ? `<section class="block"><h3>Updates available</h3>${ups.map((g) => `
      <div class="dl-row" style="--accent:${esc(g.accent)}">
        <img class="dl-art" src="${esc(g.media.capsule)}" alt="">
        <div class="dl-info"><div class="dl-title">${esc(g.title)}</div><div class="dl-sub">Version ${esc(inst.installedVersion(g.id))} to ${esc(g.version)}${g.changelog[0]?.title ? `: ${esc(g.changelog[0].title)}` : ''}</div></div>
        <div class="dl-actions"><button class="btn sm update" data-action="update" data-id="${g.id}">Update</button></div>
      </div>`).join('')}</section>` : ''}
    ${inst.history.length ? `<section class="block"><h3>Completed</h3>${inst.history.map((j) => {
      const g = getGame(j.id);
      return `<div class="dl-row done">
        <img class="dl-art" src="${esc(g?.media.capsule || '')}" alt="">
        <div class="dl-info"><div class="dl-title">${esc(j.title)}</div><div class="dl-sub ${j.state === 'error' ? 'err' : ''}">${j.state === 'done' ? `${j.kind === 'update' ? 'Updated to version' : 'Installed version'} ${esc(j.version)}, ${timeAgo(j.finishedAt).toLowerCase()}` : esc(j.error || j.state)}</div></div>
        <div class="dl-actions">${j.state === 'done' && inst.isInstalled(j.id) ? `<button class="btn sm play" data-action="play" data-id="${j.id}">${I.play}Play</button>` : j.state !== 'done' ? `<button class="btn sm" data-action="install" data-id="${j.id}">Retry</button>` : ''}</div>
      </div>`;
    }).join('')}</section>` : ''}
    <section class="block"><h3>Installed</h3><div class="installed-table">
      ${[...installs.values()].map((m) => { const g = getGame(m.id); return g ? `
        <div class="it-row"><img src="${esc(g.media.icon)}" alt=""><a href="#/library/${g.id}">${esc(g.title)}</a><span class="muted">v${esc(m.version)}</span><span class="muted">${formatBytes(m.size)}</span><span class="muted">${timeAgo(m.updatedAt)}</span></div>` : ''; }).join('') || '<div class="dl-empty">No games installed yet.</div>'}
    </div></section>
  </div>`;
}

// ---------------------------------------------------------------- SETTINGS
async function renderSettings() {
  const s = state.get().settings;
  const toggle = (k, title, desc) => `
    <label class="setting"><div><b>${title}</b><span>${desc}</span></div>
      <input type="checkbox" class="switch" data-setting="${k}" ${s[k] ? 'checked' : ''}></label>`;
  view.innerHTML = `
  <div class="page settings">
    <div class="page-head"><h1>Settings</h1></div>
    <section class="block"><h3>Profile</h3>
      <label class="setting"><div><b>Display name</b><span>Shown in the launcher and passed to games as the Scratch username.</span></div>
      <input type="text" class="input" id="profile-input" value="${esc(state.get().profile.name)}" maxlength="24"></label>
    </section>
    <section class="block"><h3>Downloads &amp; updates</h3>
      ${toggle('autoUpdate', 'Automatically update games', 'New versions download in the background as soon as they are published.')}
      ${toggle('notifyUpdates', 'Update notifications', 'Show a notification when a game you have installed gets an update.')}
      <div class="setting"><div><b>Storage</b><span id="storage-info">Calculating…</span></div>${window.txd ? '<button class="btn ghost" data-action="openfolder">Open folder</button>' : ''}</div>
    </section>
    <section class="block"><h3>Gameplay</h3>
      ${toggle('launchFullscreen', 'Launch games in fullscreen', 'Games open fullscreen. Press Esc or F11 to leave.')}
      ${toggle('showFps', 'Show FPS counter', 'Display frames-per-second in the corner while playing.')}
      ${toggle('reduceMotion', 'Reduce motion', 'Stops the store carousel from rotating automatically.')}
    </section>
    <section class="block"><h3>About</h3>
      <div class="setting"><div><b>${esc(catalog.config.name)}</b><span id="about-line">${window.txd ? 'Desktop app' : 'Web version'}. Game list: ${catalog.catalogOrigin === 'remote' ? 'online' : 'built in'}.</span></div>
        ${window.txd ? '<button class="btn ghost" data-action="appupdate">Check for launcher update</button>' : ''}</div>
      <div class="setting"><div><b>Reset launcher</b><span>Uninstalls every game and clears play time, favorites and settings.</span></div><button class="btn danger" data-action="reset">Reset…</button></div>
    </section>
  </div>`;
  const u = await store.usage();
  const el = $('#storage-info');
  if (el) el.textContent = `${formatBytes(u.total)} used by ${installs.size} game${installs.size === 1 ? '' : 's'} in ${u.location}`;
  if (window.txd) {
    const v = await window.txd.appVersion();
    const al = $('#about-line'); if (al) al.textContent = `Desktop app, version ${v}. Game list: ${catalog.catalogOrigin === 'remote' ? 'online' : 'built in'}.`;
  }
}

// ---------------------------------------------------------------- actions
async function doPlay(id) {
  try {
    await player.launch(id, { onExit: () => refresh() });
  } catch (e) { toast(esc(e.message), { kind: 'error' }); }
}

const actions = {
  back: () => history.back(),
  forward: () => history.forward(),
  goto: (b) => { location.hash = b.dataset.href; },
  install: (b) => { inst.enqueue(b.dataset.id); store.requestPersistence(); },
  update: (b) => inst.enqueue(b.dataset.id, 'update'),
  updateall: () => inst.updateAll(),
  play: (b) => doPlay(b.dataset.id),
  cancel: (b) => inst.cancel(b.dataset.id),
  top: (b) => inst.moveToTop(b.dataset.id),
  fav: (b) => { state.toggleFavorite(b.dataset.id); refresh(); },
  feat: (b) => { heroIndex = +b.dataset.i; paintHero(catalog.featured.length ? catalog.featured : games); },
  media: (b) => { mediaIndex = +b.dataset.i; paintMedia($('#gallery-view')._media); },
  libfilter: (b) => { libFilter = b.dataset.f; refresh(); },
  libtab: (b) => { libTab = b.dataset.t; refresh(); },
  menu: (b) => { const m = b.nextElementSibling; m.hidden = !m.hidden; },
  check: async (b) => { await checkForUpdates({ manual: true, id: b.dataset.id }); },
  checkall: async () => { await checkForUpdates({ manual: true }); },
  verify: async (b) => {
    const r = await inst.verify(b.dataset.id);
    if (r.ok) toast(`<b>All files verified</b>${r.upToDate ? '' : '<br>An update is also available.'}`, { kind: 'ok', icon: I.shield });
    else toast(`<b>${esc(r.reason)}</b><br>The game will be re-downloaded.`, { kind: 'error' }), inst.enqueue(b.dataset.id, 'install');
  },
  reveal: (b) => window.txd?.reveal(b.dataset.id),
  openfolder: () => window.txd?.reveal(),
  appupdate: () => window.txd?.checkAppUpdate(),
  uninstall: async (b) => {
    const g = getGame(b.dataset.id);
    if (await confirmModal({ title: `Uninstall ${g.title}?`, body: `<p>This removes the game files (${formatBytes(installs.get(g.id)?.size)}). Your play time and favorites are kept.</p>`, confirm: 'Uninstall', danger: true })) {
      await inst.uninstall(g.id);
      toast(`<b>${esc(g.title)}</b> was uninstalled`, { icon: I.trash });
    }
  },
  reset: async () => {
    if (!(await confirmModal({ title: 'Reset launcher?', body: '<p>Every installed game will be removed and all stats and settings cleared. This cannot be undone.</p>', confirm: 'Reset everything', danger: true }))) return;
    for (const id of [...installs.keys()]) await inst.uninstall(id);
    state.resetAll();
    location.reload();
  },
};

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-action]');
  if (!e.target.closest('.menu-wrap')) $$('.menu').forEach((m) => { m.hidden = true; });
  if (!b) return;
  const fn = actions[b.dataset.action];
  if (fn) { e.preventDefault(); fn(b); }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.setting) { state.setSetting(t.dataset.setting, t.checked); if (t.dataset.setting === 'autoUpdate' && t.checked) checkForUpdates(); }
  if (t.id === 'profile-input') { state.setProfileName(t.value); renderChrome(); }
});

document.addEventListener('input', (e) => {
  if (e.target.id === 'lib-q') {
    libQuery = e.target.value;
    const pos = e.target.selectionStart;
    render({ keepScroll: true });
    const inp = $('#lib-q'); inp.focus(); inp.setSelectionRange(pos, pos);
  }
  if (e.target.id === 'global-search') {
    const q = e.target.value;
    if (q.trim()) { history.replaceState(null, '', `#/search/${encodeURIComponent(q)}`); render(); }
    else if (route.name === 'search') { location.hash = '#/store'; }
  }
});

window.addEventListener('hashchange', () => { view.scrollTop = 0; render(); });

// ---------------------------------------------------------------- update checks
async function checkForUpdates({ manual = false, id = null } = {}) {
  const before = new Map(games.map((g) => [g.id, g.version]));
  try {
    await catalog.loadCatalog();
  } catch (e) {
    if (manual) toast('Could not reach the game server. You can still play installed games offline.', { kind: 'error' });
    return;
  }
  const ups = inst.updatesAvailable().filter((g) => !id || g.id === id);
  const fresh = ups.filter((g) => before.get(g.id) !== g.version || manual);
  if (state.get().settings.autoUpdate) ups.forEach((g) => inst.enqueue(g.id, 'update'));
  if (fresh.length && (manual || state.get().settings.notifyUpdates)) {
    toast(`<b>${fresh.length === 1 ? esc(fresh[0].title) + ' has an update' : fresh.length + ' updates available'}</b><br>${fresh.length === 1 ? 'Version ' + esc(fresh[0].version) + (fresh[0].changelog[0]?.title ? ': ' + esc(fresh[0].changelog[0].title) : '') : ''}`,
      { kind: 'ok', icon: I.update, action: state.get().settings.autoUpdate ? null : { label: 'Update', run: () => fresh.forEach((g) => inst.enqueue(g.id, 'update')) } });
  } else if (manual) {
    toast(id ? `<b>${esc(getGame(id).title)}</b> is up to date` : '<b>Everything is up to date</b>', { icon: I.check });
  }
  refresh();
}

// ---------------------------------------------------------------- boot
inst.events.on('change', refresh);
inst.events.on('progress', (j) => {
  // cheap in-place progress updates without a full re-render (keeps videos/menus alive)
  const pct = j.total ? Math.min(100, (j.received / j.total) * 100) : 0;
  $$(`[data-job="${j.id}"]`).forEach((el) => {
    el.style.setProperty('--p', `${pct}%`);
    el.querySelector('.pb-label').textContent = `${j.kind === 'update' ? 'Updating' : 'Installing'} ${Math.round(pct)}%`;
  });
  $$(`[data-jobbar="${j.id}"]`).forEach((el) => { el.style.width = `${pct.toFixed(1)}%`; });
  $$(`[data-jobtext="${j.id}"]`).forEach((el) => { el.textContent = `${formatBytes(j.received)} of ${formatBytes(j.total)}, ${formatBytes(j.speed)}/s`; });
  renderChrome();
});
inst.events.on('installed', (j) => toast(`<b>${esc(j.title)}</b> is ready to play`, { kind: 'ok', icon: I.check, action: { label: 'Play', run: () => doPlay(j.id) } }));
inst.events.on('updated', (j) => toast(`<b>${esc(j.title)}</b> updated to version ${esc(j.version)}`, { kind: 'ok', icon: I.update }));
inst.events.on('failed', (j) => j.state === 'error' && toast(`<b>${esc(j.title)}</b> failed: ${esc(j.error)}`, { kind: 'error' }));

(async function boot() {
  if (window.txd) document.documentElement.classList.add('is-desktop');
  const cfg = await catalog.loadConfig();
  document.title = cfg.name;
  $('#brand-name').textContent = cfg.name;
  view.innerHTML = '<div class="boot"><div class="spinner"></div></div>';
  await store.refreshInstalls();
  try { await catalog.loadCatalog(); } catch (e) {
    view.innerHTML = `<div class="page empty"><h2>Couldn't load games</h2><p class="muted">${esc(e.message)}</p></div>`;
    return;
  }
  render();
  checkForUpdates();
  setInterval(() => checkForUpdates(), Math.max(1, cfg.updateCheckMinutes || 15) * 60e3);
  window.txd?.onAppUpdate?.((msg) => toast(esc(msg.text), { icon: I.update, kind: msg.kind || '', timeout: 8000,
    action: msg.ready ? { label: 'Restart', run: () => window.txd.installAppUpdate() } : null }));
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
