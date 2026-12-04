import React, { useEffect, useState } from 'react';
import {
  X,
  Mic,
  Monitor,
  Globe,
  RefreshCw,
  Volume2,
  Keyboard,
  ShieldCheck,
  Server,
} from 'lucide-react';
import {
  getAppVersion,
  getBuildNumber,
  getDesktopBridge,
  getAndroidBridge,
  isElectron,
  isAndroidApp,
} from '../lib/platform.js';

export function SettingsModal({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  iceStatus,
  onApplyUpdate,
}) {
  const [tab, setTab] = useState('audio'); // 'audio' | 'stream' | 'network' | 'about'
  const [devices, setDevices] = useState({ mics: [], speakers: [], cams: [] });
  const [capturingKey, setCapturingKey] = useState(false);
  const [serverUrl, setServerUrl] = useState('');
  const [serverSavedMsg, setServerSavedMsg] = useState('');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [checkMsg, setCheckMsg] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((list) => {
        setDevices({
          mics: list.filter((d) => d.kind === 'audioinput'),
          speakers: list.filter((d) => d.kind === 'audiooutput'),
          cams: list.filter((d) => d.kind === 'videoinput'),
        });
      })
      .catch(() => {});

    const bridge = getDesktopBridge();
    if (bridge?.getConfig) {
      bridge.getConfig().then((cfg) => {
        if (cfg?.serverUrl) setServerUrl(cfg.serverUrl);
      });
    } else {
      const android = getAndroidBridge();
      if (android?.getServerUrl) {
        try {
          setServerUrl(android.getServerUrl() || '');
        } catch {
          // ignore
        }
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!capturingKey) return;
    const onKey = (e) => {
      e.preventDefault();
      onUpdateSettings({ pttKey: e.code });
      setCapturingKey(false);
    };
    window.addEventListener('keydown', onKey, { once: true });
    return () => window.removeEventListener('keydown', onKey);
  }, [capturingKey, onUpdateSettings]);

  if (!isOpen) return null;

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setCheckMsg('');
    try {
      const r = await fetch('/api/version', { cache: 'no-store' });
      const info = await r.json();
      if (
        Number(info.buildNumber) > Number(getBuildNumber()) ||
        info.version !== getAppVersion()
      ) {
        setCheckMsg(`Nova versão v${info.version} encontrada! Clique para atualizar.`);
      } else {
        setCheckMsg(`Você já está na versão mais recente (v${getAppVersion()}).`);
      }
      const bridge = getDesktopBridge();
      bridge?.checkForNativeUpdate?.();
    } catch {
      setCheckMsg('Não foi possível verificar atualizações agora.');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleSaveServerUrl = async () => {
    if (!serverUrl.trim()) return;
    const bridge = getDesktopBridge();
    const android = getAndroidBridge();
    if (bridge?.setServerUrl) {
      await bridge.setServerUrl(serverUrl.trim());
      setServerSavedMsg('Servidor salvo! Recarregando aplicativo...');
    } else if (android?.setServerUrl) {
      android.setServerUrl(serverUrl.trim());
      setServerSavedMsg('Servidor salvo! Recarregando app Android...');
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#2b2d31] border border-white/10 rounded-2xl w-full max-w-2xl max-h-[88vh] flex flex-col sm:flex-row overflow-hidden shadow-2xl">
        {/* Left Nav */}
        <div className="sm:w-48 bg-[#232428] p-3 flex sm:flex-col gap-1 border-b sm:border-b-0 sm:border-r border-white/5 overflow-x-auto shrink-0">
          <div className="hidden sm:block px-2.5 py-1.5 text-[11px] font-bold uppercase tracking-wider text-[#949ba4]">
            Configurações
          </div>
          {[
            { id: 'audio', label: 'Voz & Vídeo', icon: Mic },
            { id: 'stream', label: 'Transmissão', icon: Monitor },
            { id: 'network', label: 'Rede / TURN', icon: Globe },
            { id: 'about', label: 'Atualizações', icon: RefreshCw },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                tab === id
                  ? 'bg-[#5865f2] text-white'
                  : 'text-[#b5bac1] hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {label}
            </button>
          ))}
        </div>

        {/* Right Content */}
        <div className="flex-1 flex flex-col min-w-0">
          <div className="px-5 py-3.5 border-b border-white/10 flex items-center justify-between">
            <h3 className="font-bold text-white text-sm">
              {tab === 'audio' && 'Voz, Áudio e Câmera'}
              {tab === 'stream' && 'Padrões de Transmissão de Tela'}
              {tab === 'network' && 'Rede P2P & Servidor TURN'}
              {tab === 'about' && 'Servidor e Atualização Automática'}
            </h3>
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#949ba4] hover:text-white hover:bg-white/10 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 overflow-y-auto space-y-4 flex-1 text-sm">
            {tab === 'audio' && (
              <>
                <div>
                  <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1.5">
                    Microfone
                  </label>
                  <select
                    value={settings.audioInputId}
                    onChange={(e) => onUpdateSettings({ audioInputId: e.target.value })}
                    className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value="">Padrão do Sistema</option>
                    {devices.mics.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Microfone ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1.5">
                    Saída de Áudio (Fone / Caixa)
                  </label>
                  <select
                    value={settings.audioOutputId}
                    onChange={(e) => onUpdateSettings({ audioOutputId: e.target.value })}
                    className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value="">Padrão do Sistema</option>
                    {devices.speakers.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Saída ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1.5">
                    Câmera (Webcam)
                  </label>
                  <select
                    value={settings.videoInputId}
                    onChange={(e) => onUpdateSettings({ videoInputId: e.target.value })}
                    className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value="">Padrão do Sistema</option>
                    {devices.cams.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label || `Câmera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2.5 pt-2">
                  {[
                    ['noiseSuppression', 'Supressão de Ruído', 'Filtra teclado, ventilador e fundo'],
                    ['echoCancellation', 'Cancelamento de Eco', 'Evita retorno do áudio dos amigos'],
                    ['autoGainControl', 'Controle Automático de Ganho', 'Equilibra o volume da sua voz'],
                    ['soundEffects', 'Efeitos Sonoros (estilo Discord)', 'Sons de entrada, saída e mute'],
                  ].map(([key, title, desc]) => (
                    <div
                      key={key}
                      className="flex items-center justify-between bg-[#1e1f22] p-3 rounded-xl border border-white/5"
                    >
                      <div>
                        <div className="text-xs font-semibold text-white">{title}</div>
                        <div className="text-[11px] text-[#949ba4]">{desc}</div>
                      </div>
                      <button
                        onClick={() => onUpdateSettings({ [key]: !settings[key] })}
                        className={`w-11 h-6 rounded-full p-0.5 transition cursor-pointer ${
                          settings[key] ? 'bg-[#23a55a]' : 'bg-[#4e5058]'
                        }`}
                      >
                        <div
                          className={`w-5 h-5 rounded-full bg-white transition-transform ${
                            settings[key] ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  ))}
                </div>

                {/* Push to Talk */}
                <div className="bg-[#1e1f22] p-3.5 rounded-xl border border-white/5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Keyboard className="w-4 h-4 text-[#5865f2]" />
                      <div>
                        <div className="text-xs font-semibold text-white">Aperte para Falar (Push-to-Talk)</div>
                        <div className="text-[11px] text-[#949ba4]">
                          Microfone só ativa enquanto segura a tecla
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={() => onUpdateSettings({ pushToTalk: !settings.pushToTalk })}
                      className={`w-11 h-6 rounded-full p-0.5 transition cursor-pointer ${
                        settings.pushToTalk ? 'bg-[#5865f2]' : 'bg-[#4e5058]'
                      }`}
                    >
                      <div
                        className={`w-5 h-5 rounded-full bg-white transition-transform ${
                          settings.pushToTalk ? 'translate-x-5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                  {settings.pushToTalk && (
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs text-[#b5bac1]">Tecla configurada:</span>
                      <button
                        onClick={() => setCapturingKey(true)}
                        className="px-3 py-1 rounded-lg bg-[#2b2d31] border border-[#5865f2] text-xs font-mono text-white cursor-pointer"
                      >
                        {capturingKey ? 'Pressione uma tecla...' : settings.pttKey}
                      </button>
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === 'stream' && (
              <div className="space-y-4">
                <div>
                  <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1.5">
                    Resolução Padrão
                  </label>
                  <select
                    value={settings.defaultResolution}
                    onChange={(e) => onUpdateSettings({ defaultResolution: e.target.value })}
                    className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value="720p">720p HD (Economiza internet)</option>
                    <option value="1080p">1080p Full HD (Recomendado)</option>
                    <option value="1440p">1440p 2K</option>
                    <option value="4k">4K Ultra HD</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1.5">
                    FPS Padrão
                  </label>
                  <select
                    value={settings.defaultFps}
                    onChange={(e) => onUpdateSettings({ defaultFps: Number(e.target.value) })}
                    className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-sm text-white outline-none"
                  >
                    <option value={15}>15 FPS (Slides / Texto)</option>
                    <option value={30}>30 FPS (Equilibrado)</option>
                    <option value={60}>60 FPS (Jogos / Fluido)</option>
                  </select>
                </div>

                <div className="flex items-center justify-between bg-[#1e1f22] p-3.5 rounded-xl border border-white/5">
                  <div className="flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-[#23a55a]" />
                    <div>
                      <div className="text-xs font-semibold text-white">Incluir Áudio do Sistema por Padrão</div>
                      <div className="text-[11px] text-[#949ba4]">
                        Transmite som do jogo/vídeo junto com a tela
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => onUpdateSettings({ includeSystemAudio: !settings.includeSystemAudio })}
                    className={`w-11 h-6 rounded-full p-0.5 transition cursor-pointer ${
                      settings.includeSystemAudio ? 'bg-[#23a55a]' : 'bg-[#4e5058]'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white transition-transform ${
                        settings.includeSystemAudio ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>
            )}

            {tab === 'network' && (
              <div className="space-y-4">
                <div className="bg-[#1e1f22] p-4 rounded-xl border border-white/5 flex items-start gap-3">
                  <ShieldCheck
                    className={`w-5 h-5 shrink-0 mt-0.5 ${
                      iceStatus.hasTurn ? 'text-[#2dc770]' : 'text-[#f0b232]'
                    }`}
                  />
                  <div className="text-xs space-y-1">
                    <div className="font-bold text-white">
                      {iceStatus.hasTurn
                        ? 'STUN + Relay TURN Ativo (Compatível com CGNAT)'
                        : 'Modo P2P STUN Ativo (Sem TURN extra configurado)'}
                    </div>
                    <p className="text-[#949ba4] leading-relaxed">
                      O NexusCast conecta seus amigos diretamente ponto-a-ponto (P2P) pela internet de cada um.
                      Se algum amigo tiver operadora com CGNAT restritivo e a tela ficar preta, adicione um servidor
                      TURN gratuito (como Metered.ca) no servidor ou abaixo.
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div>
                    <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1">
                      URL TURN Customizado (Opcional)
                    </label>
                    <input
                      type="text"
                      placeholder="turn:seu-turn.metered.live:443"
                      value={settings.customTurnUrl}
                      onChange={(e) => onUpdateSettings({ customTurnUrl: e.target.value })}
                      className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#5865f2]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1">
                        Usuário TURN
                      </label>
                      <input
                        type="text"
                        value={settings.customTurnUsername}
                        onChange={(e) => onUpdateSettings({ customTurnUsername: e.target.value })}
                        className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#5865f2]"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-bold uppercase text-[#949ba4] block mb-1">
                        Senha / Credential
                      </label>
                      <input
                        type="password"
                        value={settings.customTurnCredential}
                        onChange={(e) => onUpdateSettings({ customTurnCredential: e.target.value })}
                        className="w-full bg-[#1e1f22] border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#5865f2]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {tab === 'about' && (
              <div className="space-y-4">
                <div className="bg-[#1e1f22] p-4 rounded-xl border border-white/5 space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-bold text-white">NexusCast v{getAppVersion()}</div>
                      <div className="text-xs text-[#949ba4]">Build #{getBuildNumber()}</div>
                    </div>
                    <button
                      onClick={handleCheckUpdate}
                      disabled={checkingUpdate}
                      className="px-3 py-1.5 rounded-lg bg-[#5865f2] hover:bg-[#4752c4] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
                      Verificar Atualizações
                    </button>
                  </div>
                  {checkMsg && (
                    <div className="text-xs text-[#2dc770] pt-1 flex items-center justify-between">
                      <span>{checkMsg}</span>
                      {checkMsg.includes('Nova versão') && (
                        <button
                          onClick={onApplyUpdate}
                          className="underline font-semibold text-white cursor-pointer"
                        >
                          Atualizar agora
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {(isElectron() || isAndroidApp()) && (
                  <div className="bg-[#1e1f22] p-4 rounded-xl border border-white/5 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-white">
                      <Server className="w-4 h-4 text-[#5865f2]" />
                      Endereço do Servidor NexusCast (Nuvem ou Local)
                    </div>
                    <p className="text-[11px] text-[#949ba4]">
                      O app carrega a versão mais recente direto deste servidor e sempre avisa quando
                      há uma atualização disponível.
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        value={serverUrl}
                        onChange={(e) => setServerUrl(e.target.value)}
                        placeholder="https://nexuscast.onrender.com"
                        className="flex-1 bg-[#2b2d31] border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-[#5865f2]"
                      />
                      <button
                        onClick={handleSaveServerUrl}
                        className="px-3.5 py-2 rounded-lg bg-[#23a55a] hover:bg-[#1e8e4c] text-white text-xs font-semibold cursor-pointer"
                      >
                        Salvar
                      </button>
                    </div>
                    {serverSavedMsg && <div className="text-xs text-[#2dc770]">{serverSavedMsg}</div>}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
