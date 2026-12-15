using Planner.Core.Localization;
using System.Security.Cryptography;
using System.Text;
using Planner.Core.Models;
using Planner.Core.Ports;

namespace Planner.Core.Services;

public sealed record DecisionOutcome(AiFailure Failure, Decision? Decision, string? Detail)
{
    public bool Ok => Failure == AiFailure.None && Decision is not null;
}

public sealed record ApplyPreview(IReadOnlyList<DecisionChange> Changes, IReadOnlyList<string> Conflicts,
    int Skipped, IReadOnlyList<string> Details);

public sealed record ApplyOutcome(bool Ok, string? Detail, string? UndoToken, ApplyPreview? Preview);

/// <summary>裁决的生成、应用与撤回。
/// 每次请求携带 requestId 与内容版本；每个 await 之后与落库之前都重新校验有效性，
/// 过期响应不得覆盖新状态。付费请求不做自动重试。</summary>
public sealed class DecisionService
{
    private readonly StateSession _session;
    private readonly IAiClient _client;
    private readonly ISecretStore _secrets;

    public DecisionService(StateSession session, IAiClient client, ISecretStore secrets)
    {
        _session = session;
        _client = client;
        _secrets = secrets;
    }

    public AiFailure LastFailure { get; private set; } = AiFailure.None;
    public string? LastFailureDetail { get; private set; }

    public bool IsConfigured => _session.State.Settings.Model.Length > 0
        && AiEndpoint.TryResolve(_session.State.Settings.ApiBaseUrl, out var target) && _secrets.CanUse(target);

    /// <summary>连接测试：只发一次极短请求，不写入裁决历史。</summary>
    public async Task<AiResult> TestConnectionAsync(CancellationToken cancellationToken)
    {
        if (!IsConfigured) return AiResult.Fail(AiFailure.NotConfigured);
        var prompt = BuildPrompt(Ui.T("只回复一个词：OK"), test: true);
        if (prompt is null) return AiResult.Fail(AiFailure.NotConfigured);
        var result = await _client.CompleteAsync(prompt, cancellationToken);
        LastFailure = result.Failure;
        LastFailureDetail = result.Detail;
        return result;
    }

    /// <summary>生成裁决。contentVersion 用于丢弃过期结果。</summary>
    public async Task<DecisionOutcome> GenerateAsync(string requestId, DateOnly today, string contentVersion, CancellationToken cancellationToken)
    {
        if (!IsConfigured) return Fail(AiFailure.NotConfigured, Ui.T("尚未配置服务地址、模型或 Key"));
        if (_session.Version != contentVersion) return Fail(AiFailure.Cancelled, "stateChanged");

        var snapshot = AiContext.Build(_session.State, today);
        if (snapshot.Plans.Count == 0) return Fail(AiFailure.InvalidResponse, Ui.T("今天没有纳入规划的计划"));

        var prompt = BuildPrompt(AiContext.BuildUserPrompt(snapshot), test: false);
        if (prompt is null) return Fail(AiFailure.NotConfigured, null);

        var result = await _client.CompleteAsync(prompt, cancellationToken);
        cancellationToken.ThrowIfCancellationRequested();
        if (!result.Ok) return Fail(result.Failure, result.Detail);

        // 请求期间状态可能已变，过期响应直接丢弃。
        if (_session.Version != contentVersion) return Fail(AiFailure.Cancelled, "stateChanged");

        var allowed = snapshot.Plans.Select(p => p.Id).ToHashSet(StringComparer.Ordinal);
        if (!DecisionParser.TryParse(result.Completion!.Content, allowed, out var parsed, out var parseError) || parsed is null)
            return Fail(AiFailure.InvalidResponse, parseError);

        var contextHash = Hash(AiContext.BuildUserPrompt(snapshot));
        var decision = new Decision
        {
            Id = "de_" + Guid.NewGuid().ToString("N"),
            CreatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            ContextHash = contextHash,
            Model = _session.State.Settings.Model,
            Verdict = parsed.Verdict,
            Summary = parsed.Summary,
            Order = parsed.Order.ToList(),
            AppliedAt = null
        };

        var save = _session.Commit(state =>
        {
            state.Decisions.Insert(0, decision);
            while (state.Decisions.Count > StateValidator.MaxDecisions) state.Decisions.RemoveAt(state.Decisions.Count - 1);
        });
        if (!save.Ok) return Fail(AiFailure.InvalidResponse, save.Detail);

        LastFailure = AiFailure.None;
        LastFailureDetail = null;
        return new DecisionOutcome(AiFailure.None, decision, null);
    }

