using Planner.Core.Models;

namespace Planner.Core.Services;

/// <summary>计划用例。所有修改经 StateSession 一次校验 + 事务提交；UI/AI/导入共用同一入口。</summary>
public sealed class PlanService
{
    private readonly StateSession _session;

    public PlanService(StateSession session) => _session = session;

    public SaveResult Create(PlanDraft draft)
    {
        var errors = ValidateDraft(draft);
        if (errors is not null) return SaveResult.Invalid(errors);
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var plan = draft.ToPlan("pl_" + Guid.NewGuid().ToString("N"), now);
        var result = _session.Commit(state => state.Plans.Add(plan));
        return result;
    }

    public SaveResult Update(string planId, PlanDraft draft)
    {
        var errors = ValidateDraft(draft);
        if (errors is not null) return SaveResult.Invalid(errors);
        if (_session.State.Plans.All(p => p.Id != planId)) return SaveResult.Invalid("plan.missing");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return _session.Commit(state =>
        {
            var index = state.Plans.FindIndex(p => p.Id == planId);
            if (index < 0) return;
            var updated = draft.ToPlan(planId, state.Plans[index].CreatedAt);
            updated.UpdatedAt = now;
            updated.Status = state.Plans[index].Status;
            updated.CompletedAt = state.Plans[index].CompletedAt;
            updated.LastDoneDate = state.Plans[index].LastDoneDate;
            if (updated.Repeat != "none") updated.Status = "todo";
            state.Plans[index] = updated;
        });
    }

    public SaveResult Remove(string planId) =>
        _session.Commit(state => state.Plans.RemoveAll(p => p.Id == planId));

    /// <summary>完成/取消完成。重复计划按“本次发生日期”记录，不做永久隐藏。</summary>
    public SaveResult ToggleDone(string planId, DateOnly today)
    {
        var current = _session.State.Plans.FirstOrDefault(p => p.Id == planId);
        if (current is null) return SaveResult.Invalid("plan.missing");
        if (current.Repeat != "none" && !PlanSchedule.OccursOn(current, today))
            return SaveResult.Invalid("plan.notDueToday");
        var stamp = today.ToString("yyyy-MM-dd");
        return _session.Commit(state =>
        {
            var plan = state.Plans.Find(p => p.Id == planId);
            if (plan is null) return;
            var done = PlanSchedule.IsDoneOn(plan, today);
            plan.Status = done || plan.Repeat != "none" ? "todo" : "done";
            plan.CompletedAt = done ? null : DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            plan.LastDoneDate = done ? null : stamp;
            plan.UpdatedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        });
    }

    /// <summary>所有未完成计划（不带日期语义，按日程排序）。今日投影另由 TodayQuery 负责。</summary>
    public IReadOnlyList<Plan> OpenPlans() =>
        _session.State.Plans
            .Where(p => p.Status == "todo")
            .OrderBy(p => p.Date ?? "9999-99-99", StringComparer.Ordinal)
            .ThenBy(p => p.Start ?? "99:99", StringComparer.Ordinal)
            .ToList();

    private static string? ValidateDraft(PlanDraft draft)
    {
        if (string.IsNullOrWhiteSpace(draft.Title)) return "plan.title.empty";
        if (draft.Title.Trim().Length > StateValidator.MaxTitleLength) return "plan.title.tooLong";
        if ((draft.Note ?? string.Empty).Length > StateValidator.MaxPlanNoteLength) return "plan.note.tooLong";
        var hasDate = !string.IsNullOrEmpty(draft.Date);
        var hasStart = !string.IsNullOrEmpty(draft.Start);
        if (hasDate != hasStart || hasDate != draft.DurationMin.HasValue) return "plan.schedule.partial";
        if (hasDate && !StateValidator.TryParseDate(draft.Date, out _)) return "plan.date.invalid";
        if (hasStart && !StateValidator.TryParseClock(draft.Start, out _)) return "plan.start.invalid";
        if (draft.DurationMin is < StateValidator.MinDurationMinutes or > StateValidator.MaxDurationMinutes)
            return "plan.duration.range";
        if (!new[] { "high", "medium", "low" }.Contains(draft.Priority)) return "plan.priority.invalid";
        if (!new[] { "none", "daily", "weekly" }.Contains(draft.Repeat)) return "plan.repeat.invalid";
        if (draft.Repeat != "none" && draft.RepeatEndDate is not null && hasDate)
        {
            if (!StateValidator.TryParseDate(draft.RepeatEndDate, out var end)) return "plan.repeatEnd.invalid";
            if (StateValidator.TryParseDate(draft.Date, out var first))
            {
                if (end < first) return "plan.repeatEnd.beforeStart";
                if (draft.Repeat == "weekly" && draft.RepeatDays is { Count: > 0 }
                    && PlanSchedule.NextOccurrence(draft.ToPlan("preview", 0), first) is null)
                    return "plan.repeat.noOccurrence";
            }
        }
        return null;
    }
}

/// <summary>新建/编辑计划的输入。</summary>
public sealed record PlanDraft(
    string Title,
    string? Date,
    string? Start,
    int? DurationMin,
    string Priority = "medium",
    string Note = "",
    string Repeat = "none",
    IReadOnlyList<int>? RepeatDays = null,
    string? RepeatEndDate = null,
    string? AiPlanningDate = null)
{
    public Plan ToPlan(string id, long createdAt) => new()
    {
        Id = id,
        Title = Title.Trim(),
        Note = Note,
        Date = string.IsNullOrEmpty(Date) ? null : Date,
        Start = string.IsNullOrEmpty(Start) ? null : Start,
        DurationMin = DurationMin,
        Priority = Priority,
        Status = "todo",
        Repeat = Repeat,
        RepeatDays = (RepeatDays ?? Array.Empty<int>()).OrderBy(d => d).ToList(),
        RepeatEndDate = RepeatEndDate,
        AiPlanningDate = string.IsNullOrEmpty(AiPlanningDate) ? null : AiPlanningDate,
        CreatedAt = createdAt,
        UpdatedAt = createdAt
    };
}
