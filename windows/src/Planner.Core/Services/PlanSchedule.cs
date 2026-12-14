using Planner.Core.Models;

namespace Planner.Core.Services;

/// <summary>计划的时间语义。纯函数，无 IO，供今日投影、冲突检测和 AI 纳入共用。</summary>
public static class PlanSchedule
{
    public const int DefaultDuration = 45;

    public static bool IsScheduled(Plan plan) =>
        plan.Date is not null && plan.Start is not null && plan.DurationMin is >= 5;

    /// <summary>计划星期索引：0=周日 … 6=周六（与 Android Date.getDay 一致）。</summary>
    public static int WeekdayIndex(DateOnly date) => (int)date.DayOfWeek;

    public static DateOnly? StartDate(Plan plan) =>
        StateValidator.TryParseDate(plan.Date, out var date) ? date : null;

    public static TimeOnly? StartTime(Plan plan) =>
        StateValidator.TryParseClock(plan.Start, out var time) ? time : null;

    public static DateTime? StartAt(Plan plan)
    {
        var date = StartDate(plan);
        var time = StartTime(plan);
        if (date is null || time is null) return null;
        return date.Value.ToDateTime(time.Value);
    }

    public static DateTime? EndAt(Plan plan)
    {
        var start = StartAt(plan);
        if (start is null || plan.DurationMin is null) return null;
        return DateTime.MaxValue - start.Value < TimeSpan.FromMinutes(plan.DurationMin.Value)
            ? DateTime.MaxValue : start.Value.AddMinutes(plan.DurationMin.Value);
    }

    /// <summary>重复计划是否在某日发生。</summary>
    public static bool OccursOn(Plan plan, DateOnly date)
    {
        var start = StartDate(plan);
        if (start is null || date < start.Value) return false;
        if (plan.Repeat == "none") return date == start.Value;

        if (plan.RepeatEndDate is not null && StateValidator.TryParseDate(plan.RepeatEndDate, out var end) && date > end)
            return false;

        return plan.Repeat switch
        {
            "daily" => true,
            "weekly" => plan.RepeatDays.Contains(WeekdayIndex(date)),
            _ => false
        };
    }

    /// <summary>从 fromDate 起最近一次发生；没有则 null。</summary>
    public static DateOnly? NextOccurrence(Plan plan, DateOnly fromDate)
    {
        var start = StartDate(plan);
        if (start is null) return null;
        if (plan.Repeat == "none") return start.Value >= fromDate ? start.Value : null;

        var based = start.Value > fromDate ? start.Value : fromDate;
        if (plan.RepeatEndDate is not null && StateValidator.TryParseDate(plan.RepeatEndDate, out var end) && based > end)
            return null;

        if (plan.Repeat == "daily") return based;
        if (plan.Repeat != "weekly" || plan.RepeatDays.Count == 0) return null;

        for (var i = 0; i < 7 && based.DayNumber + i <= DateOnly.MaxValue.DayNumber; i++)
        {
            var date = based.AddDays(i);
            if (plan.RepeatEndDate is not null && StateValidator.TryParseDate(plan.RepeatEndDate, out var limit) && date > limit)
                return null;
            if (OccursOn(plan, date)) return date;
        }
        return null;
    }

    public static bool IsSeriesActive(Plan plan, DateOnly today) =>
        plan.Repeat != "none" && NextOccurrence(plan, today) is not null;

    /// <summary>某日是否已完成。重复计划按“该日的完成记录”判断，不能首次完成后永久隐藏。</summary>
    public static bool IsDoneOn(Plan plan, DateOnly date)
    {
        if (plan.Repeat != "none")
            return plan.LastDoneDate is not null &&
                   StateValidator.TryParseDate(plan.LastDoneDate, out var done) && done == date;
        return plan.Status == "done";
    }

    /// <summary>把重复计划展开为某日的具体发生项。</summary>
    public static Plan OccurrenceOn(Plan plan, DateOnly date)
    {
        if (plan.Repeat == "none") return plan;
        return new Plan
        {
            Id = plan.Id,
            Title = plan.Title,
            Note = plan.Note,
            Date = date.ToString("yyyy-MM-dd"),
            Start = plan.Start,
            DurationMin = plan.DurationMin,
            Priority = plan.Priority,
            Status = IsDoneOn(plan, date) ? "done" : "todo",
            Repeat = plan.Repeat,
            RepeatDays = plan.RepeatDays,
            RepeatEndDate = plan.RepeatEndDate,
            LastDoneDate = plan.LastDoneDate,
            AiPlanningDate = plan.AiPlanningDate,
            CreatedAt = plan.CreatedAt,
            UpdatedAt = plan.UpdatedAt,
            CompletedAt = plan.CompletedAt
        };
    }
}
