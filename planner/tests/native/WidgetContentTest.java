package io.github.madoka333.maolingrixu;

import org.json.*;

/**
 * Host-side tests of the native presentation model, using JSON-java as the Android JSON substitute.
 */
public final class WidgetContentTest {
  private static int assertions;

  private static void eq(Object actual, Object expected) {
    assertions++;
    if (!java.util.Objects.equals(actual, expected))
      throw new AssertionError(actual + " != " + expected);
  }

  private static JSONObject wish(String id, long earned, long target) {
    return new JSONObject()
        .put("id", id)
        .put("title", id)
        .put("earned", earned)
        .put("target", target);
  }

  private static JSONObject routine(
      String id, String date, long start, long end, int done, int remaining) {
    return new JSONObject()
        .put("id", id)
        .put("title", id + date)
        .put("date", date)
        .put("startAt", start)
        .put("endAt", end)
        .put("total", 4)
        .put("done", done)
        .put("remaining", remaining)
        .put("nextTitle", "下一步");
  }

  private static JSONObject day(String date, JSONObject... rows) {
    return new JSONObject().put("date", date).put("routines", new JSONArray(rows));
  }

  private static WidgetContent model(JSONObject data, String kind, String selection, long now) {
    return new WidgetContent(data, kind, selection, "2026-11-06", now);
  }

  public static void main(String[] args) {
    JSONObject data =
        new JSONObject()
            .put("enabled", false)
            .put("primaryRewardId", "b")
            .put("wishes", new JSONArray().put(wish("a", 24000, 100000)).put(wish("b", 1, 100000)))
            .put("days", new JSONArray());
    WidgetContent c = model(data, "wish", "", 100);
    eq(c.choices.size(), 0);
    eq(c.cta, "开启心愿与日常");
    data.put("enabled", true);
    c = model(data, "wish", "", 100);
    eq(c.selectedId, "b");
    eq(c.value, "<1%");
    eq(c.nextId(), "a");
    c = model(data, "wish", "a", 100);
    eq(c.value, "24%");
    eq(c.detail, "240 / 1000 分");
    eq(c.backValue, "还差 760 分");
    JSONObject localized = wish("心愿已实现", 24000, 100000);
    WidgetContent english = new WidgetContent(
        new JSONObject().put("enabled", true).put("wishes", new JSONArray().put(localized)),
        "wish", "", "2026-11-06", 100,
        key -> {
          if (key.equals("心愿已实现")) return "Fulfilled";
          if (key.equals("还差 %1$s 分")) return "%1$s pts left";
          if (key.equals("%1$s / %2$s 分")) return "%1$s / %2$s pts";
          return key;
        });
    eq(english.title, "心愿已实现");
    eq(english.detail, "240 / 1000 pts");
    eq(english.backValue, "760 pts left");
    eq(c.nextId(), "b");
    c = model(data, "wish", "deleted", 100);
    eq(c.selectedId, "");
    eq(c.nextId(), "a");
    data.getJSONArray("wishes").put(wish("c", 200000, 100000));
    c = model(data, "wish", "c", 100);
    eq(c.fraction, 1.0);
    eq(c.value, "100%");
    eq(c.backValue, "可以奖励自己了");
    JSONObject current = wish("current", 250, 1000).put("status", "active");
    JSONObject single =
        new JSONObject()
            .put("enabled", true)
            .put("primaryRewardId", "current")
            .put("wishes", new JSONArray().put(current));
    c = model(single, "wish", "old-merged-wish", 100);
    eq(c.selectedId, "current");
    eq(c.value, "25%");
    eq(c.nextId(), "current");
    current.put("earned", 1000).put("status", "achieved");
    c = model(single, "wish", "", 100);
    eq(c.cta, "记录心愿实现  ↗");
    eq(c.backLabel, "心愿已达成");
    current.put("status", "claimed");
    c = model(single, "wish", "", 100);
    eq(c.cta, "开启下个心愿  ↗");
    eq(c.backValue, "下一份期待，从 0 开始");
    current.put("status", "paused");
    c = model(single, "wish", "", 100);
    eq(c.cta, "打开当前心愿  ↗");
    eq(WidgetContent.number(1), "0.01");
    eq(WidgetContent.number(120), "1.2");
    eq(WidgetContent.number(1000000000L), "10000000");
    data.put(
        "days",
        new JSONArray()
            .put(day("2026-11-05", routine("night", "2026-11-05", 0, 100, 1, 3)))
            .put(
                day(
                    "2026-11-06",
                    routine("night", "2026-11-06", 101, 300, 0, 4),
                    routine("daily", "2026-11-06", 0, 300, 2, 1)))
            .put(day("2026-11-07", routine("future", "2026-11-07", 301, 600, 0, 4))));
    String before = data.toString();
    c = model(data, "routine", "", 100);
    eq(c.choices.size(), 2);
    eq(c.title, "night2026-11-05");
    eq(c.value, "1/4");
    eq(c.backValue, "下一步");
    eq(c.nextId(), "daily");
    c = model(data, "routine", "", 101);
    eq(c.choices.size(), 2);
    eq(c.title, "night2026-11-06");
    eq(c.value, "0/4");
    c = model(data, "routine", "daily", 101);
    eq(c.value, "2/4");
    eq(c.detail, "还有 1 件小事");
    eq(c.nextId(), "night");
    eq(data.toString(), before);
    data.put(
        "days",
        new JSONArray().put(day("2026-11-05", routine("ended", "2026-11-05", 0, 99, 1, 3))));
    c = model(data, "routine", "", 100);
    eq(c.choices.size(), 0);
    eq(c.cta, "更新今日日常  ↗");
    data.put(
        "days",
        new JSONArray().put(day("2026-11-06", routine("skipped", "2026-11-06", 0, 300, 2, 0))));
    c = model(data, "routine", "", 100);
    eq(c.detail, "今天的流程已结束");
    eq(c.cta, "回看今日  ↗");
    System.out.println("PASS native widget content: " + assertions + " assertions");
  }
}
