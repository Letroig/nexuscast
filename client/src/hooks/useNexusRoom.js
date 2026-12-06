import { useState, useEffect, useRef, useCallback } from 'react';
import { io } from 'socket.io-client';
import { WebRTCManager } from '../lib/webrtc.js';
import {
  sfx,
  createVoiceActivityMonitor,
  RemoteAudioPlayer,
  createFilteredSystemAudioStream,
} from '../lib/audioProcessor.js';
import { getAppVersion, getBuildNumber, getDesktopBridge, getAndroidBridge, getPlatformLabel } from '../lib/platform.js';

const STORAGE_SETTINGS_KEY = 'nexuscast_settings_v1';
const STORAGE_ACK_BUILD_KEY = 'nexuscast_ack_build_v1';

function getAcknowledgedBuild() {
  try {
    const saved = localStorage.getItem(STORAGE_ACK_BUILD_KEY);
    if (saved) return Number(saved);
    const current = Number(getBuildNumber()) || 1;
    localStorage.setItem(STORAGE_ACK_BUILD_KEY, String(current));
    return current;
  } catch {
    return Number(getBuildNumber()) || 1;
  }
}

function setAcknowledgedBuild(buildNum) {
  try {
    localStorage.setItem(STORAGE_ACK_BUILD_KEY, String(buildNum));
  } catch {
    // ignore
  }
}

