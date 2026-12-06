const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexusDesktop', {
  isElectron: true,
  nativeBuild: 10,
  platform: process.platform,

  // Window controls
  minimize: () => ipcRenderer.send('win:minimize'),
  maximize: () => ipcRenderer.send('win:maximize'),
  close: () => ipcRenderer.send('win:close'),
  reloadApp: () => ipcRenderer.send('app:reload'),

  // Native Screen & Window Capture (with Windows WASAPI loopback audio)
  getScreenSources: () => ipcRenderer.invoke('screen:get-sources'),
  selectScreenSource: (opts) => ipcRenderer.invoke('screen:select-source', opts),

  // Filtered Windows System Audio (excludes Discord voice call!)
  startFilteredAudio: (opts) => ipcRenderer.invoke('audio:start-filtered', opts),
  stopFilteredAudio: () => ipcRenderer.invoke('audio:stop-filtered'),
  onFilteredAudioPcm: (callback) => {
    const handler = (_ev, chunk) => callback(chunk);
    ipcRenderer.on('audio:pcm', handler);
    return () => ipcRenderer.removeListener('audio:pcm', handler);
  },

  // Server URL & App Config (drives cloud auto-updates)
  getConfig: () => ipcRenderer.invoke('config:get'),
  setServerUrl: (url) => ipcRenderer.invoke('config:set-server-url', url),

  // Native Electron In-Place Auto-Updater (downloads & installs silently over current .exe!)
  checkForNativeUpdate: () => ipcRenderer.send('updater:check'),
  startNativeUpdate: () => ipcRenderer.invoke('updater:start-download'),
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
