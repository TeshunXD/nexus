// Runs a game in a full-window overlay. Scratch/TurboWarp projects run inside player.html
// (TurboWarp's scaffolding runtime); packaged HTML games run in a sandboxed frame.
import { backend } from './storage.js';
import { getGame } from './catalog.js';
import * as state from './state.js';
import { esc, $ } from './util.js';

let current = null;

export const isPlaying = () => !!current;

export async function launch(id, { onExit } = {}) {
  if (current) close();
  const g = getGame(id);
  const data = await backend.getData(id);
  if (data == null) throw new Error('Game files are missing — try reinstalling.');

  const root = $('#player-root');
  root.innerHTML = `
    <div class="player" style="--accent:${esc(g.accent)}">
      <div class="player-bar">
        <div class="player-title">
          ${g.media.icon ? `<img src="${esc(g.media.icon)}" alt="">` : ''}
          <span>${esc(g.title)}</span><span class="player-version">v${esc(g.version)}</span>
        </div>
        <div class="player-controls">
          ${g.source.type !== 'html' ? `
          <button class="pc-btn flag" data-p="flag" title="Restart (green flag)"><svg viewBox="0 0 24 24"><path d="M5 21V4m0 0c4-2 7 2 11 0v9c-4 2-7-2-11 0"/></svg></button>
          <button class="pc-btn stop" data-p="stop" title="Stop"><svg viewBox="0 0 24 24"><path d="M8 3h8l5 5v8l-5 5H8l-5-5V8z"/></svg></button>` : ''}
          <button class="pc-btn" data-p="fullscreen" title="Fullscreen (F11)"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
          <button class="pc-btn close" data-p="close" title="Exit game (Esc)"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
      </div>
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
    if (e.data.type === 'loaded') iframe.focus();
  };
  window.addEventListener('message', onMessage);

  let blobUrl = null;
  if (g.source.type === 'html') {
    blobUrl = URL.createObjectURL(new Blob([data], { type: 'text/html' }));
    iframe.setAttribute('sandbox', 'allow-scripts allow-pointer-lock allow-same-origin allow-popups');
    iframe.src = blobUrl;
  } else {
    iframe.src = new URL('player.html', location.href).href;
  }

  const send = (type) => iframe.contentWindow?.postMessage({ __txdHost: true, type }, location.origin);
  overlay.addEventListener('click', (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    const a = b.dataset.p;
    if (a === 'close') close();
    else if (a === 'fullscreen') toggleFullscreen(overlay);
    else { send(a); iframe.focus(); }
  });
  const onKey = (e) => {
    if (e.key === 'Escape' && !document.fullscreenElement) close();
    if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(overlay); }
  };
  document.addEventListener('keydown', onKey);

  current = { id, overlay, startedAt, cleanup: () => {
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
