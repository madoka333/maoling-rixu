using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public class PlanServiceTests
{
    private static (PlanService svc, StateSession session) Make()
    {
        var (session, _) = TestSession.Create();
        return (new PlanService(session), session);
    }

    [Fact]
    public void WeeklyRangeMustIncludeOneOfTheSelectedDays()
    {
        var (svc, session) = Make();
        var draft = new PlanDraft("周五练习", "2026-10-26", "17:30", 40,
            Repeat: "weekly", RepeatDays: [5], RepeatEndDate: "2026-10-29");
        Assert.Equal("plan.repeat.noOccurrence", svc.Create(draft).Detail);
        Assert.Empty(session.State.Plans);
        Assert.True(svc.Create(draft with { RepeatEndDate = "2026-10-30" }).Ok);
        Assert.True(PlanSchedule.OccursOn(Assert.Single(session.State.Plans), new DateOnly(2026, 10, 30)));
    }

    [Fact]
    public void DailyRepeatEndIsInclusiveAndInvalidEditsDoNotChangeData()
    {
        var (svc, session) = Make();
        var draft = new PlanDraft("读书", "2026-10-26", "09:30", 20, Repeat: "daily", RepeatEndDate: "2026-10-28");
        Assert.True(svc.Create(draft).Ok);
        var plan = Assert.Single(session.State.Plans);
        var version = session.Version;
        Assert.Equal("plan.repeatEnd.beforeStart", svc.Update(plan.Id, draft with { RepeatEndDate = "2026-10-25" }).Detail);
        Assert.Equal(version, session.Version);
        Assert.True(PlanSchedule.OccursOn(plan, new DateOnly(2026, 10, 28)));
        Assert.False(PlanSchedule.OccursOn(plan, new DateOnly(2026, 10, 29)));
    }

    [Fact]
    public void SundayUsesZeroAndCanBeTheOnlyOccurrence()
    {
        var (svc, session) = Make();
        Assert.True(svc.Create(new PlanDraft("周末", "2026-11-01", "10:00", 20,
            Repeat: "weekly", RepeatDays: [0], RepeatEndDate: "2026-11-01")).Ok);
        Assert.Equal(0, Assert.Single(Assert.Single(session.State.Plans).RepeatDays));
    }

    [Fact]
    public void Create_AddsUnscheduledPlan()
    {
        var (svc, session) = Make();
        var result = svc.Create(new PlanDraft("写报告", null, null, null));
        Assert.True(result.Ok, result.Detail);
        Assert.Single(session.State.Plans);
        Assert.Equal("写报告", session.State.Plans[0].Title);
        Assert.Null(session.State.Plans[0].Date);
        Assert.Equal("todo", session.State.Plans[0].Status);
    }

    [Fact]
    public void Create_RejectsEmptyTitle()
    {
        var (svc, _) = Make();
        var result = svc.Create(new PlanDraft("  ", null, null, null));
        Assert.Equal(SaveStatus.InvalidCandidate, result.Status);
        Assert.Equal("plan.title.empty", result.Detail);
    }

    [Fact]
    public void Create_RejectsHalfScheduled()
    {
        var (svc, _) = Make();
        Assert.Equal("plan.schedule.partial", svc.Create(new PlanDraft("x", "2026-10-26", null, 30)).Detail);
        Assert.Equal("plan.schedule.partial", svc.Create(new PlanDraft("y", null, "09:00", 30)).Detail);
    }

    [Fact]
    public void Create_RejectsBadDurationAndTime()
    {
        var (svc, _) = Make();
        Assert.Equal("plan.duration.range", svc.Create(new PlanDraft("x", "2026-10-26", "09:00", 2)).Detail);
        Assert.Equal("plan.duration.range", svc.Create(new PlanDraft("x", "2026-10-26", "09:00", 500)).Detail);
        Assert.Equal("plan.start.invalid", svc.Create(new PlanDraft("x", "2026-10-26", "9:00", 30)).Detail);
        Assert.Equal("plan.date.invalid", svc.Create(new PlanDraft("x", "2026/10/26", "09:00", 30)).Detail);
    }

    [Fact]
    public void ToggleDone_RecordsLastDoneDateAndReverts()
    {
        var (svc, session) = Make();
        svc.Create(new PlanDraft("读书", "2026-10-26", "20:00", 30));
        var id = session.State.Plans[0].Id;
        Assert.True(svc.ToggleDone(id, new DateOnly(2026, 10, 26)).Ok);
        Assert.Equal("done", session.State.Plans[0].Status);
        Assert.Equal("2026-10-26", session.State.Plans[0].LastDoneDate);
        Assert.NotNull(session.State.Plans[0].CompletedAt);
        Assert.True(svc.ToggleDone(id, new DateOnly(2026, 10, 26)).Ok);
        Assert.Equal("todo", session.State.Plans[0].Status);
        Assert.Null(session.State.Plans[0].LastDoneDate);
    }

    [Fact]
    public void OpenPlans_SortsScheduledBeforeUnscheduled()
    {
        var (svc, _) = Make();
        svc.Create(new PlanDraft("无规划", null, null, null));
        svc.Create(new PlanDraft("晚", "2026-10-26", "21:00", 30));
        svc.Create(new PlanDraft("早", "2026-10-26", "08:00", 30));
        var open = svc.OpenPlans();
        Assert.Equal("早", open[0].Title);
        Assert.Equal("晚", open[1].Title);
        Assert.Equal("无规划", open[2].Title);
    }

    [Fact]
    public void Update_KeepsCreatedAtAndStatus()
    {
        var (svc, session) = Make();
        svc.Create(new PlanDraft("原标题", null, null, null));
        var id = session.State.Plans[0].Id;
        var createdAt = session.State.Plans[0].CreatedAt;
        Assert.True(svc.Update(id, new PlanDraft("新标题", null, null, null)).Ok);
        Assert.Equal("新标题", session.State.Plans[0].Title);
        Assert.Equal(createdAt, session.State.Plans[0].CreatedAt);
    }

    [Fact]
    public void Remove_ThenUndoRestores()
    {
        var (svc, session) = Make();
        svc.Create(new PlanDraft("要删的", null, null, null));
        var plan = session.State.Plans[0];
        Assert.True(svc.Remove(plan.Id).Ok);
        Assert.Empty(session.State.Plans);
        Assert.True(session.Commit(s => s.Plans.Add(plan)).Ok);
        Assert.Single(session.State.Plans);
    }
}
