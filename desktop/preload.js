// Bridge between the launcher UI and the desktop shell. Exposed as window.txd.
const { contextBridge, ipcRenderer } = require('electron');

const toArrayBuffer = (u8) => (u8 ? u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) : null);

contextBridge.exposeInMainWorld('txd', {
  platform: process.platform,
  storage: {
    list: () => ipcRenderer.invoke('storage:list'),
    read: async (id) => toArrayBuffer(await ipcRenderer.invoke('storage:read', id)),
    write: (meta, data) => ipcRenderer.invoke('storage:write', meta, new Uint8Array(data)),
    remove: (id) => ipcRenderer.invoke('storage:remove', id),
    location: () => ipcRenderer.invoke('storage:location'),
  },
  reveal: (id) => ipcRenderer.invoke('reveal', id),
  appVersion: () => ipcRenderer.invoke('app:version'),
  setPlaying: (title) => ipcRenderer.send('app:playing', title),
  checkAppUpdate: () => ipcRenderer.invoke('app:check-update'),
  installAppUpdate: () => ipcRenderer.invoke('app:install-update'),
  onAppUpdate: (fn) => ipcRenderer.on('app-update', (_e, msg) => fn(msg)),
});
