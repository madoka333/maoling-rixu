using Planner.Core.Models;

namespace Planner.Core.Services;

public sealed record TodayItem(Plan Occurrence, bool Done, bool Active, bool Overdue);

public sealed record TodayProjection(
    DateOnly Date,
    IReadOnlyList<TodayItem> Timeline,
    IReadOnlyList<TodayItem> Overdue,
    IReadOnlyList<Plan> Unscheduled,
    IReadOnlyList<Course> Courses,
    int OpenCount,
    TodayItem? Next);

/// <summary>今日投影。只读快照，不做 IO。统计与列表使用同一输入集。</summary>
public sealed class TodayQuery
{
    private readonly StateSession _session;

    public TodayQuery(StateSession session) => _session = session;

    public TodayProjection For(DateOnly today, DateTime now)
    {
        var state = _session.State;
        var timeline = new List<TodayItem>();
        var overdue = new List<TodayItem>();

        foreach (var plan in state.Plans)
        {
            if (!PlanSchedule.IsScheduled(plan)) continue;
            var occursToday = PlanSchedule.OccursOn(plan, today);
            var doneToday = PlanSchedule.IsDoneOn(plan, today);

            // 昨晚开始、此刻仍在进行的单次计划要保留到结束，避免午夜后从两份列表同时消失。
            var carriedOver = plan.Repeat == "none" && PlanSchedule.StartAt(plan) < today.ToDateTime(TimeOnly.MinValue)
                && PlanSchedule.EndAt(plan) > now;
            if (occursToday || carriedOver)
            {
                var occurrence = PlanSchedule.OccurrenceOn(plan, today);
                var start = PlanSchedule.StartAt(occurrence);
                var end = PlanSchedule.EndAt(occurrence);
                var active = !doneToday && start is not null && end is not null && start <= now && end > now;
                timeline.Add(new TodayItem(occurrence, doneToday, active, false));
                continue;
            }

            // 非重复计划：已过预定时间且未完成 → 逾期。
            if (plan.Repeat == "none" && plan.Status == "todo")
            {
                var end = PlanSchedule.EndAt(plan);
                if (end is not null && end <= now) overdue.Add(new TodayItem(plan, false, false, true));
            }
        }

        var unscheduled = state.Plans
            .Where(p => !PlanSchedule.IsScheduled(p) && p.Status == "todo")
            .OrderByDescending(p => p.Priority == "high")
            .ThenByDescending(p => p.UpdatedAt)
            .ToList();

        var ordered = timeline
            .OrderBy(i => PlanSchedule.StartAt(i.Occurrence))
            .ToList();

        var courses = CoursesOn(today, state);

        var pending = ordered.Where(i => !i.Done).ToList();
        var next = pending.FirstOrDefault(i => PlanSchedule.EndAt(i.Occurrence) > now) ?? pending.FirstOrDefault();

        var openCount = pending.Count + overdue.Count + unscheduled.Count;
        return new TodayProjection(today, ordered, overdue, unscheduled, courses, openCount, next);
    }

    internal static IReadOnlyList<Course> CoursesOn(DateOnly today, AppState state)
    {
        if (!state.Settings.TimetableEnabled || state.Term is null) return Array.Empty<Course>();
        if (!StateValidator.TryParseDate(state.Term.StartDate, out var termStart) || today < termStart) return Array.Empty<Course>();

        var weekday = (int)today.DayOfWeek == 0 ? 7 : (int)today.DayOfWeek;   // 课程编码 1=周一…7=周日
        var week = (today.DayNumber - termStart.DayNumber) / 7 + 1;
        if (week < 1 || week > state.Term.TotalWeeks) return Array.Empty<Course>();

        return state.Courses
            .Where(c => c.Weekday == weekday && (c.Weeks.Count == 0 || c.Weeks.Contains(week)))
            .OrderBy(c => CourseScheduleResolver.Resolve(c, today, state.CourseSchedule)?.Start ?? TimeOnly.MaxValue)
            .ThenBy(c => c.StartPeriod ?? 99)
            .ThenBy(c => c.Start ?? "99:99", StringComparer.Ordinal)
            .ToList();
    }
}
