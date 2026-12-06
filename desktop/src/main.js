const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const {
  app,
  BrowserWindow,
  ipcMain,
  desktopCapturer,
  session,
  Tray,
  Menu,
  nativeImage,
  globalShortcut,
  shell,
} = require('electron');
const { autoUpdater } = require('electron-updater');

// Hardware GPU video encoding/decoding switches -> dramatically reduces CPU usage during screen share!
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('enable-accelerated-video-encode');

const isDevArg = process.argv.includes('--dev');
const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', 'config.json');
const USER_CONFIG_PATH = path.join(app.getPath('userData'), 'nexuscast-config.json');

let mainWindow = null;
let splashWindow = null;
let tray = null;
let isQuitting = false;
let pendingScreenChoice = { sourceId: null, includeAudio: true };
let audioHelperProc = null;

// Prevent multiple instances
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function readDefaultConfig() {
  try {
    return JSON.parse(fs.readFileSync(DEFAULT_CONFIG_PATH, 'utf-8'));
  } catch {
    return { defaultServerUrl: 'http://localhost:3001' };
  }
}

function readUserConfig() {
  const defaults = readDefaultConfig();
  try {
    if (fs.existsSync(USER_CONFIG_PATH)) {
      const saved = JSON.parse(fs.readFileSync(USER_CONFIG_PATH, 'utf-8'));
      return {
        serverUrl: saved.serverUrl || defaults.defaultServerUrl,
      };
    }
  } catch {
    // ignore corrupted user config
  }
  return { serverUrl: isDevArg ? 'http://localhost:5173' : defaults.defaultServerUrl };
}

function writeUserConfig(next) {
  try {
    fs.writeFileSync(USER_CONFIG_PATH, JSON.stringify(next, null, 2), 'utf-8');
  } catch (err) {
    console.error('[Config] Failed to save:', err);
  }
}

let currentConfig = readUserConfig();

function getIconPath() {
  const ico = path.join(__dirname, '..', 'build', 'icon.ico');
  const png = path.join(__dirname, '..', 'build', 'icon.png');
  if (fs.existsSync(ico)) return ico;
  if (fs.existsSync(png)) return png;
  return undefined;
}

function loadAppUrl() {
  if (!mainWindow) return;
  const target = (currentConfig.serverUrl || 'http://localhost:3001').replace(/\/+$/, '');
  mainWindow
    .loadURL(target, { extraHeaders: 'pragma: no-cache\nCache-Control: no-cache' })
    .catch(() => {
      mainWindow.loadFile(path.join(__dirname, 'offline.html'));
    });
}

function setupDisplayMediaHandler() {
  // Modern Electron screen + Windows WASAPI loopback audio capture!
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 1, height: 1 },
      });

      let chosen = null;
      if (pendingScreenChoice.sourceId) {
        chosen = sources.find((s) => s.id === pendingScreenChoice.sourceId);
      }
      if (!chosen) {
        chosen = sources[0];
      }

      if (!chosen) {
        callback({});
        return;
      }

      const grant = { video: chosen };
      // On Windows, 'loopback' captures crisp stereo system/game audio!
      if (pendingScreenChoice.includeAudio && process.platform === 'win32') {
        grant.audio = 'loopback';
      }

      callback(grant);
    } catch (err) {
      console.error('[DisplayMedia] Error:', err);
      callback({});
    }
  });
}

let autoUpdaterReady = false;
let nativeUpdateDownloaded = false;
let nativeUpdateAutoInstall = false;
let startupSplashActive = false;
let mainPageLoaded = false;

function performQuitAndInstall() {
  isQuitting = true;
  stopFilteredAudioHelper();
  try {
    if (tray && !tray.isDestroyed()) tray.destroy();
  } catch {}
  tray = null;
  try {
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.destroy();
  } catch {}
  splashWindow = null;
  autoUpdater.quitAndInstall(true, true);
}

function updateSplash(status, sub = '', pct = -1) {
  if (!splashWindow || splashWindow.isDestroyed()) return;
  const s1 = JSON.stringify(status || '');
  const s2 = JSON.stringify(sub || '');
  const v = JSON.stringify(app.getVersion());
  splashWindow.webContents
    .executeJavaScript(`window.__setSplashState && window.__setSplashState(${s1}, ${s2}, ${pct}, ${v});`)
    .catch(() => {});
}

