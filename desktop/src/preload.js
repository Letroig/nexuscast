const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexusDesktop', {
  isElectron: true,
  nativeBuild: 3,
  platform: process.platform,

  // Window controls
  minimize: () => ipcRenderer.send('win:minimize'),
  maximize: () => ipcRenderer.send('win:maximize'),
  close: () => ipcRenderer.send('win:close'),
  reloadApp: () => ipcRenderer.send('app:reload'),

  // Native Screen & Window Capture (with Windows WASAPI loopback audio)
  getScreenSources: () => ipcRenderer.invoke('screen:get-sources'),
  selectScreenSource: (opts) => ipcRenderer.invoke('screen:select-source', opts),

  // Server URL & App Config (drives cloud auto-updates)
  getConfig: () => ipcRenderer.invoke('config:get'),
  setServerUrl: (url) => ipcRenderer.invoke('config:set-server-url', url),

  // Native Electron Auto-Updater
  checkForNativeUpdate: () => ipcRenderer.send('updater:check'),
  installNativeUpdate: () => ipcRenderer.send('updater:install'),

  onUpdateStatus: (callback) => {
    const handler = (_ev, data) => callback(data);
    ipcRenderer.on('updater:status', handler);
    return () => ipcRenderer.removeListener('updater:status', handler);
  },

  onWindowState: (callback) => {
    const handler = (_ev, data) => callback(data);
    ipcRenderer.on('win:state', handler);
    return () => ipcRenderer.removeListener('win:state', handler);
  },

  onGlobalShortcut: (callback) => {
    const handler = (_ev, action) => callback(action);
    ipcRenderer.on('hotkey:triggered', handler);
    return () => ipcRenderer.removeListener('hotkey:triggered', handler);
  },
});
