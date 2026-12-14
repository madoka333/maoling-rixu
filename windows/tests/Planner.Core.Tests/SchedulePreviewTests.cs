using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public class SchedulePreviewTests
{
    private const string Monday = "2026-10-26";
    private const string Tuesday = "2026-10-27";

    private static Plan TaskAt(string id, string time, string date = Monday) => new()
    {
        Id = "pl_" + id, Title = id, Date = date, Start = time,
        DurationMin = 60, CreatedAt = 1, UpdatedAt = 2
    };

    private static DecisionChange Move(string id, string time, string date = Monday) =>
        new() { Id = "pl_" + id, Start = time, Date = date };

    private static (DecisionService service, StateSession session, InMemoryRepository repo) Setup(
        Plan[] plans, params DecisionChange[] changes)
    {
        var (session, repo) = TestSession.Create();
        var result = session.Commit(state =>
        {
            state.Plans.AddRange(plans);
            state.Decisions.Add(new Decision
            {
                Id = "de_1", Model = "sample", ContextHash = "context", CreatedAt = 1,
                Order = changes.ToList()
            });
        });
        Assert.True(result.Ok, result.Detail);
        return (new DecisionService(session, new FakeAiClient(), new MemorySecretStore()), session, repo);
    }

    [Fact]
    public void Swap_FreesBothOldSlots_AndUndoRestoresEveryField()
    {
        var (service, session, repo) = Setup([TaskAt("a", "09:00"), TaskAt("b", "10:00")],
            Move("a", "10:00"), Move("b", "09:00"));
        var original = repo.Dump();
        var preview = service.Preview(session.State.Decisions.Single());
        Assert.Empty(preview.Conflicts);
        Assert.Equal(2, preview.Details.Count);
        Assert.Equal(original, repo.Dump());
        var result = service.Apply("de_1", false);
        Assert.True(result.Ok);
        Assert.Equal("10:00", session.State.Plans[0].Start);
        Assert.True(service.Undo(result.UndoToken!).Ok);
        Assert.Equal(original, repo.Dump());
        Assert.False(service.Undo(result.UndoToken!).Ok);
    }

    [Fact]
    public void NewOverlap_IsReportedOnce_EvenIfBothMove()
    {
        var (service, _, _) = Setup([TaskAt("a", "09:00"), TaskAt("b", "10:00")],
            Move("a", "23:40"), Move("b", "00:15", Tuesday));
        var result = service.Apply("de_1", false);
        Assert.Equal("apply.conflicts", result.Detail);
        Assert.Contains("2026-10-27 00:15", Assert.Single(result.Preview!.Conflicts));
    }

    [Theory]
    [InlineData(Monday, "23:30", Tuesday, "00:15", true)]
    [InlineData(Tuesday, "00:10", Monday, "23:30", true)]
    [InlineData(Monday, "23:15", Tuesday, "00:15", false)]
    [InlineData(Monday, "12:00", Monday, "11:00", false)]
    [InlineData(Monday, "00:00", Monday, "23:30", false)]
    public void CrossingMidnight_UsesDatesAndOpenEnd(string targetDay, string target,
        string existingDay, string existing, bool conflict)
    {
        var (service, _, _) = Setup([TaskAt("a", "08:00"), TaskAt("b", existing, existingDay)],
            Move("a", target, targetDay));
        Assert.Equal(!conflict, service.Apply("de_1", false).Ok);
    }

    [Fact]
    public void Repeats_AreFixedAndFinishOnlyForEachOccurrence()
    {
        var recurring = TaskAt("b", "10:00");
        recurring.Repeat = "daily";
        recurring.Status = "done";
        recurring.LastDoneDate = Monday;
        var (service, session, _) = Setup([TaskAt("a", "09:00"), recurring],
            Move("a", "10:00", Tuesday), Move("b", "14:00"));
        var preview = service.Preview(session.State.Decisions.Single());
        Assert.Equal(1, preview.Skipped);
        Assert.Single(preview.Conflicts);
        var tomorrow = new DateOnly(2026, 10, 27);
        Assert.True(Assert.Single(AiContext.Build(session.State, tomorrow).Plans).FixedTime);
        Assert.True(new PlanService(session).ToggleDone("pl_b", tomorrow).Ok);
        Assert.Empty(AiContext.Build(session.State, tomorrow).Plans);
        Assert.True(service.Apply("de_1", false).Ok);
        Assert.Equal("10:00", session.State.Plans[1].Start);
    }

    [Fact]
    public void ExpiredSeries_DoesNotOccupyLaterDays()
    {
        var recurring = TaskAt("b", "10:00");
        recurring.Repeat = "daily";
        recurring.RepeatEndDate = Monday;
        var (service, _, _) = Setup([TaskAt("a", "09:00"), recurring], Move("a", "10:00", Tuesday));
        Assert.True(service.Apply("de_1", false).Ok);
    }

    [Fact]
    public void Backlog_HasVisibleDefaultDuration_AndRestoresOptIn()
    {
        var plan = new Plan { Id = "pl_a", Title = "a", AiPlanningDate = Monday, CreatedAt = 1, UpdatedAt = 2 };
        var (service, session, repo) = Setup([plan], Move("a", "13:30"));
        var before = repo.Dump();
        var result = service.Apply("de_1", false);
        Assert.True(result.Ok);
        Assert.Contains("45 分钟", Assert.Single(result.Preview!.Details));
        Assert.Null(session.State.Plans[0].AiPlanningDate);
        Assert.Equal(45, session.State.Plans[0].DurationMin);
        Assert.True(service.Undo(result.UndoToken!).Ok);
        Assert.Equal(before, repo.Dump());
    }

    [Fact]
    public void ChangedRevision_RejectsOldConfirmationsAndUndo()
    {
        var (service, session, repo) = Setup([TaskAt("a", "08:00")], Move("a", "09:00"));
        var version = session.Version;
        Assert.True(session.Commit(s => s.Plans[0].Start = "08:20").Ok);
        Assert.Equal("apply.stale", service.Apply("de_1", true, version).Detail);
        var applied = service.Apply("de_1", false);
        Assert.True(service.CanUndo(applied.UndoToken));
        repo.ForceConflict = true;
        Assert.False(service.Undo(applied.UndoToken!).Ok);
        Assert.True(service.CanUndo(applied.UndoToken));
        repo.ForceConflict = false;
        Assert.True(session.Commit(s => s.Plans[0].Start = "12:30").Ok);
        Assert.False(service.CanUndo(applied.UndoToken));
        Assert.Equal("undo.expired", service.Undo(applied.UndoToken!).Detail);
        Assert.Equal("12:30", session.State.Plans[0].Start);
    }

    [Fact]
    public void Courses_RespectTermPeriodsAndPrivacySwitch()
    {
        var (service, session, _) = Setup([TaskAt("a", "09:00")], Move("a", "08:20"));
        Assert.True(session.Commit(s =>
        {
            s.Term = new Term { StartDate = Monday, TotalWeeks = 4 };
            s.CourseSchedule = CourseScheduleResolver.CreateDefault();
            s.Courses.Add(new Course { Id = "co_math", Title = "数学", Location = "课室", TimeMode = "periods",
                Weekday = 1, StartPeriod = 1, EndPeriod = 2, CreatedAt = 1, UpdatedAt = 2 });
            s.Settings.TimetableEnabled = true;
        }).Ok);
        var courses = AiContext.Build(session.State, new DateOnly(2026, 10, 26)).Courses;
        Assert.Equal("08:00–09:35 数学", Assert.Single(courses));
        Assert.Equal("apply.conflicts", service.Apply("de_1", false).Detail);
        Assert.True(session.Commit(s => s.Settings.TimetableEnabled = false).Ok);
        Assert.True(service.Apply("de_1", false).Ok);
    }

    [Fact]
    public void DaysJustBeforeTerm_AreNotInWeekOne()
    {
        var (service, session, _) = Setup([TaskAt("a", "09:00")], Move("a", "08:20", "2026-10-25"));
        Assert.True(session.Commit(s =>
        {
            s.Term = new Term { StartDate = Monday, TotalWeeks = 4 };
            s.Courses.Add(new Course { Id = "co_art", Title = "美术", TimeMode = "fixed",
                Weekday = 7, Start = "08:00", DurationMin = 90, CreatedAt = 1, UpdatedAt = 2 });
            s.Settings.TimetableEnabled = true;
        }).Ok);
        Assert.Empty(AiContext.Build(session.State, new DateOnly(2026, 10, 25)).Courses);
        Assert.True(service.Apply("de_1", false).Ok);
    }

    [Theory]
    [InlineData("""{"verdict":"x","summary":false}""")]
    [InlineData("""{"verdict":"x","order":[{"id":"pl_a","start":123}]}""")]
    [InlineData("""{"verdict":"x","order":[{"id":"pl_a","date":[] }]}""")]
    public void WrongFieldTypes_AreNotSilentAdvice(string payload)
    {
        Assert.False(DecisionParser.TryParse(payload, new HashSet<string> { "pl_a" }, out _, out _));
    }
}
