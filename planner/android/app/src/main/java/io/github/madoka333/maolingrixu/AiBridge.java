package io.github.madoka333.maolingrixu;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Color;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Attach ONLY to the trusted, packaged local document. Never navigate that WebView to remote pages. */
public final class AiBridge implements AutoCloseable {
    private static final int LIMIT = 1024 * 1024;
    private static final int REQUEST_LIMIT = 2 * 1024 * 1024;
    private static final int COPY_LIMIT = 5_000_000;
    private final Activity activity;
    private final WebView webView;
    private final ReminderBridge reminders;
    private final BackupDocuments backups;
    private final ThreadPoolExecutor workers = new ThreadPoolExecutor(
        2, 2, 0L, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<Runnable>(2));
    private final ScheduledExecutorService deadlines = Executors.newSingleThreadScheduledExecutor();
    private final Set<HttpURLConnection> connections = ConcurrentHashMap.newKeySet();
    private volatile boolean closed;

    public AiBridge(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
        this.reminders = new ReminderBridge(activity);
        this.backups = new BackupDocuments(activity, webView);
    }

    @JavascriptInterface
    public String syncPlanReminders(String json) {
        return closed ? "{\"ok\":false,\"error\":\"CLOSED\"}" : reminders.sync(json);
    }

    @JavascriptInterface public String syncLifeProjection(String json) { return closed ? "{\"ok\":false}" : LifeSurfaces.sync(activity, json); }
    @JavascriptInterface public String deliveredLifeReminders() { return new org.json.JSONArray(LifeSurfaces.delivered(activity)).toString(); }
    @JavascriptInterface public void resetLifeReminders() {
        LifeSurfaces.cancel(activity);
        android.content.SharedPreferences.Editor e = LifeSurfaces.prefs(activity).edit().remove("delivered");
        for (String key : LifeSurfaces.prefs(activity).getAll().keySet()) if (key.startsWith("snooze:")) e.remove(key);
        e.apply();
    }
    @JavascriptInterface public void ackLifeReminder(String key) { if (!closed) LifeSurfaces.ack(activity, key); }
    @JavascriptInterface public void snoozeLifeReminder(String key) { if (!closed) LifeSurfaces.snooze(activity, key); }
    @JavascriptInterface public String toggleLifeOverlay() {
        if (closed) return "{\"enabled\":false}";
        if (LifeSurfaces.prefs(activity).getBoolean("overlay", false)) { LifeSurfaces.prefs(activity).edit().putBoolean("overlay", false).apply(); return "{\"enabled\":false}"; }
        if (!android.provider.Settings.canDrawOverlays(activity)) {
            activity.runOnUiThread(() -> { try { activity.startActivity(new android.content.Intent(android.provider.Settings.ACTION_MANAGE_OVERLAY_PERMISSION, android.net.Uri.parse("package:" + activity.getPackageName()))); } catch (Exception ignored) { } });
            return "{\"enabled\":false,\"needsPermission\":true}";
        }
        boolean enabled = !LifeSurfaces.prefs(activity).getBoolean("overlay", false);
        LifeSurfaces.prefs(activity).edit().putBoolean("overlay", enabled).apply();
        return "{\"enabled\":" + enabled + "}";
    }
    @JavascriptInterface public void testLifeOverlay() { if (!closed) activity.runOnUiThread(() -> LifeOverlay.show(activity, "preview", NativeText.get(activity, "日常提示测试（30秒自动关闭）"))); }
    @JavascriptInterface public void lifeHaptic() {
        if (!closed) activity.runOnUiThread(() -> activity.getWindow().getDecorView().performHapticFeedback(
            android.os.Build.VERSION.SDK_INT >= 30 ? android.view.HapticFeedbackConstants.CONFIRM : android.view.HapticFeedbackConstants.VIRTUAL_KEY));
    }


    @JavascriptInterface
    public void ackPlanReminder(String key) {
        if (!closed) PlanReminders.acknowledge(activity, key);
    }

    @JavascriptInterface
    public String getDeliveredReminderKeys() {
        return closed ? "[]" : PlanReminders.deliveredKeys(activity);
    }

    @JavascriptInterface
    public String requestReminderPermission() {
        return closed ? "{\"ok\":false,\"error\":\"CLOSED\"}" : reminders.requestPermission();
    }

    @JavascriptInterface
    public void saveBackup(String id, String name, String json) {
        if (!closed) backups.request(id, name, json);
    }

    void onBackupResult(int resultCode, android.content.Intent data) {
        if (!closed) backups.result(resultCode, data);
    }

    @JavascriptInterface
    public String protectApiKey(String address, String secret) {
        if (closed) return "";
        try { return DeviceCredentials.protect(address, secret); }
        catch (Exception ignored) { return ""; }
    }

    @JavascriptInterface
    public void postJson(String requestId, String url, String headersJson, String bodyJson) {
        if (closed) return;
        if (requestId == null || requestId.length() > 100) return;
        try {
            if (url == null || url.length() > 2048 || headersJson == null
                || headersJson.length() > 8192 || bodyJson == null
                || bodyJson.getBytes(StandardCharsets.UTF_8).length > REQUEST_LIMIT)
                throw new IllegalArgumentException();
            workers.execute(() -> execute(requestId, url, headersJson, bodyJson));
        } catch (Exception ignored) {
            respond(requestId, false, 0, "", NativeText.get(activity, "请求无效或网络队列已满，请稍后重试"));
        }
    }

