using System.Text;
using System.Text.Json;
using Planner.Core.Models;

namespace Planner.Core.Services;

public sealed record AiContextPlan(string Id, string Title, string Note, string? Date, string? Start, int? DurationMin, string Priority);

/// <summary>AI 上下文的纳入规则。只发送“本次真正纳入规划”的计划：
/// 今天发生的计划（含重复展开）与勾选了今天纳入的无规划计划。课表关闭时不发送课程。</summary>
public static class AiContext
{
    public const int MaxPlans = 40;
    public const int MaxNoteLength = 300;
    public const int MaxCourses = 20;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = false
    };

    public sealed record Snapshot(
        DateOnly Today,
        IReadOnlyList<AiContextPlan> Plans,
        IReadOnlyList<string> Courses,
        bool TimetableIncluded,
        int ExcludedUnscheduled);

    public static Snapshot Build(AppState state, DateOnly today)
    {
        var included = new List<AiContextPlan>();
        var excludedUnscheduled = 0;

        foreach (var plan in state.Plans)
        {
            if (plan.Status == "done") continue;
            if (PlanSchedule.IsScheduled(plan))
            {
                if (!PlanSchedule.OccursOn(plan, today)) continue;
                if (PlanSchedule.IsDoneOn(plan, today)) continue;
                included.Add(new AiContextPlan(plan.Id, plan.Title, Trim(plan.Note),
                    today.ToString("yyyy-MM-dd"), plan.Start, plan.DurationMin, plan.Priority));
                continue;
            }

            // 无规划计划：只有勾选“今天纳入”才发送；未勾选者的标题与备注都不发送。
            var includeToday = plan.AiPlanningDate is not null &&
                               StateValidator.TryParseDate(plan.AiPlanningDate, out var date) && date == today;
            if (includeToday)
                included.Add(new AiContextPlan(plan.Id, plan.Title, Trim(plan.Note), null, null, null, plan.Priority));
            else
                excludedUnscheduled++;
        }

        var courses = new List<string>();
        if (state.Settings.TimetableEnabled && state.Term is not null &&
            StateValidator.TryParseDate(state.Term.StartDate, out var termStart))
        {
            var weekday = (int)today.DayOfWeek == 0 ? 7 : (int)today.DayOfWeek;
            var week = (today.DayNumber - termStart.DayNumber) / 7 + 1;
            if (week >= 1 && week <= state.Term.TotalWeeks)
            {
                foreach (var course in state.Courses
                             .Where(c => c.Weekday == weekday && (c.Weeks.Count == 0 || c.Weeks.Contains(week)))
                             .Take(MaxCourses))
                {
                    var when = course.TimeMode == "periods" && course.StartPeriod is not null
                        ? "第" + course.StartPeriod + "-" + course.EndPeriod + "节"
                        : course.Start ?? "待排";
                    courses.Add(when + " " + course.Title + (course.Location.Length > 0 ? "@" + course.Location : string.Empty));
                }
            }
        }

        return new Snapshot(today,
            included.OrderBy(p => p.Start ?? "99:99", StringComparer.Ordinal).Take(MaxPlans).ToList(),
            courses, state.Settings.TimetableEnabled, excludedUnscheduled);
    }

    private static string Trim(string note) =>
        note.Length <= MaxNoteLength ? note : note[..MaxNoteLength] + "…";

    public static string BuildUserPrompt(Snapshot snapshot)
    {
        var builder = new StringBuilder();
        builder.AppendLine("今天是 " + snapshot.Today.ToString("yyyy-MM-dd") + "（" + WeekdayCn(snapshot.Today) + "）。");
        builder.AppendLine("本次纳入规划的计划（JSON）：");
        builder.AppendLine(JsonSerializer.Serialize(snapshot.Plans, JsonOptions));
        if (snapshot.Courses.Count > 0)
        {
            builder.AppendLine("今天的课程：");
            foreach (var course in snapshot.Courses) builder.AppendLine("- " + course);
        }
        return builder.ToString();
    }

    public const string SystemPrompt =
        "你是日程裁决助手。只根据用户给出的计划，输出先做什么、按什么顺序、建议什么时间、哪些可以放下。" +
        "严格输出 JSON 对象：{\"verdict\":string,\"summary\":string,\"order\":[{\"id\":string,\"date\":\"yyyy-MM-dd\",\"start\":\"HH:mm\"}]}。" +
        "order 里只能出现输入中存在的 id；不要编造计划，不要输出 JSON 之外的文字。";

    private static string WeekdayCn(DateOnly date) =>
        "周" + "一二三四五六日"[(int)date.DayOfWeek == 0 ? 6 : (int)date.DayOfWeek - 1];
}
