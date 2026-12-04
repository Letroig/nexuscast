import React, { useState } from 'react';
import { Sparkles, RefreshCw, Download, CheckCircle2, ArrowRight, X, Copy, Check } from 'lucide-react';
import {
  getAppVersion,
  getDesktopBridge,
  getAndroidBridge,
  isElectron,
  isAndroidApp,
} from '../lib/platform.js';

/**
 * Prominent Update Modal & Banner.
 * - Never traps the user (always has a Dismiss / Later button!)
 * - Supports instant 1-click Web/UI updates
 * - Supports automatic Electron native updates (electron-updater)
 * - Supports 1-click + Copy-Link download for Android APK and Windows EXE when native code changes
 */
export function UpdateBanner({ updateAvailable, desktopUpdateStatus, onApplyUpdate }) {
  const [updating, setUpdating] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const hasNativeReady = desktopUpdateStatus?.state === 'downloaded';
  const hasNativeProgress = desktopUpdateStatus?.state === 'downloading';

  if (dismissed && !hasNativeReady) return null;
  if (!updateAvailable && !hasNativeReady && !hasNativeProgress) return null;

  const bridge = getDesktopBridge();
  const androidBridge = getAndroidBridge();

  if (hasNativeProgress && !updateAvailable && !hasNativeReady) {
    const pct = Math.round(desktopUpdateStatus.percent || 0);
    return (
      <div className="bg-[#5865f2] text-white px-4 py-2 flex items-center justify-between gap-3 text-xs font-semibold shrink-0 z-40">
        <div className="flex items-center gap-2">
          <Download className="w-4 h-4 animate-bounce" />
          <span>Baixando atualização automática do NexusCast Windows... {pct}%</span>
        </div>
        <div className="w-32 h-1.5 bg-white/25 rounded-full overflow-hidden">
          <div className="h-full bg-white transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }

  const needsNativeWindows =
    isElectron() &&
    !hasNativeReady &&
    updateAvailable?.minDesktopNativeBuild &&
    Number(updateAvailable.minDesktopNativeBuild) > Number(bridge?.nativeBuild || 1) &&
    updateAvailable?.windowsInstallerUrl;

  const needsNativeAndroid =
    isAndroidApp() &&
    updateAvailable?.minAndroidNativeBuild &&
    Number(updateAvailable.minAndroidNativeBuild) > Number(androidBridge?.nativeBuild || 1) &&
    updateAvailable?.androidApkUrl;

  const downloadUrl = needsNativeWindows
    ? updateAvailable.windowsInstallerUrl
    : needsNativeAndroid
      ? updateAvailable.androidApkUrl
      : null;

  const targetVersion = hasNativeReady ? desktopUpdateStatus.version : updateAvailable?.version;
  const releaseNotes = hasNativeReady
    ? 'Nova atualização nativa do programa Windows baixada e pronta para instalar.'
    : needsNativeWindows
      ? 'Nova versão do instalador Windows (.exe) disponível! Corrige a seleção de telas/janelas e ativa atualização automática do .exe.'
      : needsNativeAndroid
        ? 'Nova versão do App Android (.apk) disponível! Ativa transmissão de tela no tablet/celular e corrige as barras superior/inferior.'
        : updateAvailable?.notes || 'Novas melhorias e recursos disponíveis no NexusCast.';

  const handleConfirm = async () => {
    setUpdating(true);
    if (hasNativeReady) {
      bridge?.installNativeUpdate?.();
      return;
    }
    if (needsNativeWindows && downloadUrl) {
      window.open(downloadUrl, '_blank', 'noopener');
      setUpdating(false);
      return;
    }
    if (needsNativeAndroid && downloadUrl) {
      if (androidBridge?.openExternalUrl) {
        androidBridge.openExternalUrl(downloadUrl);
      } else {
        // Fallback for older v1.0.0 WebView: copy link & try opening
        try {
          await navigator.clipboard.writeText(downloadUrl);
          setCopiedUrl(true);
        } catch {
          // ignore
        }
        window.open(downloadUrl, '_blank');
      }
      setUpdating(false);
      return;
    }
    await onApplyUpdate();
  };

  const handleCopyDownloadLink = async () => {
    if (!downloadUrl) return;
    try {
      await navigator.clipboard.writeText(downloadUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 3000);
    } catch {
      prompt('Copie o link e abra no navegador:', downloadUrl);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-[#2b2d31] border border-[#5865f2]/50 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="bg-gradient-to-r from-[#5865f2] via-[#7c3aed] to-[#ec4899] p-5 text-white flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/20 backdrop-blur flex items-center justify-center shrink-0">
              <Sparkles className="w-6 h-6 text-amber-200" />
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">
                {needsNativeWindows || needsNativeAndroid
                  ? 'Atualização do Aplicativo'
                  : 'Atualização Disponível'}
              </div>
              <h2 className="text-lg font-extrabold leading-tight">
                NexusCast v{targetVersion}
              </h2>
            </div>
          </div>

          <button
            onClick={() => setDismissed(true)}
            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
            title="Fechar por enquanto"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {getAppVersion() !== targetVersion && (
            <div className="flex items-center justify-center gap-3 py-2 px-3 rounded-xl bg-[#1e1f22] border border-white/5 text-xs">
              <span className="text-[#949ba4] font-mono">v{getAppVersion()}</span>
              <ArrowRight className="w-4 h-4 text-[#5865f2]" />
              <span className="text-[#2dc770] font-mono font-bold">v{targetVersion}</span>
            </div>
          )}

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

          {downloadUrl && (
            <div className="bg-[#1e1f22] rounded-xl p-2.5 border border-white/5 space-y-2">
              <div className="text-[11px] text-[#949ba4] break-all font-mono select-all">
                {downloadUrl}
              </div>
              <button
                type="button"
                onClick={handleCopyDownloadLink}
                className="w-full py-1.5 rounded-lg bg-[#383a40] hover:bg-[#4e5058] text-xs font-semibold text-white flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-[#2dc770]" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedUrl ? 'Link copiado! Cole no Chrome/navegador' : 'Copiar Link (para abrir no navegador)'}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setDismissed(true)}
            className="w-full py-2 rounded-xl text-xs font-medium text-[#949ba4] hover:text-white hover:bg-white/5 transition cursor-pointer"
          >
            Continuar usando agora (atualizar depois)
          </button>
        </div>
      </div>
    </div>
  );
}
