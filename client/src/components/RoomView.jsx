import React, { useEffect, useMemo, useState } from 'react';
import {
  Mic,
  MicOff,
  Headphones,
  HeadphoneOff,
  MonitorUp,
  MonitorOff,
  Video,
  VideoOff,
  PhoneOff,
  MessageSquare,
  Settings,
  Users,
  Copy,
  Check,
  Crown,
  Volume2,
  UserX,
  Radio,
  Laptop,
  Smartphone,
  Globe,
  Shield,
  X,
  LayoutGrid,
  Focus,
} from 'lucide-react';
import { StreamPlayer } from './StreamPlayer.jsx';
import { ChatPanel } from './ChatPanel.jsx';
import { ScreenPickerModal } from './ScreenPickerModal.jsx';

export function RoomView({
  room,
  selfId,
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
  settings,
  iceStatus,
  onToggleMic,
  onToggleDeafen,
  onToggleCamera,
  onStartScreenShare,
  onStopScreenShare,
  onSetPeerVolume,
  onSendMessage,
  onSendTyping,
  onToggleReaction,
  onSendStageBurst,
  onKickUser,
  onLeaveRoom,
  onOpenSettings,
}) {
  const [showPicker, setShowPicker] = useState(false);
  const [showChat, setShowChat] = useState(() => window.innerWidth >= 1024);
  const [showSidebar, setShowSidebar] = useState(() => window.innerWidth >= 768);
  const [copied, setCopied] = useState(false);
  const [spotlightKey, setSpotlightKey] = useState(null);
  const [layoutMode, setLayoutMode] = useState('auto'); // 'auto' | 'grid'
  const [openVolPeerId, setOpenVolPeerId] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);

  const selfUser = useMemo(
    () => participants.find((p) => p.id === selfId),
    [participants, selfId]
  );

  // Track unread chat messages when drawer is closed
  useEffect(() => {
    if (showChat) {
      setUnreadCount(0);
    }
  }, [showChat]);

  useEffect(() => {
    if (!showChat && messages.length > 0) {
      const last = messages[messages.length - 1];
      if (last?.type === 'user' && last.senderId !== selfId) {
        setUnreadCount((c) => c + 1);
      }
    }
  }, [messages.length, showChat, selfId]);

  // Collect all active video streams (screens + cameras)
  const activeTiles = useMemo(() => {
    const tiles = [];

    // Local screen share
    if (screenSharing && localScreenStream) {
      tiles.push({
        key: `screen-${selfId}`,
        stream: localScreenStream,
        owner: selfUser,
        isLocal: true,
        isScreen: true,
        stats: null,
      });
    }

    // Remote screen shares
    for (const p of participants) {
      if (p.id === selfId) continue;
      const rs = remoteStreams[p.id];
      if (rs?.screen) {
        tiles.push({
          key: `screen-${p.id}`,
          stream: rs.screen,
          owner: p,
          isLocal: false,
          isScreen: true,
          stats: peerStats[p.id] || null,
        });
      }
    }

    // Local camera
    if (cameraOn && localCameraStream) {
      tiles.push({
        key: `cam-${selfId}`,
        stream: localCameraStream,
        owner: selfUser,
        isLocal: true,
        isScreen: false,
        stats: null,
      });
    }

    // Remote cameras
    for (const p of participants) {
      if (p.id === selfId) continue;
      const rs = remoteStreams[p.id];
      if (rs?.camera) {
        tiles.push({
          key: `cam-${p.id}`,
          stream: rs.camera,
          owner: p,
          isLocal: false,
          isScreen: false,
          stats: peerStats[p.id] || null,
        });
      }
    }

    return tiles;
  }, [
    screenSharing,
    localScreenStream,
    cameraOn,
    localCameraStream,
    participants,
    selfId,
    selfUser,
    remoteStreams,
    peerStats,
  ]);

  // Auto-spotlight first screen share unless user chose Grid mode (to watch everyone side-by-side!)
  const effectiveSpotlightKey = useMemo(() => {
    if (layoutMode === 'grid' && activeTiles.length > 1) return null;
    if (spotlightKey && activeTiles.some((t) => t.key === spotlightKey)) {
      return spotlightKey;
    }
    const firstScreen = activeTiles.find((t) => t.isScreen && !t.isLocal) || activeTiles.find((t) => t.isScreen);
    if (firstScreen && activeTiles.length > 1) return firstScreen.key;
    if (activeTiles.length === 1) return activeTiles[0].key;
    return null;
  }, [spotlightKey, activeTiles, layoutMode]);

  const spotlightTile = activeTiles.find((t) => t.key === effectiveSpotlightKey);
  const secondaryTiles = activeTiles.filter((t) => t.key !== effectiveSpotlightKey);

  const copyInviteLink = async () => {
    const base = window.location.origin;
    const inviteUrl = `${base}/?sala=${encodeURIComponent(room.code)}`;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      prompt('Copie o link da sala:', inviteUrl);
    }
  };

  const renderPlatformIcon = (platform) => {
    if (platform?.includes('Windows')) return <Laptop className="w-3 h-3 text-[#949ba4]" />;
    if (platform?.includes('Mobile') || platform?.includes('Celular'))
      return <Smartphone className="w-3 h-3 text-[#949ba4]" />;
    return <Globe className="w-3 h-3 text-[#949ba4]" />;
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#1e1f22] relative">
      {/* Left Sidebar: Room & Participants */}
      {showSidebar && (
        <aside className="fixed md:static inset-y-0 left-0 z-30 w-64 bg-[#2b2d31] border-r border-white/5 flex flex-col shrink-0 shadow-2xl md:shadow-none">
          {/* Room Header */}
          <div className="p-3.5 border-b border-white/5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-bold text-sm text-white truncate">{room.name}</h2>
                <div className="text-[11px] text-[#949ba4] font-mono flex items-center gap-1.5">
                  <span>Código:</span>
                  <span className="text-[#dbdee1] font-semibold">{room.code}</span>
                </div>
              </div>
              <button
                onClick={() => setShowSidebar(false)}
                className="md:hidden p-1 rounded text-[#949ba4] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={copyInviteLink}
              className={`w-full py-2 px-3 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                copied
                  ? 'bg-[#23a55a] text-white'
                  : 'bg-[#5865f2]/20 hover:bg-[#5865f2]/30 text-[#c9cdfb] border border-[#5865f2]/30'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Link Copiado!' : 'Copiar Link de Convite'}
            </button>
          </div>

          {/* Participants List */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
            <div className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-[#949ba4] flex items-center justify-between">
              <span>Na Chamada — {participants.length}</span>
              <span className="text-[10px] text-[#2dc770] font-normal">Voz P2P</span>
            </div>

            {participants.map((p) => {
              const isSelf = p.id === selfId;
              const isSpeaking = isSelf ? localSpeaking && !micMuted : Boolean(speakingMap[p.id]);
              const vol = peerVolumes[p.id] ?? 1.0;
              const stats = peerStats[p.id];

              return (
                <div key={p.id} className="space-y-1">
                  <div className="group flex items-center gap-2.5 px-2 py-1.5 rounded-xl hover:bg-white/5 transition">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0 transition ${
                        isSpeaking ? 'speaking-ring' : ''
                      }`}
                      style={{ backgroundColor: p.avatarColor || '#5865f2' }}
                    >
                      {p.avatarEmoji || p.name?.[0]?.toUpperCase() || '?'}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        <span className="text-xs font-semibold text-white truncate">
                          {p.name} {isSelf ? '(Você)' : ''}
                        </span>
                        {p.isHost && (
                          <Crown className="w-3 h-3 text-[#f0b232] shrink-0" title="Anfitrião" />
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 text-[10px] text-[#949ba4]">
                        {renderPlatformIcon(p.platform)}
                        <span>{p.platform || 'Web'}</span>
                        {stats?.rttMs != null && !isSelf && (
                          <span className="text-[#2dc770]">• {stats.rttMs}ms</span>
                        )}
                      </div>
                    </div>

                    {/* Media Icons */}
                    <div className="flex items-center gap-1 shrink-0">
                      {p.media?.screenSharing && (
                        <span
                          className="px-1.5 py-0.5 rounded bg-[#da373c] text-[9px] font-bold text-white"
                          title="Transmitindo tela"
                        >
                          LIVE
                        </span>
                      )}
                      {p.media?.micMuted && <MicOff className="w-3.5 h-3.5 text-[#f27474]" />}
                      {p.media?.deafened && <HeadphoneOff className="w-3.5 h-3.5 text-[#f27474]" />}

                      {!isSelf && (
                        <button
                          onClick={() =>
                            setOpenVolPeerId((cur) => (cur === p.id ? null : p.id))
                          }
                          className="p-1 rounded hover:bg-white/10 text-[#949ba4] hover:text-white transition cursor-pointer"
                          title="Ajustar volume deste amigo"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {!isSelf && selfUser?.isHost && (
                        <button
                          onClick={() => onKickUser(p.id)}
                          className="p-1 rounded hover:bg-[#da373c]/20 text-[#949ba4] hover:text-[#f27474] opacity-0 group-hover:opacity-100 transition cursor-pointer"
                          title="Remover da sala"
                        >
                          <UserX className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Per-user volume boost slider (0% to 200% like Discord!) */}
                  {!isSelf && openVolPeerId === p.id && (
                    <div className="mx-2 p-2.5 rounded-xl bg-[#1e1f22] border border-white/10 space-y-1">
                      <div className="flex justify-between text-[11px] text-[#b5bac1]">
                        <span>Volume de {p.name}</span>
                        <span className="font-mono font-semibold text-white">
                          {Math.round(vol * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="2"
                        step="0.05"
                        value={vol}
                        onChange={(e) => onSetPeerVolume(p.id, Number(e.target.value))}
                        className="w-full h-1.5 cursor-pointer"
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Connection status footer */}
          <div className="p-3 border-t border-white/5 bg-[#232428] text-[11px] text-[#949ba4] flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-[#2dc770]" />
              <span>{iceStatus.hasTurn ? 'P2P + TURN Ativo' : 'P2P Direto (STUN)'}</span>
            </div>
            {settings.pushToTalk && (
              <span className="px-1.5 py-0.5 rounded bg-[#5865f2]/20 text-[#c9cdfb] text-[10px] font-mono">
                PTT: {settings.pttKey}
              </span>
            )}
          </div>
        </aside>
      )}

      {/* Center Stage + Bottom Dock */}
      <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#18191c]">
        {/* Mobile/Compact Top Bar */}
        <div className="h-12 px-3 sm:px-4 border-b border-white/5 bg-[#232428]/80 backdrop-blur flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              onClick={() => setShowSidebar((s) => !s)}
              className="p-2 rounded-lg text-[#b5bac1] hover:text-white hover:bg-white/10 transition cursor-pointer"
              title="Mostrar/ocultar participantes"
            >
              <Users className="w-4 h-4" />
            </button>
            <div className="truncate">
              <span className="font-bold text-sm text-white">{room.name}</span>
              <span className="ml-2 text-xs text-[#949ba4] hidden sm:inline">
                ({participants.length} {participants.length === 1 ? 'pessoa' : 'pessoas'})
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeTiles.length > 1 && (
              <button
                onClick={() => setLayoutMode((m) => (m === 'grid' ? 'auto' : 'grid'))}
                className="px-2.5 py-1.5 rounded-lg bg-[#2b2d31] hover:bg-[#383a40] border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 transition cursor-pointer"
                title={layoutMode === 'grid' ? 'Mudar para Destaque' : 'Ver todas as telas em Grade'}
              >
                {layoutMode === 'grid' ? (
                  <>
                    <Focus className="w-3.5 h-3.5 text-[#5865f2]" />
                    <span className="hidden sm:inline">Destaque</span>
                  </>
                ) : (
                  <>
                    <LayoutGrid className="w-3.5 h-3.5 text-[#23a55a]" />
                    <span className="hidden sm:inline">Grade ({activeTiles.length})</span>
                  </>
                )}
              </button>
            )}

            <button
              onClick={copyInviteLink}
              className="sm:hidden px-2.5 py-1.5 rounded-lg bg-[#5865f2]/20 text-[#c9cdfb] text-xs font-semibold flex items-center gap-1"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado' : 'Convidar'}
            </button>

            <button
              onClick={() => setShowChat((c) => !c)}
              className={`relative p-2 rounded-lg transition cursor-pointer ${
                showChat
                  ? 'bg-[#5865f2] text-white'
                  : 'text-[#b5bac1] hover:text-white hover:bg-white/10'
              }`}
              title="Abrir/fechar chat"
            >
              <MessageSquare className="w-4 h-4" />
              {!showChat && unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#da373c] text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Main Video / Voice Stage */}
        <div className="flex-1 min-h-0 p-3 sm:p-4 flex flex-col gap-3 relative overflow-hidden">
          {activeTiles.length > 0 ? (
            <>
              {/* Spotlight or Grid */}
              {spotlightTile ? (
                <div className="flex-1 min-h-0 flex flex-col gap-3">
                  <div className="flex-1 min-h-0">
                    <StreamPlayer
                      stream={spotlightTile.stream}
                      owner={spotlightTile.owner}
                      isLocal={spotlightTile.isLocal}
                      isScreen={spotlightTile.isScreen}
                      stats={spotlightTile.stats}
                      deafened={deafened}
                      isSpotlight={true}
                      onToggleSpotlight={
                        activeTiles.length > 1 ? () => setSpotlightKey(null) : undefined
                      }
                      onSendBurst={onSendStageBurst}
                    />
                  </div>

                  {/* Secondary thumbnails strip */}
                  {secondaryTiles.length > 0 && (
                    <div className="h-32 sm:h-36 flex gap-2.5 overflow-x-auto shrink-0 pb-1">
                      {secondaryTiles.map((tile) => (
                        <div key={tile.key} className="w-52 sm:w-60 h-full shrink-0">
                          <StreamPlayer
                            stream={tile.stream}
                            owner={tile.owner}
                            isLocal={tile.isLocal}
                            isScreen={tile.isScreen}
                            stats={tile.stats}
                            deafened={deafened}
                            isSpotlight={false}
                            onToggleSpotlight={() => setSpotlightKey(tile.key)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div
                  className={`flex-1 min-h-0 grid gap-3 ${
                    activeTiles.length === 2
                      ? 'grid-cols-1 lg:grid-cols-2'
                      : 'grid-cols-1 sm:grid-cols-2'
                  }`}
                >
                  {activeTiles.map((tile) => (
                    <StreamPlayer
                      key={tile.key}
                      stream={tile.stream}
                      owner={tile.owner}
                      isLocal={tile.isLocal}
                      isScreen={tile.isScreen}
                      stats={tile.stats}
                      deafened={deafened}
                      isSpotlight={false}
                      onToggleSpotlight={() => setSpotlightKey(tile.key)}
                      onSendBurst={onSendStageBurst}
                    />
                  ))}
                </div>
              )}
            </>
          ) : (
            /* Empty Stage: Discord-like Voice Cards Grid */
            <div className="flex-1 flex flex-col items-center justify-center gap-6 overflow-y-auto py-4">
              <div className="flex flex-wrap items-center justify-center gap-4 max-w-4xl">
                {participants.map((p) => {
                  const isSelf = p.id === selfId;
                  const isSpeaking = isSelf
                    ? localSpeaking && !micMuted
                    : Boolean(speakingMap[p.id]);
                  return (
                    <div
                      key={p.id}
                      className={`w-44 sm:w-52 h-36 sm:h-40 rounded-2xl bg-[#2b2d31] border transition flex flex-col items-center justify-center gap-2.5 relative shadow-lg ${
                        isSpeaking
                          ? 'border-[#23a55a] ring-2 ring-[#23a55a]/40'
                          : 'border-white/5'
                      }`}
                    >
                      <div
                        className={`w-16 h-16 rounded-full flex items-center justify-center text-2xl font-bold text-white shadow-lg transition ${
                          isSpeaking ? 'speaking-ring scale-105' : ''
                        }`}
                        style={{ backgroundColor: p.avatarColor || '#5865f2' }}
                      >
                        {p.avatarEmoji || p.name?.[0]?.toUpperCase() || '?'}
                      </div>
                      <div className="text-sm font-semibold text-white truncate max-w-[85%] flex items-center gap-1">
                        {p.name}
                        {isSelf && <span className="text-xs text-[#949ba4]">(Você)</span>}
                      </div>
                      <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1">
                        {p.media?.micMuted && (
                          <span className="p-1 rounded-full bg-[#1e1f22] text-[#f27474]">
                            <MicOff className="w-3.5 h-3.5" />
                          </span>
                        )}
                        {p.media?.deafened && (
                          <span className="p-1 rounded-full bg-[#1e1f22] text-[#f27474]">
                            <HeadphoneOff className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="text-center space-y-3 max-w-md px-4">
                <p className="text-sm text-[#949ba4]">
                  Ninguém está transmitindo tela no momento. Comece a compartilhar seu jogo, filme ou
                  área de trabalho em até 60 FPS!
                </p>
                <button
                  onClick={() => setShowPicker(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#5865f2] hover:bg-[#4752c4] text-white font-semibold text-sm shadow-lg shadow-[#5865f2]/25 transition cursor-pointer"
                >
                  <MonitorUp className="w-4 h-4" />
                  Compartilhar Minha Tela
                </button>
              </div>
            </div>
          )}

          {/* Floating Stream Reaction Bursts */}
          <div className="pointer-events-none absolute inset-0 overflow-hidden z-20">
            {stageBursts.map((b) => (
              <div
                key={b.id}
                className="animate-float-burst absolute bottom-6 flex flex-col items-center"
                style={{ left: `${b.left}%` }}
              >
                <span className="text-4xl drop-shadow-lg">{b.emoji}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-black/70 text-white font-medium mt-0.5">
                  {b.senderName}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottom Discord Control Dock */}
        <div className="px-3 py-3 bg-[#1e1f22] border-t border-white/5 flex items-center justify-center gap-2 sm:gap-3 shrink-0">
          {/* Mic */}
          <button
            onClick={onToggleMic}
            title={micMuted ? 'Ativar microfone' : 'Mutar microfone'}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition cursor-pointer ${
              micMuted
                ? 'bg-[#da373c]/20 text-[#f27474] hover:bg-[#da373c]/30 border border-[#da373c]/40'
                : 'bg-[#2b2d31] text-white hover:bg-[#383a40] border border-white/5'
            }`}
          >
            {micMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          {/* Deafen */}
          <button
            onClick={onToggleDeafen}
            title={deafened ? 'Desativar surdo' : 'Ficar surdo (muta áudio dos amigos)'}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition cursor-pointer ${
              deafened
                ? 'bg-[#da373c]/20 text-[#f27474] hover:bg-[#da373c]/30 border border-[#da373c]/40'
                : 'bg-[#2b2d31] text-white hover:bg-[#383a40] border border-white/5'
            }`}
          >
            {deafened ? <HeadphoneOff className="w-5 h-5" /> : <Headphones className="w-5 h-5" />}
          </button>

          {/* Camera */}
          <button
            onClick={onToggleCamera}
            title={cameraOn ? 'Desligar câmera' : 'Ligar câmera'}
            className={`w-12 h-12 rounded-2xl flex items-center justify-center transition cursor-pointer ${
              cameraOn
                ? 'bg-[#5865f2] text-white hover:bg-[#4752c4]'
                : 'bg-[#2b2d31] text-white hover:bg-[#383a40] border border-white/5'
            }`}
          >
            {cameraOn ? <Video className="w-5 h-5" /> : <VideoOff className="w-5 h-5" />}
          </button>

          {/* Share Screen — ALWAYS visible for everyone in the room (PC, Tablet, Celular)! */}
          <button
            onClick={() => (screenSharing ? onStopScreenShare() : setShowPicker(true))}
            title={screenSharing ? 'Parar compartilhamento de tela' : 'Compartilhar tela'}
            className={`h-12 px-4 sm:px-5 rounded-2xl font-semibold text-sm flex items-center gap-2 transition cursor-pointer ${
              screenSharing
                ? 'bg-[#23a55a] hover:bg-[#1e8e4c] text-white shadow-lg shadow-[#23a55a]/25'
                : 'bg-[#5865f2] hover:bg-[#4752c4] text-white shadow-lg shadow-[#5865f2]/25'
            }`}
          >
            {screenSharing ? (
              <>
                <MonitorOff className="w-5 h-5" />
                <span className="hidden sm:inline">Parar Tela</span>
              </>
            ) : (
              <>
                <MonitorUp className="w-5 h-5" />
                <span className="hidden sm:inline">Compartilhar Tela</span>
              </>
            )}
          </button>

          {/* Settings */}
          <button
            onClick={onOpenSettings}
            title="Configurações"
            className="w-12 h-12 rounded-2xl bg-[#2b2d31] text-[#b5bac1] hover:text-white hover:bg-[#383a40] border border-white/5 flex items-center justify-center transition cursor-pointer"
          >
            <Settings className="w-5 h-5" />
          </button>

          {/* Hang up */}
          <button
            onClick={onLeaveRoom}
            title="Sair da sala"
            className="w-12 h-12 rounded-2xl bg-[#da373c] hover:bg-[#b82b30] text-white flex items-center justify-center transition shadow-lg shadow-[#da373c]/25 cursor-pointer"
          >
            <PhoneOff className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Right Drawer: Chat */}
      {showChat && (
        <aside className="fixed lg:static inset-y-0 right-0 z-30 w-80 max-w-[92vw] shrink-0 shadow-2xl lg:shadow-none">
          <ChatPanel
            messages={messages}
            selfId={selfId}
            typingUsers={typingUsers}
            onSendMessage={onSendMessage}
            onSendTyping={onSendTyping}
            onToggleReaction={onToggleReaction}
            onClose={() => setShowChat(false)}
          />
        </aside>
      )}

      {/* Screen Picker Modal */}
      <ScreenPickerModal
        isOpen={showPicker}
        onClose={() => setShowPicker(false)}
        onStart={onStartScreenShare}
        settings={settings}
      />
    </div>
  );
}
