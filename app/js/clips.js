// Local clip library for the Studio (IndexedDB) plus video helpers: thumbnails and trimming.
import { Emitter } from './util.js';
import { fixDuration } from './webm.js';

export const events = new Emitter();
const DB_NAME = 'nexus-clips';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('meta', { keyPath: 'id' });
      d.createObjectStore('video');
      d.createObjectStore('thumb');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(stores, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    let out;
    Promise.resolve(fn(...stores.map((s) => t.objectStore(s)))).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage is full. Delete some clips and try again.'));
  });
}
const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

let metas = null; // cached list
export async function list() {
  if (!metas) metas = await tx(['meta'], 'readonly', (m) => req(m.getAll()));
  return [...metas].sort((a, b) => b.createdAt - a.createdAt);
}
export const cached = () => (metas ? [...metas].sort((a, b) => b.createdAt - a.createdAt) : null);
export const get = (id) => metas?.find((m) => m.id === id) || null;
export const getVideo = (id) => tx(['video'], 'readonly', (v) => req(v.get(id)));

const thumbUrls = new Map();
export async function thumbUrl(id) {
  if (thumbUrls.has(id)) return thumbUrls.get(id);
  const blob = await tx(['thumb'], 'readonly', (t) => req(t.get(id)));
  const url = blob ? URL.createObjectURL(blob) : '';
  thumbUrls.set(id, url);
  return url;
}
export const thumbUrlSync = (id) => thumbUrls.get(id);
export const getThumb = (id) => tx(['thumb'], 'readonly', (t) => req(t.get(id)));

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// Save a new clip. `blob` is the video; trim defaults to the whole thing.
export async function add({ blob, title, gameId = null, source = 'recording', trimStart = 0, trimEnd = null, duration = null }) {
  const v = await loadVideo(URL.createObjectURL(blob));
  const dur = duration || v.duration || 0;
  const start = Math.max(0, Math.min(trimStart, dur));
  const end = trimEnd == null ? dur : Math.min(Math.max(trimEnd, start + 0.5), dur);
  const thumb = await frameAt(v, start + Math.min(1, (end - start) / 2)).catch(() => null);
  const meta = {
    id: newId(), title: title || 'Untitled clip', gameId, source, createdAt: Date.now(),
    duration: dur, trimStart: start, trimEnd: end, size: blob.size, mime: blob.type || 'video/webm',
    width: v.videoWidth, height: v.videoHeight, uploadedId: null,
  };
  URL.revokeObjectURL(v.src);
  await tx(['meta', 'video', 'thumb'], 'readwrite', (m, vs, ts) => { m.put(meta); vs.put(blob, meta.id); if (thumb) ts.put(thumb, meta.id); });
  if (metas) metas.push(meta);
  events.emit('change');
  return meta;
}

export async function update(id, patch, newThumb) {
  const meta = { ...get(id), ...patch };
  await tx(['meta', 'thumb'], 'readwrite', (m, ts) => { m.put(meta); if (newThumb) ts.put(newThumb, id); });
  metas = metas.map((x) => (x.id === id ? meta : x));
  if (newThumb) { URL.revokeObjectURL(thumbUrls.get(id) || ''); thumbUrls.delete(id); }
  events.emit('change');
  return meta;
}

export async function remove(id) {
  await tx(['meta', 'video', 'thumb'], 'readwrite', (m, vs, ts) => { m.delete(id); vs.delete(id); ts.delete(id); });
  metas = metas?.filter((x) => x.id !== id) || null;
  URL.revokeObjectURL(thumbUrls.get(id) || ''); thumbUrls.delete(id);
  events.emit('change');
}

export async function usage() {
  return (await list()).reduce((n, m) => n + (m.size || 0), 0);
}

// ---------------------------------------------------------------- video helpers
const once = (el, ev, ms = 8000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => { cleanup(); reject(new Error(`Timed out waiting for ${ev}`)); }, ms);
  const ok = () => { cleanup(); resolve(); };
  const bad = () => { cleanup(); reject(new Error('This video can’t be played.')); };
  const cleanup = () => { clearTimeout(t); el.removeEventListener(ev, ok); el.removeEventListener('error', bad); };
  el.addEventListener(ev, ok); el.addEventListener('error', bad);
});

// Load a video and make sure its duration is known (recorded WebM files may not say).
export async function loadVideo(src) {
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.playsInline = true;
  v.src = src;
  await once(v, 'loadedmetadata');
  if (!Number.isFinite(v.duration)) {
    v.currentTime = 1e7;
    await once(v, 'durationchange').catch(() => {});
    await new Promise((r) => setTimeout(r, 50));
    v.currentTime = 0;
    await once(v, 'seeked').catch(() => {});
  }
  return v;
}

export async function seek(v, t) {
  if (Math.abs(v.currentTime - t) < 0.01 && v.readyState >= 2) return;
  v.currentTime = t;
  await once(v, 'seeked');
}

export async function frameAt(v, t, width = 480) {
  await seek(v, Math.max(0, Math.min(t, (v.duration || 0) - 0.05)));
  const w = width, h = Math.round(width * (v.videoHeight / v.videoWidth || 0.75));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(v, 0, 0, w, h);
  return new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.82));
}

export function pickMime(hasAudio = true) {
  const opts = hasAudio ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return opts.find((m) => window.MediaRecorder?.isTypeSupported?.(m)) || 'video/webm';
}

// Re-encode the part of a clip between start and end (plays it once in the background, in real time).
export async function renderTrim(blob, start, end, { onProgress, signal } = {}) {
  const url = URL.createObjectURL(blob);
  const v = await loadVideo(url);
  Object.assign(v.style, { position: 'fixed', left: '-10000px', top: '0', width: '2px', height: '2px' });
  document.body.append(v);
  const ctx = new AudioContext();
  try {
    const src = ctx.createMediaElementSource(v);
    const dest = ctx.createMediaStreamDestination();
    src.connect(dest);
    v.muted = false;
    const vs = v.captureStream ? v.captureStream() : v.mozCaptureStream();
    const stream = new MediaStream([...vs.getVideoTracks(), ...dest.stream.getAudioTracks()]);
    await seek(v, start);
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: pickMime(true), videoBitsPerSecond: 5e6 });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const stopped = new Promise((r) => { rec.onstop = r; });
    await ctx.resume();
    rec.start(500);
    await v.play();
    try {
      await new Promise((resolve, reject) => {
        const timer = setInterval(() => {
          if (signal?.aborted) { clearInterval(timer); reject(new DOMException('Cancelled', 'AbortError')); return; }
          onProgress?.(Math.max(0, Math.min(1, (v.currentTime - start) / (end - start))));
          if (v.currentTime >= end || v.ended) { clearInterval(timer); resolve(); }
        }, 50);
      });
    } finally {
      v.pause();
      if (rec.state !== 'inactive') rec.stop();
    }
    await stopped;
    const out = new Blob(chunks, { type: 'video/webm' });
    return fixDuration(out, (end - start) * 1000);
  } finally {
    ctx.close().catch(() => {});
    v.remove(); URL.revokeObjectURL(url);
  }
}
