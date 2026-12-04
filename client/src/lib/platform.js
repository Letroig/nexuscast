/**
 * Platform detection & Native bridge wrappers (Windows Electron + Android APK + PWA)
 */

export function isElectron() {
  return typeof window !== 'undefined' && Boolean(window.nexusDesktop?.isElectron);
}

export function isAndroidApp() {
  return typeof window !== 'undefined' && Boolean(window.nexusAndroid?.isAndroidApp);
}

export function isMobile() {
  if (isAndroidApp()) return true;
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

export function isStandalonePWA() {
  if (isAndroidApp()) return true;
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator.standalone === true
  );
}

export function getPlatformLabel() {
  if (isElectron()) return 'Windows App';
  if (isAndroidApp()) return 'App Android';
  if (isStandalonePWA()) return isMobile() ? 'App Mobile' : 'App Web';
  if (isMobile()) return 'Celular';
  return 'Navegador';
}

export function getDesktopBridge() {
  return typeof window !== 'undefined' ? window.nexusDesktop || null : null;
}

export function getAndroidBridge() {
  return typeof window !== 'undefined' ? window.nexusAndroid || null : null;
}

export function getAppVersion() {
  return typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.0.0';
}

export function getBuildNumber() {
  return typeof __BUILD_NUMBER__ !== 'undefined' ? __BUILD_NUMBER__ : 1;
}

export function canShareScreen() {
  if (isElectron()) return true;
  if (isAndroidApp()) return true;
  return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');
}
