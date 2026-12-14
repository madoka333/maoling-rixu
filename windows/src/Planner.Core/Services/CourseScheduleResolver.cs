using Planner.Core.Models;

namespace Planner.Core.Services;

public sealed record CourseSlot(DateOnly Date, TimeOnly? Start, TimeOnly? End, int? StartPeriod, int? EndPeriod);

/// <summary>学校作息解析：按课程发生日期在冬/夏表之间切换。
/// auto 模式以 05-01 为夏始、10-01 为冬始；也可固定为 winter / summer。</summary>
public static class CourseScheduleResolver
{
    public static SeasonPeriod[] DefaultWinter() => new (int Period, string Start, string End)[]
    {
        (1, "08:00", "08:45"), (2, "08:50", "09:35"), (3, "09:55", "10:40"), (4, "10:45", "11:30"),
        (5, "13:30", "14:15"), (6, "14:20", "15:05"), (7, "15:25", "16:10"), (8, "16:15", "17:00"),
        (9, "18:30", "19:15"), (10, "19:20", "20:05"), (11, "20:10", "20:55")
    }.Select(x => new SeasonPeriod { Period = x.Period, Start = x.Start, End = x.End }).ToArray();

    public static SeasonPeriod[] DefaultSummer() => new (int Period, string Start, string End)[]
    {
        (1, "08:00", "08:45"), (2, "08:50", "09:35"), (3, "09:55", "10:40"), (4, "10:45", "11:30"),
        (5, "14:00", "14:45"), (6, "14:50", "15:35"), (7, "15:55", "16:40"), (8, "16:45", "17:30"),
        (9, "19:00", "19:45"), (10, "19:50", "20:35"), (11, "20:40", "21:25")
    }.Select(x => new SeasonPeriod { Period = x.Period, Start = x.Start, End = x.End }).ToArray();

    public static CourseSchedule CreateDefault() => new()
    {
        Mode = "auto",
        SummerStart = "05-01",
        WinterStart = "10-01",
        Winter = DefaultWinter().ToList(),
        Summer = DefaultSummer().ToList()
    };

    /// <summary>判断某日期属于哪一季。auto 模式：落在 [summerStart, winterStart) 内为夏季，其余为冬季。</summary>
    public static string SeasonOn(CourseSchedule schedule, DateOnly date)
    {
        if (schedule.Mode is "winter" or "summer") return schedule.Mode;
        if (!TryParseMonthDay(schedule.SummerStart, out var summerStart) ||
            !TryParseMonthDay(schedule.WinterStart, out var winterStart))
            return "winter";

        var monthDay = (date.Month, date.Day);
        // 夏始 < 冬始（05-01 → 10-01）：区间内为夏季，其余冬季。
        if (Compare(summerStart, winterStart) < 0)
            return Compare(monthDay, summerStart) >= 0 && Compare(monthDay, winterStart) < 0 ? "summer" : "winter";
        // 跨年区间（夏始晚于冬始）：两端之间为夏季。
        return Compare(monthDay, winterStart) >= 0 || Compare(monthDay, summerStart) < 0 ? "summer" : "winter";
    }

    public static IReadOnlyList<SeasonPeriod> PeriodsFor(CourseSchedule schedule, DateOnly date)
    {
        var season = SeasonOn(schedule, date);
        var rows = season == "summer" ? schedule.Summer : schedule.Winter;
        return rows.OrderBy(r => r.Period).ToList();
    }

    /// <summary>把课程在某日的发生解析为具体起止时间。</summary>
    public static CourseSlot? Resolve(Course course, DateOnly date, CourseSchedule? schedule)
    {
        switch (course.TimeMode)
        {
            case "fixed":
                if (!StateValidator.TryParseClock(course.Start, out var start) || course.DurationMin is null) return null;
                return new CourseSlot(date, start, start.AddMinutes(course.DurationMin.Value), null, null);
            case "periods":
            {
                if (schedule is null || course.StartPeriod is null || course.EndPeriod is null) return null;
                var periods = PeriodsFor(schedule, date);
                var first = periods.FirstOrDefault(p => p.Period == course.StartPeriod);
                var last = periods.FirstOrDefault(p => p.Period == course.EndPeriod);
                if (first is null || last is null) return null;
                if (!StateValidator.TryParseClock(first.Start, out var from) ||
                    !StateValidator.TryParseClock(last.End, out var to)) return null;
                return new CourseSlot(date, from, to, course.StartPeriod, course.EndPeriod);
            }
            default:
                return null;
        }
    }

    private static int Compare((int Month, int Day) a, (int Month, int Day) b) =>
        a.Month != b.Month ? a.Month.CompareTo(b.Month) : a.Day.CompareTo(b.Day);

    private static bool TryParseMonthDay(string value, out (int Month, int Day) monthDay)
    {
        monthDay = default;
        var parts = (value ?? string.Empty).Split('-');
        if (parts.Length != 2) return false;
        if (!int.TryParse(parts[0], out var month) || !int.TryParse(parts[1], out var day)) return false;
        if (month is < 1 or > 12 || day is < 1 or > 31) return false;
        monthDay = (month, day);
        return true;
    }
}
