import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import express from 'express';
import compression from 'compression';
import cors from 'cors';
import { Server } from 'socket.io';
import { RoomManager } from './roomManager.js';
import { getIceServers } from './iceConfig.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const CLIENT_DIST = path.join(ROOT_DIR, 'client', 'dist');
const VERSION_FILE = path.join(ROOT_DIR, 'version.json');
const UPDATES_DIR = path.join(ROOT_DIR, 'desktop', 'dist');
const DOWNLOADS_DIR = path.join(ROOT_DIR, 'server', 'public-downloads');

const PORT = Number(process.env.PORT) || 3001;

function readVersionInfo() {
  try {
    const raw = fs.readFileSync(VERSION_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return {
      version: '1.0.0',
      buildNumber: 1,
      releasedAt: new Date().toISOString(),
      notes: 'NexusCast',
      forceReload: false,
    };
  }
}

let currentVersion = readVersionInfo();

const app = express();
app.set('trust proxy', true);
app.use(compression());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '4mb' }));

// Security / PWA headers
app.use((req, res, next) => {
  // Prevent aggressive caching on HTML / version / service worker so auto-updates are instant
  if (
    req.path === '/' ||
    req.path.endsWith('.html') ||
    req.path === '/sw.js' ||
    req.path.startsWith('/api/')
  ) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
  next();
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, methods: ['GET', 'POST'] },
  maxHttpBufferSize: 5e6, // 5MB for chat images
  pingInterval: 15000,
  pingTimeout: 25000,
});

const rooms = new RoomManager();

// Watch version.json so hot updates in local/self-hosted mode broadcast immediately to all friends!
let versionWatchDebounce = null;
try {
  fs.watch(VERSION_FILE, () => {
    clearTimeout(versionWatchDebounce);
    versionWatchDebounce = setTimeout(() => {
      const updated = readVersionInfo();
      if (
        updated.version !== currentVersion.version ||
        updated.buildNumber !== currentVersion.buildNumber
      ) {
        currentVersion = updated;
        console.log(`[AUTO-UPDATE] Nova versão detectada: v${updated.version} (#${updated.buildNumber})`);
        io.emit('app:version', currentVersion);
      }
    }, 300);
  });
} catch {
  // Ignore if fs.watch is unavailable in certain container environments
}

// ============================================================
// REST API
// ============================================================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    name: 'NexusCast',
    version: currentVersion.version,
    buildNumber: currentVersion.buildNumber,
    uptimeSec: Math.floor(process.uptime()),
    stats: rooms.getStats(),
  });
});

app.get('/api/version', (_req, res) => {
  currentVersion = readVersionInfo();
  res.json(currentVersion);
});

app.get('/api/ice-servers', async (_req, res) => {
  const cfg = await getIceServers();
  res.json(cfg);
});

app.get('/api/rooms/public', (_req, res) => {
  res.json({ rooms: rooms.listPublicRooms() });
});

app.get('/api/downloads', (_req, res) => {
  currentVersion = readVersionInfo();
  const files = [];
  if (fs.existsSync(UPDATES_DIR)) {
    for (const f of fs.readdirSync(UPDATES_DIR)) {
      if (f.endsWith('.exe')) {
        const st = fs.statSync(path.join(UPDATES_DIR, f));
        files.push({
          name: f,
          size: st.size,
          url: `/updates/${encodeURIComponent(f)}`,
        });
      }
    }
  }
  res.json({
    version: currentVersion.version,
    desktopDownloadUrl:
      process.env.DESKTOP_DOWNLOAD_URL ||
      currentVersion.windowsInstallerUrl ||
      files[0]?.url ||
      null,
    androidDownloadUrl:
      process.env.ANDROID_DOWNLOAD_URL || currentVersion.androidApkUrl || null,
    files,
  });
});

// Serve direct downloads (e.g. /downloads/NexusCast-Android.apk)
app.use('/downloads', express.static(DOWNLOADS_DIR));

// Serve Electron auto-updater files (latest.yml, .exe, .blockmap) when available
if (fs.existsSync(UPDATES_DIR)) {
  app.use('/updates', express.static(UPDATES_DIR));
} else {
  app.use('/updates', (req, res, next) => {
    if (fs.existsSync(UPDATES_DIR)) {
      return express.static(UPDATES_DIR)(req, res, next);
    }
    return res.status(404).json({ error: 'No desktop builds hosted on this server yet.' });
  });
}

// Serve compiled React + PWA client
if (fs.existsSync(CLIENT_DIST)) {
  app.use(
    express.static(CLIENT_DIST, {
      maxAge: '1y',
      immutable: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('index.html') || filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        }
      },
    })
  );

  // SPA fallback
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/socket.io/') || req.path.startsWith('/updates/')) {
      return next();
    }
    res.sendFile(path.join(CLIENT_DIST, 'index.html'));
  });
} else {
  app.get('/', (_req, res) => {
    res.send(
      '<h1>NexusCast Server Online</h1><p>Execute <code>npm run build:client</code> para compilar a interface.</p>'
    );
  });
}

// ============================================================
// SOCKET.IO SIGNALING, ROOMS & REAL-TIME SYNC
// ============================================================