    private void execute(String requestId, String address, String headersJson, String bodyJson) {
        HttpURLConnection connection = null;
        ScheduledFuture<?> timeout = null;
        try {
            if (closed) return;
            URL url = CredentialEnvelope.endpoint(address);
            JSONObject headers = new JSONObject(headersJson);
            String authorization = headers.optString("Authorization", "");
            if (headers.has("credentialEnvelope")) {
                if (!authorization.isEmpty()) throw new IllegalArgumentException();
                try { authorization = DeviceCredentials.bearer(address, headers.getString("credentialEnvelope")); }
                catch (Exception ignored) {
                    respond(requestId, false, 0, "", NativeText.get(activity, "无法使用此服务的本机密钥，请在设置中清除后重新填写"));
                    return;
                }
            }
            new JSONObject(bodyJson);
            connection = (HttpURLConnection) url.openConnection();
            connections.add(connection);
            if (closed) return;
            final HttpURLConnection live = connection;
            timeout = deadlines.schedule(live::disconnect, 75, TimeUnit.SECONDS);
            connection.setInstanceFollowRedirects(false); // Never forward the Key to a redirect.
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(60000);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            if (authorization.contains("\r") || authorization.contains("\n"))
                throw new IllegalArgumentException();
            if (!authorization.isEmpty()) connection.setRequestProperty("Authorization", authorization);
            byte[] request = bodyJson.getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(request.length);
            try (OutputStream out = connection.getOutputStream()) { out.write(request); }
            int status = connection.getResponseCode();
            if (connection.getContentLengthLong() > LIMIT) throw new IllegalArgumentException();
            InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream();
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (stream != null) {
                try (InputStream in = stream) {
                    byte[] buffer = new byte[8192];
                    int count;
                    while ((count = in.read(buffer)) != -1) {
                        if (closed || bytes.size() + count > LIMIT) throw new IllegalArgumentException();
                        bytes.write(buffer, 0, count);
                    }
                }
            }
            respond(requestId, status >= 200 && status < 300, status,
                new String(bytes.toByteArray(), StandardCharsets.UTF_8), "");
        } catch (Exception ignored) {
            // Do not log headers, URL credentials, request/response content or provider error bodies.
            respond(requestId, false, 0, "", NativeText.get(activity, "网络请求失败、超时或响应过大，请检查服务"));
        } finally {
            if (timeout != null) timeout.cancel(false);
            if (connection != null) {
                connections.remove(connection);
                connection.disconnect();
            }
        }
    }

    private void respond(String requestId, boolean ok, int status, String body, String error) {
        if (closed) return;
        try {
            JSONObject payload = new JSONObject();
            payload.put("ok", ok); payload.put("status", status);
            payload.put("body", body); payload.put("error", error);
            String js = "window.RixuBridge&&window.RixuBridge.resolve&&window.RixuBridge.resolve("
                + JSONObject.quote(requestId) + "," + payload.toString() + ");";
            final String script = js.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
            activity.runOnUiThread(() -> {
                if (!closed && !activity.isFinishing()) webView.evaluateJavascript(script, null);
            });
        } catch (Exception ignored) { /* Only fixed JSON types are emitted. */ }
    }

    @JavascriptInterface
    public void copyText(String requestId, String text) {
        if (closed || requestId == null || requestId.length() > 100) return;
        if (text == null || text.length() > COPY_LIMIT) { clipboardResult(requestId, false); return; }
        ClipboardManager manager = (ClipboardManager) activity.getSystemService(Context.CLIPBOARD_SERVICE);
        if (manager == null) { clipboardResult(requestId, false); return; }
        activity.runOnUiThread(() -> {
            boolean ok = false;
            if (!closed) {
                try { manager.setPrimaryClip(ClipData.newPlainText(NativeText.get(activity, "猫铃日序"), text)); ok = true; }
                catch (Exception ignored) { /* clipboard unavailable */ }
            }
            clipboardResult(requestId, ok);
        });
    }

    private void clipboardResult(String requestId, boolean ok) {
        String script = "window.RixuBridge&&window.RixuBridge.resolveClipboard&&window.RixuBridge.resolveClipboard("
            + JSONObject.quote(requestId) + "," + ok + ");";
        activity.runOnUiThread(() -> {
            if (!closed && !activity.isFinishing()) webView.evaluateJavascript(script, null);
        });
    }

    @JavascriptInterface
    public void setLanguage(String code) {
        if (!closed && NativeText.select(activity, code)) {
            activity.runOnUiThread(() -> {
                if (!closed) LifeWidget.refresh(activity);
            });
        }
    }

    @JavascriptInterface
    public void setChrome(boolean dark, String canvas) {
        if (closed) return;
        activity.runOnUiThread(() -> {
            if (closed) return;
            int color = canvas != null && canvas.matches("#[0-9a-fA-F]{6}")
                    ? Color.parseColor(canvas) : activity.getColor(dark ? R.color.ground_dark : R.color.ground_light);
            activity.getWindow().setStatusBarColor(color);
            activity.getWindow().setNavigationBarColor(color);
            View decor = activity.getWindow().getDecorView();
            int flags = decor.getSystemUiVisibility();
            int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility(dark ? flags & ~lightFlags : flags | lightFlags);
        });
    }

    @Override
    public void close() {
        closed = true;
        backups.close();
        workers.shutdownNow();
        deadlines.shutdownNow();
        for (HttpURLConnection connection : connections) connection.disconnect();
        connections.clear();
    }
}