function sendUpdateStatus(payload) {
  mainWindow?.webContents?.send('updater:status', payload);
}

function closeSplashAndShowMain() {
  startupSplashActive = false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
    splashWindow = null;
  }
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 320,
    height: 360,
    frame: false,
    transparent: true,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    skipTaskbar: false,
    icon: getIconPath(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html'));
  splashWindow.webContents.once('did-finish-load', () => {
    updateSplash('Verificando atualizações...', 'Sincronizando com o servidor', -1);
  });
}

function setupAutoUpdater() {
  if (isDevArg || !app.isPackaged || autoUpdaterReady) return;
  autoUpdaterReady = true;

  try {
    autoUpdater.setFeedURL({
      provider: 'github',
      owner: 'Letroig',
      repo: 'nexuscast',
    });
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;

    autoUpdater.on('checking-for-update', () => {
      sendUpdateStatus({ state: 'checking' });
      if (startupSplashActive) {
        updateSplash('Verificando atualizações...', 'Consultando última versão...', -1);
      }
    });

    autoUpdater.on('update-available', (info) => {
      sendUpdateStatus({ state: 'downloading', version: info.version, percent: 1 });
      if (startupSplashActive) {
        nativeUpdateAutoInstall = true;
        updateSplash(
          `Atualizando para v${info.version}...`,
          'Baixando atualização automática...',
          3
        );
      }
    });

    autoUpdater.on('update-not-available', () => {
      nativeUpdateAutoInstall = false;
      sendUpdateStatus({ state: 'up-to-date' });
      if (startupSplashActive) {
        if (mainPageLoaded) {
          updateSplash('Tudo atualizado!', 'Abrindo NexusCast...', 100);
          setTimeout(closeSplashAndShowMain, 300);
        } else {
          updateSplash('Conectando ao servidor...', 'Acordando nuvem NexusCast...', -1);
        }
      }
    });

    autoUpdater.on('download-progress', (prog) => {
      const pct = Math.max(1, Math.round(prog.percent || 0));
      sendUpdateStatus({
        state: 'downloading',
        percent: pct,
        bytesPerSecond: prog.bytesPerSecond || 0,
      });
      if (startupSplashActive) {
        const mbps = prog.bytesPerSecond
          ? `${(prog.bytesPerSecond / (1024 * 1024)).toFixed(1)} MB/s`
          : '';
        updateSplash(`Baixando atualização... ${pct}%`, mbps || 'Atualizando por cima do app...', pct);
      }
    });

    autoUpdater.on('update-downloaded', (info) => {
      nativeUpdateDownloaded = true;
      sendUpdateStatus({ state: 'downloaded', version: info.version });
      if (startupSplashActive || nativeUpdateAutoInstall) {
        if (startupSplashActive) {
          updateSplash(`Instalando v${info.version}...`, 'Reabrindo automaticamente...', 100);
        }
        setTimeout(() => {
          performQuitAndInstall();
        }, 450);
      }
    });

    autoUpdater.on('error', (err) => {
      nativeUpdateAutoInstall = false;
      sendUpdateStatus({
        state: 'error',
        message: err?.message || 'Erro ao baixar atualização.',
      });
      if (startupSplashActive) {
        closeSplashAndShowMain();
      }
    });

    // Check immediately on startup (Discord-style splash!) and every 5 min while open!
    autoUpdater.checkForUpdates().catch(() => {
      if (startupSplashActive) closeSplashAndShowMain();
    });
    setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 5 * 60 * 1000);
  } catch {
    if (startupSplashActive) closeSplashAndShowMain();
  }
}

