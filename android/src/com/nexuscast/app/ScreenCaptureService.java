package com.nexuscast.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;

public class ScreenCaptureService extends Service {
    public static final String ACTION_START = "com.nexuscast.app.START_CAPTURE";
    public static final String ACTION_STOP = "com.nexuscast.app.STOP_CAPTURE";
    public static final String EXTRA_RESULT_CODE = "result_code";
    public static final String EXTRA_RESULT_DATA = "result_data";
    public static final String EXTRA_MAX_WIDTH = "max_width";
    public static final String EXTRA_MAX_HEIGHT = "max_height";
    public static final String EXTRA_FPS = "fps";

    private static final String CHANNEL_ID = "nexuscast_screen_share";
    private static final int NOTIF_ID = 7701;

    private MediaProjection mediaProjection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private HandlerThread captureThread;
    private Handler captureHandler;
    private long lastFrameTimeMs = 0;
    private long frameIntervalMs = 66;
    private int captureWidth = 720;
    private int captureHeight = 1280;
    private volatile boolean running = false;
    private static volatile boolean frameInFlight = false;
    private static volatile long lastSendMs = 0;

    // Reusable buffers to avoid GC pauses & cut Android CPU usage ~50%
    private Bitmap reusableRawBitmap = null;
    private int reusableRawWidth = 0;
    private final ByteArrayOutputStream reusableJpegStream = new ByteArrayOutputStream(65536);

    public static void markFrameRendered() {
        frameInFlight = false;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_STOP.equals(intent.getAction())) {
            stopCapture();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(intent.getAction())) {
            startAsForeground();

            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, -1);
            Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
            int maxW = intent.getIntExtra(EXTRA_MAX_WIDTH, 1280);
            int maxH = intent.getIntExtra(EXTRA_MAX_HEIGHT, 720);
            int fps = Math.max(8, Math.min(30, intent.getIntExtra(EXTRA_FPS, 20)));
            frameIntervalMs = 1000L / fps;

            if (resultData == null) {
                MainActivity.notifyScreenDenied("Dados de captura ausentes.");
                stopSelf();
                return START_NOT_STICKY;
            }

