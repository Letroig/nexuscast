import React, { useEffect, useState } from 'react';
import {
  X,
  Monitor,
  AppWindow,
  Volume2,
  VolumeX,
  RefreshCw,
  Gamepad2,
  FileText,
  Sparkles,
  Smartphone,
  AlertTriangle,
} from 'lucide-react';
import { isElectron, isAndroidApp, getDesktopBridge } from '../lib/platform.js';

const RESOLUTIONS = [
  { id: '720p', label: '720p', desc: 'Leve' },
  { id: '1080p', label: '1080p', desc: 'Full HD' },
  { id: '1440p', label: '1440p', desc: '2K Nítido' },
  { id: '4k', label: '4K', desc: 'Ultra HD' },
];

const FPS_OPTIONS = [15, 30, 60];
const ANDROID_FPS_OPTIONS = [15, 20, 24];

export function ScreenPickerModal({ isOpen, onClose, onStart, settings }) {
  const electronMode = isElectron();
  const androidAppMode = isAndroidApp();
  const [tab, setTab] = useState('screens'); // 'screens' | 'windows'
  const [sources, setSources] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [selectedSource, setSelectedSource] = useState(null);

  const [resolution, setResolution] = useState(
    androidAppMode ? '720p' : settings?.defaultResolution || '1080p'
  );
  const [fps, setFps] = useState(androidAppMode ? 15 : settings?.defaultFps || 30);
  const [includeAudio, setIncludeAudio] = useState(
    androidAppMode ? false : settings?.includeSystemAudio ?? true
  );
  const [excludeDiscordAudio, setExcludeDiscordAudio] = useState(
    settings?.excludeDiscordAudio ?? true
  );
  const [contentHint, setContentHint] = useState(settings?.defaultContentHint || 'motion');

  const loadSources = async () => {
    const bridge = getDesktopBridge();
    if (!bridge?.getScreenSources) return;
    setLoading(true);
    setLoadError('');
    try {
      const list = await bridge.getScreenSources();
      const safeList = Array.isArray(list) ? list : [];
      setSources(safeList);
      if (safeList.length > 0) {
        const stillExists = selectedSource && safeList.some((s) => s.id === selectedSource.id);
        if (!stillExists) {
          const firstScreen = safeList.find((s) => s.kind === 'screen') || safeList[0];
          setSelectedSource(firstScreen);
        }
      } else {
        setLoadError('Nenhuma tela retornada pelo sistema. Você ainda pode transmitir a tela principal.');
      }
    } catch (err) {
      console.error('Erro ao listar telas:', err);
      setLoadError(
        'Não foi possível carregar as miniaturas (você ainda pode clicar em Transmitir Agora para usar a tela principal).'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && electronMode) {
      loadSources();
    }
  }, [isOpen, electronMode]);

  if (!isOpen) return null;

  const screens = sources.filter((s) => s.kind === 'screen');
  const windows = sources.filter((s) => s.kind === 'window');
  const visibleSources = tab === 'screens' ? screens : windows;

  const isWindowSelected = Boolean(electronMode && selectedSource?.kind === 'window');

  const handleConfirm = () => {
    onStart({
      sourceId: selectedSource?.id || null,
      sourceLabel: selectedSource?.name || (androidAppMode ? 'Tela do Android' : 'Tela Principal'),
      resolution,
      fps,
      includeAudio: androidAppMode ? false : includeAudio,
      excludeDiscordAudio: electronMode && includeAudio ? (isWindowSelected ? true : excludeDiscordAudio) : false,
      windowAudioOnly: isWindowSelected,
      contentHint,
    });
    onClose();
  };

  const availableResolutions = androidAppMode ? RESOLUTIONS.slice(0, 2) : RESOLUTIONS;
  const availableFps = androidAppMode ? ANDROID_FPS_OPTIONS : FPS_OPTIONS;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#2b2d31] border border-white/10 rounded-2xl w-full max-w-3xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              {androidAppMode ? (
                <Smartphone className="w-5 h-5 text-[#5865f2]" />
              ) : (
                <Monitor className="w-5 h-5 text-[#5865f2]" />
              )}
              Compartilhar Tela
            </h2>
            <p className="text-xs text-[#949ba4] mt-0.5">
              {electronMode
                ? 'Escolha um monitor ou janela/jogo e ajuste a qualidade da transmissão.'
                : androidAppMode
                  ? 'O Android pedirá permissão para capturar a tela inteira do seu tablet/celular (funciona em jogos e outros apps).'
                  : 'Configure a qualidade antes de escolher sua tela, janela ou aba no navegador.'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#949ba4] hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Electron native screen & window gallery */}
          {electronMode && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex bg-[#1e1f22] p-1 rounded-lg">
                  <button
                    onClick={() => setTab('screens')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      tab === 'screens'
                        ? 'bg-[#5865f2] text-white'
                        : 'text-[#949ba4] hover:text-white'
                    }`}
                  >
                    <Monitor className="w-3.5 h-3.5" />
                    Telas ({screens.length})
                  </button>
                  <button
                    onClick={() => setTab('windows')}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                      tab === 'windows'
                        ? 'bg-[#5865f2] text-white'
                        : 'text-[#949ba4] hover:text-white'
                    }`}
                  >
                    <AppWindow className="w-3.5 h-3.5" />
                    Janelas / Jogos ({windows.length})
                  </button>
                </div>

                <button
                  onClick={loadSources}
                  className="text-xs text-[#949ba4] hover:text-white inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-white/5 transition cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  Atualizar lista
                </button>
              </div>

              {loadError && (
                <div className="p-3 rounded-xl bg-[#f0b232]/15 border border-[#f0b232]/40 text-xs text-[#f0b232] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{loadError}</span>
                </div>
              )}

              {loading && sources.length === 0 ? (
                <div className="py-12 text-center text-sm text-[#949ba4]">
                  Carregando telas e janelas abertas...
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-64 overflow-y-auto pr-1">
                  {visibleSources.map((src) => {
                    const active = selectedSource?.id === src.id;
                    return (
                      <button
                        key={src.id}
                        onClick={() => setSelectedSource(src)}
                        className={`group text-left rounded-xl overflow-hidden border-2 transition cursor-pointer bg-[#1e1f22] ${
                          active
                            ? 'border-[#5865f2] ring-2 ring-[#5865f2]/40'
                            : 'border-white/5 hover:border-white/25'
                        }`}
                      >
                        <div className="aspect-video bg-black relative overflow-hidden">
                          {src.thumbnail ? (
                            <img
                              src={src.thumbnail}
                              alt={src.name}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-[#949ba4] gap-1">
                              <Monitor className="w-7 h-7" />
                              <span className="text-[10px]">{src.name}</span>
                            </div>
                          )}
                          {active && (
                            <div className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#5865f2] text-[10px] font-bold text-white">
                              SELECIONADO
                            </div>
                          )}
                        </div>
                        <div className="p-2 flex items-center gap-1.5">
                          {src.appIcon && (
                            <img src={src.appIcon} alt="" className="w-4 h-4 shrink-0 rounded-sm" />
                          )}
                          <span className="text-xs text-[#dbdee1] truncate font-medium">
                            {src.name}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                  {visibleSources.length === 0 && !loading && (
                    <div className="col-span-full py-6 text-center text-xs text-[#949ba4]">
                      Nenhuma fonte encontrada nesta aba. Clique em "Atualizar lista" ou use "Transmitir Agora" para a tela principal.
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Quality settings */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Resolution */}
            <div className="bg-[#1e1f22] p-4 rounded-xl border border-white/5">
              <label className="text-xs font-bold uppercase tracking-wider text-[#949ba4] block mb-2.5">
                Resolução
              </label>
              <div className={`grid gap-1.5 ${androidAppMode ? 'grid-cols-2' : 'grid-cols-4'}`}>
                {availableResolutions.map((r) => (
                  <button
                    key={r.id}
                    onClick={() => setResolution(r.id)}
                    className={`py-2 px-1 rounded-lg text-center transition cursor-pointer ${
                      resolution === r.id
                        ? 'bg-[#5865f2] text-white font-bold shadow'
                        : 'bg-[#2b2d31] text-[#b5bac1] hover:bg-[#383a40]'
                    }`}
                  >
                    <div className="text-xs font-bold">{r.label}</div>
                    <div className="text-[10px] opacity-75">{r.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Frame Rate */}
            <div className="bg-[#1e1f22] p-4 rounded-xl border border-white/5">
              <label className="text-xs font-bold uppercase tracking-wider text-[#949ba4] block mb-2.5">
                Taxa de Quadros (FPS)
              </label>
              <div className="grid grid-cols-3 gap-2">
                {availableFps.map((val) => (
                  <button
                    key={val}
                    onClick={() => setFps(val)}
                    className={`py-2.5 rounded-lg text-sm font-bold transition cursor-pointer ${
                      fps === val
                        ? 'bg-[#5865f2] text-white shadow'
                        : 'bg-[#2b2d31] text-[#b5bac1] hover:bg-[#383a40]'
                    }`}
                  >
                    {val} FPS
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Content mode + System Audio */}
          {!androidAppMode && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-[#1e1f22] p-4 rounded-xl border border-white/5">
                <label className="text-xs font-bold uppercase tracking-wider text-[#949ba4] block mb-2.5">
                  Prioridade de Vídeo
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setContentHint('motion')}
                    className={`p-2.5 rounded-lg text-left border transition cursor-pointer ${
                      contentHint === 'motion'
                        ? 'bg-[#5865f2]/20 border-[#5865f2] text-white'
                        : 'bg-[#2b2d31] border-transparent text-[#b5bac1] hover:bg-[#383a40]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      <Gamepad2 className="w-3.5 h-3.5 text-[#5865f2]" />
                      Jogos / Vídeo
                    </div>
                    <div className="text-[11px] opacity-70 mt-0.5">Prioriza fluidez 60fps</div>
                  </button>
                  <button
                    onClick={() => setContentHint('detail')}
                    className={`p-2.5 rounded-lg text-left border transition cursor-pointer ${
                      contentHint === 'detail'
                        ? 'bg-[#5865f2]/20 border-[#5865f2] text-white'
                        : 'bg-[#2b2d31] border-transparent text-[#b5bac1] hover:bg-[#383a40]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-xs font-bold">
                      <FileText className="w-3.5 h-3.5 text-[#23a55a]" />
                      Texto / Código
                    </div>
                    <div className="text-[11px] opacity-70 mt-0.5">Prioriza nitidez</div>
                  </button>
                </div>
              </div>

            <div className="bg-[#1e1f22] p-4 rounded-xl border border-white/5 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider text-[#949ba4]">
                    Áudio da Transmissão
                  </div>
                  <div className="text-xs text-[#dbdee1] mt-1">
                    {electronMode
                      ? 'Captura som de jogos, vídeos e apps do PC'
                      : 'Marque "Compartilhar áudio" na janela do navegador'}
                  </div>
                </div>
                <button
                  onClick={() => setIncludeAudio(!includeAudio)}
                  className={`w-12 h-7 rounded-full p-1 transition cursor-pointer shrink-0 ${
                    includeAudio ? 'bg-[#23a55a]' : 'bg-[#4e5058]'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      includeAudio ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {electronMode && includeAudio && isWindowSelected && (
                <div className="pt-2 border-t border-white/5 space-y-1">
                  <div className="text-xs font-semibold text-[#2dc770]">
                    🎯 Áudio exclusivo desta janela ativado!
                  </div>
                  <div className="text-[11px] text-[#949ba4]">
                    Transmitindo <strong className="text-white">APENAS</strong> o som de{' '}
                    <span className="text-[#dbdee1] font-medium">"{selectedSource?.name}"</span> — nenhum outro app ou call do Discord vaza!
                  </div>
                </div>
              )}

              {electronMode && includeAudio && !isWindowSelected && (
                <div className="flex items-center justify-between pt-2 border-t border-white/5 gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#2dc770]">
                      🔇 Bloquear calls do Discord / NexusCast
                    </div>
                    <div className="text-[11px] text-[#949ba4]">
                      Bloqueia Discord, Discord PTB/Canary e eco da call — mantém jogos, YouTube e Spotify!
                    </div>
                  </div>
                  <button
                    onClick={() => setExcludeDiscordAudio(!excludeDiscordAudio)}
                    className={`w-11 h-6 rounded-full p-0.5 transition cursor-pointer shrink-0 ${
                      excludeDiscordAudio ? 'bg-[#5865f2]' : 'bg-[#4e5058]'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        excludeDiscordAudio ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              )}

              {!electronMode && includeAudio && (
                <div className="pt-2 border-t border-white/5 text-[11px] text-[#b5bac1] leading-relaxed">
                  🌐 <strong className="text-white">Dica no Navegador:</strong> escolha{' '}
                  <strong className="text-[#2dc770]">"Guia do navegador"</strong> (ex.: YouTube/Twitch) e marque{' '}
                  <em>"Compartilhar áudio da guia"</em> para transmitir só o som da aba sem vazar o Discord!
                </div>
              )}

              <div className="flex items-center gap-1.5 text-[11px] text-[#949ba4]">
                {includeAudio ? (
                  <>
                    <Volume2 className="w-3.5 h-3.5 text-[#2dc770]" />
                    <span className="text-[#2dc770]">
                      {electronMode && excludeDiscordAudio
                        ? 'Áudio filtrado ativo (sem Discord • Estéreo 48kHz)'
                        : 'Áudio do sistema ativado (Opus Estéreo 128kbps)'}
                    </span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3.5 h-3.5" />
                    <span>Somente imagem (economiza mais CPU)</span>
                  </>
                )}
              </div>
            </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-[#232428] border-t border-white/10 flex items-center justify-between gap-3">
          <div className="text-xs text-[#949ba4] flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#5865f2]" />
            <span>
              {resolution.toUpperCase()} • {fps} FPS {androidAppMode ? '• Tela Android' : includeAudio ? '• Com áudio' : '• Sem áudio'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg text-sm font-medium text-[#dbdee1] hover:underline cursor-pointer"
            >
              Cancelar
            </button>
            <button
              onClick={handleConfirm}
              className="px-5 py-2 rounded-lg bg-[#5865f2] hover:bg-[#4752c4] text-white text-sm font-semibold transition shadow-lg shadow-[#5865f2]/25 cursor-pointer"
            >
              Transmitir Agora
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
