import React, { useEffect, useState } from 'react';
import { Minus, Square, X, Copy, Monitor, RefreshCw } from 'lucide-react';
import { isElectron, getDesktopBridge, getAppVersion } from '../lib/platform.js';

export function TitleBar({ socketConnected, onOpenSettings }) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (!bridge?.onWindowState) return;
    return bridge.onWindowState((state) => {
      if (typeof state?.maximized === 'boolean') {
        setMaximized(state.maximized);
      }
    });
  }, []);

  if (!isElectron()) return null;
  const bridge = getDesktopBridge();

  return (
    <div className="electron-drag h-8 bg-[#1e1f22] border-b border-white/5 flex items-center justify-between px-3 select-none shrink-0 z-50">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#b5bac1]">
        <div className="w-4 h-4 rounded bg-gradient-to-br from-[#5865f2] to-[#ec4899] flex items-center justify-center">
          <Monitor className="w-2.5 h-2.5 text-white" />
        </div>
        <span className="text-white tracking-wide">NexusCast</span>
        <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-[#dbdee1]">
          v{getAppVersion()}
        </span>
        <span
          className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded ${
            socketConnected ? 'bg-[#23a55a]/15 text-[#2dc770]' : 'bg-[#da373c]/20 text-[#f27474]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              socketConnected ? 'bg-[#2dc770]' : 'bg-[#f27474] animate-pulse'
            }`}
          />
          {socketConnected ? 'Online' : 'Reconectando...'}
        </span>
      </div>

      <div className="electron-no-drag flex items-center h-full">
        <button
          onClick={() => bridge?.reloadApp?.()}
          title="Recarregar / Buscar atualização"
          className="h-full px-2.5 text-[#949ba4] hover:text-white hover:bg-white/5 transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => bridge?.minimize?.()}
          title="Minimizar"
          className="h-full px-3 text-[#949ba4] hover:text-white hover:bg-white/10 transition"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => bridge?.maximize?.()}
          title={maximized ? 'Restaurar' : 'Maximizar'}
          className="h-full px-3 text-[#949ba4] hover:text-white hover:bg-white/10 transition"
        >
          {maximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
        </button>
        <button
          onClick={() => bridge?.close?.()}
          title="Minimizar para bandeja / Fechar"
          className="h-full px-3 text-[#949ba4] hover:text-white hover:bg-[#da373c] transition"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