export const DEFAULT_SETTINGS = {
  audioInputId: '',
  audioOutputId: '',
  videoInputId: '',
  noiseSuppression: true,
  echoCancellation: true,
  autoGainControl: true,
  pushToTalk: false,
  pttKey: 'Space',
  defaultResolution: '1080p',
  defaultFps: 30,
  defaultContentHint: 'motion',
  includeSystemAudio: true,
  excludeDiscordAudio: true,
  soundEffects: true,
  customTurnUrl: '',
  customTurnUsername: '',
  customTurnCredential: '',
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    return raw ? { ...DEFAULT_SETTINGS, ...JSON.parse(raw) } : { ...DEFAULT_SETTINGS };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(next) {
  try {
    localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function useNexusRoom() {
  const [socketConnected, setSocketConnected] = useState(false);
  const [selfId, setSelfId] = useState(null);
  const [room, setRoom] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [messages, setMessages] = useState([]);
  const [typingUsers, setTypingUsers] = useState({});
  const [stageBursts, setStageBursts] = useState([]);

  // Local media
  const [micMuted, setMicMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [localScreenStream, setLocalScreenStream] = useState(null);
  const [localCameraStream, setLocalCameraStream] = useState(null);
  const [localSpeaking, setLocalSpeaking] = useState(false);

  // Remote streams: peerId -> { mic, screen, camera }
  const [remoteStreams, setRemoteStreams] = useState({});
  // Per-peer stats: peerId -> { rttMs, connectionType, videoWidth, videoHeight, fps, rxKbps, lossPct }
  const [peerStats, setPeerStats] = useState({});
  // Per-peer volume (0.0 to 2.0)
  const [peerVolumes, setPeerVolumes] = useState({});
  // Per-peer speaking flags
  const [speakingMap, setSpeakingMap] = useState({});

  // Auto-update state
  const [updateAvailable, setUpdateAvailable] = useState(null);
  const [desktopUpdateStatus, setDesktopUpdateStatus] = useState(null);

  // Settings
  const [settings, setSettingsState] = useState(loadSettings);
  const [iceStatus, setIceStatus] = useState({ hasTurn: false, count: 0 });
  const [errorBanner, setErrorBanner] = useState(null);

  const socketRef = useRef(null);
  const rtcRef = useRef(null);
  const micStreamRef = useRef(null);
  const screenStreamRef = useRef(null);
  const filteredAudioStopRef = useRef(null);
  const cameraStreamRef = useRef(null);
  const localVadStopRef = useRef(null);
  const remoteAudioPlayersRef = useRef(new Map()); // peerId -> RemoteAudioPlayer
  const remoteVadStopsRef = useRef(new Map()); // peerId -> stopFn
  const settingsRef = useRef(settings);
  const deafenedRef = useRef(deafened);
  const micMutedRef = useRef(micMuted);
  const peerVolumesRef = useRef(peerVolumes);
  const activeJoinParamsRef = useRef(null);
  const roomRef = useRef(room);

  settingsRef.current = settings;
  deafenedRef.current = deafened;
  micMutedRef.current = micMuted;
  peerVolumesRef.current = peerVolumes;
  roomRef.current = room;

  const updateSettings = useCallback((patch) => {
    setSettingsState((prev) => {
      const next = { ...prev, ...patch };
      saveSettings(next);
      if (patch.audioOutputId !== undefined) {
        for (const player of remoteAudioPlayersRef.current.values()) {
          player.setSinkId(patch.audioOutputId);
        }
      }
      return next;
    });
  }, []);

  const playSfx = useCallback((name) => {
    if (settingsRef.current.soundEffects && sfx[name]) {
      sfx[name]();
    }
  }, []);

  // Fetch ICE/TURN config from server + merge custom user TURN if set
  const fetchIceConfig = useCallback(async () => {
    let base = {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
      hasTurn: false,
      iceCandidatePoolSize: 10,
    };

    try {
      const res = await fetch('/api/ice-servers', { cache: 'no-store' });
      if (res.ok) {
        base = await res.json();
      }
    } catch {
      // use defaults
    }

    const s = settingsRef.current;
    if (s.customTurnUrl?.trim()) {
      const entry = {
        urls: s.customTurnUrl
          .split(',')
          .map((u) => u.trim())
          .filter(Boolean),
      };
      if (s.customTurnUsername) entry.username = s.customTurnUsername;
      if (s.customTurnCredential) entry.credential = s.customTurnCredential;
      base.iceServers = [...base.iceServers, entry];
      base.hasTurn = true;
    }

    setIceStatus({ hasTurn: Boolean(base.hasTurn), count: base.iceServers.length });
    return base;
  }, []);

  // Connect Socket.IO on mount
  useEffect(() => {
    const socket = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
      setSelfId(socket.id);
      // Auto-rejoin active room after temporary Wi-Fi drop or server restart!
      const savedJoin = activeJoinParamsRef.current;
      if (savedJoin && roomRef.current) {
        socket.emit('room:join', savedJoin, async (res) => {
          if (!res?.ok) return;
          setSelfId(res.selfId);
          setRoom(res.room);
          setParticipants(res.room.participants || []);
          setMessages(res.room.messages || []);
          rtcRef.current?.destroy();
          const iceConfig = await fetchIceConfig();
          const rtc = new WebRTCManager({
            socket,
            selfId: res.selfId,
            iceConfig,
            onRemoteStreamsChange: handleRemoteStreamsUpdate,
            onPeerStats: (peerId, stats) => {
              setPeerStats((prev) => ({ ...prev, [peerId]: stats }));
            },
          });
          rtcRef.current = rtc;
          if (micStreamRef.current) await rtc.setLocalStream('mic', micStreamRef.current);
          if (screenStreamRef.current) await rtc.setLocalStream('screen', screenStreamRef.current);
          if (cameraStreamRef.current) await rtc.setLocalStream('camera', cameraStreamRef.current);
          for (const p of res.room.participants || []) {
            if (p.id !== res.selfId) rtc.ensurePeer(p.id);
          }
        });
      }
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    // Live auto-update detection from server!
    // Triggers if server build is newer than running JS bundle, last confirmed build, OR native shell build!
    const checkVersionMatch = (info) => {
      if (!info) return;
      const localVer = getAppVersion();
      const localBuild = Number(getBuildNumber()) || 1;
      const ackBuild = getAcknowledgedBuild();
      const serverBuild = Number(info.buildNumber) || 1;
      const desktopBridge = getDesktopBridge();
      const androidBridge = getAndroidBridge();
      const desktopOutdated =
        Boolean(desktopBridge?.isElectron) &&
        Number(info.minDesktopNativeBuild || 1) > Number(desktopBridge?.nativeBuild || 1);
      const androidOutdated =
        Boolean(androidBridge?.isAndroidApp) &&
        Number(info.minAndroidNativeBuild || 1) > Number(androidBridge?.nativeBuild || 1);

      if (
        desktopOutdated ||
        androidOutdated ||
        serverBuild > localBuild ||
        serverBuild > ackBuild ||
        (info.version && info.version !== localVer)
      ) {
        setUpdateAvailable(info);
        // Immediately trigger background .exe download on Windows PC simultaneously!
        if (desktopOutdated && desktopBridge?.checkForNativeUpdate) {
          desktopBridge.checkForNativeUpdate();
        }
      }
    };

    socket.on('app:version', checkVersionMatch);

    socket.on('room:user-joined', ({ participant, systemMessage }) => {
      setParticipants((prev) => {
        if (prev.some((p) => p.id === participant.id)) return prev;
        return [...prev, participant];
      });
      if (systemMessage) {
        setMessages((prev) => [...prev, systemMessage]);
      }
      playSfx('join');
      rtcRef.current?.ensurePeer(participant.id);
    });

    socket.on('room:user-left', ({ userId, newHostId, systemMessage }) => {
      setParticipants((prev) =>
        prev
          .filter((p) => p.id !== userId)
          .map((p) => (newHostId && p.id === newHostId ? { ...p, isHost: true } : p))
      );
      if (systemMessage) {
        setMessages((prev) => [...prev, systemMessage]);
      }
      playSfx('leave');
      rtcRef.current?.removePeer(userId);

      // Clean up remote audio & VAD
      const player = remoteAudioPlayersRef.current.get(userId);
      if (player) {
        player.destroy();
        remoteAudioPlayersRef.current.delete(userId);
      }
      const stopVad = remoteVadStopsRef.current.get(userId);
      if (stopVad) {
        stopVad();
        remoteVadStopsRef.current.delete(userId);
      }
      setRemoteStreams((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
      setPeerStats((prev) => {
        const next = { ...prev };
        delete next[userId];
        return next;
      });
    });

    socket.on('media:state-updated', ({ userId, media }) => {
      setParticipants((prev) =>
        prev.map((p) => (p.id === userId ? { ...p, media } : p))
      );
    });

    socket.on('rtc:signal', (payload) => {
      rtcRef.current?.handleSignal(payload);
    });

    socket.on('rtc:stream-meta', ({ fromId, streams }) => {
      rtcRef.current?.handleStreamMeta(fromId, streams);
    });

    socket.on('chat:message', (msg) => {
      setMessages((prev) => [...prev, msg]);
      if (msg.senderId !== socket.id && msg.type === 'user') {
        playSfx('chat');
      }
    });

    socket.on('chat:typing', ({ userId, name, isTyping }) => {
      setTypingUsers((prev) => {
        const next = { ...prev };
        if (isTyping) next[userId] = name;
        else delete next[userId];
        return next;
      });
    });

    socket.on('chat:reaction-updated', ({ messageId, reactions }) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions } : m))
      );
    });

    socket.on('stage:burst', (burst) => {
      const enriched = {
        ...burst,
        left: 15 + Math.random() * 70,
      };
      setStageBursts((prev) => [...prev.slice(-18), enriched]);
      setTimeout(() => {
        setStageBursts((prev) => prev.filter((b) => b.id !== burst.id));
      }, 2600);
    });

    socket.on('room:kicked', ({ reason }) => {
      setErrorBanner(reason || 'Você foi removido da sala.');
      cleanupRoomResources();
    });

    // Periodic version check every 25s (catches updates even across reconnects/CDN)
    const verInterval = setInterval(async () => {
      try {
        const r = await fetch('/api/version', { cache: 'no-store' });
        if (r.ok) {
          const info = await r.json();
          checkVersionMatch(info);
        }
      } catch {
        // ignore offline
      }
    }, 25_000);

    // Electron native updater events + global hotkey listeners
    const bridge = getDesktopBridge();
    const unsubs = [];
    if (bridge?.onUpdateStatus) {
      unsubs.push(bridge.onUpdateStatus((status) => setDesktopUpdateStatus(status)));
    }

    return () => {
      clearInterval(verInterval);
      unsubs.forEach((fn) => typeof fn === 'function' && fn());
      socket.disconnect();
    };
  }, [playSfx]);

  // Synchronize remote mic audio streams with RemoteAudioPlayer & VAD
  const handleRemoteStreamsUpdate = useCallback((peerId, streams) => {
    setRemoteStreams((prev) => ({
      ...prev,
      [peerId]: streams,
    }));

    // Manage remote microphone audio playback (screen audio is played in StreamPlayer!)
    const micStream = streams.mic;
    const existingPlayer = remoteAudioPlayersRef.current.get(peerId);

    if (micStream && micStream.getAudioTracks().length > 0) {
      if (!existingPlayer || existingPlayer.stream !== micStream) {
        existingPlayer?.destroy();
        const savedVol = peerVolumesRef.current[peerId] ?? 1.0;
        const player = new RemoteAudioPlayer(micStream, savedVol);
        player.setDeafened(deafenedRef.current);
        if (settingsRef.current.audioOutputId) {
          player.setSinkId(settingsRef.current.audioOutputId);
        }
        remoteAudioPlayersRef.current.set(peerId, player);

        // Remote VAD
        remoteVadStopsRef.current.get(peerId)?.();
        const stopVad = createVoiceActivityMonitor(micStream, (isSpeaking) => {
          setSpeakingMap((prev) =>
            prev[peerId] === isSpeaking ? prev : { ...prev, [peerId]: isSpeaking }
          );
        });
        remoteVadStopsRef.current.set(peerId, stopVad);
      }
    } else if (existingPlayer) {
      existingPlayer.destroy();
      remoteAudioPlayersRef.current.delete(peerId);
      remoteVadStopsRef.current.get(peerId)?.();
      remoteVadStopsRef.current.delete(peerId);
    }
  }, []);

  // Acquire user microphone cleanly
  const acquireMic = useCallback(async (startMuted = false) => {
    try {
      const s = settingsRef.current;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: s.audioInputId ? { exact: s.audioInputId } : undefined,
          noiseSuppression: s.noiseSuppression,
          echoCancellation: s.echoCancellation,
          autoGainControl: s.autoGainControl,
        },
        video: false,
      });

      stream.getAudioTracks().forEach((t) => {
        t.enabled = !startMuted && !s.pushToTalk;
      });

      micStreamRef.current = stream;
      localVadStopRef.current?.();
      localVadStopRef.current = createVoiceActivityMonitor(stream, (isSpeaking) => {
        setLocalSpeaking(isSpeaking);
      });

      return stream;
    } catch (err) {
      console.warn('[Audio] Microfone não disponível ou permissão negada:', err.message);
      setMicMuted(true);
      return null;
    }
  }, []);

  const cleanupRoomResources = useCallback(() => {
    rtcRef.current?.destroy();
    rtcRef.current = null;

    localVadStopRef.current?.();
    localVadStopRef.current = null;

    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;

    filteredAudioStopRef.current?.();
    filteredAudioStopRef.current = null;

    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setLocalScreenStream(null);
    setScreenSharing(false);

    cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    cameraStreamRef.current = null;
    setLocalCameraStream(null);
    setCameraOn(false);

    for (const p of remoteAudioPlayersRef.current.values()) p.destroy();
    remoteAudioPlayersRef.current.clear();
    for (const stop of remoteVadStopsRef.current.values()) stop();
    remoteVadStopsRef.current.clear();

    activeJoinParamsRef.current = null;
    setRoom(null);
    setParticipants([]);
    setMessages([]);
    setRemoteStreams({});
    setPeerStats({});
    setSpeakingMap({});
    setLocalSpeaking(false);
    setTypingUsers({});
  }, []);

  const joinRoom = useCallback(
    async ({ code, name, password, isPublic, user, startMuted = false }) => {
      setErrorBanner(null);
      const socket = socketRef.current;
      if (!socket || !socket.connected) {
        return { ok: false, message: 'Sem conexão com o servidor. Tentando reconectar...' };
      }

      const iceConfig = await fetchIceConfig();

      return new Promise((resolve) => {
        socket.emit(
          'room:join',
          {
            code,
            name,
            password,
            isPublic,
            user: {
              ...user,
              platform: getPlatformLabel(),
              micMuted: startMuted || settingsRef.current.pushToTalk,
            },
          },
          async (res) => {
            if (!res?.ok) {
              resolve({ ok: false, message: res?.message || 'Não foi possível entrar na sala.' });
              return;
            }

            activeJoinParamsRef.current = {
              code: res.room.code,
              name: res.room.name,
              password,
              isPublic: res.room.isPublic,
              user: {
                ...user,
                platform: getPlatformLabel(),
                micMuted: startMuted || settingsRef.current.pushToTalk,
              },
            };

            setSelfId(res.selfId);
            setRoom(res.room);
            setParticipants(res.room.participants || []);
            setMessages(res.room.messages || []);
            setMicMuted(startMuted || settingsRef.current.pushToTalk);
            setDeafened(false);

            const rtc = new WebRTCManager({
              socket,
              selfId: res.selfId,
              iceConfig,
              onRemoteStreamsChange: handleRemoteStreamsUpdate,
              onPeerStats: (peerId, stats) => {
                setPeerStats((prev) => ({ ...prev, [peerId]: stats }));
              },
            });
            rtcRef.current = rtc;

            // Grab mic and attach before connecting to peers
            const micStream = await acquireMic(startMuted);
            if (micStream) {
              await rtc.setLocalStream('mic', micStream);
            }

            // Establish P2P connections with all existing participants
            for (const p of res.room.participants || []) {
              if (p.id !== res.selfId) {
                rtc.ensurePeer(p.id);
              }
            }

            playSfx('join');
            resolve({ ok: true, room: res.room });
          }
        );
      });
    },
    [acquireMic, fetchIceConfig, handleRemoteStreamsUpdate, playSfx]
  );

  const leaveRoom = useCallback(() => {
    socketRef.current?.emit('room:leave');
    playSfx('leave');
    cleanupRoomResources();
  }, [cleanupRoomResources, playSfx]);

  // Toggle Microphone
  const toggleMic = useCallback(async () => {
    const nextMuted = !micMutedRef.current;
    if (!micStreamRef.current && !nextMuted) {
      const stream = await acquireMic(false);
      if (stream && rtcRef.current) {
        await rtcRef.current.setLocalStream('mic', stream);
      } else {
        setErrorBanner('Não foi possível acessar o microfone. Verifique as permissões do sistema.');
        return;
      }
    }

    micStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMicMuted(nextMuted);
    playSfx(nextMuted ? 'mute' : 'unmute');
    socketRef.current?.emit('media:state', { micMuted: nextMuted });
  }, [acquireMic, playSfx]);

  // Toggle Deafen (mutes everyone + own mic like Discord)
  const toggleDeafen = useCallback(() => {
    const nextDeaf = !deafenedRef.current;
    setDeafened(nextDeaf);
    for (const player of remoteAudioPlayersRef.current.values()) {
      player.setDeafened(nextDeaf);
    }
    if (nextDeaf && !micMutedRef.current) {
      micStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = false;
      });
      setMicMuted(true);
    }
    playSfx(nextDeaf ? 'mute' : 'unmute');
    socketRef.current?.emit('media:state', {
      deafened: nextDeaf,
      micMuted: nextDeaf ? true : micMutedRef.current,
    });
  }, [playSfx]);

  // Push-to-Talk & Electron global shortcut hooks
  useEffect(() => {
    if (!room) return;
    const bridge = getDesktopBridge();
    const unsubs = [];
    if (bridge?.onGlobalShortcut) {
      unsubs.push(
        bridge.onGlobalShortcut((action) => {
          if (action === 'toggle-mic') toggleMic();
          if (action === 'toggle-deafen') toggleDeafen();
        })
      );
    }

    const onKeyDown = (e) => {
      if (!settingsRef.current.pushToTalk) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if (e.code === settingsRef.current.pttKey && !e.repeat) {
        micStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = true));
        setMicMuted(false);
        socketRef.current?.emit('media:state', { micMuted: false });
      }
    };

    const onKeyUp = (e) => {
      if (!settingsRef.current.pushToTalk) return;
      if (e.code === settingsRef.current.pttKey) {
        micStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = false));
        setMicMuted(true);
        socketRef.current?.emit('media:state', { micMuted: true });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      unsubs.forEach((fn) => typeof fn === 'function' && fn());
    };
  }, [room, toggleMic, toggleDeafen]);

  // Start Screen Share (supports Windows Electron w/ Discord Audio Exclusion, Android MediaProjection, & Browser!)
  const startScreenShare = useCallback(
    async ({
      sourceId = null,
      sourceLabel = 'Tela',
      resolution = '1080p',
      fps = 30,
      includeAudio = true,
      excludeDiscordAudio = true,
      windowAudioOnly = false,
      contentHint = 'motion',
    } = {}) => {
      setErrorBanner(null);
      const resDims = {
        '720p': { width: 1280, height: 720 },
        '1080p': { width: 1920, height: 1080 },
        '1440p': { width: 2560, height: 1440 },
        '4k': { width: 3840, height: 2160 },
      }[resolution] || { width: 1920, height: 1080 };

      // 1. Native Android APK Screen Sharing via MediaProjection -> Canvas -> WebRTC MediaStream!
      const androidBridge = getAndroidBridge();
      if (androidBridge?.startScreenShare) {
        try {
          const targetFps = Math.min(24, Number(fps) || 15);
          const canvas = document.createElement('canvas');
          canvas.width = Math.min(1280, resDims.width);
          canvas.height = Math.min(720, resDims.height);
          const ctx = canvas.getContext('2d', { alpha: false });
          ctx.fillStyle = '#111214';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          const img = new Image();
          let decoding = false;

          const resultPromise = new Promise((resolve) => {
            window.__nexusOnAndroidScreenStarted = () => resolve({ ok: true });
            window.__nexusOnAndroidScreenDenied = (msg) =>
              resolve({ ok: false, error: msg || 'Permissão de captura de tela negada no Android.' });
          });

          window.__nexusOnAndroidScreenFrame = (b64, w, h) => {
            if (decoding) {
              androidBridge.notifyFrameRendered?.();
              return;
            }
            decoding = true;
            img.onload = () => {
              if (w && h && (canvas.width !== w || canvas.height !== h)) {
                canvas.width = w;
                canvas.height = h;
              }
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              decoding = false;
              androidBridge.notifyFrameRendered?.();
            };
            img.onerror = () => {
              decoding = false;
              androidBridge.notifyFrameRendered?.();
            };
            img.src = 'data:image/jpeg;base64,' + b64;
          };

          window.__nexusOnAndroidScreenStopped = () => {
            stopScreenShare();
          };

          androidBridge.startScreenShare(resDims.width, resDims.height, targetFps);
          const perm = await resultPromise;
          if (!perm.ok) {
            window.__nexusOnAndroidScreenFrame = null;
            window.__nexusOnAndroidScreenStopped = null;
            setErrorBanner(perm.error);
            return perm;
          }

          const canvasStream = canvas.captureStream(targetFps);
          if (screenStreamRef.current) {
            screenStreamRef.current.getTracks().forEach((t) => t.stop());
          }
          screenStreamRef.current = canvasStream;
          setLocalScreenStream(canvasStream);
          setScreenSharing(true);

          await rtcRef.current?.setLocalStream('screen', canvasStream, {
            resolution,
            fps: targetFps,
            contentHint: 'motion',
          });

          socketRef.current?.emit('media:state', {
            screenSharing: true,
            screenInfo: {
              resolution,
              fps: targetFps,
              hasAudio: false,
              label: 'Tela do Android',
            },
          });
          playSfx('streamStart');
          return { ok: true };
        } catch (err) {
          setErrorBanner(`Erro ao transmitir tela no Android: ${err.message}`);
          return { ok: false, error: err.message };
        }
      }

      // 2. Check if older Android APK lacks native screen capture OR mobile browser lacks getDisplayMedia
      const bridge = getDesktopBridge();
      if (androidBridge && !androidBridge.startScreenShare) {
        setErrorBanner(
          'Seu App Android está na versão antiga sem captura de tela. Baixe e instale o novo APK para transmitir a tela do tablet!'
        );
        return { ok: false };
      }
      if (!bridge && !(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function')) {
        setErrorBanner(
          'Seu navegador móvel não permite capturar tela diretamente. Instale o App NexusCast (.apk) no tablet/celular para transmitir sua tela!'
        );
        return { ok: false };
      }

      // 3. Windows Electron (with Discord-excluding WASAPI Process Loopback!) or Desktop Browser
      try {
        filteredAudioStopRef.current?.();
        filteredAudioStopRef.current = null;

        const useFilteredAudio = Boolean(
          bridge?.startFilteredAudio && includeAudio && (excludeDiscordAudio || windowAudioOnly)
        );

        let filteredAudio = null;
        if (useFilteredAudio) {
          try {
            filteredAudio = await createFilteredSystemAudioStream(bridge, {
              sourceId,
              windowAudioOnly,
              excludeNames: 'discord,discordptb,discordcanary,vesktop,armcord,teamspeak,ts3client,nexuscast',
            });
          } catch (filterErr) {
            console.warn('[Audio] Filtered WASAPI fallback to standard loopback:', filterErr.message);
            filteredAudio = null;
          }
        }

        const wantLoopbackFromDisplay = includeAudio && !filteredAudio;

        if (bridge?.selectScreenSource) {
          await bridge.selectScreenSource({
            sourceId,
            includeAudio: wantLoopbackFromDisplay,
          });
        }

        const videoConstraints = {
          width: { ideal: resDims.width, max: resDims.width },
          height: { ideal: resDims.height, max: resDims.height },
          frameRate: { ideal: Number(fps) || 30, max: Number(fps) || 30 },
        };

        const displayOpts = {
          video: videoConstraints,
          audio: wantLoopbackFromDisplay
            ? {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
                channelCount: 2,
                sampleRate: 48000,
              }
            : false,
        };
        // Modern browser picker options (excludes NexusCast's own tab & improves tab-audio UX!)
        if (!bridge) {
          displayOpts.selfBrowserSurface = 'exclude';
          displayOpts.surfaceSwitching = 'include';
          displayOpts.systemAudio = includeAudio ? 'include' : 'exclude';
        }

        let displayStream;
        try {
          displayStream = await navigator.mediaDevices.getDisplayMedia(displayOpts);
        } catch (audioErr) {
          if (wantLoopbackFromDisplay && audioErr.name !== 'NotAllowedError' && audioErr.name !== 'AbortError') {
            if (bridge?.selectScreenSource) {
              await bridge.selectScreenSource({ sourceId, includeAudio: false });
            }
            displayStream = await navigator.mediaDevices.getDisplayMedia({
              video: videoConstraints,
              audio: false,
            });
          } else {
            filteredAudio?.stop();
            throw audioErr;
          }
        }

        // Attach the Discord-free stereo audio track onto the screen stream!
        if (filteredAudio?.track) {
          displayStream.addTrack(filteredAudio.track);
          filteredAudioStopRef.current = filteredAudio.stop;
        }

        if (screenStreamRef.current) {
          screenStreamRef.current.getTracks().forEach((t) => t.stop());
        }

        const videoTrack = displayStream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            stopScreenShare();
          };
        }

        screenStreamRef.current = displayStream;
        setLocalScreenStream(displayStream);
        setScreenSharing(true);

        await rtcRef.current?.setLocalStream('screen', displayStream, {
          resolution,
          fps: Number(fps) || 30,
          contentHint,
        });

        const hasAudio = displayStream.getAudioTracks().length > 0;
        socketRef.current?.emit('media:state', {
          screenSharing: true,
          screenInfo: {
            resolution,
            fps: Number(fps) || 30,
            hasAudio,
            discordExcluded: Boolean(filteredAudio?.track),
            label: sourceLabel || videoTrack?.label || 'Tela',
          },
        });
        playSfx('streamStart');
        return { ok: true };
      } catch (err) {
        if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') {
          setErrorBanner(`Erro ao compartilhar tela: ${err.message}`);
        }
        return { ok: false, error: err.message };
      }
    },
    [playSfx]
  );

  const stopScreenShare = useCallback(() => {
    filteredAudioStopRef.current?.();
    filteredAudioStopRef.current = null;
    const androidBridge = getAndroidBridge();
    if (androidBridge?.stopScreenShare) {
      try {
        androidBridge.stopScreenShare();
      } catch {
        // ignore
      }
      window.__nexusOnAndroidScreenFrame = null;
      window.__nexusOnAndroidScreenStopped = null;
    }
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
    }
    setLocalScreenStream(null);
    setScreenSharing(false);
    rtcRef.current?.removeLocalStream('screen');
    socketRef.current?.emit('media:state', {
      screenSharing: false,
      screenInfo: null,
    });
    playSfx('streamStop');
  }, [playSfx]);

  // Toggle Webcam
  const toggleCamera = useCallback(async () => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((t) => t.stop());
      cameraStreamRef.current = null;
      setLocalCameraStream(null);
      setCameraOn(false);
      rtcRef.current?.removeLocalStream('camera');
      socketRef.current?.emit('media:state', { cameraOn: false });
      return;
    }

    try {
      const s = settingsRef.current;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: s.videoInputId ? { exact: s.videoInputId } : undefined,
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });

      cameraStreamRef.current = stream;
      setLocalCameraStream(stream);
      setCameraOn(true);
      await rtcRef.current?.setLocalStream('camera', stream);
      socketRef.current?.emit('media:state', { cameraOn: true });
    } catch (err) {
      setErrorBanner(`Não foi possível ligar a câmera: ${err.message}`);
    }
  }, []);

  // Per-peer volume adjustment (0 to 200%)
  const setPeerVolume = useCallback((peerId, volume) => {
    const clamped = Math.max(0, Math.min(2, volume));
    setPeerVolumes((prev) => ({ ...prev, [peerId]: clamped }));
    const player = remoteAudioPlayersRef.current.get(peerId);
    if (player) {
      player.setVolume(clamped);
    }
  }, []);

  // Chat helpers
  const sendMessage = useCallback((text, image = null) => {
    socketRef.current?.emit('chat:send', { text, image });
  }, []);

  const sendTyping = useCallback((isTyping) => {
    socketRef.current?.emit('chat:typing', { isTyping });
  }, []);

  const toggleReaction = useCallback((messageId, emoji) => {
    socketRef.current?.emit('chat:react', { messageId, emoji });
  }, []);

  const sendStageBurst = useCallback((emoji) => {
    socketRef.current?.emit('stage:burst', { emoji });
  }, []);

  const kickUser = useCallback((targetId) => {
    socketRef.current?.emit('room:kick', { targetId });
  }, []);

  // Apply live update (flushes caches + reloads Electron, Android APK, or Browser cleanly)
  const applyLiveUpdate = useCallback(async () => {
    if (updateAvailable?.buildNumber) {
      setAcknowledgedBuild(updateAvailable.buildNumber);
    } else {
      setAcknowledgedBuild(Number(getBuildNumber()) || 1);
    }
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) {
          reg.active?.postMessage({ type: 'CLEAR_CACHE' });
          await reg.update();
        }
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore
    }
    const desktopBridge = getDesktopBridge();
    const androidBridge = getAndroidBridge();
    if (desktopBridge?.reloadApp) {
      desktopBridge.reloadApp();
    } else if (androidBridge?.clearCacheAndReload) {
      androidBridge.clearCacheAndReload();
    } else {
      window.location.reload();
    }
  }, [updateAvailable]);

  return {
    socketConnected,
    selfId,
    room,
    participants,
    messages,
    typingUsers,
    stageBursts,
    micMuted,
    deafened,
    cameraOn,
    screenSharing,
    localScreenStream,
    localCameraStream,
    localSpeaking,
    remoteStreams,
    peerStats,
    peerVolumes,
    speakingMap,
    updateAvailable,
    desktopUpdateStatus,
    settings,
    iceStatus,
    errorBanner,
    setErrorBanner,
    updateSettings,
    joinRoom,
    leaveRoom,
    toggleMic,
    toggleDeafen,
    toggleCamera,
    startScreenShare,
    stopScreenShare,
    setPeerVolume,
    sendMessage,
    sendTyping,
    toggleReaction,
    sendStageBurst,
    kickUser,
    applyLiveUpdate,
  };
}
