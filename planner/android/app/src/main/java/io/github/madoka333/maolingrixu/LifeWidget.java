package io.github.madoka333.maolingrixu;

import android.app.*;
import android.appwidget.*;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.*;
import org.json.*;

public class LifeWidget extends AppWidgetProvider {
  private static final String FLIP = "io.github.madoka333.maolingrixu.WIDGET_FLIP",
      CYCLE = "io.github.madoka333.maolingrixu.WIDGET_CYCLE";

  static void refresh(Context c) {
    AppWidgetManager m = AppWidgetManager.getInstance(c);
    for (Class<?> type : new Class<?>[] {WishWidget.class})
      for (int id : m.getAppWidgetIds(new ComponentName(c, type))) render(c, m, id);
  }

  static String kind(Context c, int id) {
    AppWidgetProviderInfo info = AppWidgetManager.getInstance(c).getAppWidgetInfo(id);
    if (info == null || !c.getPackageName().equals(info.provider.getPackageName())) return null;
    if (WishWidget.class.getName().equals(info.provider.getClassName())) return "wish";
    return null;
  }

  static boolean dark(Context c, String theme) {
    return "dark".equals(theme)
        || !"light".equals(theme)
            && (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                == Configuration.UI_MODE_NIGHT_YES;
  }

  static RemoteViews preview(Context c, int id, String selection, String theme) {
    String kind = kind(c, id);
    JSONObject data = LifeSurfaces.data(c);
    WidgetContent content =
        new WidgetContent(data, kind, selection, LifeSurfaces.day(), System.currentTimeMillis(), NativeText.labels(c));
    boolean dark = dark(c, theme);
    RemoteViews views =
        layout(
            c,
            id,
            R.layout.life_widget_wide,
            data,
            content,
            theme,
            false,
            0,
            orb(content.fraction, "wish".equals(kind), dark));
    views.setTextViewText(R.id.life_updated, NativeText.get(c, "桌面预览 · 轻点进度可翻面"));
    return views;
  }

  static void render(Context c, AppWidgetManager m, int id) {
    String kind = kind(c, id);
    if (kind == null) return;
    android.content.SharedPreferences prefs = LifeSurfaces.prefs(c);
    JSONObject data = LifeSurfaces.data(c);
    WidgetContent content =
        new WidgetContent(
            data,
            kind,
            prefs.getString("widget-item:" + id, ""),
            LifeSurfaces.day(),
            System.currentTimeMillis(), NativeText.labels(c));
    String theme = prefs.getString("widget-theme:" + id, "auto");
    boolean dark = dark(c, theme);
    boolean motion =
        prefs.getBoolean("widget-motion:" + id, true)
            && Settings.Global.getFloat(
                    c.getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1)
                != 0;
    int face = prefs.getInt("widget-face:" + id, 0) == 1 ? 1 : 0;
    Bitmap orb = orb(content.fraction, "wish".equals(kind), dark);
    RemoteViews views;
    if (Build.VERSION.SDK_INT >= 31) {
      Map<SizeF, RemoteViews> sizes = new LinkedHashMap<>();
      sizes.put(
          new SizeF(140, 140),
          layout(c, id, R.layout.life_widget_short, data, content, theme, motion, face, orb));
      sizes.put(
          new SizeF(140, 170),
          layout(c, id, R.layout.life_widget, data, content, theme, motion, face, orb));
      sizes.put(
          new SizeF(280, 160),
          layout(c, id, R.layout.life_widget_wide, data, content, theme, motion, face, orb));
      views = new RemoteViews(sizes);
    } else {
      Bundle options = m.getAppWidgetOptions(id);
      int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 170),
          height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 180);
      views =
          layout(
              c,
              id,
              height < 160
                  ? R.layout.life_widget_short
                  : width >= 280 ? R.layout.life_widget_wide : R.layout.life_widget,
              data,
              content,
              theme,
              motion,
              face,
              orb);
    }
    m.updateAppWidget(id, views);
  }

  private static RemoteViews layout(
      Context c,
      int id,
      int layout,
      JSONObject data,
      WidgetContent content,
      String theme,
      boolean motion,
      int face,
      Bitmap orb) {
    boolean dark = dark(c, theme);
    boolean wish = "wish".equals(content.kind);
    int ink = Color.parseColor(dark ? "#F0F2FE" : "#26314D"),
        muted = Color.parseColor(dark ? "#ADB5CC" : "#69738A");
    int accent =
        Color.parseColor(wish ? (dark ? "#B6C4FF" : "#5066BC") : (dark ? "#9DDCD0" : "#367D76"));
    boolean shortCard = layout == R.layout.life_widget_short;
    if (!motion)
      layout =
          shortCard
              ? R.layout.life_widget_short_still
              : layout == R.layout.life_widget_wide
                  ? R.layout.life_widget_wide_still
                  : R.layout.life_widget_still;
    RemoteViews v = new RemoteViews(c.getPackageName(), layout);
    v.setInt(
        R.id.life_root,
        "setBackgroundResource",
        wish
            ? (dark ? R.drawable.widget_wish_dark : R.drawable.widget_wish_light)
            : (dark ? R.drawable.widget_routine_dark : R.drawable.widget_routine_light));
    v.setTextViewText(R.id.life_label, wish ? NativeText.get(c, "猫铃日序 · 心愿") : NativeText.get(c, "猫铃日序 · 日常"));
    v.setTextColor(R.id.life_label, muted);
    v.setTextViewText(R.id.life_title, content.title);
    v.setTextColor(R.id.life_title, ink);
    String stamp =
        data.optLong("generatedAt") > 0
            ? new java.text.SimpleDateFormat("MM/dd HH:mm", NativeText.locale(c))
                .format(new Date(data.optLong("generatedAt")))
            : NativeText.get(c, "打开更新");
    v.setTextViewText(R.id.life_updated, NativeText.get(c, "轻点进度翻面 ·") + " " + stamp);
    v.setTextColor(R.id.life_updated, muted);
    v.setTextViewText(R.id.life_open, content.cta);
    v.setTextColor(R.id.life_open, dark ? Color.parseColor("#202A40") : Color.WHITE);
    v.setInt(
        R.id.life_open,
        "setBackgroundResource",
        wish
            ? (dark ? R.drawable.widget_button_wish_dark : R.drawable.widget_button_wish)
            : (dark ? R.drawable.widget_button_routine_dark : R.drawable.widget_button_routine));
    v.setInt(R.id.life_config, "setColorFilter", muted);
    v.setInt(R.id.life_cycle, "setColorFilter", accent);
    v.setViewVisibility(R.id.life_cycle, content.choices.size() > 1 ? View.VISIBLE : View.GONE);
    RemoteViews faces = v;
    faces.setTextViewText(R.id.life_value, content.value);
    faces.setTextColor(R.id.life_value, ink);
    faces.setTextViewText(R.id.life_detail, content.detail);
    faces.setTextColor(R.id.life_detail, muted);
    faces.setImageViewBitmap(R.id.life_orb, orb);
    faces.setTextViewText(R.id.life_back_label, content.backLabel);
    faces.setTextColor(R.id.life_back_label, accent);
    faces.setTextViewText(R.id.life_back_value, content.backValue);
    faces.setTextColor(R.id.life_back_value, ink);
    faces.setTextViewText(R.id.life_back_detail, content.backDetail);
    faces.setTextColor(R.id.life_back_detail, muted);
    faces.setDisplayedChild(R.id.life_flipper, face);
    faces.setOnClickPendingIntent(R.id.life_flipper, action(c, id, FLIP));
    faces.setOnClickPendingIntent(R.id.life_orb, action(c, id, FLIP));
    faces.setContentDescription(
        R.id.life_flipper,
        (face == 0
                ? content.value + "，" + content.detail
                : content.backValue + "，" + content.backDetail)
            + NativeText.get(c, "。轻点翻面查看"));
    String route = wish ? "rewards" : "routines";
    v.setOnClickPendingIntent(R.id.life_root, LifeSurfaces.open(c, route, content.selectedId));
    v.setOnClickPendingIntent(R.id.life_open, LifeSurfaces.open(c, route, content.selectedId));
    v.setOnClickPendingIntent(R.id.life_cycle, action(c, id, CYCLE));
    v.setContentDescription(R.id.life_config, NativeText.get(c, "组件外观与显示设置"));
    v.setContentDescription(R.id.life_cycle, wish ? NativeText.get(c, "切换到下一个心愿") : NativeText.get(c, "切换到下一张日常清单"));
    Intent configure =
        new Intent(c, LifeWidgetConfig.class)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
            .setData(Uri.parse("maolingrixu-life://configure/" + id));
    v.setOnClickPendingIntent(
        R.id.life_config,
        PendingIntent.getActivity(
            c, id, configure, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
    if ("auto".equals(theme)) autoPalette(v, content);
    return v;
  }

  private static void autoPalette(RemoteViews v, WidgetContent content) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return;
    v.setInt(R.id.life_root, "setBackgroundResource", R.drawable.widget_wish_auto);
    v.setInt(R.id.life_open, "setBackgroundResource", R.drawable.widget_button_wish_auto);
    for (int id : new int[] {R.id.life_title, R.id.life_value, R.id.life_back_value})
      v.setColorInt(id, "setTextColor", 0xFF26314D, 0xFFF0F2FE);
    for (int id :
        new int[] {R.id.life_label, R.id.life_updated, R.id.life_detail, R.id.life_back_detail})
      v.setColorInt(id, "setTextColor", 0xFF69738A, 0xFFADB5CC);
    v.setColorInt(R.id.life_back_label, "setTextColor", 0xFF5066BC, 0xFFB6C4FF);
    v.setColorInt(R.id.life_open, "setTextColor", Color.WHITE, 0xFF202A40);
    v.setColorInt(R.id.life_config, "setColorFilter", 0xFF69738A, 0xFFADB5CC);
    v.setColorInt(R.id.life_cycle, "setColorFilter", 0xFF5066BC, 0xFFB6C4FF);
    v.setIcon(
        R.id.life_orb,
        "setImageIcon",
        android.graphics.drawable.Icon.createWithBitmap(orb(content.fraction, true, false)),
        android.graphics.drawable.Icon.createWithBitmap(orb(content.fraction, true, true)));
  }

  private static PendingIntent action(Context c, int id, String action) {
    Intent intent =
        new Intent(c, WishWidget.class)
            .setAction(action)
            .setData(
                Uri.parse(
                    "maolingrixu-life://widget/" + id + "/" + (FLIP.equals(action) ? "flip" : "cycle")))
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
    return PendingIntent.getBroadcast(
        c, id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  @Override
  public void onReceive(Context c, Intent intent) {
    super.onReceive(c, intent);
    if (!FLIP.equals(intent.getAction()) && !CYCLE.equals(intent.getAction())) return;
    int id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, -1);
    String kind = kind(c, id);
    if (kind == null) return;
    android.content.SharedPreferences p = LifeSurfaces.prefs(c);
    android.content.SharedPreferences.Editor e =
        p.edit().putInt("widget-face:" + id, 1 - (p.getInt("widget-face:" + id, 0) == 1 ? 1 : 0));
    if (CYCLE.equals(intent.getAction())) {
      WidgetContent content =
          new WidgetContent(
              LifeSurfaces.data(c),
              kind,
              p.getString("widget-item:" + id, ""),
              LifeSurfaces.day(),
              System.currentTimeMillis(), NativeText.labels(c));
      if (content.choices.size() < 2) return;
      e.putString("widget-item:" + id, content.nextId());
    }
    if (e.commit()) render(c, AppWidgetManager.getInstance(c), id);
  }

  @Override
  public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
    for (int id : ids) render(c, m, id);
  }

  @Override
  public void onAppWidgetOptionsChanged(Context c, AppWidgetManager m, int id, Bundle options) {
    render(c, m, id);
  }

  @Override
  public void onDeleted(Context c, int[] ids) {
    android.content.SharedPreferences.Editor e = LifeSurfaces.prefs(c).edit();
    for (int id : ids)
      for (String key :
          new String[] {
            "widget-kind:", "widget-item:", "widget-theme:", "widget-motion:", "widget-face:"
          }) e.remove(key + id);
    e.apply();
  }

  private static Bitmap orb(double fraction, boolean wish, boolean dark) {
    Bitmap bitmap = Bitmap.createBitmap(192, 192, Bitmap.Config.ARGB_8888);
    Canvas canvas = new Canvas(bitmap);
    Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
    int a =
        Color.parseColor(wish ? (dark ? "#ACBEFF" : "#667FCC") : (dark ? "#9FDFCE" : "#54A89A"));
    p.setColor(a);
    p.setAlpha(dark ? 20 : 17);
    canvas.drawCircle(96, 96, 88, p);
    p.setAlpha(255);
    p.setStyle(Paint.Style.STROKE);
    p.setStrokeWidth(9);
    p.setStrokeCap(Paint.Cap.ROUND);
    p.setColor(dark ? 0x26FFFFFF : 0x12556490);
    canvas.drawCircle(96, 96, 72, p);
    if (fraction > 0) {
      p.setAlpha(255);
      p.setShader(
          new SweepGradient(96, 96, new int[] {a, wish ? 0xFFC5A8DD : 0xFFB2DCC3, a}, null));
      canvas.save();
      canvas.rotate(-90, 96, 96);
      canvas.drawArc(24, 24, 168, 168, 0, (float) (fraction * 360), false, p);
      canvas.restore();
      p.setShader(null);
    }
    p.setColor(a);
    p.setStrokeWidth(7);
    p.setStrokeJoin(Paint.Join.ROUND);
    if (wish) {
      Path star = new Path();
      for (int i = 0; i < 8; i++) {
        double angle = -Math.PI / 2 + i * Math.PI / 4;
        float radius = i % 2 == 0 ? 30 : 11;
        float x = 96 + (float) Math.cos(angle) * radius, y = 96 + (float) Math.sin(angle) * radius;
        if (i == 0) star.moveTo(x, y);
        else star.lineTo(x, y);
      }
      star.close();
      canvas.drawPath(star, p);
    } else {
      Path check = new Path();
      check.moveTo(74, 96);
      check.lineTo(90, 112);
      check.lineTo(120, 79);
      canvas.drawPath(check, p);
    }
    p.setStyle(Paint.Style.FILL);
    p.setAlpha(155);
    canvas.drawCircle(160, 38, 5, p);
    p.setAlpha(95);
    canvas.drawCircle(27, 147, 3, p);
    return bitmap;
  }
}
