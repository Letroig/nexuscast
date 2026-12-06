/**
 * NexusCast Mesh WebRTC Manager
 *
 * Key engineering features:
 * - Perfect Negotiation pattern (zero offer/answer glare bugs!)
 * - Multi-stream support per peer: 'mic', 'screen' (video + system audio), 'camera'
 * - High-bitrate screen sharing tuning (VP9/H264 preference, maxBitrate, contentHint)
 * - Stereo Opus SDP optimization for crisp game/desktop system audio
 * - Dynamic STUN + TURN servers fetched from /api/ice-servers + custom user TURN fallback
 * - Automatic ICE restart on transient disconnects
 * - Live WebRTC telemetry (ping RTT, FPS, resolution, kbps, P2P vs TURN Relay)
 */

const BITRATE_PRESETS = {
  '720p': { 15: 1_500_000, 30: 2_800_000, 60: 4_500_000 },
  '1080p': { 15: 2_500_000, 30: 5_000_000, 60: 8_500_000 },
  '1440p': { 15: 4_000_000, 30: 7_500_000, 60: 12_000_000 },
  '4k': { 15: 6_000_000, 30: 12_000_000, 60: 18_000_000 },
};

function enhanceStereoAudioSdp(sdp) {
  if (!sdp) return sdp;
  // Boost Opus for stereo & 128kbps when streaming system audio
  return sdp.replace(/a=fmtp:(\d+) (.*minptime=10.*)/g, (match, pt, params) => {
    let next = params;
    if (!next.includes('stereo=1')) next += ';stereo=1';
    if (!next.includes('sprop-stereo=1')) next += ';sprop-stereo=1';
    if (!next.includes('maxaveragebitrate=')) next += ';maxaveragebitrate=128000';
    return `a=fmtp:${pt} ${next}`;
  });
}

