using Planner.Core.Models;
using Planner.Core.Ports;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public class DecisionServiceTests
{
    private static (DecisionService svc, StateSession session, FakeAiClient client, MemorySecretStore secrets) Make(
        bool configured = true, bool timetable = false)
    {
        var (session, _) = TestSession.Create();
        session.Commit(s =>
        {
            s.Settings.ApiBaseUrl = configured ? "https://api.example.com/v1" : string.Empty;
            s.Settings.Model = configured ? "mock-model" : string.Empty;
            s.Settings.TimetableEnabled = timetable;
        });
        var secrets = new MemorySecretStore();
        if (configured) secrets.Write(AiEndpoint.Resolve(session.State.Settings.ApiBaseUrl), "test-key");
        var client = new FakeAiClient();
        return (new DecisionService(session, client, secrets), session, client, secrets);
    }

    private static Plan Scheduled(string id, string title, string start, string date = "2026-10-26", int duration = 60) => new()
    {
        Id = id, Title = title, Date = date, Start = start, DurationMin = duration,
        Status = "todo", Priority = "medium", Repeat = "none", CreatedAt = 1, UpdatedAt = 1
    };

    [Fact]
    public void Context_OnlyIncludesTodayAndOptedInUnscheduled()
    {
        var (_, session, _, _) = Make();
        session.Commit(s =>
        {
            s.Plans.Add(Scheduled("pl_today", "今天", "09:00"));
            s.Plans.Add(Scheduled("pl_other", "别的天", "09:00", "2026-10-20"));
            s.Plans.Add(new Plan { Id = "pl_in", Title = "纳入", AiPlanningDate = "2026-10-26", Status = "todo", Priority = "medium", CreatedAt = 1, UpdatedAt = 1 });
            s.Plans.Add(new Plan { Id = "pl_out", Title = "未勾选", AiPlanningDate = null, Status = "todo", Priority = "medium", CreatedAt = 1, UpdatedAt = 1 });
            s.Plans.Add(new Plan { Id = "pl_old", Title = "旧日期", AiPlanningDate = "2026-10-25", Status = "todo", Priority = "medium", CreatedAt = 1, UpdatedAt = 1 });
        });
        var snapshot = AiContext.Build(session.State, new DateOnly(2026, 10, 26));
        var ids = snapshot.Plans.Select(p => p.Id).ToList();
        Assert.Contains("pl_today", ids);
        Assert.Contains("pl_in", ids);
        Assert.DoesNotContain("pl_other", ids);
        Assert.DoesNotContain("pl_out", ids);
        Assert.DoesNotContain("pl_old", ids);
        Assert.Equal(2, snapshot.ExcludedUnscheduled);
    }

    [Fact]
    public void Context_ExcludesCoursesWhenTimetableOff()
    {
        var (_, session, _, _) = Make();
        session.Commit(s =>
        {
            s.Term = new Term { StartDate = "2026-08-31", TotalWeeks = 20 };
            s.Courses.Add(new Course { Id = "co_1", Title = "高数", Weekday = 1, Weeks = new List<int> { 9 }, Start = "08:00", DurationMin = 90, TimeMode = "fixed", CreatedAt = 1, UpdatedAt = 1 });
        });
        Assert.Empty(AiContext.Build(session.State, new DateOnly(2026, 10, 26)).Courses);
        session.Commit(s => s.Settings.TimetableEnabled = true);
        var on = AiContext.Build(session.State, new DateOnly(2026, 10, 26));
        Assert.Single(on.Courses);
        Assert.True(on.TimetableIncluded);
    }

    [Fact]
    public async Task NewAddressInStateDoesNotMakeACallWithPreviousCredential()
    {
        var (svc, session, client, _) = Make();
        Assert.True(session.Commit(s => s.Settings.ApiBaseUrl = "https://api.example.com/v2").Ok);
        Assert.False(svc.IsConfigured);
        var result = await svc.TestConnectionAsync(CancellationToken.None);
        Assert.Equal(AiFailure.NotConfigured, result.Failure);
        Assert.Equal(0, client.Calls);
    }

    [Fact]
    public async Task StalePreviewDoesNotSendOrApplyChangedPlans()
    {
        var (svc, session, client, _) = Make();
        var day = new DateOnly(2026, 10, 26);
        var old = session.Version;
        Assert.True(session.Commit(s => s.Plans.Add(Scheduled("pl_a", "整理书架", "09:00"))).Ok);
        Assert.Equal(AiFailure.Cancelled, (await svc.GenerateAsync("a", day, old, CancellationToken.None)).Failure);
        Assert.Equal(0, client.Calls);
        Assert.True((await svc.GenerateAsync("b", day, session.Version, CancellationToken.None)).Ok);
        var decision = Assert.Single(session.State.Decisions);
        Assert.True(svc.MatchesContext(decision, day));
        Assert.False(svc.MatchesContext(decision, day.AddDays(1)));
        Assert.True(session.Commit(s => s.Memos.Add(new Memo { Id = "me_a", Body = "本地" })).Ok);
        Assert.True(svc.MatchesContext(decision, day));
        Assert.True(session.Commit(s => s.Plans[0].Note = "新备注").Ok);
        Assert.False(svc.MatchesContext(decision, day));
    }

    [Fact]
    public async Task Generate_NotConfiguredFailsWithoutCall()
    {
        var (svc, _, client, _) = Make(configured: false);
        var result = await svc.GenerateAsync("r1", new DateOnly(2026, 10, 26), string.Empty, CancellationToken.None);
        Assert.Equal(AiFailure.NotConfigured, result.Failure);
        Assert.Equal(0, client.Calls);
    }

    [Fact]
    public async Task Generate_EmptyContextFails()
    {
        var (svc, session, client, _) = Make();
        var result = await svc.GenerateAsync("r1", new DateOnly(2026, 10, 26), session.Version, CancellationToken.None);
        Assert.False(result.Ok);
        Assert.Equal(0, client.Calls);
    }

    [Fact]
    public async Task Generate_StoresDecisionOnSuccess()
    {
        var (svc, session, client, _) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_a", "写报告", "09:00")));
        client.Content = "{\"verdict\":\"先写报告\",\"summary\":\"上午集中\",\"order\":[{\"id\":\"pl_a\",\"date\":\"2026-10-26\",\"start\":\"10:00\"}]}";
        var result = await svc.GenerateAsync("r1", new DateOnly(2026, 10, 26), session.Version, CancellationToken.None);
        Assert.True(result.Ok, result.Detail);
        Assert.Single(session.State.Decisions);
        Assert.Equal("先写报告", session.State.Decisions[0].Verdict);
        Assert.Equal("10:00", session.State.Decisions[0].Order[0].Start);
        Assert.StartsWith("de_", session.State.Decisions[0].Id);
    }

    [Fact]
    public async Task Generate_RejectsUnknownPlanId()
    {
        var (svc, session, client, _) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_a", "写报告", "09:00")));
        client.Content = "{\"verdict\":\"x\",\"order\":[{\"id\":\"pl_ghost\",\"date\":\"2026-10-26\",\"start\":\"10:00\"}]}";
        var result = await svc.GenerateAsync("r1", new DateOnly(2026, 10, 26), session.Version, CancellationToken.None);
        Assert.Equal(AiFailure.InvalidResponse, result.Failure);
        Assert.Empty(session.State.Decisions);
    }

    [Fact]
    public async Task Generate_DiscardsStaleResponseWhenStateChanged()
    {
        var (svc, session, client, _) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_a", "写报告", "09:00")));
        var version = session.Version;
        client.OnBeforeReturn = () => session.Commit(s => s.Plans.Add(Scheduled("pl_b", "后来加的", "11:00")));
        var result = await svc.GenerateAsync("r1", new DateOnly(2026, 10, 26), version, CancellationToken.None);
        Assert.Equal(AiFailure.Cancelled, result.Failure);
        Assert.Empty(session.State.Decisions);
    }

    [Theory]
    [InlineData(AiFailure.Unauthorized)]
    [InlineData(AiFailure.RateLimited)]
    [InlineData(AiFailure.Timeout)]
    [InlineData(AiFailure.ServerError)]
    public async Task Generate_PropagatesFailureWithoutRetry(AiFailure failure)
    {
        var (svc, session, client, _) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_a", "写报告", "09:00")));
        client.Failure = failure;
        var result = await svc.GenerateAsync("r1", new DateOnly(2026, 10, 26), session.Version, CancellationToken.None);
        Assert.Equal(failure, result.Failure);
        Assert.Equal(1, client.Calls);   // 不做自动重试
        Assert.Empty(session.State.Decisions);
    }

    [Fact]
    public async Task Generate_HonoursCancellation()
    {
        var (svc, session, client, _) = Make();
        session.Commit(s => s.Plans.Add(Scheduled("pl_a", "写报告", "09:00")));
        client.Delay = TimeSpan.FromSeconds(5);
        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(80));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            svc.GenerateAsync("r1", new DateOnly(2026, 10, 26), session.Version, cts.Token));
        Assert.Empty(session.State.Decisions);
    }

    [Fact]
    public void Apply_MovesPlansAndUndoRestores()
    {
        var (svc, session, _, _) = Make();
        session.Commit(s =>
        {
            s.Plans.Add(Scheduled("pl_a", "写报告", "09:00"));
            s.Decisions.Add(new Decision
            {
                Id = "de_1", CreatedAt = 1, ContextHash = "h", Model = "m", Verdict = "v",
                Order = new List<DecisionChange> { new() { Id = "pl_a", Date = "2026-10-26", Start = "14:00" } }
            });
        });
        var applied = svc.Apply("de_1", allowConflicts: false);
        Assert.True(applied.Ok, applied.Detail);
        Assert.Equal("14:00", session.State.Plans[0].Start);
        Assert.NotNull(session.State.Decisions[0].AppliedAt);

        var undone = svc.Undo(applied.UndoToken!);
        Assert.True(undone.Ok, undone.Detail);
        Assert.Equal("09:00", session.State.Plans[0].Start);
    }

    [Fact]
    public void Apply_BlocksOnConflictUnlessAllowed()
    {
        var (svc, session, _, _) = Make();
        session.Commit(s =>
        {
            s.Plans.Add(Scheduled("pl_a", "写报告", "09:00"));
            s.Plans.Add(Scheduled("pl_b", "开会", "10:00"));
            s.Decisions.Add(new Decision
            {
                Id = "de_1", CreatedAt = 1, ContextHash = "h", Model = "m", Verdict = "v",
                Order = new List<DecisionChange> { new() { Id = "pl_a", Date = "2026-10-26", Start = "10:30" } }
            });
        });
        var blocked = svc.Apply("de_1", allowConflicts: false);
        Assert.False(blocked.Ok);
        Assert.Equal("apply.conflicts", blocked.Detail);
        Assert.Equal("09:00", session.State.Plans[0].Start);
        Assert.Null(session.State.Decisions[0].AppliedAt);

        var allowed = svc.Apply("de_1", allowConflicts: true);
        Assert.True(allowed.Ok);
        Assert.Equal("10:30", session.State.Plans[0].Start);
    }

    [Fact]
    public void Apply_SkipsDoneAndUnknownPlans()
    {
        var (svc, session, _, _) = Make();
        session.Commit(s =>
        {
            var done = Scheduled("pl_done", "已做", "09:00");
            done.Status = "done";
            s.Plans.Add(done);
            s.Decisions.Add(new Decision
            {
                Id = "de_1", CreatedAt = 1, ContextHash = "h", Model = "m", Verdict = "v",
                Order = new List<DecisionChange>
                {
                    new() { Id = "pl_done", Date = "2026-10-26", Start = "10:00" },
                    new() { Id = "pl_ghost", Date = "2026-10-26", Start = "11:00" }
                }
            });
        });
        var result = svc.Apply("de_1", allowConflicts: true);
        Assert.False(result.Ok);
        Assert.Equal("apply.nothing", result.Detail);
        Assert.Equal("09:00", session.State.Plans[0].Start);
    }
}
