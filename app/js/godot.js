// Godot web games. A Godot export is a folder of files (html, js, wasm, pck…), so it's installed
// into Cache Storage instead of IndexedDB, under play/<id>/<version>/. The service worker (sw.js)
// serves that folder, so the game runs from the browser's storage, offline.
import { sha256 } from './util.js';

export const CACHE = 'nexus-games';
export const playBase = (id, version) => new URL(`play/${encodeURIComponent(id)}/${encodeURIComponent(version)}/`, document.baseURI).href;
export const supported = () => !window.txd && 'serviceWorker' in navigator && 'caches' in window && window.isSecureContext;

const TYPES = { html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8', js: 'text/javascript', mjs: 'text/javascript',
  wasm: 'application/wasm', pck: 'application/octet-stream', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml',
  json: 'application/json', webmanifest: 'application/manifest+json', ico: 'image/x-icon' };

// Taps the game's sound for clips and recordings: anything Godot connects to the speakers is also
// sent to a MediaStream the launcher can record. Inserted at the top of the game's page.
const AUDIO_HOOK = `<script>(()=>{if(!window.AudioNode)return;const hub=window.__nexusAudio={streams:[],onStream:null};const c=AudioNode.prototype.connect;AudioNode.prototype.connect=function(d,...r){const out=c.call(this,d,...r);try{if(d instanceof AudioDestinationNode){const x=d.context;if(!x.__nx){x.__nx=x.createMediaStreamDestination();hub.streams.push(x.__nx.stream);hub.onStream&&hub.onStream(x.__nx.stream);}c.call(this,x.__nx,r[0]||0);}}catch(e){}return out;};})();</script>`;

function injectHook(bytes) {
  const html = new TextDecoder().decode(bytes);
  const out = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + AUDIO_HOOK) : AUDIO_HOOK + html;
  return new TextEncoder().encode(out);
}

async function gunzipIfNeeded(bytes) {
  // Stored files are gzipped; skip if the server (or browser) already decompressed it.
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// download(url) -> ArrayBuffer, reporting progress into the job (from installer.js)
export async function install(g, version, job, download) {
  const files = g.source.files || [];
  job._multi = true;
  job.total = files.reduce((a, f) => a + (f.download || f.size), 0);
  const base = playBase(g.id, version);
  const cache = await caches.open(CACHE);
  const v = encodeURIComponent(version);
  for (const f of files) {
    const parts = [];
    for (const p of f.stored || [f.name]) parts.push(new Uint8Array(await download(`${new URL(p, g.source.url)}?v=${v}`, job, { countTowardsTotal: false })));
    let bytes = parts.length === 1 ? parts[0] : new Uint8Array(await new Blob(parts).arrayBuffer());
    bytes = await gunzipIfNeeded(bytes);
    if (bytes.length !== f.size || (f.sha256 && (await sha256(bytes.buffer)) !== f.sha256)) {
      throw new Error(`Download verification failed (${f.name})`);
    }
    if (f.name === g.source.entry) bytes = injectHook(bytes);
    const ext = f.name.split('.').pop().toLowerCase();
    await cache.put(base + f.name, new Response(bytes, { headers: {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Content-Length': String(bytes.length),
      // Lets threaded exports use SharedArrayBuffer when opened in their own tab.
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
      'Cross-Origin-Resource-Policy': 'same-origin',
    } }));
  }
  await removeFiles(g.id, version); // drop any older version
  return { files: files.map((f) => f.name), entry: g.source.entry };
}

// Removes a game's files; keep = a version to leave alone.
export async function removeFiles(id, keep = null) {
  if (!('caches' in window)) return;
  const cache = await caches.open(CACHE);
  const prefix = new URL(`play/${encodeURIComponent(id)}/`, document.baseURI).href;
  const keepPrefix = keep && playBase(id, keep);
  for (const req of await cache.keys()) {
    if (req.url.startsWith(prefix) && !(keepPrefix && req.url.startsWith(keepPrefix))) await cache.delete(req);
  }
}

export async function verify(id, version, manifest) {
  const cache = await caches.open(CACHE);
  const base = playBase(id, version);
  for (const name of manifest.files || []) if (!(await cache.match(base + name))) return false;
  return true;
}

// The service worker must be running for the game's folder to exist.
export async function ready() {
  if (!supported()) return false;
  if (navigator.serviceWorker.controller) return true;
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return false;
  await Promise.race([navigator.serviceWorker.ready, new Promise((r) => setTimeout(r, 3000))]);
  return !!(reg.active);
}
