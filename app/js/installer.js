// Download manager: install / update / uninstall / verify with a queue and live progress,
// like Steam's or Epic's download page.
import { backend, installs, refreshInstalls } from './storage.js';
import { games, getGame } from './catalog.js';
import { Emitter, compareVersions, sha256 } from './util.js';
import * as godot from './godot.js';

export const events = new Emitter();
export const queue = [];          // pending + active jobs
export const history = [];        // finished jobs (most recent first)
let running = false;

export const installedVersion = (id) => installs.get(id)?.version || null;
export const isInstalled = (id) => installs.has(id);
export const hasUpdate = (id) => {
  const g = getGame(id), m = installs.get(id);
  return !!(g && m && compareVersions(g.version, m.version) > 0);
};
export const updatesAvailable = () => games.filter((g) => hasUpdate(g.id));
export const jobFor = (id) => queue.find((j) => j.id === id);

export function enqueue(id, kind) {
  const g = getGame(id);
  if (!g) return;
  if (jobFor(id)) return jobFor(id);
  kind ??= isInstalled(id) ? 'update' : 'install';
  const job = {
    id, kind, title: g.title, version: g.version, fromVersion: installedVersion(id),
    state: 'queued', received: 0, total: g.size || 0, speed: 0, error: null, startedAt: 0,
  };
  queue.push(job);
  events.emit('change');
  pump();
  return job;
}

export function cancel(id) {
  const job = jobFor(id);
  if (!job) return;
  if (job.state === 'queued') {
    queue.splice(queue.indexOf(job), 1);
  } else {
    job.abort?.abort();
  }
  events.emit('change');
}

export function moveToTop(id) {
  const job = jobFor(id);
  if (!job || job.state !== 'queued') return;
  queue.splice(queue.indexOf(job), 1);
  const activeIdx = queue.findIndex((j) => j.state !== 'queued');
  queue.splice(activeIdx + 1, 0, job);
  events.emit('change');
}

export function updateAll() { updatesAvailable().forEach((g) => enqueue(g.id, 'update')); }

export async function uninstall(id) {
  if (installs.get(id)?.sourceType === 'godot') await godot.removeFiles(id);
  await backend.remove(id);
  await refreshInstalls();
  events.emit('change');
  events.emit('uninstalled', id);
}

export async function verify(id) {
  const g = getGame(id), m = installs.get(id);
  if (!m) return { ok: false, reason: 'Not installed' };
  const data = await backend.getData(id);
  if (data == null) return { ok: false, reason: 'Game files are missing' };
  if (m.sourceType === 'godot') {
    let manifest = {}; try { manifest = JSON.parse(data); } catch {}
    if (!(await godot.verify(id, m.version, manifest))) return { ok: false, reason: 'Game files are missing' };
    return { ok: true, upToDate: !hasUpdate(id), game: g };
  }
  if (m.sha256 && typeof data !== 'string') {
    const h = await sha256(data);
    if (h && h !== m.sha256) return { ok: false, reason: 'Files are corrupted' };
  }
  return { ok: true, upToDate: !hasUpdate(id), game: g };
}

async function pump() {
  if (running) return;
  running = true;
  while (queue.length) {
    const job = queue[0];
    try {
      await run(job);
      job.state = 'done';
      events.emit(job.kind === 'update' ? 'updated' : 'installed', job);
    } catch (e) {
      job.state = e.name === 'AbortError' ? 'cancelled' : 'error';
      job.error = e.name === 'AbortError' ? 'Cancelled' : e.message;
      events.emit('failed', job);
    }
    job.finishedAt = Date.now();
    queue.shift();
    history.unshift(job);
    history.length = Math.min(history.length, 30);
    events.emit('change');
  }
  running = false;
}

