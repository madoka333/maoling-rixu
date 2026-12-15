package io.github.madoka333.maolingrixu;

import android.app.*;
import android.content.*;
import android.net.Uri;
import org.json.*;
import java.text.SimpleDateFormat;
import java.util.*;

/** Read-only native projection. The WebView remains the only business-state writer. */
final class LifeSurfaces {
    static volatile boolean foreground;
    static final String CHANNEL = "maolingrixu-self-check";
    static android.content.SharedPreferences prefs(Context c) { return c.getSharedPreferences("life-surfaces-v1", Context.MODE_PRIVATE); }
    static JSONObject data(Context c) { try { return new JSONObject(prefs(c).getString("projection", "{}")); } catch (Exception e) { return new JSONObject(); } }
    static String day() { return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(new Date()); }
    static boolean id(String value) { return value != null && value.matches("[A-Za-z0-9_-]{1,100}"); }
    static JSONObject routine(Context c, String key) {
        try { JSONArray days = data(c).optJSONArray("days"); if (days == null) return null;
            for (int d = 0; d < days.length(); d++) { JSONArray rows = days.getJSONObject(d).getJSONArray("routines");
                for (int i = 0; i < rows.length(); i++) { JSONObject row = rows.getJSONObject(i); if (key.equals(row.getString("id") + ":" + row.getString("date"))) return row; }
            }
        } catch (Exception ignored) { }
        return null;
    }
    static String sync(Context c, String json) {
        try {
            if (json == null || json.length() > 500000) throw new IllegalArgumentException();
            JSONObject raw = new JSONObject(json), clean = new JSONObject();
            if (raw.getInt("version") != 1) throw new IllegalArgumentException();
            clean.put("version", 1).put("enabled", raw.getBoolean("enabled")).put("reminderEnabled", raw.getBoolean("reminderEnabled"))
                .put("generatedAt", raw.getLong("generatedAt")).put("day", raw.getString("day")).put("primaryRewardId", raw.optString("primaryRewardId", ""));
            JSONArray wishes = raw.getJSONArray("wishes"), safeWishes = new JSONArray(), safeDays = new JSONArray();
            if (wishes.length() > 200 || raw.getJSONArray("days").length() > 8) throw new IllegalArgumentException();
            for (int i = 0; i < wishes.length(); i++) { JSONObject w = wishes.getJSONObject(i);
                if (!id(w.getString("id")) || w.getString("title").length() > 80 || w.getLong("target") <= 0 || w.getLong("earned") < 0) throw new IllegalArgumentException();
                String status = w.optString("status", "active");
                if (!("active".equals(status) || "paused".equals(status) || "achieved".equals(status)
                    || "claimed".equals(status) || "archived".equals(status))) throw new IllegalArgumentException();
                safeWishes.put(new JSONObject().put("id", w.getString("id")).put("title", w.getString("title")).put("target", w.getLong("target")).put("earned", w.getLong("earned")).put("status", status));
            }
            int reminders = 0;
            JSONArray days = raw.getJSONArray("days");
            for (int d = 0; d < days.length(); d++) {
                JSONObject day = days.getJSONObject(d); String date = day.getString("date");
                if (!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) throw new IllegalArgumentException();
                JSONArray rows = day.getJSONArray("routines"), safeRows = new JSONArray();
                if (rows.length() > 200) throw new IllegalArgumentException();
                for (int i = 0; i < rows.length(); i++) { JSONObject row = rows.getJSONObject(i);
                    if (!id(row.getString("id")) || row.getString("title").length() > 80 || !date.equals(row.getString("date")) || row.getLong("endAt") < row.getLong("startAt")
                        || row.getInt("total") < 1 || row.getInt("total") > 100 || row.getInt("done") < 0 || row.getInt("remaining") < 0 || row.getInt("done") + row.getInt("remaining") > row.getInt("total")) throw new IllegalArgumentException();
                    JSONObject safe = new JSONObject();
                    for (String name : new String[]{"id", "title", "date", "startAt", "endAt", "notify", "total", "done", "remaining", "nextTitle"}) safe.put(name, row.get(name));
                    if (safe.getString("nextTitle").length() > 100) throw new IllegalArgumentException();
                    if (safe.getBoolean("notify") && safe.getInt("remaining") > 0 && safe.getLong("endAt") >= System.currentTimeMillis()) reminders++;
                    safeRows.put(safe);
                }
                safeDays.put(new JSONObject().put("date", date).put("routines", safeRows));
            }
            if (reminders > 256) return "{\"ok\":false,\"error\":" + JSONObject.quote(NativeText.get(c, "日常提醒超过256条，请减少日常清单或关闭部分提醒时间")) + "}";
            clean.put("wishes", safeWishes).put("days", safeDays);
            if (!prefs(c).edit().putString("projection", clean.toString()).commit()) throw new IllegalStateException();
            cancel(c);
            restore(c); LifeWidget.refresh(c);
            return "{\"ok\":true}";
        } catch (Exception e) { return "{\"ok\":false,\"error\":" + JSONObject.quote(NativeText.get(c, "桌面摘要未保存")) + "}"; }
    }
    static PendingIntent alarm(Context c, String key) {
        Intent i = new Intent(c, LifeReminderReceiver.class).setAction("io.github.madoka333.maolingrixu.LIFE_REMINDER").setData(Uri.parse("maolingrixu-life://alarm/" + key)).putExtra("key", key);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static PendingIntent open(Context c, String route, String item) {
        Intent i = new Intent(c, MainActivity.class).setAction(Intent.ACTION_VIEW).setData(new Uri.Builder().scheme("maolingrixu-life").authority("open").appendPath(route).appendPath(item).build())
            .putExtra("lifeRoute", route).putExtra("lifeId", item).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    static Set<String> delivered(Context c) { return new HashSet<>(prefs(c).getStringSet("delivered", new HashSet<>())); }
    static void ack(Context c, String key) {
        if (routine(c, key) == null) return;
        Set<String> set = delivered(c); set.add(key);
        if (set.size() > 512) { List<String> keys = new ArrayList<>(set); Collections.sort(keys); set = new HashSet<>(keys.subList(keys.size() - 512, keys.size())); }
        prefs(c).edit().putStringSet("delivered", set).remove("snooze:" + key).apply();
        c.getSystemService(AlarmManager.class).cancel(alarm(c, key)); c.getSystemService(NotificationManager.class).cancel(key, 2);
    }
    static void snooze(Context c, String key) {
        JSONObject row = routine(c, key); if (row == null) return;
        long next = System.currentTimeMillis() + 600000;
        if (next > row.optLong("endAt")) { ack(c, key); return; }
        Set<String> set = delivered(c); set.remove(key);
        prefs(c).edit().putStringSet("delivered", set).putLong("snooze:" + key, next).apply();
        c.getSystemService(NotificationManager.class).cancel(key, 2);
        c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, alarm(c, key));
    }
    static void cancel(Context c) {
        for (String key : prefs(c).getStringSet("alarms", new HashSet<String>())) { c.getSystemService(AlarmManager.class).cancel(alarm(c, key)); c.getSystemService(NotificationManager.class).cancel(key, 2); }
    }
    static void restore(Context c) {
        JSONObject p = data(c); Set<String> keys = new HashSet<>();
        try {
            if (p.optBoolean("enabled") && p.optBoolean("reminderEnabled")) {
                JSONArray days = p.getJSONArray("days");
                for (int d = 0; d < days.length(); d++) { JSONArray rows = days.getJSONObject(d).getJSONArray("routines");
                    for (int i = 0; i < rows.length(); i++) { JSONObject row = rows.getJSONObject(i); String key = row.getString("id") + ":" + row.getString("date");
                        if (!row.getBoolean("notify") || row.getInt("remaining") == 0 || delivered(c).contains(key) || System.currentTimeMillis() > row.getLong("endAt")) continue;
                        long trigger = Math.max(row.getLong("startAt"), prefs(c).getLong("snooze:" + key, 0));
                        // Do not replay hours-old reminders after reboot. The application still shows overdue checks.
                        if (trigger < System.currentTimeMillis() - 15 * 60000) continue;
                        c.getSystemService(AlarmManager.class).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(System.currentTimeMillis() + 1000, trigger), alarm(c, key)); keys.add(key);
                    }
                }
            }
        } catch (Exception ignored) { }
        prefs(c).edit().putStringSet("alarms", keys).apply();
    }
    static void deliver(Context c, String key) {
        JSONObject row = routine(c, key), p = data(c); long now = System.currentTimeMillis();
        if (foreground || row == null || !p.optBoolean("enabled") || !p.optBoolean("reminderEnabled") || delivered(c).contains(key) || row.optInt("remaining") == 0) return;
        long trigger = Math.max(row.optLong("startAt"), prefs(c).getLong("snooze:" + key, 0));
        if (now < trigger || now > row.optLong("endAt") || now > trigger + 15 * 60000) return;
        NotificationManager manager = c.getSystemService(NotificationManager.class);
        manager.createNotificationChannel(new NotificationChannel(CHANNEL, NativeText.get(c, "日常"), NotificationManager.IMPORTANCE_HIGH));
        if (!manager.areNotificationsEnabled()) return;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        if (channel == null || channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return;
        try {
            if (LifeOverlay.show(c, key, row.optString("title"))) { ack(c, key); return; }
            Notification n = new Notification.Builder(c, CHANNEL).setSmallIcon(c.getApplicationInfo().icon).setContentTitle(NativeText.get(c, "到日常时间了"))
                .setContentText(row.optString("title") + " · " + String.format(Locale.ROOT, NativeText.get(c, "剩余 %1$d 项"), row.optInt("remaining"))).setContentIntent(open(c, "routines", row.optString("id")))
                .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).build();
            manager.notify(key, 2, n); ackDeliveredOnly(c, key);
        } catch (Exception ignored) { }
    }
    private static void ackDeliveredOnly(Context c, String key) { Set<String> set = delivered(c); set.add(key); if (set.size() > 512) set.clear(); set.add(key); prefs(c).edit().putStringSet("delivered", set).apply(); }
}
