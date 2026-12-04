import React, { useState } from 'react';
import { Sparkles, RefreshCw, Download, CheckCircle2, ArrowRight } from 'lucide-react';
import {
  getAppVersion,
  getDesktopBridge,
  getAndroidBridge,
  isElectron,
  isAndroidApp,
} from '../lib/platform.js';

/**
 * Prominent Update Prompt Modal & Banner.
 * Handles BOTH:
 *  1. Instant Web/UI updates (1-click reload, zero reinstall!)
 *  2. Native Windows (.exe) & Android (.apk) updates (auto-installs via electron-updater on Windows,
 *     or 1-tap direct APK/EXE download from GitHub Releases when native capabilities were upgraded!)
 */
export function UpdateBanner({ updateAvailable, desktopUpdateStatus, onApplyUpdate }) {
  const [updating, setUpdating] = useState(false);

  const hasNativeReady = desktopUpdateStatus?.state === 'downloaded';
  const hasNativeProgress = desktopUpdateStatus?.state === 'downloading';

  if (!updateAvailable && !hasNativeReady && !hasNativeProgress) return null;

  const bridge = getDesktopBridge();
  const androidBridge = getAndroidBridge();

  if (hasNativeProgress && !updateAvailable && !hasNativeReady) {
    const pct = Math.round(desktopUpdateStatus.percent || 0);
    return (
      <div className="bg-[#5865f2] text-white px-4 py-2 flex items-center justify-between gap-3 text-xs font-semibold shrink-0 z-40">
        <div className="flex items-center gap-2">
          <Download className="w-4 h-4 animate-bounce" />
          <span>Baixando atualização do NexusCast Windows... {pct}%</span>
        </div>
        <div className="w-32 h-1.5 bg-white/25 rounded-full overflow-hidden">
          <div className="h-full bg-white transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }

  const needsNativeWindows =
    isElectron() &&
    updateAvailable?.minDesktopNativeBuild &&
    Number(updateAvailable.minDesktopNativeBuild) > Number(bridge?.nativeBuild || 1) &&
    updateAvailable?.windowsInstallerUrl;

  const needsNativeAndroid =
    isAndroidApp() &&
    updateAvailable?.minAndroidNativeBuild &&
    Number(updateAvailable.minAndroidNativeBuild) > Number(androidBridge?.nativeBuild || 1) &&
    updateAvailable?.androidApkUrl;

  const targetVersion = hasNativeReady ? desktopUpdateStatus.version : updateAvailable?.version;
  const releaseNotes = hasNativeReady
    ? 'Nova atualização nativa do programa Windows pronta para instalar.'
    : needsNativeWindows
      ? 'Esta versão atualiza o sistema nativo de captura de telas no Windows e ativa o auto-update automático do .exe!'
      : needsNativeAndroid
        ? 'Esta versão ativa a transmissão de tela nativa no Android/Tablet e corrige o encaixe da barra superior e inferior!'
        : updateAvailable?.notes || 'Novas melhorias e recursos disponíveis no NexusCast.';

  const handleConfirm = async () => {
    setUpdating(true);
    if (hasNativeReady) {
      bridge?.installNativeUpdate?.();
      return;
    }
    if (needsNativeWindows) {
      window.open(updateAvailable.windowsInstallerUrl, '_blank');
      setUpdating(false);
      return;
    }
    if (needsNativeAndroid) {
      if (androidBridge?.openExternalUrl) {
        androidBridge.openExternalUrl(updateAvailable.androidApkUrl);
      } else {
        window.location.href = updateAvailable.androidApkUrl;
      }
      setUpdating(false);
      return;
    }
    await onApplyUpdate();
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-[#2b2d31] border border-[#5865f2]/50 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="bg-gradient-to-r from-[#5865f2] via-[#7c3aed] to-[#ec4899] p-5 text-white">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur flex items-center justify-center shrink-0">
              <Sparkles className="w-6 h-6 text-amber-200" />
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">
                {needsNativeWindows || needsNativeAndroid
                  ? 'Atualização Obrigatória do App'
                  : 'Atualização Disponível'}
              </div>
              <h2 className="text-lg font-extrabold leading-tight">
                NexusCast v{targetVersion}
              </h2>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-4">
          <div className="flex items-center justify-center gap-3 py-2 px-3 rounded-xl bg-[#1e1f22] border border-white/5 text-xs">
            <span className="text-[#949ba4] font-mono">v{getAppVersion()}</span>
            <ArrowRight className="w-4 h-4 text-[#5865f2]" />
            <span className="text-[#2dc770] font-mono font-bold">v{targetVersion}</span>
          </div>

          <div className="bg-[#1e1f22] rounded-xl p-3.5 border border-white/5 space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#949ba4]">
              O que há de novo:
            </div>
            <p className="text-sm text-[#dbdee1] leading-relaxed">{releaseNotes}</p>
          </div>

          <button
            onClick={handleConfirm}
            disabled={updating}
            className="w-full py-3 rounded-xl bg-[#23a55a] hover:bg-[#1e8e4c] disabled:opacity-60 text-white font-bold text-sm transition shadow-lg shadow-[#23a55a]/30 flex items-center justify-center gap-2 cursor-pointer"
          >
            {updating ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Aplicando atualização...
              </>
            ) : hasNativeReady ? (
              <>
                <Download className="w-4 h-4" />
                Reiniciar e Instalar Agora
              </>
            ) : needsNativeWindows ? (
              <>
                <Download className="w-4 h-4" />
                Baixar Novo Instalador Windows (.exe)
              </>
            ) : needsNativeAndroid ? (
              <>
                <Download className="w-4 h-4" />
                Baixar Atualização Android (.apk)
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                Atualizar Agora
              </>
            )}
          </button>

          <p className="text-[11px] text-center text-[#949ba4]">
            {needsNativeWindows || needsNativeAndroid
              ? 'Instale por cima do app atual para ativar os novos recursos nativos.'
              : 'A atualização é automática e leva apenas alguns segundos.'}
          </p>
        </div>
      </div>
    </div>
  );
}
