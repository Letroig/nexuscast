/**
 * NexusCast Audio Processor:
 * - Synthesized Discord-style UI sound effects (no external audio files needed)
 * - Voice Activity Detection (VAD) for real-time green speaking indicators
 * - Per-user Volume Amplifier (0% to 200% using Web Audio GainNode)
 */

let sharedAudioCtx = null;

function getAudioContext() {
  if (!sharedAudioCtx) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playTone(notes, volume = 0.08) {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    let time = ctx.currentTime;
    for (const { freq, dur, type = 'sine', gap = 0.02 } of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(volume, time + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(time);
      osc.stop(time + dur + 0.01);
      time += dur + gap;
    }
  } catch {
    // Ignore autoplay restrictions before first interaction
  }
}

export const sfx = {
  join: () => playTone([{ freq: 523.25, dur: 0.09 }, { freq: 659.25, dur: 0.12 }], 0.09),
  leave: () => playTone([{ freq: 440, dur: 0.09 }, { freq: 329.63, dur: 0.14 }], 0.08),
  mute: () => playTone([{ freq: 360, dur: 0.07, type: 'triangle' }], 0.07),
  unmute: () => playTone([{ freq: 540, dur: 0.07, type: 'triangle' }], 0.07),
  streamStart: () => playTone([{ freq: 440, dur: 0.07 }, { freq: 554.37, dur: 0.07 }, { freq: 659.25, dur: 0.13 }], 0.08),
  streamStop: () => playTone([{ freq: 523.25, dur: 0.08 }, { freq: 392, dur: 0.12 }], 0.07),
  chat: () => playTone([{ freq: 780, dur: 0.06, type: 'sine' }], 0.045),
};

/**
 * Monitors a MediaStream's audio level and calls `onSpeaking(bool, level)`.
 * Optimized to ~8Hz interval + 256 FFT size (8x lower CPU than 60fps rAF!).
 */
export function createVoiceActivityMonitor(stream, onSpeaking, threshold = 0.022) {
  let stopped = false;
  let timerId = null;
  let source = null;
  let analyser = null;
  let lastSpeaking = false;
  let silenceTicks = 0;

  try {
    const ctx = getAudioContext();
    if (!ctx || !stream || stream.getAudioTracks().length === 0) {
      return () => {};
    }

    source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.4;
    source.connect(analyser);

    const data = new Float32Array(analyser.fftSize);

    timerId = setInterval(() => {
      if (stopped) return;
      const trackEnabled = stream.getAudioTracks().some((t) => t.enabled && t.readyState === 'live');
      if (!trackEnabled) {
        if (lastSpeaking) {
          lastSpeaking = false;
          onSpeaking(false, 0);
        }
        return;
      }

      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 2) {
        sum += data[i] * data[i];
      }
      const rms = Math.sqrt(sum / (data.length / 2));
      const isLoud = rms > threshold;

      if (isLoud) {
        silenceTicks = 0;
        if (!lastSpeaking) {
          lastSpeaking = true;
          onSpeaking(true, rms);
        }
      } else {
        silenceTicks++;
        if (lastSpeaking && silenceTicks > 3) {
          lastSpeaking = false;
          onSpeaking(false, 0);
        }
      }
    }, 125);
  } catch {
    return () => {};
  }

  return () => {
    stopped = true;
    if (timerId) clearInterval(timerId);
    try {
      source?.disconnect();
      analyser?.disconnect();
    } catch {
      // ignore
    }
    if (lastSpeaking) onSpeaking(false, 0);
  };
}

const PCM_WORKLET_CODE = `
class NexusPcmPlayerProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cap = 48000;          // 1s stereo ring buffer
    this.prebuffer = 2880;     // 60ms smooth jitter buffer (eliminates micro-cuts!)
    this.maxTarget = 7200;     // 150ms drift cap -> trims smoothly back to 60ms
    this.left = new Float32Array(this.cap);
    this.right = new Float32Array(this.cap);
    this.readPos = 0;
    this.writePos = 0;
    this.avail = 0;
    this.started = false;
    this.lastL = 0;
    this.lastR = 0;

    this.port.onmessage = (e) => {
      const bytes = e.data;
      if (!bytes || !bytes.buffer) return;
      const view = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength >> 1);
      const frames = view.length >> 1;

      // Keep latency tightly bounded without abrupt pops
      if (this.avail + frames > this.maxTarget) {
        const drop = Math.max(0, (this.avail + frames) - this.prebuffer);
        const actualDrop = Math.min(drop, this.avail);
        this.readPos = (this.readPos + actualDrop) % this.cap;
        this.avail -= actualDrop;
      }

      for (let i = 0; i < frames; i++) {
        this.left[this.writePos] = view[i * 2] / 32768.0;
        this.right[this.writePos] = view[i * 2 + 1] / 32768.0;
        this.writePos = (this.writePos + 1) % this.cap;
      }
      this.avail += frames;

      if (!this.started && this.avail >= this.prebuffer) {
        this.started = true;
      }
    };
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    if (!out || out.length < 2) return true;
    const outL = out[0];
    const outR = out[1];
    const n = outL.length;

    if (!this.started) {
      outL.fill(0);
      outR.fill(0);
      return true;
    }

    for (let i = 0; i < n; i++) {
      if (this.avail > 0) {
        const l = this.left[this.readPos];
        const r = this.right[this.readPos];
        outL[i] = l;
        outR[i] = r;
        this.lastL = l;
        this.lastR = r;
        this.readPos = (this.readPos + 1) % this.cap;
        this.avail--;
      } else {
        // Gentle exponential fade-out instead of hard zero cut (eliminates clicks/pops!)
        this.lastL *= 0.90;
        this.lastR *= 0.90;
        outL[i] = this.lastL;
        outR[i] = this.lastR;
        if (Math.abs(this.lastL) < 0.0005 && Math.abs(this.lastR) < 0.0005) {
          this.started = false;
        }
      }
    }
    return true;
  }
}
registerProcessor('nexus-pcm-player', NexusPcmPlayerProcessor);
`;

