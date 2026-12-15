package io.github.madoka333.maolingrixu;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.Set;

/** Only a bounded, minimal schedule snapshot lives here. No access to WebView storage. */
final class PlanReminders {
    static final String CHANNEL = "plan_reminders_v1";
    private static final String PREFS = "plan_reminders_v1";
    private static final int LIMIT = 256;
    private static volatile boolean foreground;
    static void setForeground(boolean value) { foreground = value; }
    static synchronized String deliveredKeys(Context context) {
        JSONArray keys = new JSONArray();
        for (String key : prefs(context).getStringSet("delivered", new HashSet<>())) {
            if (keys.length() >= 512) break;
            keys.put(key);
        }
        return keys.toString();
    }
    private static final long DAY = 86400000L;
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }
    static void channel(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, NativeText.get(context, "计划提醒"), NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription(NativeText.get(context, "即将开始的未完成计划；时间可能因系统省电策略延迟"));
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        manager.createNotificationChannel(channel);
    }
    static boolean enabled(Context context) {
        channel(context);
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
            && manager.areNotificationsEnabled()
            && manager.getNotificationChannel(CHANNEL).getImportance() != NotificationManager.IMPORTANCE_NONE;
    }
    private static JSONArray stored(Context context) {
        try { return new JSONArray(prefs(context).getString("snapshot", "[]")); }
        catch (Exception ignored) { return new JSONArray(); }
    }
    private static PendingIntent alarmIntent(Context context, String key) {
        Intent intent = new Intent(context, PlanReminderReceiver.class)
            .setAction("io.github.madoka333.maolingrixu.PLAN_REMINDER")
            .setData(new Uri.Builder().scheme("maolingrixu-reminder").authority("alarm").appendPath(key).build());
        return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }
    private static JSONObject clean(JSONObject row) throws Exception {
        String id = row.getString("id"), date = row.getString("date"), start = row.getString("start");
        String title = row.getString("title");
        if (!id.matches("pl_[A-Za-z0-9_-]{1,96}") || !date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")
            || !start.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
            || title.trim().isEmpty() || title.codePointCount(0, title.length()) > 80) throw new IllegalArgumentException();
        LocalDate day = LocalDate.parse(date);
        if (day.getYear() < 1000 || day.getYear() > 9999) throw new IllegalArgumentException();
        String key = id + "/" + date + "/" + start;
        if (!key.equals(row.getString("key"))) throw new IllegalArgumentException();
        Object rawStart = row.get("startAt"), rawTrigger = row.get("triggerAt");
        if (!(rawStart instanceof Number) || !(rawTrigger instanceof Number)) throw new IllegalArgumentException();
        long startAt = row.getLong("startAt"), triggerAt = row.getLong("triggerAt");
        if (((Number) rawStart).doubleValue() != startAt || ((Number) rawTrigger).doubleValue() != triggerAt
            || startAt - triggerAt < 0 || startAt - triggerAt > DAY || (startAt - triggerAt) % 60000 != 0)
            throw new IllegalArgumentException();
        long localStart = day.atTime(LocalTime.parse(start)).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        if (localStart != startAt) throw new IllegalArgumentException();
        return new JSONObject().put("id", id).put("date", date).put("start", start).put("title", title)
            .put("key", key).put("startAt", startAt).put("triggerAt", triggerAt);
    }
    static synchronized String sync(Context context, String json) {
        try {
            if (json == null || json.length() > 160000) throw new IllegalArgumentException();
            JSONObject payload = new JSONObject(json);
            if (!Integer.valueOf(1).equals(payload.get("version"))) throw new IllegalArgumentException();
            JSONArray rows = payload.getJSONArray("reminders"), next = new JSONArray();
            if (rows.length() > LIMIT) throw new IllegalArgumentException();
            Set<String> keys = new HashSet<>();
            long now = System.currentTimeMillis();
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = clean(rows.getJSONObject(i));
                if (!keys.add(row.getString("key")) || row.getLong("startAt") > now + 31 * DAY) throw new IllegalArgumentException();
                if (row.getLong("startAt") >= now) next.put(row);
            }
            JSONArray old = stored(context);
            // Save first: malformed input or a failed disk write leaves the old schedule intact.
            if (!prefs(context).edit().putString("snapshot", next.toString()).commit())
                return "{\"ok\":false,\"error\":\"PERSIST_FAILED\"}";
            cancel(context, old);
            schedule(context, next);
            return new JSONObject().put("ok", true).put("count", next.length()).put("enabled", enabled(context)).toString();
        } catch (Exception ignored) { return "{\"ok\":false,\"error\":\"INVALID_OR_UNAVAILABLE\"}"; }
    }
    private static void cancel(Context context, JSONArray rows) throws Exception {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        NotificationManager notifications = context.getSystemService(NotificationManager.class);
        for (int i = 0; i < rows.length(); i++) {
            String key = rows.getJSONObject(i).getString("key");
            alarms.cancel(alarmIntent(context, key));
            notifications.cancel(key, 1);
        }
    }
    private static void schedule(Context context, JSONArray rows) throws Exception {
        channel(context);
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        Set<String> delivered = prefs(context).getStringSet("delivered", new HashSet<>());
        long now = System.currentTimeMillis();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            String key = row.getString("key");
            if (row.getLong("startAt") < now || delivered.contains(key)) continue;
            // Intentionally inexact: no exact-alarm permission or full-screen activity launches.
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, Math.max(now + 1000, row.getLong("triggerAt")), alarmIntent(context, key));
        }
    }
    static synchronized void restore(Context context) {
        try {
            JSONArray rows = stored(context), next = new JSONArray();
            cancel(context, rows);
            long now = System.currentTimeMillis();
            for (int i = 0; i < rows.length() && i < LIMIT; i++) {
                JSONObject row = rows.getJSONObject(i);
                long lead = row.getLong("startAt") - row.getLong("triggerAt");
                long start = LocalDate.parse(row.getString("date")).atTime(LocalTime.parse(row.getString("start")))
                    .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
                row.put("startAt", start).put("triggerAt", start - lead);
                row = clean(row);
                if (start >= now && start <= now + 31 * DAY) next.put(row);
            }
            if (prefs(context).edit().putString("snapshot", next.toString()).commit()) schedule(context, next);
        } catch (Exception ignored) { /* A damaged snapshot must not crash boot. Host can resync. */ }
    }
    private static void remember(Context context, String key) throws Exception {
        JSONArray history;
        try { history = new JSONArray(prefs(context).getString("history", "[]")); }
        catch (Exception ignored) { history = new JSONArray(); }
        history.put(key);
        JSONArray bounded = new JSONArray();
        Set<String> delivered = new HashSet<>();
        for (int i = Math.max(0, history.length() - 512); i < history.length(); i++) {
            String value = history.getString(i); bounded.put(value); delivered.add(value);
        }
        prefs(context).edit().putStringSet("delivered", delivered).putString("history", bounded.toString()).apply();
    }
    // 前台对话框成功后确认此 occurrence；取消同键系统提醒，保持两渠道一致。
    static synchronized void acknowledge(Context context, String key) {
        if (key == null || !key.matches("pl_[A-Za-z0-9_-]{1,96}/[0-9]{4}-[0-9]{2}-[0-9]{2}/(?:[01][0-9]|2[0-3]):[0-5][0-9]")) return;
        try {
            if (!prefs(context).getStringSet("delivered", new HashSet<>()).contains(key)) remember(context, key);
            context.getSystemService(AlarmManager.class).cancel(alarmIntent(context, key));
            context.getSystemService(NotificationManager.class).cancel(key, 1);
        } catch (Exception ignored) { /* 存储或系统服务不可用时仍由前台内存去重。 */ }
    }
    static synchronized void deliver(Context context, String key) {
        try {
            // 前台由 WebView 弹窗负责；不标记已提醒，避免吞掉前台回调。
            if (foreground || key == null || !enabled(context)) return;
            JSONArray rows = stored(context);
            Set<String> delivered = new HashSet<>(prefs(context).getStringSet("delivered", new HashSet<>()));
            if (delivered.contains(key)) return;
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = clean(rows.getJSONObject(i));
                if (!key.equals(row.getString("key"))) continue; // Stale canceled broadcasts cannot deliver.
                long now = System.currentTimeMillis(), start = row.getLong("startAt");
                if (now < row.getLong("triggerAt") || now > start + 15 * 60000) return;
                Intent open = new Intent(context, MainActivity.class).setAction(Intent.ACTION_VIEW)
                    .setData(new Uri.Builder().scheme("maolingrixu-reminder").authority("open").appendPath(key).build())
                    .putExtra("reminderId", row.getString("id")).putExtra("reminderDate", row.getString("date"))
                    .putExtra("reminderStart", row.getString("start")).putExtra("reminderKey", key)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                PendingIntent click = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification notification = new Notification.Builder(context, CHANNEL)
                    .setSmallIcon(context.getApplicationInfo().icon).setContentTitle(NativeText.get(context, "计划提醒"))
                    .setContentText(row.getString("title") + " · " + String.format(java.util.Locale.ROOT, NativeText.get(context, "%1$s 开始"), row.getString("start")))
                    .setVisibility(Notification.VISIBILITY_PRIVATE).setAutoCancel(true).setContentIntent(click).build();
                context.getSystemService(NotificationManager.class).notify(key, 1, notification);
                remember(context, key);
                return;
            }
        } catch (Exception ignored) { /* Notifications disabled or OS service unavailable; no payload logging. */ }
    }
}
