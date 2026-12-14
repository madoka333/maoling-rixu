package io.github.madoka333.maolingrixu;

import android.Manifest;
import android.app.Activity;
import android.os.Build;
import org.json.JSONObject;

final class ReminderBridge {
    static final int PERMISSION_REQUEST = 2041;
    private final Activity activity;
    ReminderBridge(Activity activity) { this.activity = activity; }

    String sync(String json) { return PlanReminders.sync(activity, json); }

    // Invoked exclusively by an explicit UI button, never from sync or Activity startup.
    String requestPermission() {
        if (Build.VERSION.SDK_INT >= 33 && activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            activity.runOnUiThread(() -> {
                if (!activity.isFinishing()) activity.requestPermissions(
                    new String[] { Manifest.permission.POST_NOTIFICATIONS }, PERMISSION_REQUEST);
            });
            return "{\"ok\":true,\"pending\":true}";
        }
        PlanReminders.restore(activity);
        try { return new JSONObject().put("ok", true).put("pending", false)
            .put("granted", true).put("enabled", PlanReminders.enabled(activity)).toString(); }
        catch (Exception ignored) { return "{\"ok\":false,\"error\":\"UNAVAILABLE\"}"; }
    }
}
