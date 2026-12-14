package io.github.madoka333.maolingrixu;

import java.util.*;
import org.json.*;

/** Presentation only: never writes task completion or reward balances. */
final class WidgetContent {
  final List<JSONObject> choices = new ArrayList<>();
  final String kind;
  String selectedId = "", title, value = "—", detail, backLabel, backValue, backDetail, cta;
  double fraction;

  WidgetContent(JSONObject data, String kind, String selection, String day, long now) {
    this.kind = kind;
    boolean wish = "wish".equals(kind);
    title = wish ? "给心愿一点进度" : "把日常慢慢做好";
    detail = wish ? "每次完成，都更近一点" : "照顾自己，从一件小事开始";
    backLabel = wish ? "写下一个心愿" : "留一点时间给自己";
    backValue = wish ? "下一份期待" : "今天的小日常";
    backDetail = wish ? "想买的东西，或想做的事" : "护肤、早起，按自己的节奏";
    cta = wish ? "添加心愿  +" : "创建日常  +";
    if (!data.optBoolean("enabled")) {
      detail = "开启后，看见每一次积累";
      cta = "开启心愿与日常";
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
          detail = "打开猫铃日序，更新今天的日常";
          cta = "更新今日日常  ↗";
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
          detail = wish ? "这个心愿已收好，换一个继续吧" : "今天没有这张表的到期项目";
          cta = "打开看看  ↗";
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
        detail = number(earned) + " / " + number(target) + " 分";
        backLabel = earned >= target ? "心愿已就绪" : "距离这份期待";
        backValue = earned >= target ? "可以奖励自己了" : "还差 " + number(target - earned) + " 分";
        backDetail = earned >= target ? "去记录这份小确幸" : "把今天的一小步，留给喜欢的事";
        cta = earned >= target ? "去兑现  ↗" : "继续积累  ↗";
        String status = row.optString("status", "active");
        if ("achieved".equals(status)) {
          backLabel = "心愿已达成";
          backValue = "好好庆祝这一步";
          cta = "记录心愿实现  ↗";
        }
        if ("claimed".equals(status) || "archived".equals(status)) {
          backLabel = "心愿已实现";
          backValue = "下一份期待，从 0 开始";
          backDetail = "这份积累已收进历史";
          cta = "开启下个心愿  ↗";
        }
        if ("paused".equals(status)) {
          backLabel = "积累暂时休息一下";
          cta = "打开当前心愿  ↗";
        }
      } else {
        int done = row.getInt("done"),
            total = row.getInt("total"),
            remaining = row.getInt("remaining");
        fraction = Math.min(1, done / (double) Math.max(1, total));
        value = done + "/" + total;
        detail =
            remaining == 0
                ? (done == total ? "今天也照顾好自己了" : "今天的流程已结束")
                : "还有 " + remaining + " 件小事";
        backLabel = remaining == 0 ? "给今天一个小小的赞" : "接下来";
        backValue = remaining == 0 ? "今天，辛苦啦" : row.getString("nextTitle");
        backDetail = remaining == 0 ? "明天继续，按自己的节奏" : "进入应用确认完成";
        cta = remaining == 0 ? "回看今日  ↗" : "开始日常  ↗";
      }
    } catch (Exception ignored) {
      detail = "打开猫铃日序，更新桌面内容";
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
