package io.github.madoka333.maolingrixu;

import android.app.*;
import android.appwidget.*;
import android.content.*;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import java.util.*;
import org.json.*;

/** Saves only the presentation preferences belonging to this widget instance. */
public final class LifeWidgetConfig extends Activity {
  private int ink, muted, accent, surface;

  private void preview(FrameLayout frame, int id, String selection, String theme) {
    try {
      View view = LifeWidget.preview(this, id, selection, theme).apply(this, frame);
      disablePreviewClicks(view);
      frame.removeAllViews();
      frame.addView(view, new FrameLayout.LayoutParams(-1, -1));
    } catch (RuntimeException ignored) {
      /* Configuration remains usable if a host feature is unavailable. */
    }
  }

  private void disablePreviewClicks(View view) {
    view.setOnClickListener(null);
    view.setClickable(false);
    view.setFocusable(false);
    if (view instanceof ViewGroup)
      for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++)
        disablePreviewClicks(((ViewGroup) view).getChildAt(i));
  }

  private int dp(float v) {
    return (int) (v * getResources().getDisplayMetrics().density + .5f);
  }

  private GradientDrawable rounded(int color, int radius) {
    GradientDrawable d = new GradientDrawable();
    d.setColor(color);
    d.setCornerRadius(dp(radius));
    return d;
  }

  private TextView text(String value, int size, int color) {
    TextView v = new TextView(this);
    v.setText(value);
    v.setTextSize(size);
    v.setTextColor(color);
    return v;
  }

  private void heading(LinearLayout parent, String title, String subtitle) {
    TextView h = text(title, 16, ink);
    h.setTypeface(null, Typeface.BOLD);
    LinearLayout.LayoutParams hp = new LinearLayout.LayoutParams(-1, -2);
    hp.topMargin = dp(24);
    hp.bottomMargin = dp(6);
    parent.addView(h, hp);
    if (subtitle != null) {
      TextView p = text(subtitle, 12, muted);
      p.setLineSpacing(dp(3), 1);
      parent.addView(p);
    }
  }

  @Override
  public void onCreate(Bundle saved) {
    super.onCreate(saved);
    setResult(RESULT_CANCELED);
    int widgetId =
        getIntent()
            .getIntExtra(
                AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
    String kind = LifeWidget.kind(this, widgetId);
    if (kind == null) {
      finish();
      return;
    }
    android.content.SharedPreferences prefs = LifeSurfaces.prefs(this);
    boolean dark = LifeWidget.dark(this, prefs.getString("widget-theme:" + widgetId, "auto"));
    boolean wish = "wish".equals(kind);
    ink = Color.parseColor(dark ? "#F0F2FE" : "#26314D");
    muted = Color.parseColor(dark ? "#ADB5CC" : "#69738A");
    accent = Color.parseColor(dark ? "#B6C4FF" : "#586CC0");
    surface = Color.parseColor(dark ? "#29334A" : "#F4F6FC");
    int ground = Color.parseColor(dark ? "#1C2436" : "#FBFCFF");
    getWindow().setStatusBarColor(ground);
    getWindow().setNavigationBarColor(ground);
    getWindow()
        .getDecorView()
        .setSystemUiVisibility(
            dark
                ? 0
                : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setBackgroundColor(ground);
    root.setPadding(dp(22), dp(16), dp(22), dp(20));
    setContentView(root);
    LinearLayout top = new LinearLayout(this);
    top.setGravity(Gravity.CENTER_VERTICAL);
    TextView brand = text(NativeText.get(this, "猫铃日序 / 桌面"), 12, muted);
    top.addView(brand, new LinearLayout.LayoutParams(0, -2, 1));
    TextView cancel = text(NativeText.get(this, "取消"), 14, accent);
    cancel.setGravity(Gravity.CENTER);
    cancel.setOnClickListener(v -> finish());
    top.addView(cancel, new LinearLayout.LayoutParams(-2, dp(48)));
    root.addView(top);
    TextView title = text(NativeText.get(this, "桌面上的小确幸"), 27, ink);
    title.setTypeface(null, Typeface.BOLD);
    root.addView(title);
    TextView intro = text(wish ? NativeText.get(this, "让喜欢的事，有一点点靠近。") : NativeText.get(this, "给日常留一点温柔的秩序。"), 14, muted);
    intro.setPadding(0, dp(8), 0, dp(12));
    root.addView(intro);
    ScrollView scroll = new ScrollView(this);
    scroll.setFillViewport(false);
    root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
    LinearLayout body = new LinearLayout(this);
    body.setOrientation(LinearLayout.VERTICAL);
    body.setPadding(0, 0, 0, dp(12));
    scroll.addView(body);
    FrameLayout preview = new FrameLayout(this);
    body.addView(preview, new LinearLayout.LayoutParams(-1, dp(190)));
    heading(body, NativeText.get(this, "卡片外观"), NativeText.get(this, "每张组件都可以有自己的颜色。跟随系统会随深浅模式切换。"));
    RadioGroup themes = new RadioGroup(this);
    themes.setOrientation(LinearLayout.HORIZONTAL);
    String[] themeKeys = {"auto", "light", "dark"}, themeNames = {NativeText.get(this, "跟随系统"), NativeText.get(this, "浅色"), NativeText.get(this, "深色")};
    Map<Integer, String> themeValues = new HashMap<>();
    for (int i = 0; i < 3; i++) {
      RadioButton b = new RadioButton(this);
      b.setId(View.generateViewId());
      b.setText(themeNames[i]);
      b.setTextSize(12);
      b.setTextColor(ink);
      b.setButtonTintList(ColorStateList.valueOf(accent));
      themes.addView(b, new RadioGroup.LayoutParams(0, dp(48), 1));
      themeValues.put(b.getId(), themeKeys[i]);
      if (themeKeys[i].equals(prefs.getString("widget-theme:" + widgetId, "auto")))
        themes.check(b.getId());
    }
    body.addView(themes);
    LinearLayout motionBox = new LinearLayout(this);
    motionBox.setOrientation(LinearLayout.VERTICAL);
    motionBox.setPadding(dp(14), dp(10), dp(14), dp(12));
    motionBox.setBackground(rounded(surface, 18));
    Switch motion = new Switch(this);
    motion.setText(NativeText.get(this, "轻动效"));
    motion.setTextSize(15);
    motion.setTextColor(ink);
    motion.setChecked(prefs.getBoolean("widget-motion:" + widgetId, true));
    motion.setThumbTintList(ColorStateList.valueOf(accent));
    motionBox.addView(motion, new LinearLayout.LayoutParams(-1, dp(42)));
    motionBox.addView(text(NativeText.get(this, "轻点进度翻面看详情；切换内容时轻轻滑动。关闭后直接切换，也尊重系统的动画关闭设置。"), 12, muted));
    body.addView(motionBox);
    heading(body, wish ? NativeText.get(this, "显示哪个心愿") : NativeText.get(this, "显示哪张日常清单"), NativeText.get(this, "轻点卡片中间查看另一面；底部箭头可切换其他内容。"));
    WidgetContent content =
        new WidgetContent(
            LifeSurfaces.data(this), kind, "", LifeSurfaces.day(), System.currentTimeMillis(), NativeText.labels(this));
    List<String> labels = new ArrayList<>(), ids = new ArrayList<>();
    labels.add(wish ? NativeText.get(this, "始终显示当前心愿") : NativeText.get(this, "自动显示今日日常"));
    ids.add("");
    for (JSONObject row : wish ? Collections.<JSONObject>emptyList() : content.choices) {
      labels.add(row.optString("title"));
      ids.add(row.optString("id"));
    }
    String current = wish ? "" : prefs.getString("widget-item:" + widgetId, "");
    if (!ids.contains(current)) {
      labels.add(NativeText.get(this, "保留当前选择（今日暂无内容）"));
      ids.add(current);
    }
    RadioGroup choices = new RadioGroup(this);
    Map<Integer, String> itemValues = new HashMap<>();
    for (int i = 0; i < labels.size(); i++) {
      RadioButton b = new RadioButton(this);
      b.setId(View.generateViewId());
      b.setText(labels.get(i));
      b.setTextSize(14);
      b.setTextColor(ink);
      b.setButtonTintList(ColorStateList.valueOf(accent));
      b.setPadding(dp(10), dp(10), dp(12), dp(10));
      b.setMinHeight(dp(56));
      b.setMaxLines(2);
      RadioGroup.LayoutParams bp = new RadioGroup.LayoutParams(-1, -2);
      bp.topMargin = dp(6);
      choices.addView(b, bp);
      b.setBackground(rounded(surface, 14));
      itemValues.put(b.getId(), ids.get(i));
      if (ids.get(i).equals(current)) choices.check(b.getId());
    }
    body.addView(choices);
    Runnable updatePreview =
        () ->
            preview(
                preview,
                widgetId,
                itemValues.get(choices.getCheckedRadioButtonId()),
                themeValues.get(themes.getCheckedRadioButtonId()));
    themes.setOnCheckedChangeListener((group, checked) -> updatePreview.run());
    choices.setOnCheckedChangeListener((group, checked) -> updatePreview.run());
    updatePreview.run();
    TextView note = text(NativeText.get(this, "完成确认与积分保存会在应用中进行。"), 12, muted);
    note.setPadding(0, dp(18), 0, dp(14));
    body.addView(note);
    Button save = new Button(this);
    save.setText(NativeText.get(this, "保存到桌面"));
    save.setAllCaps(false);
    save.setTextSize(15);
    save.setMinHeight(dp(52));
    save.setAllCaps(false);
    save.setTextColor(dark ? Color.parseColor("#202A40") : Color.WHITE);
    save.setBackground(rounded(accent, 18));
    LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(-1, -2);
    sp.topMargin = dp(12);
    root.addView(save, sp);
    save.setOnClickListener(
        v -> {
          String item = itemValues.get(choices.getCheckedRadioButtonId()),
              theme = themeValues.get(themes.getCheckedRadioButtonId());
          if (item == null || theme == null) return;
          if (!prefs
              .edit()
              .putString("widget-kind:" + widgetId, kind)
              .putString("widget-item:" + widgetId, item)
              .putString("widget-theme:" + widgetId, theme)
              .putBoolean("widget-motion:" + widgetId, motion.isChecked())
              .putInt("widget-face:" + widgetId, 0)
              .commit()) {
            Toast.makeText(this, NativeText.get(this, "未能保存，请重试"), Toast.LENGTH_SHORT).show();
            return;
          }
          LifeWidget.render(this, AppWidgetManager.getInstance(this), widgetId);
          setResult(
              RESULT_OK, new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId));
          finish();
        });
  }
}