io.on('connection', (socket) => {
  // Send current app version immediately so clients detect new deployments on reconnect!
  socket.emit('app:version', currentVersion);

  socket.on('room:join', (payload, ack) => {
    const result = rooms.joinRoom(socket.id, payload || {});
    if (result.error) {
      if (typeof ack === 'function') ack({ ok: false, error: result.error, message: result.message });
      return;
    }

    const { room, participant, snapshot } = result;
    socket.join(room.code);

    const sysMsg = rooms.addSystemMessage(room, `${participant.name} entrou na sala.`);
    socket.to(room.code).emit('room:user-joined', { participant, systemMessage: sysMsg });

    if (typeof ack === 'function') {
      ack({
        ok: true,
        selfId: socket.id,
        room: snapshot,
      });
    }
  });

  socket.on('room:leave', (ack) => {
    handleDisconnect(socket);
    if (typeof ack === 'function') ack({ ok: true });
  });

  // Update mic / deafen / camera / screenShare / speaking flags
  socket.on('media:state', (patch) => {
    const updated = rooms.updateMediaState(socket.id, patch || {});
    if (!updated) return;
    io.to(updated.room.code).emit('media:state-updated', {
      userId: socket.id,
      media: updated.participant.media,
    });
  });

  // WebRTC Signaling Relay (Offer / Answer / ICE Candidates / Renegotiation)
  socket.on('rtc:signal', ({ targetId, description, candidate }) => {
    const room = rooms.getRoomBySocket(socket.id);
    if (!room || !targetId || !room.participants.has(targetId)) return;
    io.to(targetId).emit('rtc:signal', {
      fromId: socket.id,
      description: description || null,
      candidate: candidate || null,
    });
  });

  // Stream metadata (maps WebRTC streamId -> 'screen' | 'camera' | 'audio')
  socket.on('rtc:stream-meta', ({ targetId, streams }) => {
    const room = rooms.getRoomBySocket(socket.id);
    if (!room) return;
    if (targetId && room.participants.has(targetId)) {
      io.to(targetId).emit('rtc:stream-meta', { fromId: socket.id, streams });
    } else {
      socket.to(room.code).emit('rtc:stream-meta', { fromId: socket.id, streams });
    }
  });

  // Chat messages (text + optional image)
  socket.on('chat:send', (payload, ack) => {
    const res = rooms.addMessage(socket.id, payload || {});
    if (!res) {
      if (typeof ack === 'function') ack({ ok: false });
      return;
    }
    io.to(res.room.code).emit('chat:message', res.message);
    if (typeof ack === 'function') ack({ ok: true, id: res.message.id });
  });

  // Chat typing indicator
  socket.on('chat:typing', ({ isTyping }) => {
    const room = rooms.getRoomBySocket(socket.id);
    if (!room) return;
    const p = room.participants.get(socket.id);
    if (!p) return;
    socket.to(room.code).emit('chat:typing', {
      userId: socket.id,
      name: p.name,
      isTyping: Boolean(isTyping),
    });
  });

  // Emoji reactions on chat messages
  socket.on('chat:react', ({ messageId, emoji }) => {
    const res = rooms.toggleReaction(socket.id, { messageId, emoji });
    if (!res) return;
    io.to(res.room.code).emit('chat:reaction-updated', {
      messageId: res.messageId,
      reactions: res.reactions,
    });
  });

  // Floating stream reactions (fun Discord/Twitch style bursts on the shared screen!)
  socket.on('stage:burst', ({ emoji }) => {
    const room = rooms.getRoomBySocket(socket.id);
    if (!room || !emoji) return;
    const p = room.participants.get(socket.id);
    if (!p) return;
    io.to(room.code).emit('stage:burst', {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      emoji: String(emoji).slice(0, 8),
      senderName: p.name,
    });
  });

  // Host moderation: kick user
  socket.on('room:kick', ({ targetId }) => {
    const room = rooms.getRoomBySocket(socket.id);
    if (!room || room.hostId !== socket.id || !targetId || targetId === socket.id) return;
    const targetSocket = io.sockets.sockets.get(targetId);
    if (targetSocket) {
      targetSocket.emit('room:kicked', { reason: 'Você foi removido pelo anfitrião da sala.' });
      handleDisconnect(targetSocket);
    }
  });

  socket.on('disconnect', () => {
    handleDisconnect(socket);
  });
});

function handleDisconnect(socket) {
  const res = rooms.leaveRoom(socket.id);
  if (!res) return;
  socket.leave(res.code);
  if (!res.roomDeleted && res.removed) {
    const sysMsg = rooms.addSystemMessage(res.room, `${res.removed.name} saiu da sala.`);
    io.to(res.code).emit('room:user-left', {
      userId: socket.id,
      newHostId: res.newHostId,
      systemMessage: sysMsg,
    });
  }
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n==================================================`);
  console.log(`  🚀 NexusCast Server v${currentVersion.version} rodando!`);
  console.log(`  🌐 Local:   http://localhost:${PORT}`);
  console.log(`  📡 Health:  http://localhost:${PORT}/api/health`);
  console.log(`==================================================\n`);
});