function preferHighQualityVideoCodec(pc) {
  try {
    const caps = RTCRtpSender.getCapabilities?.('video');
    if (!caps?.codecs?.length) return;
    // Prefer H264 / VP9 / VP8 for maximum compatibility across Windows Electron & Android WebView
    const priority = ['video/H264', 'video/VP9', 'video/VP8', 'video/AV1'];
    const sorted = [...caps.codecs].sort((a, b) => {
      const ia = priority.indexOf(a.mimeType);
      const ib = priority.indexOf(b.mimeType);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
    for (const t of pc.getTransceivers()) {
      if (t.sender?.track?.kind === 'video' && typeof t.setCodecPreferences === 'function') {
        try {
          t.setCodecPreferences(sorted);
        } catch {
          // Ignore unsupported codec preference combinations on some devices
        }
      }
    }
  } catch {
    // Codec preference API optional
  }
}

export class WebRTCManager {
  constructor({ socket, selfId, iceConfig, onRemoteStreamsChange, onPeerStats, onConnectionState }) {
    this.socket = socket;
    this.selfId = selfId;
    this.iceConfig = iceConfig || {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
      iceCandidatePoolSize: 10,
    };
    this.onRemoteStreamsChange = onRemoteStreamsChange || (() => {});
    this.onPeerStats = onPeerStats || (() => {});
    this.onConnectionState = onConnectionState || (() => {});

    this.peers = new Map(); // peerId -> PeerEntry
    this.localStreams = {
      mic: null,
      screen: null,
      camera: null,
    };
    this.screenQuality = { resolution: '1080p', fps: 30, contentHint: 'motion' };
    this.remoteStreamMeta = new Map(); // peerId -> { [streamId]: 'mic'|'screen'|'camera' }

    // 4s telemetry interval -> cuts background stats CPU overhead in half
    this._statsTimer = setInterval(() => this._collectStats(), 4000);
  }

  updateIceConfig(iceConfig) {
    if (iceConfig?.iceServers) {
      this.iceConfig = iceConfig;
    }
  }

  getLocalStreamMetaMap() {
    const map = {};
    for (const [kind, stream] of Object.entries(this.localStreams)) {
      if (stream) {
        map[stream.id] = kind;
      }
    }
    return map;
  }

  broadcastStreamMeta(targetId = null) {
    this.socket.emit('rtc:stream-meta', {
      targetId,
      streams: this.getLocalStreamMetaMap(),
    });
  }

  handleStreamMeta(fromId, streamsMap) {
    if (!fromId || !streamsMap) return;
    this.remoteStreamMeta.set(fromId, streamsMap);
    const entry = this.peers.get(fromId);
    if (entry) {
      this._emitRemoteStreams(fromId, entry);
    }
  }

  ensurePeer(peerId) {
    if (peerId === this.selfId) return null;
    if (this.peers.has(peerId)) return this.peers.get(peerId);

    const pc = new RTCPeerConnection(this.iceConfig);
    const polite = this.selfId < peerId;

    const entry = {
      peerId,
      pc,
      polite,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      sendersByKind: { mic: [], screen: [], camera: [] },
      remoteStreamsById: new Map(), // streamId -> MediaStream
      lastStats: null,
      iceRestartTimer: null,
    };

    this.peers.set(peerId, entry);

    pc.onicecandidate = ({ candidate }) => {
      if (candidate) {
        this.socket.emit('rtc:signal', { targetId: peerId, candidate });
      }
    };

    pc.onnegotiationneeded = async () => {
      try {
        entry.makingOffer = true;
        preferHighQualityVideoCodec(pc);
        await pc.setLocalDescription();
        const desc = pc.localDescription;
        this.broadcastStreamMeta(peerId);
        this.socket.emit('rtc:signal', {
          targetId: peerId,
          description: {
            type: desc.type,
            sdp: enhanceStereoAudioSdp(desc.sdp),
          },
        });
      } catch (err) {
        console.warn(`[WebRTC] negotiationneeded error with ${peerId}:`, err);
      } finally {
        entry.makingOffer = false;
      }
    };

    pc.ontrack = (event) => {
      const stream = event.streams?.[0] || new MediaStream([event.track]);
      entry.remoteStreamsById.set(stream.id, stream);

      const cleanupIfEnded = () => {
        const live = stream.getTracks().filter((t) => t.readyState === 'live');
        if (live.length === 0) {
          entry.remoteStreamsById.delete(stream.id);
        }
        this._emitRemoteStreams(peerId, entry);
      };

      event.track.onended = cleanupIfEnded;
      event.track.onmute = () => {
        // Defer check slightly because transient network jitter triggers mute briefly
        setTimeout(() => {
          if (event.track.readyState === 'ended') cleanupIfEnded();
        }, 1200);
      };
      stream.onremovetrack = cleanupIfEnded;

      this._emitRemoteStreams(peerId, entry);
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      this.onConnectionState(peerId, state);

      if (state === 'failed') {
        pc.restartIce();
      } else if (state === 'disconnected') {
        clearTimeout(entry.iceRestartTimer);
        entry.iceRestartTimer = setTimeout(() => {
          if (pc.iceConnectionState === 'disconnected') {
            pc.restartIce();
          }
        }, 4000);
      } else if (state === 'connected' || state === 'completed') {
        clearTimeout(entry.iceRestartTimer);
      }
    };

    // Attach any already-active local streams to the new peer
    for (const kind of ['mic', 'screen', 'camera']) {
      const stream = this.localStreams[kind];
      if (stream) {
        this._attachStreamToPeer(entry, kind, stream);
      }
    }
    this.broadcastStreamMeta(peerId);

    return entry;
  }

  async handleSignal({ fromId, description, candidate }) {
    const entry = this.ensurePeer(fromId);
    if (!entry) return;
    const { pc } = entry;

    try {
      if (description) {
        const readyForOffer =
          !entry.makingOffer &&
          (pc.signalingState === 'stable' || entry.isSettingRemoteAnswerPending);
        const offerCollision = description.type === 'offer' && !readyForOffer;

        entry.ignoreOffer = !entry.polite && offerCollision;
        if (entry.ignoreOffer) return;

        entry.isSettingRemoteAnswerPending = description.type === 'answer';
        await pc.setRemoteDescription(description);
        entry.isSettingRemoteAnswerPending = false;

        if (description.type === 'offer') {
          preferHighQualityVideoCodec(pc);
          await pc.setLocalDescription();
          const answer = pc.localDescription;
          this.broadcastStreamMeta(fromId);
          this.socket.emit('rtc:signal', {
            targetId: fromId,
            description: {
              type: answer.type,
              sdp: enhanceStereoAudioSdp(answer.sdp),
            },
          });
        }
      } else if (candidate) {
        try {
          await pc.addIceCandidate(candidate);
        } catch (err) {
          if (!entry.ignoreOffer) {
            console.warn(`[WebRTC] addIceCandidate error from ${fromId}:`, err);
          }
        }
      }
    } catch (err) {
      console.warn(`[WebRTC] handleSignal error from ${fromId}:`, err);
    }
  }

  async setLocalStream(kind, stream, qualityOptions = null) {
    if (kind === 'screen' && qualityOptions) {
      this.screenQuality = { ...this.screenQuality, ...qualityOptions };
    }

    // Remove previous stream of this kind first
    this.removeLocalStream(kind);
    this.localStreams[kind] = stream;

    if (stream) {
      // Apply content hint for screen video
      if (kind === 'screen') {
        const vTrack = stream.getVideoTracks()[0];
        if (vTrack && 'contentHint' in vTrack) {
          vTrack.contentHint = this.screenQuality.contentHint || 'motion';
        }
      }

      for (const entry of this.peers.values()) {
        await this._attachStreamToPeer(entry, kind, stream);
      }
      this.broadcastStreamMeta();
    }
  }

  removeLocalStream(kind) {
    this.localStreams[kind] = null;
    for (const entry of this.peers.values()) {
      const senders = entry.sendersByKind[kind] || [];
      for (const sender of senders) {
        try {
          entry.pc.removeTrack(sender);
        } catch {
          // ignore
        }
      }
      entry.sendersByKind[kind] = [];
    }
    this.broadcastStreamMeta();
  }

  async _attachStreamToPeer(entry, kind, stream) {
    const senders = [];
    for (const track of stream.getTracks()) {
      const sender = entry.pc.addTrack(track, stream);
      senders.push(sender);

      if (kind === 'screen' && track.kind === 'video') {
        await this._applyScreenSenderParams(sender);
      }
    }
    entry.sendersByKind[kind] = senders;
  }

  async _applyScreenSenderParams(sender) {
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const resMap = BITRATE_PRESETS[this.screenQuality.resolution] || BITRATE_PRESETS['1080p'];
      const targetBitrate = resMap[this.screenQuality.fps] || resMap[60] || 6_000_000;

      params.encodings[0].maxBitrate = targetBitrate;
      params.encodings[0].maxFramerate = Number(this.screenQuality.fps) || 60;
      params.degradationPreference =
        this.screenQuality.contentHint === 'detail'
          ? 'maintain-resolution'
          : 'maintain-framerate';

      await sender.setParameters(params);
    } catch {
      // Some browsers restrict setParameters fields
    }
  }

  _emitRemoteStreams(peerId, entry) {
    const hasMeta = this.remoteStreamMeta.has(peerId);
    const meta = this.remoteStreamMeta.get(peerId) || {};
    const categorized = {
      mic: null,
      screen: null,
      camera: null,
    };

    for (const [streamId, stream] of entry.remoteStreamsById.entries()) {
      const liveTracks = stream.getTracks().filter((t) => t.readyState === 'live');
      if (liveTracks.length === 0) continue;

      if (hasMeta) {
        // Authoritative stream-meta from peer: prevents ghost/frozen screen tiles after stopScreenShare!
        const knownKind = meta[streamId];
        if (knownKind && ['mic', 'screen', 'camera'].includes(knownKind)) {
          categorized[knownKind] = stream;
        }
      } else {
        // Initial heuristic fallback only before first stream-meta arrives
        const hasVideo = liveTracks.some((t) => t.kind === 'video');
        if (hasVideo) {
          if (!categorized.screen) categorized.screen = stream;
          else categorized.camera = stream;
        } else if (!categorized.mic) {
          categorized.mic = stream;
        }
      }
    }

    this.onRemoteStreamsChange(peerId, categorized);
  }

  async _collectStats() {
    for (const [peerId, entry] of this.peers.entries()) {
      if (entry.pc.connectionState === 'closed') continue;
      try {
        const report = await entry.pc.getStats();
        let rttMs = null;
        let connectionType = 'Conectando';
        let videoWidth = 0;
        let videoHeight = 0;
        let fps = 0;
        let bytesReceived = 0;
        let bytesSent = 0;
        let packetsLost = 0;
        let packetsReceived = 0;

        let activePair = null;
        const candidates = new Map();

        report.forEach((stat) => {
          if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
            candidates.set(stat.id, stat);
          }
          if (stat.type === 'candidate-pair' && stat.state === 'succeeded' && stat.nominated) {
            activePair = stat;
          }
          if (stat.type === 'inbound-rtp' && stat.kind === 'video') {
            videoWidth = stat.frameWidth || videoWidth;
            videoHeight = stat.frameHeight || videoHeight;
            fps = Math.round(stat.framesPerSecond || fps);
            bytesReceived += stat.bytesReceived || 0;
            packetsLost += stat.packetsLost || 0;
            packetsReceived += stat.packetsReceived || 0;
          }
          if (stat.type === 'outbound-rtp' && stat.kind === 'video') {
            bytesSent += stat.bytesSent || 0;
          }
        });

        if (activePair) {
          if (typeof activePair.currentRoundTripTime === 'number') {
            rttMs = Math.round(activePair.currentRoundTripTime * 1000);
          }
          const localC = candidates.get(activePair.localCandidateId);
          const remoteC = candidates.get(activePair.remoteCandidateId);
          if (localC?.candidateType === 'relay' || remoteC?.candidateType === 'relay') {
            connectionType = 'Relay TURN';
          } else if (localC?.candidateType === 'host' && remoteC?.candidateType === 'host') {
            connectionType = 'Rede Local';
          } else {
            connectionType = 'P2P Direto';
          }
        }

        const now = Date.now();
        let rxKbps = 0;
        let txKbps = 0;
        if (entry.lastStats) {
          const dt = (now - entry.lastStats.ts) / 1000;
          if (dt > 0.2) {
            rxKbps = Math.max(0, Math.round(((bytesReceived - entry.lastStats.bytesReceived) * 8) / (dt * 1000)));
            txKbps = Math.max(0, Math.round(((bytesSent - entry.lastStats.bytesSent) * 8) / (dt * 1000)));
          }
        }
        entry.lastStats = { ts: now, bytesReceived, bytesSent };

        const lossPct =
          packetsReceived + packetsLost > 0
            ? Number(((packetsLost / (packetsReceived + packetsLost)) * 100).toFixed(1))
            : 0;

        this.onPeerStats(peerId, {
          rttMs,
          connectionType,
          videoWidth,
          videoHeight,
          fps,
          rxKbps,
          txKbps,
          lossPct,
        });
      } catch {
        // ignore transient stats errors
      }
    }
  }

  removePeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    clearTimeout(entry.iceRestartTimer);
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
    this.peers.delete(peerId);
    this.remoteStreamMeta.delete(peerId);
    this.onRemoteStreamsChange(peerId, { mic: null, screen: null, camera: null });
  }

  destroy() {
    clearInterval(this._statsTimer);
    for (const peerId of Array.from(this.peers.keys())) {
      this.removePeer(peerId);
    }
  }
}
