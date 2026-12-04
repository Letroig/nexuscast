import React, { useEffect, useState } from 'react';
import {
  Monitor,
  Plus,
  LogIn,
  Lock,
  Globe,
  Users,
  Settings,
  Download,
  Smartphone,
  Sparkles,
  Wifi,
  Radio,
  Copy,
  Check,
} from 'lucide-react';
import { getAppVersion, isElectron, isAndroidApp, isStandalonePWA } from '../lib/platform.js';

const AVATAR_COLORS = [
  '#5865F2',
  '#EB459E',
  '#23A55A',
  '#F0B232',
  '#E67E22',
  '#9B59B6',
  '#1ABC9C',
  '#ED4245',
];
const AVATAR_EMOJIS = ['', '🎮', '🔥', '🦊', '👾', '⚡', '🎧', '🚀', '🐉', '😎'];

function loadProfile() {
  try {
    const raw = localStorage.getItem('nexuscast_profile_v1');
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore
  }
  return {
    name: '',
    avatarColor: AVATAR_COLORS[0],
    avatarEmoji: '🎮',
  };
}

export function Lobby({
  socketConnected,
  onJoinRoom,
  onOpenSettings,
  initialRoomCode = '',
}) {
  const [profile, setProfile] = useState(loadProfile);
  const [mode, setMode] = useState(initialRoomCode ? 'join' : 'create'); // 'create' | 'join'
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [roomName, setRoomName] = useState('');
  const [password, setPassword] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [startMuted, setStartMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [publicRooms, setPublicRooms] = useState([]);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [downloadInfo, setDownloadInfo] = useState(null);
  const [copiedWebLink, setCopiedWebLink] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('nexuscast_profile_v1', JSON.stringify(profile));
    } catch {
      // ignore
    }
  }, [profile]);

  useEffect(() => {
    const onBip = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', onBip);
    return () => window.removeEventListener('beforeinstallprompt', onBip);
  }, []);

  useEffect(() => {
    const loadLobbyData = async () => {
      try {
        const [r1, r2] = await Promise.all([
          fetch('/api/rooms/public', { cache: 'no-store' }),
          fetch('/api/downloads', { cache: 'no-store' }),
        ]);
        if (r1.ok) {
          const data = await r1.json();
          setPublicRooms(data.rooms || []);
        }
        if (r2.ok) {
          setDownloadInfo(await r2.json());
        }
      } catch {
        // ignore
      }
    };
    loadLobbyData();
    const timer = setInterval(loadLobbyData, 10_000);
    return () => clearInterval(timer);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const nick = profile.name.trim() || 'Jogador';
    if (mode === 'join' && !roomCode.trim()) {
      setError('Digite o código ou cole o link da sala.');
      return;
    }

    // Extract code if user pasted a full invite URL
    let parsedCode = roomCode.trim();
    if (parsedCode.includes('sala=')) {
      try {
        const u = new URL(parsedCode);
        parsedCode = u.searchParams.get('sala') || parsedCode;
      } catch {
        parsedCode = parsedCode.split('sala=')[1]?.split('&')[0] || parsedCode;
      }
    }

    setBusy(true);
    const res = await onJoinRoom({
      code: mode === 'join' ? parsedCode : undefined,
      name: mode === 'create' ? roomName.trim() || `Sala de ${nick}` : undefined,
      password: password.trim() || undefined,
      isPublic: mode === 'create' ? isPublic : false,
      startMuted,
      user: {
        name: nick,
        avatarColor: profile.avatarColor,
        avatarEmoji: profile.avatarEmoji,
      },
    });
    setBusy(false);
    if (!res?.ok) {
      setError(res?.message || 'Erro ao conectar na sala.');
    }
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[radial-gradient(ellipse_at_top,_rgba(88,101,242,0.18),_transparent_55%),_#1e1f22] px-4 py-6 sm:py-10">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#5865f2] via-[#7c3aed] to-[#ec4899] flex items-center justify-center shadow-lg shadow-[#5865f2]/30">
              <Monitor className="w-6 h-6 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-extrabold tracking-tight text-white">NexusCast</h1>
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#5865f2]/20 text-[#99aab5] border border-[#5865f2]/30">
                  v{getAppVersion()}
                </span>
              </div>
              <p className="text-xs text-[#949ba4]">
                Tela em 60fps com áudio do PC, voz P2P e chat entre amigos
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg border ${
                socketConnected
                  ? 'bg-[#23a55a]/10 border-[#23a55a]/30 text-[#2dc770]'
                  : 'bg-[#da373c]/10 border-[#da373c]/30 text-[#f27474]'
              }`}
            >
              <Wifi className="w-3.5 h-3.5" />
              {socketConnected ? 'Servidor Online' : 'Conectando...'}
            </span>

            {!isElectron() && !isAndroidApp() && (
              <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-lg bg-[#5865f2]/15 border border-[#5865f2]/35 text-[#c9cdfb] font-semibold">
                <Globe className="w-3.5 h-3.5" />
                Versão Web (Navegador)
              </span>
            )}

            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(window.location.origin);
                  setCopiedWebLink(true);
                  setTimeout(() => setCopiedWebLink(false), 2200);
                } catch {}
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition cursor-pointer"
              title="Copiar link da versão Web para abrir no navegador"
            >
              {copiedWebLink ? <Check className="w-3.5 h-3.5 text-[#2dc770]" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedWebLink ? 'Link Web Copiado!' : 'Link Web'}
            </button>

            {!isElectron() && !isStandalonePWA() && installPrompt && (
              <button
                onClick={handleInstallPwa}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#23a55a] hover:bg-[#1e8e4c] text-white text-xs font-semibold transition cursor-pointer"
              >
                <Smartphone className="w-3.5 h-3.5" />
                Instalar App
              </button>
            )}

            {!isElectron() && !isAndroidApp() && downloadInfo?.desktopDownloadUrl && (
              <a
                href={downloadInfo.desktopDownloadUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition"
              >
                <Download className="w-3.5 h-3.5" />
                PC (.exe)
              </a>
            )}

            {!isElectron() && !isAndroidApp() && downloadInfo?.androidDownloadUrl && (
              <a
                href={downloadInfo.androidDownloadUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition"
              >
                <Smartphone className="w-3.5 h-3.5" />
                Android (.apk)
              </a>
            )}

            <button
              onClick={onOpenSettings}
              className="p-2 rounded-lg bg-[#2b2d31] hover:bg-[#383a40] border border-white/10 text-[#b5bac1] hover:text-white transition cursor-pointer"
              title="Configurações"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Card Grid */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          {/* Left: Profile */}
          <div className="md:col-span-5 bg-[#2b2d31] border border-white/10 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="text-xs font-bold uppercase tracking-wider text-[#949ba4]">
              Seu Perfil
            </div>

            <div className="flex items-center gap-4">
              <div
                className="w-16 h-16 rounded-2xl flex items-center justify-center text-2xl font-bold text-white shadow-lg shrink-0 transition"
                style={{ backgroundColor: profile.avatarColor }}
              >
                {profile.avatarEmoji || profile.name?.[0]?.toUpperCase() || 'N'}
              </div>
              <div className="flex-1 min-w-0">
                <label className="text-[11px] font-semibold text-[#949ba4] block mb-1">
                  Seu Apelido
                </label>
                <input
                  type="text"
                  maxLength={24}
                  value={profile.name}
                  onChange={(e) => setProfile((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Ex: Lucas, Pedro..."
                  className="w-full bg-[#1e1f22] border border-white/10 focus:border-[#5865f2] rounded-xl px-3 py-2 text-sm text-white outline-none"
                />
              </div>
            </div>

            {/* Color picker */}
            <div>
              <label className="text-[11px] font-semibold text-[#949ba4] block mb-2">
                Cor do Avatar
              </label>
              <div className="flex flex-wrap gap-2">
                {AVATAR_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setProfile((p) => ({ ...p, avatarColor: color }))}
                    className={`w-7 h-7 rounded-full transition cursor-pointer ${
                      profile.avatarColor === color
                        ? 'ring-2 ring-white ring-offset-2 ring-offset-[#2b2d31] scale-110'
                        : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>

            {/* Emoji picker */}
            <div>
              <label className="text-[11px] font-semibold text-[#949ba4] block mb-2">
                Ícone / Emoji
              </label>
              <div className="flex flex-wrap gap-1.5">
                {AVATAR_EMOJIS.map((em, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setProfile((p) => ({ ...p, avatarEmoji: em }))}
                    className={`w-8 h-8 rounded-lg text-sm flex items-center justify-center transition cursor-pointer ${
                      profile.avatarEmoji === em
                        ? 'bg-[#5865f2] text-white'
                        : 'bg-[#1e1f22] hover:bg-[#383a40] text-[#b5bac1]'
                    }`}
                  >
                    {em || 'Aa'}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center gap-2.5 pt-1 text-xs text-[#b5bac1] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={startMuted}
                onChange={(e) => setStartMuted(e.target.checked)}
                className="rounded accent-[#5865f2]"
              />
              Entrar com o microfone mutado
            </label>
          </div>

          {/* Right: Create or Join Room */}
          <div className="md:col-span-7 bg-[#2b2d31] border border-white/10 rounded-2xl p-5 shadow-xl flex flex-col justify-between">
            <div className="space-y-4">
              {/* Tabs */}
              <div className="grid grid-cols-2 bg-[#1e1f22] p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setMode('create');
                    setError('');
                  }}
                  className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    mode === 'create'
                      ? 'bg-[#5865f2] text-white shadow'
                      : 'text-[#949ba4] hover:text-white'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  Criar Nova Sala
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('join');
                    setError('');
                  }}
                  className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                    mode === 'join'
                      ? 'bg-[#5865f2] text-white shadow'
                      : 'text-[#949ba4] hover:text-white'
                  }`}
                >
                  <LogIn className="w-4 h-4" />
                  Entrar com Código
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-3.5">
                {mode === 'create' ? (
                  <>
                    <div>
                      <label className="text-xs font-semibold text-[#b5bac1] block mb-1.5">
                        Nome da Sala
                      </label>
                      <input
                        type="text"
                        maxLength={40}
                        value={roomName}
                        onChange={(e) => setRoomName(e.target.value)}
                        placeholder="Ex: Jogatina da Noite, Filme, Trabalho..."
                        className="w-full bg-[#1e1f22] border border-white/10 focus:border-[#5865f2] rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs font-semibold text-[#b5bac1] block mb-1.5">
                          Senha (Opcional)
                        </label>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-[#949ba4] absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="Sem senha"
                            className="w-full bg-[#1e1f22] border border-white/10 focus:border-[#5865f2] rounded-xl pl-9 pr-3 py-2.5 text-sm text-white outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-col justify-end">
                        <button
                          type="button"
                          onClick={() => setIsPublic((p) => !p)}
                          className={`h-[42px] px-3 rounded-xl border text-xs font-semibold flex items-center justify-between transition cursor-pointer ${
                            isPublic
                              ? 'bg-[#23a55a]/15 border-[#23a55a]/50 text-[#2dc770]'
                              : 'bg-[#1e1f22] border-white/10 text-[#b5bac1]'
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            {isPublic ? <Globe className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                            {isPublic ? 'Sala Pública no Lobby' : 'Privada (só por link)'}
                          </span>
                          <span className="text-[10px] uppercase opacity-80">
                            {isPublic ? 'ON' : 'OFF'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="text-xs font-semibold text-[#b5bac1] block mb-1.5">
                        Código da Sala ou Link de Convite
                      </label>
                      <input
                        type="text"
                        value={roomCode}
                        onChange={(e) => setRoomCode(e.target.value)}
                        placeholder="Ex: X7K9P2 ou cole o link..."
                        className="w-full bg-[#1e1f22] border border-white/10 focus:border-[#5865f2] rounded-xl px-3.5 py-2.5 text-sm font-mono uppercase tracking-wider text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-xs font-semibold text-[#b5bac1] block mb-1.5">
                        Senha (se a sala tiver)
                      </label>
                      <input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Deixe vazio se não tiver senha"
                        className="w-full bg-[#1e1f22] border border-white/10 focus:border-[#5865f2] rounded-xl px-3.5 py-2.5 text-sm text-white outline-none"
                      />
                    </div>
                  </>
                )}

                {error && (
                  <div className="p-2.5 rounded-xl bg-[#da373c]/15 border border-[#da373c]/40 text-xs text-[#f27474]">
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={busy || !socketConnected}
                  className="w-full py-3 rounded-xl bg-[#5865f2] hover:bg-[#4752c4] disabled:opacity-50 text-white font-bold text-sm transition shadow-lg shadow-[#5865f2]/25 flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  {busy
                    ? 'Entrando na sala...'
                    : mode === 'create'
                      ? 'Criar Sala e Convidar Amigos'
                      : 'Entrar na Sala Agora'}
                </button>
              </form>
            </div>

            <div className="mt-4 pt-3 border-t border-white/5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#949ba4]">
              <span>P2P WebRTC Criptografado (DTLS/SRTP)</span>
              <span>PC Windows • Celular Android/iOS • Navegador</span>
            </div>
          </div>
        </div>

        {/* Public Active Rooms */}
        {publicRooms.length > 0 && (
          <div className="bg-[#2b2d31] border border-white/10 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold uppercase tracking-wider text-[#949ba4] flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#23a55a]" />
                Salas Públicas Ativas Agora
              </h2>
              <span className="text-xs text-[#949ba4]">{publicRooms.length} sala(s)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {publicRooms.map((r) => (
                <button
                  key={r.code}
                  onClick={() => {
                    setRoomCode(r.code);
                    setMode('join');
                  }}
                  className="text-left p-3.5 rounded-xl bg-[#1e1f22] hover:bg-[#383a40] border border-white/5 hover:border-[#5865f2]/50 transition cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-sm text-white truncate">{r.name}</span>
                    {r.hasPassword && <Lock className="w-3.5 h-3.5 text-[#f0b232] shrink-0" />}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-xs text-[#949ba4]">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5" />
                      {r.count}/{r.maxUsers}
                    </span>
                    {r.activeStreams > 0 && (
                      <span className="inline-flex items-center gap-1 text-[#f27474] font-semibold">
                        <Radio className="w-3 h-3 animate-pulse" />
                        {r.activeStreams} ao vivo
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-[#5865f2]">{r.code}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
