// Where installed games live.
//  - Desktop (.exe): real files on disk, via the Electron preload bridge (window.txd.storage).
//  - Browser: IndexedDB, so installed games keep working offline.
// Every backend stores: meta = { id, version, size, sha256, sourceType, installedAt, updatedAt } + data (ArrayBuffer or HTML string).

const DB_NAME = 'txd-launcher';
let dbPromise;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('installs', { keyPath: 'id' });
      req.result.createObjectStore('data');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
const tx = async (stores, mode, fn) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(stores, mode);
    const out = fn(...stores.map((s) => t.objectStore(s)));
    t.oncomplete = () => resolve(out?.result ?? out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage aborted (disk full?)'));
  });
};

const idbBackend = {
  kind: 'browser',
  async list() { return tx(['installs'], 'readonly', (s) => s.getAll()); },
  async getData(id) { return tx(['data'], 'readonly', (s) => s.get(id)); },
  async put(meta, data) {
    await tx(['installs', 'data'], 'readwrite', (i, d) => { d.put(data, meta.id); i.put(meta); });
  },
  async remove(id) { await tx(['installs', 'data'], 'readwrite', (i, d) => { i.delete(id); d.delete(id); }); },
  async location() { return 'Browser storage (IndexedDB)'; },
};

const desktopBackend = window.txd && {
  kind: 'desktop',
  list: () => window.txd.storage.list(),
  getData: (id) => window.txd.storage.read(id),
  put: (meta, data) => window.txd.storage.write(meta, data),
  remove: (id) => window.txd.storage.remove(id),
  location: () => window.txd.storage.location(),
};

export const backend = desktopBackend || idbBackend;

// In-memory index of installs, kept in sync with the backend.
export const installs = new Map();
export async function refreshInstalls() {
  installs.clear();
  for (const m of await backend.list()) installs.set(m.id, m);
  return installs;
}

export async function requestPersistence() {
  if (backend.kind === 'browser' && navigator.storage?.persist) {
    try { return await navigator.storage.persist(); } catch {}
  }
  return true;
}

export async function usage() {
  let total = 0;
  installs.forEach((m) => { total += m.size || 0; });
  const est = backend.kind === 'browser' && navigator.storage?.estimate ? await navigator.storage.estimate() : null;
  return { total, quota: est?.quota, location: await backend.location() };
}