            try {
                startProjection(resultCode, resultData, maxW, maxH);
                MainActivity.notifyScreenStarted();
            } catch (Exception e) {
                MainActivity.notifyScreenDenied("Erro ao iniciar captura: " + e.getMessage());
                stopCapture();
                stopSelf();
            }
        }
        return START_NOT_STICKY;
    }

    private void startAsForeground() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                    CHANNEL_ID,
                    "Transmissão de Tela NexusCast",
                    NotificationManager.IMPORTANCE_LOW
            );
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(channel);
        }

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);

        Notification notif = builder
                .setContentTitle("NexusCast Ao Vivo")
                .setContentText("Compartilhando sua tela com a sala...")
                .setSmallIcon(R.mipmap.ic_launcher)
                .setOngoing(true)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
            startForeground(NOTIF_ID, notif);
        }
    }

    private void startProjection(int resultCode, Intent resultData, int maxW, int maxH) {
        stopCapture();

        MediaProjectionManager mpm = (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
        mediaProjection = mpm.getMediaProjection(resultCode, resultData);
        if (mediaProjection == null) {
            throw new IllegalStateException("MediaProjection nulo");
        }

        DisplayMetrics metrics = new DisplayMetrics();
        WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        if (wm != null && wm.getDefaultDisplay() != null) {
            wm.getDefaultDisplay().getRealMetrics(metrics);
        } else {
            metrics = getResources().getDisplayMetrics();
        }

        int screenW = Math.max(360, metrics.widthPixels);
        int screenH = Math.max(360, metrics.heightPixels);
        int maxLongSide = Math.max(maxW, maxH);
        int actualLongSide = Math.max(screenW, screenH);
        float scale = actualLongSide > maxLongSide ? ((float) maxLongSide / actualLongSide) : 1.0f;

        // Keep even dimensions for clean video encoding
        captureWidth = Math.max(240, ((int) (screenW * scale)) & ~1);
        captureHeight = Math.max(240, ((int) (screenH * scale)) & ~1);

        captureThread = new HandlerThread("NexusScreenCapture");
        captureThread.start();
        captureHandler = new Handler(captureThread.getLooper());

        // Mandatory callback registration on Android 14+ (API 34+) BEFORE createVirtualDisplay
        mediaProjection.registerCallback(new MediaProjection.Callback() {
            @Override
            public void onStop() {
                stopCapture();
                MainActivity.notifyScreenStopped();
                stopSelf();
            }
        }, captureHandler);

        imageReader = ImageReader.newInstance(captureWidth, captureHeight, PixelFormat.RGBA_8888, 2);
        running = true;

        imageReader.setOnImageAvailableListener(reader -> {
            if (!running) return;
            Image image = null;
            try {
                image = reader.acquireLatestImage();
                if (image == null) return;

                long now = System.currentTimeMillis();
                if (now - lastFrameTimeMs < frameIntervalMs) {
                    return;
                }
                // Backpressure: skip frame if WebView is still painting the previous one (180ms safety timeout)
                if (frameInFlight && (now - lastSendMs) < 180) {
                    return;
                }
                lastFrameTimeMs = now;

                Image.Plane[] planes = image.getPlanes();
                if (planes == null || planes.length == 0) return;
                ByteBuffer buffer = planes[0].getBuffer();
                int pixelStride = planes[0].getPixelStride();
                int rowStride = planes[0].getRowStride();
                int rowPadding = rowStride - pixelStride * captureWidth;

                int paddedWidth = captureWidth + rowPadding / pixelStride;
                if (reusableRawBitmap == null || reusableRawWidth != paddedWidth || reusableRawBitmap.getHeight() != captureHeight) {
                    if (reusableRawBitmap != null) {
                        reusableRawBitmap.recycle();
                    }
                    reusableRawBitmap = Bitmap.createBitmap(paddedWidth, captureHeight, Bitmap.Config.ARGB_8888);
                    reusableRawWidth = paddedWidth;
                }
                reusableRawBitmap.copyPixelsFromBuffer(buffer);

                reusableJpegStream.reset();
                if (paddedWidth != captureWidth) {
                    Bitmap cropped = Bitmap.createBitmap(reusableRawBitmap, 0, 0, captureWidth, captureHeight);
                    cropped.compress(Bitmap.CompressFormat.JPEG, 58, reusableJpegStream);
                    cropped.recycle();
                } else {
                    reusableRawBitmap.compress(Bitmap.CompressFormat.JPEG, 58, reusableJpegStream);
                }

                frameInFlight = true;
                lastSendMs = now;
                String b64 = Base64.encodeToString(reusableJpegStream.toByteArray(), Base64.NO_WRAP);
                MainActivity.deliverScreenFrame(b64, captureWidth, captureHeight);
            } catch (Throwable ignored) {
                frameInFlight = false;
            } finally {
                if (image != null) {
                    try {
                        image.close();
                    } catch (Exception ignored) {
                    }
                }
            }
        }, captureHandler);

        virtualDisplay = mediaProjection.createVirtualDisplay(
                "NexusCastScreen",
                captureWidth,
                captureHeight,
                metrics.densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(),
                null,
                captureHandler
        );
    }

    private void stopCapture() {
        running = false;
        frameInFlight = false;
        if (reusableRawBitmap != null) {
            try { reusableRawBitmap.recycle(); } catch (Exception ignored) {}
            reusableRawBitmap = null;
            reusableRawWidth = 0;
        }
        if (virtualDisplay != null) {
            try { virtualDisplay.release(); } catch (Exception ignored) {}
            virtualDisplay = null;
        }
        if (imageReader != null) {
            try { imageReader.close(); } catch (Exception ignored) {}
            imageReader = null;
        }
        if (mediaProjection != null) {
            try { mediaProjection.stop(); } catch (Exception ignored) {}
            mediaProjection = null;
        }
        if (captureThread != null) {
            try { captureThread.quitSafely(); } catch (Exception ignored) {}
            captureThread = null;
            captureHandler = null;
        }
    }

    @Override
    public void onDestroy() {
        stopCapture();
        super.onDestroy();
    }
}
