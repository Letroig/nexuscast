import React, { useEffect, useState } from 'react';
import { Sparkles, RefreshCw, Download, CheckCircle2, ArrowRight, X, AlertCircle } from 'lucide-react';
import {
  getAppVersion,
  getDesktopBridge,
  getAndroidBridge,
  isElectron,
  isAndroidApp,
} from '../lib/platform.js';

/**
 * 1-Click In-Place Auto-Update Modal (Windows .exe + Android .apk + Web/PWA):
 * - UI/feature updates: 1 click reloads fresh code in ~1s (zero download!).
 * - Native Windows .exe updates: 1 click downloads inside the app (live progress bar),
 *   installs silently over the existing .exe, and automatically reopens NexusCast!
 * - Native Android .apk updates: 1 click downloads inside the app (0.2s, live progress bar)
 *   and opens Android's native "Atualizar NexusCast" prompt right over the app — NO browser/GitHub!
 */
export function UpdateBanner({ updateAvailable, desktopUpdateStatus, inRoom = false, onApplyUpdate }) {
  const [updating, setUpdating] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [autoCancelled, setAutoCancelled] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [androidProgress, setAndroidProgress] = useState(null); // null | 0..100
  const [updateError, setUpdateError] = useState('');

  useEffect(() => {
    window.__nexusOnAndroidUpdateProgress = (pct, err) => {
      if (err) {
        setUpdateError(err);
        setUpdating(false);
        setAndroidProgress(null);
      } else {
        setUpdateError('');
        setAndroidProgress(pct);
        if (pct >= 100) {
          setUpdating(false);
        }
      }
    };
    return () => {
      window.__nexusOnAndroidUpdateProgress = null;
    };
  }, []);

  useEffect(() => {
    if (desktopUpdateStatus?.state === 'error' && desktopUpdateStatus?.message) {
      setUpdateError(desktopUpdateStatus.message);
      setUpdating(false);
    }
  }, [desktopUpdateStatus]);

  const bridge = getDesktopBridge();
  const androidBridge = getAndroidBridge();
  const hasNativeReady = desktopUpdateStatus?.state === 'downloaded';
  const hasNativeProgress =
    desktopUpdateStatus?.state === 'downloading' || desktopUpdateStatus?.state === 'checking';

  const needsNativeWindows =
    isElectron() &&
    !hasNativeReady &&
    updateAvailable?.minDesktopNativeBuild &&
    Number(updateAvailable.minDesktopNativeBuild) > Number(bridge?.nativeBuild || 1);

  const needsNativeAndroid =
    isAndroidApp() &&
    updateAvailable?.minAndroidNativeBuild &&
    Number(updateAvailable.minAndroidNativeBuild) > Number(androidBridge?.nativeBuild || 1);

  const canInPlaceWindows = Boolean(bridge?.startNativeUpdate);
  const canInPlaceAndroid = Boolean(androidBridge?.downloadAndInstallApk);

  // Automatic simultaneous update countdown when user is NOT in an active call/room!
  const canAutoApplyNow =
    !inRoom &&
    !dismissed &&
    !autoCancelled &&
    !updating &&
    (hasNativeReady || (!needsNativeWindows && !needsNativeAndroid && Boolean(updateAvailable)));

  useEffect(() => {
    if (!canAutoApplyNow) {
      setCountdown(null);
      return;
    }
    setCountdown(5);
    const id = setInterval(() => {
      setCountdown((prev) => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(id);
          if (hasNativeReady) {
            bridge?.installNativeUpdate?.();
          } else {
            onApplyUpdate?.();
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [canAutoApplyNow, hasNativeReady]);

  if (dismissed && !hasNativeReady && !updating) return null;
  if (!updateAvailable && !hasNativeReady && !hasNativeProgress) return null;

  // Quiet background progress bar if user didn't open the modal yet
  if (hasNativeProgress && !updateAvailable && !hasNativeReady && !updating) {
    const pct = Math.round(desktopUpdateStatus.percent || 0);
    return (
      <div className="bg-[#5865f2] text-white px-4 py-2 flex items-center justify-between gap-3 text-xs font-semibold shrink-0 z-40">
        <div className="flex items-center gap-2">
          <Download className="w-4 h-4 animate-bounce" />
          <span>Baixando atualização do NexusCast em segundo plano... {pct}%</span>
        </div>
        <div className="w-32 h-1.5 bg-white/25 rounded-full overflow-hidden">
          <div className="h-full bg-white transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>
    );
  }

  const targetVersion = hasNativeReady ? desktopUpdateStatus.version : updateAvailable?.version;
  const releaseNotes = hasNativeReady
    ? 'Nova versão já baixada! Clique abaixo para atualizar por cima do programa e reabrir automaticamente.'
    : updateAvailable?.notes || 'Novas melhorias e recursos disponíveis no NexusCast.';

  const activePercent =
    desktopUpdateStatus?.state === 'downloading'
      ? Math.round(desktopUpdateStatus.percent || 0)
      : androidProgress;

  const handleConfirm = async () => {
    setUpdateError('');
    setUpdating(true);

    // 1. Windows Electron: already downloaded -> silent in-place install + relaunch!
    if (hasNativeReady) {
      bridge?.installNativeUpdate?.();
      return;
    }

    // 2. Windows Electron: native shell update
    if (needsNativeWindows) {
      if (canInPlaceWindows) {
        const res = await bridge.startNativeUpdate();
        if (!res?.ok) {
          setUpdateError(
            'Atualização ainda está sendo publicada ou indisponível. Tente novamente em 1 minuto.'
          );
          setUpdating(false);
        }
        // When download reaches 100%, main.js automatically calls quitAndInstall(true, true)!
        return;
      }
      // Fallback ONLY for legacy pre-v1.4.0 .exe that doesn't have startNativeUpdate yet
      if (updateAvailable?.windowsInstallerUrl) {
        window.open(updateAvailable.windowsInstallerUrl, '_blank', 'noopener');
      }
      setUpdating(false);
      return;
    }

    // 3. Android APK: native shell update -> downloads inside app & pops up Android's native "Atualizar"!
    if (needsNativeAndroid) {
      const apkUrl =
        updateAvailable?.androidApkUrl ||
        `${window.location.origin}/downloads/NexusCast-Android.apk`;
      if (canInPlaceAndroid) {
        setAndroidProgress(5);
        androidBridge.downloadAndInstallApk(apkUrl);
        return;
      }
      // Fallback ONLY for legacy pre-v1.4.0 .apk
      if (androidBridge?.openExternalUrl) {
        androidBridge.openExternalUrl(apkUrl);
      } else {
        window.open(apkUrl, '_blank');
      }
      setUpdating(false);
      return;
    }

    // 4. Instant live Web/UI update (no binary download needed!)
    await onApplyUpdate();
  };

  const buttonLabel = () => {
    if (hasNativeReady) return 'Instalar e Reabrir Agora';
    if (updating || activePercent !== null) {
      if (activePercent !== null && activePercent > 0) {
        return `Baixando atualização... ${activePercent}%`;
      }
      return 'Atualizando por cima...';
    }
    return 'Atualizar Agora';
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/80 flex items-center justify-center p-4">
      <div className="bg-[#2b2d31] border border-[#5865f2]/50 rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="bg-gradient-to-r from-[#5865f2] via-[#7c3aed] to-[#ec4899] p-5 text-white flex items-start justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/20 flex items-center justify-center shrink-0">
              <Sparkles className="w-6 h-6 text-amber-200" />
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-white/85">
                Nova Atualização Disponível
              </div>
              <h2 className="text-lg font-extrabold leading-tight">
                NexusCast v{targetVersion}
              </h2>
            </div>
          </div>

          {!updating && (
            <button
              onClick={() => setDismissed(true)}
              className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
              title="Depois"
            >
              <X className="w-4 h-4" />
            </button>
          )}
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

          {activePercent !== null && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-[#b5bac1]">
                <span>Baixando atualização direto no app...</span>
                <span className="font-mono font-bold text-white">{activePercent}%</span>
              </div>
              <div className="w-full h-2.5 bg-[#1e1f22] rounded-full overflow-hidden border border-white/10">
                <div
                  className="h-full bg-gradient-to-r from-[#5865f2] to-[#23a55a] transition-all duration-200"
                  style={{ width: `${Math.max(4, activePercent)}%` }}
                />
              </div>
            </div>
          )}

          {updateError && (
            <div className="p-3 rounded-xl bg-[#da373c]/15 border border-[#da373c]/40 text-xs text-[#f27474] flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{updateError}</span>
            </div>
          )}

          <button
            onClick={handleConfirm}
            disabled={updating}
            className="w-full py-3 rounded-xl bg-[#23a55a] hover:bg-[#1e8e4c] disabled:opacity-60 text-white font-bold text-sm transition shadow-lg shadow-[#23a55a]/30 flex items-center justify-center gap-2 cursor-pointer"
          >
            {updating ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : hasNativeReady ? (
              <Download className="w-4 h-4" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            {buttonLabel()}
          </button>

          {!updating && (
            <button
              type="button"
              onClick={() => {
                setAutoCancelled(true);
                setDismissed(true);
              }}
              className="w-full py-1.5 rounded-xl text-xs font-medium text-[#949ba4] hover:text-white hover:bg-white/5 transition cursor-pointer"
            >
              {countdown !== null && countdown > 0
                ? `Atualizando automaticamente em ${countdown}s... (clique para adiar)`
                : 'Atualizar depois'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