function createTray() {
  const iconPath = getIconPath();
  if (!iconPath) return;
  try {
    const img = nativeImage.createFromPath(iconPath);
    tray = new Tray(img.isEmpty() ? undefined : img);
    tray.setToolTip('NexusCast — Tela & Voz');
    const menu = Menu.buildFromTemplate([
      {
        label: 'Abrir NexusCast',
        click: () => {
          mainWindow?.show();
          mainWindow?.focus();
        },
      },
      {
        label: 'Buscar Atualização',
        click: () => {
          mainWindow?.show();
          loadAppUrl();
          if (app.isPackaged) autoUpdater.checkForUpdates().catch(() => {});
        },
      },
      { type: 'separator' },
      {
        label: 'Sair do NexusCast',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('double-click', () => {
      mainWindow?.show();
      mainWindow?.focus();
    });
  } catch {
    // ignore tray failure on headless environments
  }
}

function createWindow(showImmediately = true) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 920,
    minHeight: 600,
    show: showImmediately,
    frame: false,
    backgroundColor: '#1e1f22',
    icon: getIconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false, // Keep 60fps screen share smooth even when minimized!
    },
  });

  // Open external links in default system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('did-finish-load', () => {
    mainPageLoaded = true;
    if (startupSplashActive && !nativeUpdateAutoInstall) {
      updateSplash('Tudo pronto!', 'Abrindo NexusCast...', 100);
      setTimeout(closeSplashAndShowMain, 250);
    }
  });

  mainWindow.webContents.on('did-fail-load', (_ev, errorCode) => {
    // Ignore aborted navigations (-3)
    if (errorCode === -3) return;
    mainPageLoaded = true;
    mainWindow.loadFile(path.join(__dirname, 'offline.html'));
    if (startupSplashActive && !nativeUpdateAutoInstall) {
      closeSplashAndShowMain();
    }
  });

  mainWindow.on('maximize', () => mainWindow.webContents.send('win:state', { maximized: true }));
  mainWindow.on('unmaximize', () => mainWindow.webContents.send('win:state', { maximized: false }));

  mainWindow.on('close', (e) => {
    if (!isQuitting && tray) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  loadAppUrl();
}

// ============================================================
// IPC HANDLERS
// ============================================================

ipcMain.on('win:minimize', () => mainWindow?.minimize());
ipcMain.on('win:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('win:close', () => mainWindow?.close());
ipcMain.on('app:reload', () => loadAppUrl());

ipcMain.handle('screen:get-sources', async () => {
  let sources = [];
  try {
    sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 240, height: 135 },
      fetchWindowIcons: true,
    });
  } catch (err) {
    console.warn('[Screen] Retrying desktopCapturer without window icons:', err?.message);
    sources = await desktopCapturer.getSources({
      types: ['screen', 'window'],
      thumbnailSize: { width: 240, height: 135 },
      fetchWindowIcons: false,
    });
  }

  return sources.map((s) => ({
    id: s.id,
    name: s.name || 'Tela',
    kind: s.id.startsWith('screen:') ? 'screen' : 'window',
    thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null,
    appIcon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
  }));
});

function stopFilteredAudioHelper() {
  if (audioHelperProc) {
    try {
      audioHelperProc.kill();
    } catch {
      // ignore
    }
    audioHelperProc = null;
  }
}

ipcMain.handle('audio:start-filtered', async (_ev, opts = {}) => {
  stopFilteredAudioHelper();
  if (process.platform !== 'win32') {
    return { ok: false, reason: 'Windows only' };
  }

  const helperPath = path
    .join(__dirname, '..', 'native', 'NexusAudioHelper.exe')
    .replace('app.asar', 'app.asar.unpacked');

  if (!fs.existsSync(helperPath)) {
    return { ok: false, reason: 'Helper not found' };
  }

  const excludeNames =
    opts.excludeNames || 'discord,discordptb,discordcanary,vesktop,armcord,teamspeak,ts3client,nexuscast';
  const args = ['--exclude-names', excludeNames];

  // If user chose a specific Window/Game (sourceId = "window:<HWND>:0"), capture ONLY that window's audio!
  const wantSingleWindow = opts.windowAudioOnly !== false;
  if (wantSingleWindow && typeof opts.sourceId === 'string' && opts.sourceId.startsWith('window:')) {
    const parts = opts.sourceId.split(':');
    const hwnd = parts[1];
    if (hwnd && /^\d+$/.test(hwnd) && hwnd !== '0') {
      args.push('--include-hwnd', hwnd);
    }
  }

  return new Promise((resolve) => {
    let settled = false;
    const proc = spawn(helperPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    audioHelperProc = proc;

    // 10ms stereo 48kHz Int16 frames (480 frames * 4 bytes = 1920 bytes) -> ultra-smooth, low jitter!
    const FRAME_BYTES = 1920;
    let pending = Buffer.alloc(0);

    proc.stdout.on('data', (chunk) => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      pending = pending.length === 0 ? chunk : Buffer.concat([pending, chunk]);
      while (pending.length >= FRAME_BYTES) {
        const frame = new Uint8Array(
          pending.buffer,
          pending.byteOffset,
          FRAME_BYTES
        ).slice();
        pending = pending.subarray(FRAME_BYTES);
        mainWindow.webContents.send('audio:pcm', frame);
      }
    });

    proc.stderr.on('data', (data) => {
      const txt = data.toString();
      if (!settled && txt.includes('READY')) {
        settled = true;
        resolve({ ok: true, info: txt.trim() });
      }
    });

    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        resolve({ ok: false, reason: err.message });
      }
    });

    proc.on('exit', () => {
      if (audioHelperProc === proc) audioHelperProc = null;
      if (!settled) {
        settled = true;
        resolve({ ok: false, reason: 'Helper exited' });
      }
    });

    setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ ok: Boolean(audioHelperProc) });
      }
    }, 1500);
  });
});

