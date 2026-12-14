package io.github.madoka333.maolingrixu;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.net.Uri;
import android.webkit.WebView;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** One user-selected document at a time. No broad file access, paths or implicit uploads. */
final class BackupDocuments {
    static final int REQUEST_CODE = 1002;
    private final Activity activity;
    private final WebView webView;
    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private String pendingId;
    private byte[] pendingBytes;
    private volatile boolean closed;

    BackupDocuments(Activity activity, WebView webView) {
        this.activity = activity;
        this.webView = webView;
    }

    // Called on the WebView bridge thread. Check size and strip no fields silently.
    void request(String id, String name, String json) {
        if (closed || id == null || !id.matches("save_[0-9_]{1,60}")) return;
        try {
            if (name == null || !name.matches("MaolingRixu-(mobile|previous)-[0-9-]{10,20}\\.json")
                    || json == null || json.length() > 5_000_000) throw new IllegalArgumentException();
            byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > 5_000_000) throw new IllegalArgumentException();
            JSONObject root = new JSONObject(json);
            JSONObject settings = root.getJSONObject("settings");
            if (!settings.optString("apiKey", "").isEmpty() || !settings.optString("apiBaseUrl", "").isEmpty()
                    || !settings.optString("model", "").isEmpty()) throw new IllegalArgumentException();
            activity.runOnUiThread(() -> choose(id, name, bytes));
        } catch (Exception ignored) {
            activity.runOnUiThread(() -> report(id, "error"));
        }
    }

    private void choose(String id, String name, byte[] bytes) {
        if (closed) return;
        if (pendingId != null) { report(id, "busy"); return; }
        pendingId = id;
        pendingBytes = bytes;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/json")
                .putExtra(Intent.EXTRA_TITLE, name);
        try { activity.startActivityForResult(intent, REQUEST_CODE); }
        catch (RuntimeException ignored) { finish("error"); }
    }

    void result(int code, Intent data) {
        if (closed || pendingId == null || pendingBytes == null) return;
        if (code == Activity.RESULT_CANCELED) { finish("cancelled"); return; }
        Uri uri = data == null ? null : data.getData();
        if (code != Activity.RESULT_OK || uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) {
            finish("error");
            return;
        }
        final byte[] content = pendingBytes;
        pendingBytes = null;
        writer.execute(() -> {
            boolean success = false;
            try (OutputStream stream = activity.getContentResolver().openOutputStream(uri, "wt")) {
                if (stream == null) throw new IOException();
                stream.write(content);
                stream.flush();
                success = true;
            } catch (IOException | RuntimeException ignored) { success = false; }
            String status = success ? "saved" : "error";
            activity.runOnUiThread(() -> finish(status));
        });
    }

    private void finish(String status) {
        String id = pendingId;
        pendingId = null;
        pendingBytes = null;
        report(id, status);
    }

    private void report(String id, String status) {
        if (id == null || closed || activity.isFinishing() || activity.isDestroyed()) return;
        webView.evaluateJavascript("window.RixuBridge&&window.RixuBridge.resolveBackup&&window.RixuBridge.resolveBackup("
                + JSONObject.quote(id) + "," + JSONObject.quote(status) + ")", null);
    }

    void close() {
        closed = true;
        pendingId = null;
        pendingBytes = null;
        writer.shutdown();
    }
}