    public bool MatchesContext(Decision decision, DateOnly today) =>
        decision.ContextHash == Hash(AiContext.BuildUserPrompt(AiContext.Build(_session.State, today)));

    /// <summary>只预览，不修改用户数据。</summary>
    public ApplyPreview Preview(Decision decision) => SchedulePreview.Build(_session.State, decision);

    private sealed record PreviousSlot(string Id, string? Date, string? Start, int? DurationMin,
        string? AiPlanningDate, long UpdatedAt);
    private sealed record UndoEntry(string Token, string Version, string DecisionId, long? AppliedAt,
        IReadOnlyList<PreviousSlot> Plans);
    private UndoEntry? _undo;

    public bool CanUndo(string? token) =>
        _undo is { } undo && undo.Token == token && undo.Version == _session.Version;

    public ApplyOutcome Apply(string decisionId, bool allowConflicts, string? expectedVersion = null)
    {
        if (expectedVersion is not null && expectedVersion != _session.Version)
            return new ApplyOutcome(false, "apply.stale", null, null);
        var decision = _session.State.Decisions.FirstOrDefault(d => d.Id == decisionId);
        if (decision is null) return new ApplyOutcome(false, "decision.missing", null, null);

        var preview = Preview(decision);
        if (preview.Changes.Count == 0) return new ApplyOutcome(false, "apply.nothing", null, preview);
        if (preview.Conflicts.Count > 0 && !allowConflicts)
            return new ApplyOutcome(false, "apply.conflicts", null, preview);

        var before = new List<PreviousSlot>();
        var stamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var save = _session.Commit(state =>
        {
            var plans = state.Plans.ToDictionary(p => p.Id);
            foreach (var change in preview.Changes)
            {
                var plan = plans[change.Id];
                before.Add(new PreviousSlot(plan.Id, plan.Date, plan.Start, plan.DurationMin,
                    plan.AiPlanningDate, plan.UpdatedAt));
                plan.Date = change.Date;
                plan.Start = change.Start;
                plan.DurationMin ??= PlanSchedule.DefaultDuration;
                plan.AiPlanningDate = null;
                plan.UpdatedAt = stamp;
            }
            state.Decisions.First(d => d.Id == decisionId).AppliedAt = stamp;
        });
        if (!save.Ok) return new ApplyOutcome(false, save.Detail ?? save.Status.ToString(), null, preview);

        var token = "undo_" + Guid.NewGuid().ToString("N");
        _undo = new UndoEntry(token, _session.Version, decisionId, decision.AppliedAt, before);
        return new ApplyOutcome(true, null, token, preview);
    }

    /// <summary>撤回最近一次成功的应用，保留之后由用户进行的修改。</summary>
    public ApplyOutcome Undo(string token)
    {
        if (_undo is not { } undo || !CanUndo(token))
            return new ApplyOutcome(false, "undo.expired", null, null);
        var save = _session.Commit(state =>
        {
            foreach (var old in undo.Plans)
            {
                var plan = state.Plans.First(p => p.Id == old.Id);
                plan.Date = old.Date;
                plan.Start = old.Start;
                plan.DurationMin = old.DurationMin;
                plan.AiPlanningDate = old.AiPlanningDate;
                plan.UpdatedAt = old.UpdatedAt;
            }
            state.Decisions.First(d => d.Id == undo.DecisionId).AppliedAt = undo.AppliedAt;
        });
        if (!save.Ok) return new ApplyOutcome(false, save.Detail ?? save.Status.ToString(), null, null);
        _undo = null;
        return new ApplyOutcome(true, null, null, null);
    }

    private AiPrompt? BuildPrompt(string userPrompt, bool test)
    {
        var settings = _session.State.Settings;
        if (settings.ApiBaseUrl.Length == 0 || settings.Model.Length == 0) return null;
        var system = test ? Ui.T("你是连接测试助手。只回复 OK。") : AiContext.SystemPrompt + Ui.ReplyInstruction;
        return new AiPrompt(settings.ApiBaseUrl, settings.Model, system, userPrompt);
    }

    private DecisionOutcome Fail(AiFailure failure, string? detail)
    {
        LastFailure = failure;
        LastFailureDetail = detail;
        return new DecisionOutcome(failure, null, detail);
    }

    private static string Hash(string text) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..32];
}
