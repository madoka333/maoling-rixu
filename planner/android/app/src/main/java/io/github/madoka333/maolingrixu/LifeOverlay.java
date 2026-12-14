package io.github.madoka333.maolingrixu;
import java.lang.ref.WeakReference;
import android.content.*;
import android.graphics.Color;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.widget.*;

/** Optional short-lived prompt prototype. No background service or business-state mutation. */
final class LifeOverlay {
    private static WeakReference<View> visible = new WeakReference<>(null);
    static boolean show(Context context, String key, String title) {
        Context c = context.getApplicationContext();
        if (!Settings.canDrawOverlays(c) || !LifeSurfaces.prefs(c).getBoolean("overlay", false) || visible.get() != null) return false;
        try {
            WindowManager wm = c.getSystemService(WindowManager.class);
            LinearLayout box = new LinearLayout(c); box.setOrientation(LinearLayout.VERTICAL); box.setPadding(32, 28, 32, 28); box.setBackgroundColor(Color.rgb(247, 244, 238));
            TextView heading = new TextView(c); heading.setText(c.getString(R.string.overlay_title, title)); heading.setTextSize(19); heading.setTextColor(Color.rgb(35, 35, 35)); box.addView(heading);
            Runnable close = () -> { if (visible.get() == box) { try { wm.removeView(box); } catch (Exception ignored) { } visible.clear(); } };
            for (String label : new String[]{"开始日常", "稍后10分钟", "今天略过提醒", "关闭"}) {
                Button button = new Button(c); button.setText(label); box.addView(button);
                button.setOnClickListener(v -> { try {
                    if (label.equals("开始日常")) LifeSurfaces.open(c, "routines", "").send();
                    if (label.equals("稍后10分钟")) LifeSurfaces.snooze(c, key); else LifeSurfaces.ack(c, key);
                } catch (Exception ignored) { } close.run(); });
            }
            WindowManager.LayoutParams params = new WindowManager.LayoutParams(Math.min(c.getResources().getDisplayMetrics().widthPixels - 48, 960), WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, android.graphics.PixelFormat.TRANSLUCENT);
            params.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL; params.y = 80;
            wm.addView(box, params); visible = new WeakReference<>(box);
            new Handler(Looper.getMainLooper()).postDelayed(close, 30000);
            return true;
        } catch (Exception ignored) { return false; }
    }
}
