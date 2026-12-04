package com.nexuscast.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends Activity {
    private static final String PREFS_NAME = "nexuscast_prefs";
    private static final String KEY_SERVER_URL = "server_url";
    private static final int REQ_PERMISSIONS = 1001;
    private static final int REQ_FILE_CHOOSER = 1002;
    private static final int REQ_SCREEN_CAPTURE = 1003;
    private static final int REQ_INSTALL_UNKNOWN = 1004;

    private boolean pendingInstallAfterPermission = false;

    private static WeakReference<MainActivity> activeInstance = new WeakReference<>(null);

    private FrameLayout rootLayout;
    private WebView webView;
    private View customFullscreenView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private ValueCallback<Uri[]> filePathCallback;

    private int pendingMaxW = 1280;
    private int pendingMaxH = 720;
    private int pendingFps = 20;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeInstance = new WeakReference<>(this);

        // Keep screen on during voice calls / watching streams
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        rootLayout = new FrameLayout(this);
        rootLayout.setBackgroundColor(Color.parseColor("#1E1F22"));
        rootLayout.setFitsSystemWindows(true);

        // Ensure Android 14/15 edge-to-edge status bar & navigation bar never overlap the app UI!
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
            rootLayout.setOnApplyWindowInsetsListener((v, insets) -> {
                if (Build.VERSION.SDK_INT >= 30) {
                    android.graphics.Insets bars = insets.getInsets(
                            android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.ime()
                    );
                    v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                } else {
                    v.setPadding(
                            insets.getSystemWindowInsetLeft(),
                            insets.getSystemWindowInsetTop(),
                            insets.getSystemWindowInsetRight(),
                            insets.getSystemWindowInsetBottom()
                    );
                }
                return insets;
            });
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("#1E1F22"));
        rootLayout.addView(webView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
        ));
        setContentView(rootLayout);

        requestMediaPermissions();
        setupWebView();
        loadConfiguredServer();
    }

    @Override
    protected void onDestroy() {
        stopService(new Intent(this, ScreenCaptureService.class));
        super.onDestroy();
    }

    private void requestMediaPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            List<String> needed = new ArrayList<>();
            if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.RECORD_AUDIO);
            }
            if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.CAMERA);
            }
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            if (!needed.isEmpty()) {
                requestPermissions(needed.toArray(new String[0]), REQ_PERMISSIONS);
            }
        }
    }

    private String getSavedServerUrl() {
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        String fallback = getString(R.string.default_server_url);
        return prefs.getString(KEY_SERVER_URL, fallback);
    }

    private void saveServerUrl(String raw) {
        String cleaned = raw == null ? "" : raw.trim();
        if (cleaned.isEmpty()) return;
        if (!cleaned.startsWith("http://") && !cleaned.startsWith("https://")) {
            cleaned = "https://" + cleaned;
        }
        while (cleaned.endsWith("/")) {
            cleaned = cleaned.substring(0, cleaned.length() - 1);
        }
        getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
                .edit()
                .putString(KEY_SERVER_URL, cleaned)
                .apply();
    }

    private void injectAndroidBridgeJs(WebView view) {
        view.evaluateJavascript(
                "window.nexusAndroid = {" +
                "  isAndroidApp: true," +
                "  nativeBuild: 6," +
                "  getServerUrl: () => window.nexusAndroidBridge.getServerUrl()," +
                "  setServerUrl: (u) => window.nexusAndroidBridge.setServerUrl(u)," +
                "  clearCacheAndReload: () => window.nexusAndroidBridge.clearCacheAndReload()," +
                "  startScreenShare: (w, h, fps) => window.nexusAndroidBridge.startScreenShare(w || 1280, h || 720, fps || 15)," +
                "  stopScreenShare: () => window.nexusAndroidBridge.stopScreenShare()," +
                "  notifyFrameRendered: () => window.nexusAndroidBridge.notifyFrameRendered()," +
                "  downloadAndInstallApk: (u) => window.nexusAndroidBridge.downloadAndInstallApk(u)," +
                "  openExternalUrl: (u) => window.nexusAndroidBridge.openExternalUrl(u)" +
                "};",
                null
        );
    }

    private void setupWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(true);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        // Expose native bridge to JS
        webView.addJavascriptInterface(new NexusAndroidBridge(), "nexusAndroidBridge");

        // Automatically delegate .apk / file downloads to Android's native browser/downloader!
        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            try {
                Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                startActivity(i);
            } catch (Exception ignored) {
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                injectAndroidBridgeJs(view);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                injectAndroidBridgeJs(view);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request != null && request.isForMainFrame()) {
                    view.loadUrl("file:///android_asset/offline.html");
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    try {
                        request.grant(request.getResources());
                    } catch (Exception ignored) {
                    }
                });
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customFullscreenView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customFullscreenView = view;
                customViewCallback = callback;
                rootLayout.addView(customFullscreenView, new FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                ));
                webView.setVisibility(View.GONE);
                getWindow().getDecorView().setSystemUiVisibility(
                        View.SYSTEM_UI_FLAG_FULLSCREEN
                                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                );
            }

            @Override
            public void onHideCustomView() {
                if (customFullscreenView == null) return;
                rootLayout.removeView(customFullscreenView);
                customFullscreenView = null;
                if (customViewCallback != null) {
                    customViewCallback.onCustomViewHidden();
                    customViewCallback = null;
                }
                webView.setVisibility(View.VISIBLE);
                getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            }

            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = params.createIntent();
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });
    }

    private void loadConfiguredServer() {
        String url = getSavedServerUrl();
        if (url == null || url.trim().isEmpty()) {
            webView.loadUrl("file:///android_asset/offline.html");
        } else {
            webView.loadUrl(url);
        }
    }

    public static void deliverScreenFrame(final String base64Jpeg, final int width, final int height) {
        final MainActivity act = activeInstance.get();
        if (act == null || act.webView == null) return;
        act.runOnUiThread(() -> {
            try {
                act.webView.evaluateJavascript(
                        "window.__nexusOnAndroidScreenFrame && window.__nexusOnAndroidScreenFrame('" + base64Jpeg + "'," + width + "," + height + ");",
                        null
                );
            } catch (Exception ignored) {
            }
        });
    }

    public static void notifyScreenStarted() {
        final MainActivity act = activeInstance.get();
        if (act == null || act.webView == null) return;
        act.runOnUiThread(() -> act.webView.evaluateJavascript(
                "window.__nexusOnAndroidScreenStarted && window.__nexusOnAndroidScreenStarted();",
                null
        ));
    }

    public static void notifyScreenDenied(final String reason) {
        final MainActivity act = activeInstance.get();
        if (act == null || act.webView == null) return;
        final String safe = (reason == null ? "" : reason).replace("'", "\\'");
        act.runOnUiThread(() -> act.webView.evaluateJavascript(
                "window.__nexusOnAndroidScreenDenied && window.__nexusOnAndroidScreenDenied('" + safe + "');",
                null
        ));
    }

    public static void notifyScreenStopped() {
        final MainActivity act = activeInstance.get();
        if (act == null || act.webView == null) return;
        act.runOnUiThread(() -> act.webView.evaluateJavascript(
                "window.__nexusOnAndroidScreenStopped && window.__nexusOnAndroidScreenStopped();",
                null
        ));
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER && filePathCallback != null) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
            return;
        }
        if (requestCode == REQ_INSTALL_UNKNOWN) {
            if (pendingInstallAfterPermission) {
                pendingInstallAfterPermission = false;
                launchApkInstaller();
            }
            return;
        }
        if (requestCode == REQ_SCREEN_CAPTURE) {
            if (resultCode == RESULT_OK && data != null) {
                Intent svc = new Intent(this, ScreenCaptureService.class);
                svc.setAction(ScreenCaptureService.ACTION_START);
                svc.putExtra(ScreenCaptureService.EXTRA_RESULT_CODE, resultCode);
                svc.putExtra(ScreenCaptureService.EXTRA_RESULT_DATA, data);
                svc.putExtra(ScreenCaptureService.EXTRA_MAX_WIDTH, pendingMaxW);
                svc.putExtra(ScreenCaptureService.EXTRA_MAX_HEIGHT, pendingMaxH);
                svc.putExtra(ScreenCaptureService.EXTRA_FPS, pendingFps);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            } else {
                notifyScreenDenied("Permissão de compartilhamento de tela cancelada.");
            }
        }
    }

    private void notifyAndroidUpdateProgress(final int pct, final String error) {
        runOnUiThread(() -> {
            if (webView == null) return;
            String errJs = error == null ? "null" : ("'" + error.replace("'", "\\'") + "'");
            webView.evaluateJavascript(
                    "window.__nexusOnAndroidUpdateProgress && window.__nexusOnAndroidUpdateProgress(" + pct + "," + errJs + ");",
                    null
            );
        });
    }

    private void launchApkInstaller() {
        runOnUiThread(() -> {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
                    pendingInstallAfterPermission = true;
                    Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()));
                    startActivityForResult(permIntent, REQ_INSTALL_UNKNOWN);
                    return;
                }
                Uri apkUri = Uri.parse("content://" + ApkFileProvider.AUTHORITY + "/" + ApkFileProvider.UPDATE_FILE_NAME);
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(installIntent);
            } catch (Exception e) {
                notifyAndroidUpdateProgress(-1, "Erro ao abrir instalador: " + e.getMessage());
            }
        });
    }

    @Override
    public void onBackPressed() {
        if (customFullscreenView != null) {
            if (customViewCallback != null) customViewCallback.onCustomViewHidden();
            return;
        }
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private class NexusAndroidBridge {
        @JavascriptInterface
        public String getServerUrl() {
            return getSavedServerUrl();
        }

        @JavascriptInterface
        public void setServerUrl(String url) {
            saveServerUrl(url);
            runOnUiThread(() -> {
                webView.clearCache(true);
                loadConfiguredServer();
            });
        }

        @JavascriptInterface
        public void clearCacheAndReload() {
            runOnUiThread(() -> {
                webView.clearCache(true);
                loadConfiguredServer();
            });
        }

        @JavascriptInterface
        public void startScreenShare(int maxW, int maxH, int fps) {
            pendingMaxW = maxW;
            pendingMaxH = maxH;
            pendingFps = fps;
            runOnUiThread(() -> {
                try {
                    MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
                    Intent captureIntent = mpm.createScreenCaptureIntent();
                    startActivityForResult(captureIntent, REQ_SCREEN_CAPTURE);
                } catch (Exception e) {
                    notifyScreenDenied("Não foi possível iniciar captura de tela: " + e.getMessage());
                }
            });
        }

        @JavascriptInterface
        public void stopScreenShare() {
            runOnUiThread(() -> {
                Intent svc = new Intent(MainActivity.this, ScreenCaptureService.class);
                svc.setAction(ScreenCaptureService.ACTION_STOP);
                startService(svc);
            });
        }

        @JavascriptInterface
        public void notifyFrameRendered() {
            ScreenCaptureService.markFrameRendered();
        }

        @JavascriptInterface
        public void downloadAndInstallApk(final String apkUrl) {
            new Thread(() -> {
                HttpURLConnection conn = null;
                try {
                    notifyAndroidUpdateProgress(5, null);
                    String currentUrl = apkUrl;
                    for (int redirects = 0; redirects < 5; redirects++) {
                        conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                        conn.setInstanceFollowRedirects(true);
                        conn.setConnectTimeout(15000);
                        conn.setReadTimeout(30000);
                        int code = conn.getResponseCode();
                        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                            currentUrl = conn.getHeaderField("Location");
                            conn.disconnect();
                            continue;
                        }
                        break;
                    }
                    if (conn == null || conn.getResponseCode() < 200 || conn.getResponseCode() >= 300) {
                        notifyAndroidUpdateProgress(-1, "Servidor retornou erro ao baixar APK.");
                        return;
                    }
                    int total = conn.getContentLength();
                    File outFile = new File(getCacheDir(), ApkFileProvider.UPDATE_FILE_NAME);
                    try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(outFile)) {
                        byte[] buf = new byte[8192];
                        int read;
                        long downloaded = 0;
                        while ((read = in.read(buf)) != -1) {
                            out.write(buf, 0, read);
                            downloaded += read;
                            if (total > 0) {
                                int pct = (int) Math.min(99, (downloaded * 100L) / total);
                                notifyAndroidUpdateProgress(pct, null);
                            }
                        }
                    }
                    notifyAndroidUpdateProgress(100, null);
                    launchApkInstaller();
                } catch (Exception e) {
                    notifyAndroidUpdateProgress(-1, "Erro no download: " + e.getMessage());
                } finally {
                    if (conn != null) conn.disconnect();
                }
            }).start();
        }

        @JavascriptInterface
        public void openExternalUrl(String url) {
            runOnUiThread(() -> {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                    startActivity(i);
                } catch (Exception ignored) {
                }
            });
        }
    }
}
