// Runs a game in a full-window overlay. Scratch/TurboWarp projects run inside player.html
// (TurboWarp's scaffolding runtime); packaged HTML games run in a sandboxed frame; Godot games run
// from their installed folder (served by the service worker, see godot.js).
import { backend, installs } from './storage.js';
import { getGame } from './catalog.js';
import * as state from './state.js';
import { esc, $ } from './util.js';
import { GameCapture } from './recorder.js';
import * as clips from './clips.js';
import * as godot from './godot.js';

let current = null;

export const isPlaying = () => !!current;

export async function launch(id, { onExit, onClip } = {}) {
  if (current) close();
  const g = getGame(id);
  const data = await backend.getData(id);
  if (data == null) throw new Error('Game files are missing — try reinstalling.');
  let godotUrl = null;
  if (g.source.type === 'godot') {
    if (!(await godot.ready())) throw new Error('Godot games need the Nexus website in a regular browser window. Reload the page and try again.');
    const m = installs.get(id);
    godotUrl = godot.playBase(id, m.version) + (JSON.parse(data).entry || g.source.entry);
    if (g.source.threads) {
      // Threaded exports need cross-origin isolation, which only a page of their own can have.
      state.recordLaunch(id);
      if (!window.open(godotUrl, '_blank')) throw new Error('Allow pop-ups for this site to play this game.');
      return;
    }
  }

  const root = $('#player-root');
  root.innerHTML = `
    <div class="player" style="--accent:${esc(g.accent)}">
      <div class="player-bar">
        <div class="player-title">
          ${g.media.icon ? `<img src="${esc(g.media.icon)}" alt="">` : ''}
          <span>${esc(g.title)}</span><span class="player-version">v${esc(g.version)}</span>
        </div>
        <div class="player-controls">
          <span class="rec-pill" hidden><i></i><span class="rec-time">0:00</span></span>
          <button class="pc-btn" data-p="clip" title="Save the last ${state.get().settings.replaySeconds || 30} seconds (F8)"><svg viewBox="0 0 24 24"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.6 7.6L20 18M8.6 16.4L20 6"/></svg></button>
          <button class="pc-btn rec" data-p="record" title="Start recording (F9)"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4" class="rec-dot"/></svg></button>
          <span class="pc-sep"></span>
          ${['sb3', 'scratch'].includes(g.source.type) ? `
          <button class="pc-btn flag" data-p="flag" title="Restart (green flag)"><svg viewBox="0 0 24 24"><path d="M5 21V4m0 0c4-2 7 2 11 0v9c-4 2-7-2-11 0"/></svg></button>
          <button class="pc-btn stop" data-p="stop" title="Stop"><svg viewBox="0 0 24 24"><path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/></svg></button>` : ''}
          <button class="pc-btn" data-p="fullscreen" title="Fullscreen (F11)"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
          <button class="pc-btn close" data-p="close" title="Exit game${godotUrl ? '' : ' (Esc)'}"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
      </div>
      <div class="player-flash" aria-live="polite"></div>
      <div class="player-stage"><iframe title="${esc(g.title)}" allow="fullscreen; gamepad; autoplay; microphone; camera"></iframe></div>
    </div>`;
  const overlay = root.firstElementChild;
  const iframe = overlay.querySelector('iframe');
  const startedAt = Date.now();
  state.recordLaunch(id);

  const onMessage = (e) => {
    if (e.source !== iframe.contentWindow || !e.data?.__txdPlayer) return;
    if (e.data.type === 'ready') {
      const buf = data instanceof ArrayBuffer ? data.slice(0) : data;
      iframe.contentWindow.postMessage({
        __txdHost: true, type: 'load', data: buf, options: g.options, stage: g.stage,
        showFps: state.get().settings.showFps,
      }, location.origin, [buf]);
    }
    if (e.data.type === 'loaded') { iframe.focus(); startCapture(); }
  };
  window.addEventListener('message', onMessage);

  // ---- clips + recording
  let capture = null;
  const flashEl = overlay.querySelector('.player-flash');
  let flashTimer;
  const flash = (text, kind = '') => {
    flashEl.textContent = text; flashEl.className = `player-flash show ${kind}`;
    clearTimeout(flashTimer); flashTimer = setTimeout(() => { flashEl.className = 'player-flash'; }, 2600);
  };
  function startCapture() {
    if (capture) return capture;
    try {
      const st = state.get().settings;
      capture = new GameCapture(iframe, { replay: st.instantReplay !== false, replaySeconds: st.replaySeconds || 30 });
      capture.onLimit = () => toggleRecord();
    } catch (e) { console.warn(e); }
    return capture;
  }
  const save = async (out, source) => {
    const meta = await clips.add({ blob: out.blob, duration: out.duration, trimStart: out.trimStart || 0, gameId: id, source,
      title: `${g.title} ${source === 'replay' ? 'clip' : 'recording'}` });
    onClip?.(meta);
    return meta;
  };
  let clipping = false;
  async function doClip() {
    if (clipping) return;
    const c = startCapture();
    if (!c) { flash('This game can’t be recorded', 'bad'); return; }
    clipping = true;
    try {
      const out = await c.clip();
      flash('Saving clip…');
      await save(out, 'replay');
      flash('Clip saved to Studio', 'ok');
    } catch (e) { flash(e.message, 'bad'); } finally { clipping = false; }
  }
  const recPill = overlay.querySelector('.rec-pill');
  const recBtn = overlay.querySelector('[data-p="record"]');
  let recTick;
  async function toggleRecord() {
    const c = startCapture();
    if (!c) { flash('This game can’t be recorded', 'bad'); return; }
    if (!c.recording) {
      c.startRecording();
      recBtn.classList.add('on'); recBtn.title = 'Stop recording (F9)';
      recPill.hidden = false;
      recTick = setInterval(() => {
        const t = Math.floor(c.recordingSeconds);
        overlay.querySelector('.rec-time').textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
      }, 250);
      flash('Recording started');
    } else {
      clearInterval(recTick);
      recBtn.classList.remove('on'); recBtn.title = 'Start recording (F9)';
      recPill.hidden = true;
      flash('Saving recording…');
      try { await save(await c.stopRecording(), 'recording'); flash('Recording saved to Studio', 'ok'); }
      catch (e) { flash(e.message, 'bad'); }
    }
  }

  let blobUrl = null;
  if (godotUrl) {
    iframe.src = godotUrl;
    // Godot draws to its canvas once the engine has loaded: start capturing after that.
    iframe.addEventListener('load', () => {
      const tries = setInterval(() => {
        if (current?.overlay !== overlay) return clearInterval(tries);
        const c = iframe.contentDocument?.querySelector('canvas');
        if (c && c.width > 0 && iframe.contentWindow.Engine) { clearInterval(tries); setTimeout(() => { if (current?.overlay === overlay) startCapture(); }, 1500); }
      }, 500);
    }, { once: true });
  } else if (g.source.type === 'html') {
    blobUrl = URL.createObjectURL(new Blob([data], { type: 'text/html' }));
    iframe.setAttribute('sandbox', 'allow-scripts allow-pointer-lock allow-same-origin allow-popups');
    iframe.src = blobUrl;
    iframe.addEventListener('load', () => setTimeout(() => {
      if (current?.overlay === overlay) startCapture();
    }, 1500), { once: true });
  } else {
    iframe.src = new URL('player.html', location.href).href;
  }

  const send = (type) => iframe.contentWindow?.postMessage({ __txdHost: true, type }, location.origin);
  overlay.addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    const a = b.dataset.p;
    if (a === 'close') close();
    else if (a === 'clip') { doClip(); iframe.focus(); }
    else if (a === 'record') { toggleRecord(); iframe.focus(); }
    else if (a === 'fullscreen') toggleFullscreen(overlay);
    else { send(a); iframe.focus(); }
  });
  const onKey = (e) => {
    if (e.key === 'Escape' && !document.fullscreenElement) close();
    if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(overlay); }
    if (e.key === 'F8') { e.preventDefault(); doClip(); }
    if (e.key === 'F9') { e.preventDefault(); toggleRecord(); }
  };
  document.addEventListener('keydown', onKey);
  // the game frame has focus while playing: listen there too (same origin)
  // Godot games often use Esc themselves (pause menus), so inside those Esc stays with the game.
  const onGameKey = (e) => { if (!(e.key === 'Escape' && godotUrl)) onKey(e); };
  iframe.addEventListener('load', () => { try { iframe.contentWindow.addEventListener('keydown', onGameKey); } catch {} });

  current = { id, overlay, startedAt, cleanup: () => {
    clearInterval(recTick);
    if (capture?.recording) capture.stopRecording().then((out) => out && save(out, 'recording')).catch(() => {});
    capture?.destroy();
    window.removeEventListener('message', onMessage);
    document.removeEventListener('keydown', onKey);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }, onExit };
  requestAnimationFrame(() => overlay.classList.add('open'));
  if (state.get().settings.launchFullscreen) toggleFullscreen(overlay);
  window.txd?.setPlaying?.(g.title);
  iframe.focus();
}

function toggleFullscreen(el) {
  if (document.fullscreenElement) document.exitFullscreen();
  else el.requestFullscreen?.().catch(() => {});
}

export function close() {
  if (!current) return;
  const { id, overlay, startedAt, cleanup, onExit } = current;
  current = null;
  cleanup();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  state.recordSession(id, (Date.now() - startedAt) / 1000);
  overlay.classList.remove('open');
  overlay.querySelector('iframe').src = 'about:blank';
  setTimeout(() => overlay.remove(), 200);
  window.txd?.setPlaying?.(null);
  onExit?.();
}
