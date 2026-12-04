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
 * Monitors a MediaStream's audio level and calls `onSpeaking(bool, level)`
 */
export function createVoiceActivityMonitor(stream, onSpeaking, threshold = 0.022) {
  let stopped = false;
  let rafId = null;
  let source = null;
  let analyser = null;
  let lastSpeaking = false;
  let silenceFrames = 0;

  try {
    const ctx = getAudioContext();
    if (!ctx || !stream || stream.getAudioTracks().length === 0) {
      return () => {};
    }

    source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.45;
    source.connect(analyser);

    const data = new Float32Array(analyser.fftSize);

    const tick = () => {
      if (stopped) return;
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        sum += data[i] * data[i];
      }
      const rms = Math.sqrt(sum / data.length);
      const trackEnabled = stream.getAudioTracks().some((t) => t.enabled && t.readyState === 'live');
      const isLoud = trackEnabled && rms > threshold;

      if (isLoud) {
        silenceFrames = 0;
        if (!lastSpeaking) {
          lastSpeaking = true;
          onSpeaking(true, rms);
        }
      } else {
        silenceFrames++;
        if (lastSpeaking && silenceFrames > 14) {
          lastSpeaking = false;
          onSpeaking(false, 0);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  } catch {
    return () => {};
  }

  return () => {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    try {
      source?.disconnect();
      analyser?.disconnect();
    } catch {
      // ignore
    }
    if (lastSpeaking) onSpeaking(false, 0);
  };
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