async function run(job) {
  const g = getGame(job.id);
  job.abort = new AbortController();
  job.state = 'downloading';
  job.startedAt = performance.now();
  events.emit('change');

  if (g.source.type === 'godot') {
    if (!godot.supported()) throw new Error(window.txd ? 'Godot games play on the Nexus website, not in the desktop app' : 'This browser can’t store Godot games (it blocks service workers)');
    const manifest = await godot.install(g, g.version, job, download);
    job.state = 'installing';
    events.emit('change');
    const prev = installs.get(job.id);
    await backend.put({
      id: g.id, version: g.version, size: g.source.files.reduce((a, f) => a + f.size, 0), sha256: null, sourceType: 'godot',
      installedAt: prev?.installedAt || Date.now(), updatedAt: Date.now(),
    }, JSON.stringify(manifest));
    await refreshInstalls();
    return;
  }

  let data;
  if (g.source.type === 'scratch') data = await downloadScratchProject(g.source.projectId, job);
  else if (g.source.parts?.length) {
    // Big builds are stored in parts (see tools/lib.js): download them in order and join.
    job._multi = true;
    job.total = g.size || 0;
    const bufs = [];
    for (const p of g.source.parts) bufs.push(await download(`${new URL(p, g.source.url)}?v=${encodeURIComponent(g.version)}`, job, { countTowardsTotal: false }));
    data = await new Blob(bufs).arrayBuffer();
  } else data = await download(`${g.source.url}${g.source.url.includes('?') ? '&' : '?'}v=${encodeURIComponent(g.version)}`, job);

  job.state = 'verifying';
  events.emit('change');
  let hash = null;
  if (typeof data !== 'string') {
    hash = await sha256(data);
    if (g.sha256 && hash && hash !== g.sha256) throw new Error('Download verification failed (checksum mismatch)');
  } else if (g.source.type === 'html') {
    data = new TextEncoder().encode(data).buffer;
  }

  job.state = 'installing';
  events.emit('change');
  const prev = installs.get(job.id);
  await backend.put({
    id: g.id, version: g.version, size: data.byteLength ?? data.length, sha256: hash,
    sourceType: g.source.type, installedAt: prev?.installedAt || Date.now(), updatedAt: Date.now(),
  }, data);
  await refreshInstalls();
}

async function download(url, job, { countTowardsTotal = true } = {}) {
  const res = await fetch(url, { signal: job.abort.signal, cache: 'no-store' });
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const len = +res.headers.get('content-length') || 0;
  if (countTowardsTotal && len && !job._multi) job.total = len;
  if (!res.body?.getReader) {
    const b = await res.arrayBuffer();
    job.received += b.byteLength;
    return b;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0, lastT = performance.now(), lastB = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    job.received += value.length;
    const now = performance.now();
    if (now - lastT > 250) {
      job.speed = ((got - lastB) / (now - lastT)) * 1000;
      lastT = now; lastB = got;
      events.emit('progress', job);
    }
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  events.emit('progress', job);
  return out.buffer;
}

// Scratch website projects: fetch project.json + every asset and pack them into a real .sb3,
// so the game is fully playable offline afterwards.
async function downloadScratchProject(projectId, job) {
  job._multi = true;
  const meta = await (await fetch(`https://trampoline.turbowarp.org/api/projects/${projectId}`, { signal: job.abort.signal })).json();
  if (!meta.project_token) throw new Error('This Scratch project is unshared or does not exist');
  const projBuf = await download(`https://projects.scratch.mit.edu/${projectId}?token=${meta.project_token}`, job, { countTowardsTotal: false });
  const json = JSON.parse(new TextDecoder().decode(projBuf));
  const assets = new Map();
  for (const t of json.targets || []) for (const a of [...(t.costumes || []), ...(t.sounds || [])]) assets.set(a.md5ext, a);
  job.total = projBuf.byteLength + assets.size * 20000; // estimate until we know real sizes
  const files = [{ name: 'project.json', data: new Uint8Array(projBuf) }];
  for (const name of assets.keys()) {
    const buf = await download(`https://assets.scratch.mit.edu/internalapi/asset/${name}/get/`, job, { countTowardsTotal: false });
    files.push({ name, data: new Uint8Array(buf) });
  }
  job.total = job.received;
  return zipStore(files);
}

// Minimal uncompressed ZIP writer.
const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
const crc32 = (d) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = crcTable[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zipStore(files) {
  const enc = new TextEncoder();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), size = f.data.length;
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint32(14, crc, true);
    h.setUint32(18, size, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint32(16, crc, true);
    c.setUint32(20, size, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + size;
  }
  const cSize = central.reduce((a, p) => a + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cSize, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of all) { out.set(p, o); o += p.length; }
  return out.buffer;
}