ipcMain.handle('audio:stop-filtered', () => {
  stopFilteredAudioHelper();
  return { ok: true };
});

ipcMain.handle('screen:select-source', (_ev, opts) => {
  pendingScreenChoice = {
    sourceId: opts?.sourceId || null,
    includeAudio: Boolean(opts?.includeAudio ?? true),
  };
  return { ok: true };
});

ipcMain.handle('config:get', () => currentConfig);

ipcMain.handle('config:set-server-url', (_ev, rawUrl) => {
  let cleaned = String(rawUrl || '').trim();
  if (!cleaned) return { ok: false };
  if (!/^https?:\/\//i.test(cleaned)) {
    cleaned = `https://${cleaned}`;
  }
  cleaned = cleaned.replace(/\/+$/, '');
  currentConfig = { ...currentConfig, serverUrl: cleaned };
  writeUserConfig(currentConfig);
  loadAppUrl();
  setupAutoUpdater();
  return { ok: true, serverUrl: cleaned };
});

ipcMain.on('updater:check', () => {
  if (app.isPackaged) {
    autoUpdater.checkForUpdates().catch(() => {});
  }
});

ipcMain.handle('updater:start-download', async () => {
  if (!app.isPackaged) {
    return { ok: false, reason: 'dev-mode' };
  }
  if (nativeUpdateDownloaded) {
    performQuitAndInstall();
    return { ok: true, installing: true };
  }
  try {
    nativeUpdateAutoInstall = true;
    sendUpdateStatus({ state: 'checking' });
    const result = await autoUpdater.checkForUpdates();
    if (!result || !result.updateInfo) {
      nativeUpdateAutoInstall = false;
      return { ok: false, reason: 'no-update-found' };
    }
    return { ok: true, version: result.updateInfo.version };
  } catch (err) {
    nativeUpdateAutoInstall = false;
    sendUpdateStatus({ state: 'error', message: err?.message || 'Falha ao buscar atualização.' });
    return { ok: false, reason: err?.message || 'error' };
  }
});

ipcMain.on('updater:install', () => {
  performQuitAndInstall();
});

// ============================================================
// APP LIFECYCLE
// ============================================================

app.whenReady().then(() => {
  // Grant mic/cam/screen permissions smoothly for the configured NexusCast origin
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
    const allowed = ['media', 'display-capture', 'mediaKeySystem', 'notifications', 'clipboard-read', 'clipboard-sanitized-write'];
    callback(allowed.includes(permission));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
    const allowed = ['media', 'display-capture', 'mediaKeySystem', 'notifications', 'clipboard-read', 'clipboard-sanitized-write'];
    return allowed.includes(permission);
  });

  setupDisplayMediaHandler();

  const useSplash = app.isPackaged && !isDevArg;
  if (useSplash) {
    startupSplashActive = true;
    createSplashWindow();
    createWindow(false);
    // Safety fallback: if GitHub check takes > 6s without finding an update, open main window cleanly
    setTimeout(() => {
      if (startupSplashActive && !nativeUpdateAutoInstall) {
        closeSplashAndShowMain();
      }
    }, 6000);
  } else {
    createWindow(true);
  }

  createTray();
  setupAutoUpdater();

  // Global hotkeys (work even inside fullscreen games!)
  try {
    globalShortcut.register('CommandOrControl+Shift+M', () => {
      mainWindow?.webContents?.send('hotkey:triggered', 'toggle-mic');
    });
    globalShortcut.register('CommandOrControl+Shift+D', () => {
      mainWindow?.webContents?.send('hotkey:triggered', 'toggle-deafen');
    });
  } catch {
    // ignore if hotkey taken by another app
  }
});

app.on('will-quit', () => {
  stopFilteredAudioHelper();
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
