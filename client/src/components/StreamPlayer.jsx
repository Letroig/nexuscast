import React, { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Volume2,
  VolumeX,
  Activity,
  Pin,
  Expand,
  Radio,
} from 'lucide-react';

const QUICK_BURSTS = ['🔥', '😂', '👏', '😮', '❤️'];

export function StreamPlayer({
  stream,
  owner,
  isLocal = false,
  isScreen = true,
  stats = null,
  deafened = false,
  isSpotlight = false,
  onToggleSpotlight,
  onSendBurst,
}) {
  const videoRef = useRef(null);
  const containerRef = useRef(null);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(isLocal); // always mute own preview to avoid echo
  const [autoplayMuted, setAutoplayMuted] = useState(false);
  const [showStats, setShowStats] = useState(false);
  const [fitMode, setFitMode] = useState('contain'); // 'contain' | 'cover'
  const [isFullscreen, setIsFullscreen] = useState(false);

  const hasAudio = !isLocal && stream && stream.getAudioTracks().length > 0;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    video.play().catch(() => {
      // Browser/Mobile autoplay policy blocked unmuted playback -> start muted so video never freezes black!
      video.muted = true;
      setMuted(true);
      setAutoplayMuted(true);
      video.play().catch(() => {});
    });
  }, [stream]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = isLocal || muted || deafened;
    video.volume = Math.min(1, Math.max(0, volume));
  }, [isLocal, muted, deafened, volume]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(document.fullscreenElement === containerRef.current);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current.requestFullscreen();
      }
    } catch {
      // ignore
    }
  };

  const togglePiP = async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (videoRef.current && document.pictureInPictureEnabled) {
        await videoRef.current.requestPictureInPicture();
      }
    } catch {
      // ignore
    }
  };

  const screenInfo = owner?.media?.screenInfo;

  return (
    <div
      ref={containerRef}
      className="group relative w-full h-full bg-black rounded-2xl overflow-hidden border border-white/10 shadow-2xl flex items-center justify-center select-none"
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={isLocal || muted || deafened}
        className={`w-full h-full ${fitMode === 'cover' ? 'object-cover' : 'object-contain'} ${
          !isScreen && isLocal ? 'scale-x-[-1]' : ''
        }`}
      />

      {/* Autoplay unmute pill (only shown if browser forced muted start) */}
      {autoplayMuted && muted && hasAudio && !deafened && (
        <button
          onClick={() => {
            setMuted(false);
            setAutoplayMuted(false);
            if (videoRef.current) {
              videoRef.current.muted = false;
              videoRef.current.play().catch(() => {});
            }
          }}
          className="absolute bottom-16 left-1/2 -translate-x-1/2 z-20 px-4 py-2 rounded-full bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-bold shadow-xl flex items-center gap-2 cursor-pointer"
        >
          <Volume2 className="w-4 h-4" />
          Clique para ativar o áudio da transmissão
        </button>
      )}

      {/* Top Left Badge */}
      <div className="absolute top-3 left-3 flex items-center gap-2 z-10 pointer-events-none">
        {isScreen && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#da373c] text-white text-[11px] font-bold tracking-wide shadow-lg">
            <Radio className="w-3 h-3 animate-pulse" />
            AO VIVO
          </span>
        )}
        <span className="px-2.5 py-1 rounded-full bg-black/75 text-white text-xs font-semibold border border-white/10">
          {owner?.name || 'Usuário'} {isLocal ? '(Você)' : ''}
          {isScreen && screenInfo?.resolution ? (
            <span className="ml-1.5 text-[#949ba4] font-normal">
              {screenInfo.resolution.toUpperCase()} {screenInfo.fps}fps
            </span>
          ) : null}
        </span>
      </div>

      {/* Top Right Connection Pill */}
      {stats && !isLocal && (
        <div className="absolute top-3 right-3 z-10 flex items-center gap-1.5">
          <button
            onClick={() => setShowStats((s) => !s)}
            className="px-2.5 py-1 rounded-full bg-black/75 border border-white/10 text-[11px] font-medium text-[#dbdee1] hover:bg-black/90 transition flex items-center gap-1.5 cursor-pointer"
            title="Mostrar estatísticas técnicas"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                stats.rttMs !== null && stats.rttMs < 80
                  ? 'bg-[#2dc770]'
                  : stats.rttMs !== null && stats.rttMs < 180
                    ? 'bg-[#f0b232]'
                    : 'bg-[#f27474]'
              }`}
            />
            <span>{stats.rttMs !== null ? `${stats.rttMs}ms` : '...'}</span>
            <span className="text-[#949ba4] hidden sm:inline">• {stats.connectionType}</span>
          </button>
        </div>
      )}

      {/* Detailed Stats HUD */}
      {showStats && stats && (
        <div className="absolute top-12 right-3 z-20 bg-[#1e1f22]/95 border border-white/10 rounded-xl p-3 text-xs space-y-1 min-w-[200px] shadow-xl">
          <div className="font-bold text-white flex items-center gap-1.5 mb-1.5">
            <Activity className="w-3.5 h-3.5 text-[#5865f2]" />
            Diagnóstico da Transmissão
          </div>
          <div className="flex justify-between text-[#b5bac1]">
            <span>Rota:</span>
            <span className="text-white font-medium">{stats.connectionType}</span>
          </div>
          <div className="flex justify-between text-[#b5bac1]">
            <span>Latência (Ping):</span>
            <span className="text-white font-medium">{stats.rttMs ?? '--'} ms</span>
          </div>
          <div className="flex justify-between text-[#b5bac1]">
            <span>Resolução Real:</span>
            <span className="text-white font-medium">
              {stats.videoWidth && stats.videoHeight
                ? `${stats.videoWidth}x${stats.videoHeight}`
                : '--'}
            </span>
          </div>
          <div className="flex justify-between text-[#b5bac1]">
            <span>FPS Recebido:</span>
            <span className="text-white font-medium">{stats.fps || '--'} fps</span>
          </div>
          <div className="flex justify-between text-[#b5bac1]">
            <span>Bitrate:</span>
            <span className="text-white font-medium">
              {stats.rxKbps ? `${(stats.rxKbps / 1000).toFixed(2)} Mbps` : '--'}
            </span>
          </div>
          <div className="flex justify-between text-[#b5bac1]">
            <span>Perda de Pacotes:</span>
            <span className="text-white font-medium">{stats.lossPct}%</span>
          </div>
        </div>
      )}

      {/* Bottom Hover Control Bar */}
      <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/85 via-black/45 to-transparent opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex items-center justify-between gap-2 z-10">
        {/* Left: Volume for stream audio + Quick Emoji Bursts */}
        <div className="flex items-center gap-2">
          {hasAudio && (
            <div className="flex items-center gap-1.5 bg-black/75 px-2.5 py-1.5 rounded-lg border border-white/10">
              <button
                onClick={() => setMuted((m) => !m)}
                className="text-white hover:text-[#5865f2] transition cursor-pointer"
                title={muted ? 'Ativar áudio da tela' : 'Mutar áudio da tela'}
              >
                {muted || deafened || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-[#f27474]" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={muted ? 0 : volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  if (v > 0 && muted) setMuted(false);
                }}
                className="w-16 sm:w-20 h-1 cursor-pointer"
                title="Volume da transmissão"
              />
            </div>
          )}

          {isScreen && onSendBurst && (
            <div className="hidden md:flex items-center gap-0.5 bg-black/75 px-1.5 py-1 rounded-lg border border-white/10">
              {QUICK_BURSTS.map((emoji) => (
                <button
                  key={emoji}
                  onClick={() => onSendBurst(emoji)}
                  className="w-7 h-7 rounded hover:bg-white/15 flex items-center justify-center text-sm transition hover:scale-125 cursor-pointer"
                  title="Enviar reação na tela"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right: Fit, Stats, Spotlight, PiP, Fullscreen */}
        <div className="flex items-center gap-1.5">
          {!isLocal && (
            <button
              onClick={() => setShowStats((s) => !s)}
              className={`p-2 rounded-lg bg-black/60 hover:bg-black/85 border border-white/10 transition cursor-pointer ${
                showStats ? 'text-[#5865f2]' : 'text-white'
              }`}
              title="Estatísticas da rede"
            >
              <Activity className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={() => setFitMode((m) => (m === 'contain' ? 'cover' : 'contain'))}
            className="p-2 rounded-lg bg-black/60 hover:bg-black/85 border border-white/10 text-white transition cursor-pointer"
            title={fitMode === 'contain' ? 'Preencher tela (Zoom)' : 'Ajustar inteiro'}
          >
            <Expand className="w-4 h-4" />
          </button>
          {onToggleSpotlight && (
            <button
              onClick={onToggleSpotlight}
              className={`p-2 rounded-lg bg-black/60 hover:bg-black/85 border border-white/10 transition cursor-pointer ${
                isSpotlight ? 'text-[#5865f2]' : 'text-white'
              }`}
              title={isSpotlight ? 'Remover destaque' : 'Fixar em destaque'}
            >
              <Pin className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={togglePiP}
            className="p-2 rounded-lg bg-black/60 hover:bg-black/85 border border-white/10 text-white transition cursor-pointer hidden sm:inline-flex"
            title="Janela Flutuante (Picture-in-Picture)"
          >
            <PictureInPicture2 className="w-4 h-4" />
          </button>
          <button
            onClick={toggleFullscreen}
            className="p-2 rounded-lg bg-black/60 hover:bg-black/85 border border-white/10 text-white transition cursor-pointer"
            title={isFullscreen ? 'Sair da Tela Cheia' : 'Tela Cheia'}
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
