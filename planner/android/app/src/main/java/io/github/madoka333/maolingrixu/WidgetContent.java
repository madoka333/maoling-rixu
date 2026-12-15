package io.github.madoka333.maolingrixu;

import java.util.*;
import java.util.function.UnaryOperator;
import org.json.*;

/** Presentation only: never writes task completion or reward balances. */
final class WidgetContent {
  final List<JSONObject> choices = new ArrayList<>();
  final String kind;
  String selectedId = "", title, value = "—", detail, backLabel, backValue, backDetail, cta;
  double fraction;

  WidgetContent(JSONObject data, String kind, String selection, String day, long now) {
    this(data, kind, selection, day, now, UnaryOperator.identity());
  }

  WidgetContent(JSONObject data, String kind, String selection, String day, long now,
      UnaryOperator<String> label) {
    this.kind = kind;
    boolean wish = "wish".equals(kind);
    title = wish ? label.apply("给心愿一点进度") : label.apply("把日常慢慢做好");
    detail = wish ? label.apply("每次完成，都更近一点") : label.apply("照顾自己，从一件小事开始");
    backLabel = wish ? label.apply("写下一个心愿") : label.apply("留一点时间给自己");
    backValue = wish ? label.apply("下一份期待") : label.apply("今天的小日常");
    backDetail = wish ? label.apply("想买的东西，或想做的事") : label.apply("护肤、早起，按自己的节奏");
    cta = wish ? label.apply("添加心愿  +") : label.apply("创建日常  +");
    if (!data.optBoolean("enabled")) {
      detail = label.apply("开启后，看见每一次积累");
      cta = label.apply("开启心愿与日常");
      return;
    }
    try {
      if (wish) {
        JSONArray rows = data.optJSONArray("wishes");
        if (rows != null)
          for (int i = 0; i < rows.length(); i++) choices.add(rows.getJSONObject(i));
      } else {
        Map<String, JSONObject> due = new LinkedHashMap<>();
        JSONArray days = data.optJSONArray("days");
        boolean fresh = false;
        if (days != null)
          for (int d = 0; d < days.length(); d++) {
            JSONObject date = days.getJSONObject(d);
            String dateKey = date.getString("date");
            boolean today = day.equals(dateKey);
            fresh |= today;
            JSONArray rows = date.getJSONArray("routines");
            for (int i = 0; i < rows.length(); i++) {
              JSONObject row = rows.getJSONObject(i);
              boolean night =
                  dateKey.compareTo(day) < 0
                      && now >= row.getLong("startAt")
                      && now <= row.getLong("endAt");
              if ((today || night) && !due.containsKey(row.getString("id")))
                due.put(row.getString("id"), row);
            }
          }
        choices.addAll(due.values());
        if (!fresh && choices.isEmpty()) {
          detail = label.apply("打开猫铃日序，更新今天的日常");
          cta = label.apply("更新今日日常  ↗");
        }
      }
      String wanted =
          selection.isEmpty() && wish ? data.optString("primaryRewardId", "") : selection;
      if (wish && choices.size() == 1 && choices.get(0).has("status"))
        wanted = choices.get(0).optString("id");
      JSONObject row = null;
      for (JSONObject item : choices) if (wanted.equals(item.optString("id"))) row = item;
      if (row == null && selection.isEmpty() && !choices.isEmpty()) row = choices.get(0);
      if (row == null) {
        if (!selection.isEmpty()) {
          detail = wish ? label.apply("这个心愿已收好，换一个继续吧") : label.apply("今天没有这张表的到期项目");
          cta = label.apply("打开看看  ↗");
        }
        return;
      }
      selectedId = row.getString("id");
      title = row.getString("title");
      if (wish) {
        long earned = row.getLong("earned"), target = row.getLong("target");
        fraction = Math.min(1, earned / (double) Math.max(1, target));
        value =
            (fraction > 0 && fraction < .01
                    ? "<1"
                    : Long.toString((long) Math.floor(fraction * 100)))
                + "%";
        detail = String.format(Locale.ROOT, label.apply("%1$s / %2$s 分"), number(earned), number(target));
        backLabel = earned >= target ? label.apply("心愿已就绪") : label.apply("距离这份期待");
        backValue = earned >= target ? label.apply("可以奖励自己了") : String.format(Locale.ROOT, label.apply("还差 %1$s 分"), number(target - earned));
        backDetail = earned >= target ? label.apply("去记录这份小确幸") : label.apply("把今天的一小步，留给喜欢的事");
        cta = earned >= target ? label.apply("去兑现  ↗") : label.apply("继续积累  ↗");
        String status = row.optString("status", "active");
        if ("achieved".equals(status)) {
          backLabel = label.apply("心愿已达成");
          backValue = label.apply("好好庆祝这一步");
          cta = label.apply("记录心愿实现  ↗");
        }
        if ("claimed".equals(status) || "archived".equals(status)) {
          backLabel = label.apply("心愿已实现");
          backValue = label.apply("下一份期待，从 0 开始");
          backDetail = label.apply("这份积累已收进历史");
          cta = label.apply("开启下个心愿  ↗");
        }
        if ("paused".equals(status)) {
          backLabel = label.apply("积累暂时休息一下");
          cta = label.apply("打开当前心愿  ↗");
        }
      } else {
        int done = row.getInt("done"),
            total = row.getInt("total"),
            remaining = row.getInt("remaining");
        fraction = Math.min(1, done / (double) Math.max(1, total));
        value = done + "/" + total;
        detail =
            remaining == 0
                ? (done == total ? label.apply("今天也照顾好自己了") : label.apply("今天的流程已结束"))
                : String.format(Locale.ROOT, label.apply("还有 %1$d 件小事"), remaining);
        backLabel = remaining == 0 ? label.apply("给今天一个小小的赞") : label.apply("接下来");
        backValue = remaining == 0 ? label.apply("今天，辛苦啦") : row.getString("nextTitle");
        backDetail = remaining == 0 ? label.apply("明天继续，按自己的节奏") : label.apply("进入应用确认完成");
        cta = remaining == 0 ? label.apply("回看今日  ↗") : label.apply("开始日常  ↗");
      }
    } catch (Exception ignored) {
      detail = label.apply("打开猫铃日序，更新桌面内容");
    }
  }

  String nextId() {
    if (choices.isEmpty()) return "";
    for (int i = 0; i < choices.size(); i++)
      if (selectedId.equals(choices.get(i).optString("id")))
        return choices.get((i + 1) % choices.size()).optString("id");
    return choices.get(0).optString("id");
  }

  static String number(long units) {
    return java.math.BigDecimal.valueOf(units, 2).stripTrailingZeros().toPlainString();
  }
}