/**
 * Starts Windows WASAPI Process-Loopback audio via Electron (excluding Discord!)
 * and turns the 48kHz stereo PCM stream into a crisp WebRTC MediaStreamTrack via AudioWorklet.
 */
export async function createFilteredSystemAudioStream(desktopBridge, opts = {}) {
  const res = await desktopBridge.startFilteredAudio(opts);
  if (!res?.ok) {
    throw new Error(res?.reason || 'Filtered audio helper unavailable');
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx({ sampleRate: 48000, latencyHint: 'interactive' });
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const blob = new Blob([PCM_WORKLET_CODE], { type: 'application/javascript' });
  const blobUrl = URL.createObjectURL(blob);
  try {
    await ctx.audioWorklet.addModule(blobUrl);
  } finally {
    URL.revokeObjectURL(blobUrl);
  }

  const worklet = new AudioWorkletNode(ctx, 'nexus-pcm-player', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
  });
  const dest = ctx.createMediaStreamDestination();
  dest.channelCount = 2;
  worklet.connect(dest);

  const unsub = desktopBridge.onFilteredAudioPcm((pcmBytes) => {
    try {
      worklet.port.postMessage(pcmBytes, [pcmBytes.buffer]);
    } catch {
      try {
        worklet.port.postMessage(pcmBytes);
      } catch {
        // ignore if closing
      }
    }
  });

  const track = dest.stream.getAudioTracks()[0];

  const stop = () => {
    try { unsub?.(); } catch {}
    try { desktopBridge.stopFilteredAudio?.(); } catch {}
    try { worklet.disconnect(); } catch {}
    try { track?.stop(); } catch {}
    try { ctx.close(); } catch {}
  };

  return { track, stop, info: res.info };
}

/**
 * Plays a remote audio MediaStream with volume boost up to 200% (GainNode)
 * and optional output device sinkId support.
 */
export class RemoteAudioPlayer {
  constructor(stream, initialVolume = 1.0) {
    this.stream = stream;
    this.volume = initialVolume;
    this.deafened = false;

    // Hidden audio element is needed in Chromium so remote WebRTC audio flows reliably
    this.audioEl = document.createElement('audio');
    this.audioEl.autoplay = true;
    this.audioEl.playsInline = true;
    this.audioEl.srcObject = stream;

    this.gainNode = null;
    this.sourceNode = null;

    try {
      const ctx = getAudioContext();
      if (ctx) {
        // Mute raw element so we only hear the GainNode-amplified path (allows 0-200% volume!)
        this.audioEl.muted = true;
        this.sourceNode = ctx.createMediaStreamSource(stream);
        this.gainNode = ctx.createGain();
        this.gainNode.gain.value = this.volume;
        this.sourceNode.connect(this.gainNode);
        this.gainNode.connect(ctx.destination);
      }
    } catch {
      this.audioEl.muted = false;
      this.audioEl.volume = Math.min(1, this.volume);
    }

    this.audioEl.play().catch(() => {});
  }

  setVolume(vol) {
    this.volume = Math.max(0, Math.min(2, vol));
    this._apply();
  }

  setDeafened(deafened) {
    this.deafened = Boolean(deafened);
    this._apply();
  }

  async setSinkId(deviceId) {
    if (!deviceId) return;
    try {
      if (typeof this.audioEl.setSinkId === 'function' && !this.gainNode) {
        await this.audioEl.setSinkId(deviceId);
      } else if (sharedAudioCtx && typeof sharedAudioCtx.setSinkId === 'function') {
        await sharedAudioCtx.setSinkId(deviceId);
      }
    } catch {
      // setSinkId unsupported on this browser
    }
  }

  _apply() {
    const effective = this.deafened ? 0 : this.volume;
    if (this.gainNode) {
      this.gainNode.gain.setTargetAtTime(effective, sharedAudioCtx.currentTime, 0.015);
    } else {
      this.audioEl.volume = Math.min(1, effective);
      this.audioEl.muted = effective === 0;
    }
  }

  destroy() {
    try {
      this.sourceNode?.disconnect();
      this.gainNode?.disconnect();
    } catch {
      // ignore
    }
    this.audioEl.pause();
    this.audioEl.srcObject = null;
  }
}
