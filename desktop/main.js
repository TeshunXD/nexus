// Nexus — desktop shell (Electron).
// Serves the same UI as the website from app:// and gives it real on-disk game installs,
// plus self-updating of the launcher itself through GitHub Releases.
const { app, BrowserWindow, protocol, net, ipcMain, shell, Menu, session } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { pathToFileURL } = require('url');

const APP_DIR = path.join(__dirname, '..', 'app');
const GAMES_DIR = () => path.join(app.getPath('userData'), 'games');
const safeId = (id) => { if (!/^[a-z0-9][a-z0-9-_]*$/i.test(id)) throw new Error('Bad game id'); return id; };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

if (!app.requestSingleInstanceLock()) app.quit();

let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 620,
    backgroundColor: '#16171a',
    title: 'Nexus',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? true : { color: '#16171a', symbolColor: '#a4adbe', height: 56 },
    trafficLightPosition: { x: 16, y: 20 },
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  Menu.setApplicationMenu(null);
  win.once('ready-to-show', () => win.show());
  win.loadURL('app://local/index.html');
  // Links to the outside world open in the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://')) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key === 'I'))) win.webContents.toggleDevTools();
  });
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(APP_DIR, decodeURIComponent(pathname)));
    if (!file.startsWith(APP_DIR)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(file).toString());
  });
  allowRemoteCatalog();
  createWindow();
  setupAutoUpdate();
});

// The UI loads the game catalog + downloads from your hosted site (config.json → remoteBases).
// Make sure those responses are readable from app:// even if the host sends no CORS headers.
function allowRemoteCatalog() {
  let hosts;
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'config.json'), 'utf8'));
    hosts = [...new Set([].concat(cfg.remoteBases || cfg.remoteBase || [], cfg.apiBase || []).map((u) => new URL(u).host))];
  } catch { return; }
  if (!hosts.length) return;
  session.defaultSession.webRequest.onHeadersReceived({ urls: hosts.map((h) => `https://${h}/*`) }, (details, cb) => {
    const headers = { ...details.responseHeaders };
    for (const k of Object.keys(headers)) if (k.toLowerCase() === 'access-control-allow-origin') delete headers[k];
    headers['Access-Control-Allow-Origin'] = ['*'];
    cb({ responseHeaders: headers });
  });
}

// ---------------------------------------------------------------- game storage on disk
// <userData>/games/<id>/meta.json + data.bin
ipcMain.handle('storage:list', async () => {
  await fsp.mkdir(GAMES_DIR(), { recursive: true });
  const out = [];
  for (const id of await fsp.readdir(GAMES_DIR())) {
    try { out.push(JSON.parse(await fsp.readFile(path.join(GAMES_DIR(), id, 'meta.json'), 'utf8'))); } catch {}
  }
  return out;
});
ipcMain.handle('storage:read', async (_e, id) => {
  try { return await fsp.readFile(path.join(GAMES_DIR(), safeId(id), 'data.bin')); } catch { return null; }
});
ipcMain.handle('storage:write', async (_e, meta, data) => {
  const dir = path.join(GAMES_DIR(), safeId(meta.id));
  await fsp.mkdir(dir, { recursive: true });
  // write to temp files first, then swap in — an interrupted update never corrupts the installed copy
  await fsp.writeFile(path.join(dir, 'data.bin.tmp'), Buffer.from(data));
  await fsp.writeFile(path.join(dir, 'meta.json.tmp'), JSON.stringify(meta, null, 2));
  await fsp.rename(path.join(dir, 'data.bin.tmp'), path.join(dir, 'data.bin'));
  await fsp.rename(path.join(dir, 'meta.json.tmp'), path.join(dir, 'meta.json'));
});
ipcMain.handle('storage:remove', async (_e, id) => { await fsp.rm(path.join(GAMES_DIR(), safeId(id)), { recursive: true, force: true }); });
ipcMain.handle('storage:location', () => GAMES_DIR());
ipcMain.handle('reveal', async (_e, id) => {
  const p = id ? path.join(GAMES_DIR(), safeId(id)) : GAMES_DIR();
  await fsp.mkdir(p, { recursive: true });
  shell.openPath(p);
});
ipcMain.handle('app:version', () => app.getVersion());
ipcMain.on('app:playing', (_e, title) => { win?.setTitle(title ? `${title} — Nexus` : 'Nexus'); });

// ---------------------------------------------------------------- launcher self-update (GitHub Releases)
let autoUpdater = null;
function sendUpdate(msg) { win?.webContents.send('app-update', msg); }
function setupAutoUpdate() {
  if (!app.isPackaged) return;
  try { ({ autoUpdater } = require('electron-updater')); } catch { return; }
  autoUpdater.autoDownload = true;
  autoUpdater.on('update-available', (i) => sendUpdate({ text: `Downloading launcher update v${i.version}…` }));
  autoUpdater.on('update-downloaded', (i) => sendUpdate({ text: `Launcher v${i.version} is ready. Restart to finish updating.`, ready: true, kind: 'ok' }));
  autoUpdater.on('error', (e) => console.warn('autoUpdater', e?.message));
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 60 * 60e3);
}
ipcMain.handle('app:check-update', async () => {
  if (!autoUpdater) { sendUpdate({ text: app.isPackaged ? 'Updater unavailable.' : 'Launcher updates only work in the installed app.' }); return; }
  const r = await autoUpdater.checkForUpdates().catch((e) => ({ error: e }));
  if (!r || r.error || !r.updateInfo || r.updateInfo.version === app.getVersion()) sendUpdate({ text: `Launcher is up to date (v${app.getVersion()}).` });
});
ipcMain.handle('app:install-update', () => autoUpdater?.quitAndInstall());
