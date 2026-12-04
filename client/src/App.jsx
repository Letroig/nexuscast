import React, { useMemo, useState } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { useNexusRoom } from './hooks/useNexusRoom.js';
import { TitleBar } from './components/TitleBar.jsx';
import { UpdateBanner } from './components/UpdateBanner.jsx';
import { Lobby } from './components/Lobby.jsx';
import { RoomView } from './components/RoomView.jsx';
import { SettingsModal } from './components/SettingsModal.jsx';

export function App() {
  const nexus = useNexusRoom();
  const [settingsOpen, setSettingsOpen] = useState(false);

  const initialRoomCode = useMemo(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('sala') || params.get('room') || '';
    } catch {
      return '';
    }
  }, []);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[#1e1f22]">
      <TitleBar
        socketConnected={nexus.socketConnected}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <UpdateBanner
        updateAvailable={nexus.updateAvailable}
        desktopUpdateStatus={nexus.desktopUpdateStatus}
        inRoom={Boolean(nexus.room)}
        onApplyUpdate={nexus.applyLiveUpdate}
      />

      {nexus.errorBanner && (
        <div className="bg-[#da373c]/95 text-white px-4 py-2 text-xs font-medium flex items-center justify-between gap-2 shrink-0 z-40">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{nexus.errorBanner}</span>
          </div>
          <button
            onClick={() => nexus.setErrorBanner(null)}
            className="p-1 rounded hover:bg-white/15 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {!nexus.room ? (
        <Lobby
          socketConnected={nexus.socketConnected}
          onJoinRoom={nexus.joinRoom}
          onOpenSettings={() => setSettingsOpen(true)}
          initialRoomCode={initialRoomCode}
        />
      ) : (
        <RoomView
          room={nexus.room}
          selfId={nexus.selfId}
          participants={nexus.participants}
          messages={nexus.messages}
          typingUsers={nexus.typingUsers}
          stageBursts={nexus.stageBursts}
          micMuted={nexus.micMuted}
          deafened={nexus.deafened}
          cameraOn={nexus.cameraOn}
          screenSharing={nexus.screenSharing}
          localScreenStream={nexus.localScreenStream}
          localCameraStream={nexus.localCameraStream}
          localSpeaking={nexus.localSpeaking}
          remoteStreams={nexus.remoteStreams}
          peerStats={nexus.peerStats}
          peerVolumes={nexus.peerVolumes}
          speakingMap={nexus.speakingMap}
          settings={nexus.settings}
          iceStatus={nexus.iceStatus}
          onToggleMic={nexus.toggleMic}
          onToggleDeafen={nexus.toggleDeafen}
          onToggleCamera={nexus.toggleCamera}
          onStartScreenShare={nexus.startScreenShare}
          onStopScreenShare={nexus.stopScreenShare}
          onSetPeerVolume={nexus.setPeerVolume}
          onSendMessage={nexus.sendMessage}
          onSendTyping={nexus.sendTyping}
          onToggleReaction={nexus.toggleReaction}
          onSendStageBurst={nexus.sendStageBurst}
          onKickUser={nexus.kickUser}
          onLeaveRoom={nexus.leaveRoom}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      )}

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={nexus.settings}
        onUpdateSettings={nexus.updateSettings}
        iceStatus={nexus.iceStatus}
        onApplyUpdate={nexus.applyLiveUpdate}
      />
    </div>
  );
}

export default App;
