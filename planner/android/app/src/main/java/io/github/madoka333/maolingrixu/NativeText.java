package io.github.madoka333.maolingrixu;

import android.content.Context;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;
import java.util.function.UnaryOperator;
import org.json.JSONObject;

/** Local UI preference only. No changes to system locale or scheduler data. */
final class NativeText {
    private static final String KEY = "display-language";
    private static String loaded;
    private static UnaryOperator<String> current = UnaryOperator.identity();

    private NativeText() {}

    static boolean select(Context context, String code) {
        if (!("zh-CN".equals(code) || column(code) >= 0) || code.equals(selected(context))) return false;
        LifeSurfaces.prefs(context).edit().putString(KEY, code).apply();
        return true;
    }

    private static int column(String code) {
        if ("en".equals(code)) return 0;
        if ("ja".equals(code)) return 1;
        if ("de".equals(code)) return 2;
        if ("fr".equals(code)) return 3;
        return -1;
    }

    private static String selected(Context c) {
        return LifeSurfaces.prefs(c).getString(KEY, "zh-CN");
    }

    static Locale locale(Context c) {
        String code = selected(c);
        return column(code) < 0 ? Locale.SIMPLIFIED_CHINESE : Locale.forLanguageTag(code);
    }

    static String get(Context c, String key) {
        return labels(c).apply(key);
    }

    static synchronized UnaryOperator<String> labels(Context c) {
        String code = selected(c);
        if (code.equals(loaded)) return current;
        int index = column(code);
        loaded = code;
        current = UnaryOperator.identity();
        if (index < 0) return current;
        // Keep only the selected column. Never retain a Context or translate a user title.
        try (BufferedReader in = new BufferedReader(new InputStreamReader(
                c.getResources().openRawResource(R.raw.native_i18n), StandardCharsets.UTF_8))) {
            StringBuilder json = new StringBuilder();
            for (String line; (line = in.readLine()) != null; ) json.append(line);
            JSONObject rows = new JSONObject(json.toString());
            Map<String, String> messages = new HashMap<>();
            for (Iterator<String> it = rows.keys(); it.hasNext();) {
                String key = it.next();
                messages.put(key, rows.getJSONArray(key).getString(index));
            }
            current = key -> messages.getOrDefault(key, key);
        } catch (Exception ignored) {
            // A missing translation must not prevent delivery of a reminder.
        }
        return current;
    }
}
