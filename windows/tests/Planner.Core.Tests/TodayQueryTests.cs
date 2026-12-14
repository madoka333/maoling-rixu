using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public class TodayQueryTests
{
    private static (TodayQuery query, StateSession session) Make()
    {
        var (session, _) = TestSession.Create();
        return (new TodayQuery(session), session);
    }

    private static Plan Scheduled(string id, string date, string start, int duration, string repeat = "none", int[]? days = null, string? end = null, string status = "todo", string? lastDone = null) => new()
    {
        Id = id, Title = "T-" + id, Date = date, Start = start, DurationMin = duration,
        Repeat = repeat, RepeatDays = (days ?? Array.Empty<int>()).ToList(), RepeatEndDate = end,
        Status = status, LastDoneDate = lastDone, Priority = "medium", CreatedAt = 1, UpdatedAt = 1
    };

    [Fact]
    public void Today_IncludesScheduledTodaySortedByStart()
    {
        var (query, session) = Make();
        session.Commit(s =>
        {
            s.Plans.Add(Scheduled("pl_late", "2026-10-26", "21:00", 30));
            s.Plans.Add(Scheduled("pl_early", "2026-10-26", "08:00", 30));
        });
        var projection = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 10, 0, 0));
        Assert.Equal(new[] { "pl_early", "pl_late" }, projection.Timeline.Select(i => i.Occurrence.Id));
        Assert.Empty(projection.Overdue);
    }

    [Fact]
    public void Today_MarksActiveItem()
    {
        var (query, session) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_a", "2026-10-26", "09:00", 120)));
        var projection = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 10, 0, 0));
        Assert.True(projection.Timeline[0].Active);
        Assert.Equal("pl_a", projection.Next!.Occurrence.Id);
    }

    [Fact]
    public void Today_OverdueIsSeparateFromTimeline()
    {
        var (query, session) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_old", "2026-10-20", "09:00", 30)));
        var projection = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 10, 0, 0));
        Assert.Empty(projection.Timeline);
        Assert.Single(projection.Overdue);
        Assert.Equal(1, projection.OpenCount);
    }

    [Fact]
    public void Today_WeeklySeriesExpandsOnlyOnSelectedDays()
    {
        var (query, session) = Make();
        // 2026-10-26 是周一(1)；选择周一与周三
        session.Commit(s => s.Plans.Add(Scheduled("pl_w", "2026-10-05", "09:00", 30, "weekly", new[] { 1, 3 })));
        var monday = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 8, 0, 0));
        var tuesday = query.For(new DateOnly(2026, 10, 27), new DateTime(2026, 10, 27, 8, 0, 0));
        Assert.Single(monday.Timeline);
        Assert.Empty(tuesday.Timeline);
    }

    [Fact]
    public void Today_SeriesEndsAfterRepeatEndDate()
    {
        var (query, session) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_d", "2026-10-01", "09:00", 30, "daily", end: "2026-10-10")));
        Assert.Empty(query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 8, 0, 0)).Timeline);
    }

    [Fact]
    public void Today_RepeatingPlanDoneTodayIsDoneButSeriesStays()
    {
        var (query, session) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_r", "2026-10-05", "09:00", 30, "daily", lastDone: "2026-10-26")));
        var today = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 8, 0, 0));
        var tomorrow = query.For(new DateOnly(2026, 10, 27), new DateTime(2026, 10, 27, 8, 0, 0));
        Assert.True(today.Timeline[0].Done);
        Assert.False(tomorrow.Timeline[0].Done);
    }

    [Fact]
    public void Today_UnscheduledListAndOpenCountAgree()
    {
        var (query, session) = Make();
        session.Commit(s =>
        {
            s.Plans.Add(Scheduled("pl_s", "2026-10-26", "09:00", 30));
            s.Plans.Add(new Plan { Id = "pl_u", Title = "无规划", Status = "todo", Priority = "high", CreatedAt = 2, UpdatedAt = 2 });
        });
        var projection = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 8, 0, 0));
        Assert.Single(projection.Timeline);
        Assert.Single(projection.Unscheduled);
        Assert.Equal(2, projection.OpenCount);
    }

    [Fact]
    public void Today_CoursesRequireTimetableEnabledAndTermWeek()
    {
        var (query, session) = Make();
        session.Commit(s =>
        {
            s.Term = new Term { StartDate = "2026-08-31", TotalWeeks = 20 };
            s.Courses.Add(new Course { Id = "co_1", Title = "高数", Weekday = 1, Weeks = new List<int> { 9 }, Start = "08:00", DurationMin = 90, TimeMode = "fixed", CreatedAt = 1, UpdatedAt = 1 });
        });
        // 2026-10-26 是第 9 周周一
        Assert.Empty(query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 8, 0, 0)).Courses);
        session.Commit(s => s.Settings.TimetableEnabled = true);
        var on = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 8, 0, 0));
        Assert.Single(on.Courses);
    }

    [Fact]
    public void Today_EmptyStateHasNoItems()
    {
        var (query, _) = Make();
        var projection = query.For(new DateOnly(2026, 10, 26), new DateTime(2026, 10, 26, 8, 0, 0));
        Assert.Empty(projection.Timeline);
        Assert.Empty(projection.Overdue);
        Assert.Empty(projection.Unscheduled);
        Assert.Null(projection.Next);
        Assert.Equal(0, projection.OpenCount);
    }
}
