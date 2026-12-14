using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public sealed class SessionUndoTests
{
    [Fact]
    public void UndoRestoresTheWholeLastChangeAndCannotBeReplayed()
    {
        var (session, repo) = TestSession.Create();
        var memos = new MemoService(session);
        Assert.True(memos.Create("第一条", true).Ok);
        Assert.True(memos.Create("第二条").Ok);
        var before = repo.Dump();
        Assert.True(memos.Remove(session.State.Memos[1].Id).Ok);
        var version = session.Version;
        Assert.True(session.HasPrevious);
        Assert.True(session.UndoLast(version).Ok);
        Assert.Equal(before, repo.Dump());
        Assert.False(session.HasPrevious);
        Assert.Equal(SaveStatus.Conflict, session.UndoLast(version).Status);
        Assert.Equal(SaveStatus.Conflict, session.UndoLast(session.Version).Status);
    }

    [Fact]
    public void NewerCommitExpiresAnOldUndo()
    {
        var (session, _) = TestSession.Create();
        var memos = new MemoService(session);
        Assert.True(memos.Create("A").Ok);
        var old = session.Version;
        Assert.True(memos.Create("B").Ok);
        Assert.Equal(SaveStatus.Conflict, session.UndoLast(old).Status);
        Assert.Equal(2, session.State.Memos.Count);
        Assert.True(session.UndoLast(session.Version).Ok);
        Assert.Equal("A", Assert.Single(session.State.Memos).Body);
    }

    [Fact]
    public void FailedReloadAndWriteKeepVisibleSnapshot()
    {
        var (session, repo) = TestSession.Create();
        Assert.True(new MemoService(session).Create("原内容").Ok);
        var version = session.Version;
        repo.ForceCorrupt = true;
        Assert.False(session.Reload().IsValid);
        Assert.False(session.UndoLast(version).Ok);
        Assert.Equal(version, session.Version);
        Assert.Equal("原内容", Assert.Single(session.State.Memos).Body);
        repo.ForceCorrupt = false;
        Assert.True(session.Reload().IsValid);
        Assert.True(session.UndoLast(version).Ok);
        Assert.Empty(session.State.Memos);
    }

    [Theory]
    [InlineData("2026-10-19")]
    [InlineData("2026-10-27")]
    [InlineData("2026-11-02")]
    public void WeeklyCompletionRequiresAnActualOccurrence(string day)
    {
        var (session, repo) = TestSession.Create();
        var plans = new PlanService(session);
        Assert.True(plans.Create(new PlanDraft("每周一", "2026-10-26", "07:30", 30,
            Repeat: "weekly", RepeatDays: [1], RepeatEndDate: "2026-10-31")).Ok);
        var before = repo.Dump();
        var id = session.State.Plans[0].Id;
        Assert.Equal("plan.notDueToday", plans.ToggleDone(id, DateOnly.Parse(day)).Detail);
        Assert.Equal(before, repo.Dump());
        Assert.True(plans.ToggleDone(id, new DateOnly(2026, 10, 26)).Ok);
        Assert.True(session.UndoLast(session.Version).Ok);
        Assert.Equal(before, repo.Dump());
    }

    [Fact]
    public void MidnightKeepsOngoingOneOffUntilItsEnd()
    {
        var (session, _) = TestSession.Create();
        var plans = new PlanService(session);
        Assert.True(plans.Create(new PlanDraft("跨日", "2026-10-26", "23:30", 60)).Ok);
        Assert.True(plans.Create(new PlanDraft("晨间", "2026-10-27", "06:30", 30)).Ok);
        var query = new TodayQuery(session);
        var date = new DateOnly(2026, 10, 27);
        var during = query.For(date, date.ToDateTime(new TimeOnly(0, 29)));
        Assert.Equal("跨日", during.Next!.Occurrence.Title);
        Assert.True(during.Next.Active);
        Assert.Empty(during.Overdue);
        var after = query.For(date, date.ToDateTime(new TimeOnly(0, 30)));
        Assert.Equal("晨间", after.Next!.Occurrence.Title);
        Assert.Equal("跨日", Assert.Single(after.Overdue).Occurrence.Title);
        Assert.Single(after.Timeline);
        Assert.Equal(during.OpenCount, after.OpenCount);
    }

    [Fact]
    public void MixedCourseModesSortByActualStart()
    {
        var (session, _) = TestSession.Create();
        Assert.True(session.Commit(state =>
        {
            state.Settings.TimetableEnabled = true;
            state.Term = new Term { StartDate = "2026-10-26", TotalWeeks = 10 };
            state.CourseSchedule = CourseScheduleResolver.CreateDefault();
            state.Courses.Add(new Course { Id = "co_a", Title = "第二节", Weekday = 1, StartPeriod = 2, EndPeriod = 2, TimeMode = "periods" });
            state.Courses.Add(new Course { Id = "co_b", Title = "早读", Weekday = 1, Start = "07:30", DurationMin = 20, TimeMode = "fixed" });
        }).Ok);
        var today = new DateOnly(2026, 10, 26);
        var items = new TodayQuery(session).For(today, today.ToDateTime(TimeOnly.MinValue));
        Assert.Equal(new[] { "早读", "第二节" }, items.Courses.Select(c => c.Title));
    }
}
