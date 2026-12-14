using System.Security.Cryptography;
using System.Text;
using Planner.Core.Models;
using Planner.Core.Ports;

namespace Planner.Core.Services;

public sealed record DecisionOutcome(AiFailure Failure, Decision? Decision, string? Detail)
{
    public bool Ok => Failure == AiFailure.None && Decision is not null;
}

public sealed record ApplyPreview(IReadOnlyList<DecisionChange> Changes, IReadOnlyList<string> Conflicts, int Skipped);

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

    public bool IsConfigured => _session.State.Settings.ApiBaseUrl.Length > 0
                                && _session.State.Settings.Model.Length > 0
                                && _secrets.HasSecret;

    /// <summary>连接测试：只发一次极短请求，不写入裁决历史。</summary>
    public async Task<AiResult> TestConnectionAsync(CancellationToken cancellationToken)
    {
        var prompt = BuildPrompt("只回复一个词：OK", "连接测试");
        if (prompt is null) return AiResult.Fail(AiFailure.NotConfigured);
        var result = await _client.CompleteAsync(prompt, cancellationToken);
        LastFailure = result.Failure;
        LastFailureDetail = result.Detail;
        return result;
    }

    /// <summary>生成裁决。contentVersion 用于丢弃过期结果。</summary>
    public async Task<DecisionOutcome> GenerateAsync(string requestId, DateOnly today, string contentVersion, CancellationToken cancellationToken)
    {
        if (!IsConfigured) return Fail(AiFailure.NotConfigured, "尚未配置服务地址、模型或 Key");

        var snapshot = AiContext.Build(_session.State, today);
        if (snapshot.Plans.Count == 0) return Fail(AiFailure.InvalidResponse, "今天没有纳入规划的计划");

        var prompt = BuildPrompt(AiContext.BuildUserPrompt(snapshot), "今日裁决");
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

    /// <summary>应用裁决：只调整本次纳入的计划，冲突需显式允许。</summary>
    public ApplyPreview Preview(Decision decision)
    {
        var state = _session.State;
        var changes = new List<DecisionChange>();
        var conflicts = new List<string>();
        var skipped = 0;

        foreach (var change in decision.Order)
        {
            var plan = state.Plans.FirstOrDefault(p => p.Id == change.Id);
            if (plan is null || plan.Status == "done") { skipped++; continue; }
            if (!StateValidator.TryParseDate(change.Date, out var targetDate)) { skipped++; continue; }
            changes.Add(change);

            // 与已有计划时间重叠（同一天、时段相交、非自身）。
            if (!StateValidator.TryParseClock(change.Start, out var start) || plan.DurationMin is null) continue;
            var end = start.AddMinutes(plan.DurationMin.Value);
            foreach (var other in state.Plans)
            {
                if (other.Id == plan.Id || other.Status == "done" || !PlanSchedule.IsScheduled(other)) continue;
                if (!PlanSchedule.OccursOn(other, targetDate)) continue;
                if (!StateValidator.TryParseClock(other.Start, out var otherStart) || other.DurationMin is null) continue;
                var otherEnd = otherStart.AddMinutes(other.DurationMin.Value);
                if (start < otherEnd && otherStart < end)
                    conflicts.Add(plan.Title + " 与 " + other.Title + " 在 " + change.Start + " 重叠");
            }
        }

        return new ApplyPreview(changes, conflicts, skipped);
    }

    public ApplyOutcome Apply(string decisionId, bool allowConflicts)
    {
        var decision = _session.State.Decisions.FirstOrDefault(d => d.Id == decisionId);
        if (decision is null) return new ApplyOutcome(false, "decision.missing", null, null);

        var preview = Preview(decision);
        if (preview.Changes.Count == 0) return new ApplyOutcome(false, "apply.nothing", null, preview);
        if (preview.Conflicts.Count > 0 && !allowConflicts)
            return new ApplyOutcome(false, "apply.conflicts", null, preview);

        var before = preview.Changes
            .Select(c =>
            {
                var plan = _session.State.Plans.First(p => p.Id == c.Id);
                return new DecisionChange { Id = plan.Id, Date = plan.Date, Start = plan.Start };
            })
            .ToList();

        var save = _session.Commit(state =>
        {
            foreach (var change in preview.Changes)
            {
                var plan = state.Plans.FirstOrDefault(p => p.Id == change.Id);
                if (plan is null) continue;
                plan.Date = change.Date;
                plan.Start = change.Start;
                plan.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
            var record = state.Decisions.First(d => d.Id == decisionId);
            record.AppliedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        });

        if (!save.Ok) return new ApplyOutcome(false, save.Detail ?? save.Status.ToString(), null, preview);

        var token = "undo_" + Guid.NewGuid().ToString("N");
        PendingUndo[token] = before;
        return new ApplyOutcome(true, null, token, preview);
    }

    private readonly Dictionary<string, List<DecisionChange>> PendingUndo = new(StringComparer.Ordinal);

    /// <summary>撤回最近一次应用。撤回本身也是一次事务，失败不改变任何内容。</summary>
    public ApplyOutcome Undo(string token)
    {
        if (!PendingUndo.TryGetValue(token, out var before)) return new ApplyOutcome(false, "undo.expired", null, null);
        var save = _session.Commit(state =>
        {
            foreach (var change in before)
            {
                var plan = state.Plans.FirstOrDefault(p => p.Id == change.Id);
                if (plan is null) continue;
                plan.Date = change.Date;
                plan.Start = change.Start;
                plan.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
        });
        if (!save.Ok) return new ApplyOutcome(false, save.Detail ?? save.Status.ToString(), null, null);
        PendingUndo.Remove(token);
        return new ApplyOutcome(true, null, null, null);
    }

    private AiPrompt? BuildPrompt(string userPrompt, string purpose)
    {
        var settings = _session.State.Settings;
        if (settings.ApiBaseUrl.Length == 0 || settings.Model.Length == 0) return null;
        var system = purpose == "连接测试" ? "你是连接测试助手。只回复 OK。" : AiContext.SystemPrompt;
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
