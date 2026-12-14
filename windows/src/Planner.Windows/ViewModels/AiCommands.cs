using System.Windows;
using Planner.Core.Models;
using Planner.Core.Ports;
using Planner.Core.Services;
using Planner.Windows.Common;

namespace Planner.Windows.ViewModels;

public sealed partial class MainViewModel
{
    private readonly AiSettingsService _aiSettings;
    private CancellationTokenSource? _currentRequest;
    private AiContext.Snapshot _aiSnapshot = new(default, [], [], false, 0);
    private string _aiBaseUrlDraft = string.Empty;
    private string _aiModelDraft = string.Empty;
    private string _aiKeyDraft = string.Empty;
    private string _aiStatus = string.Empty;
    private string? _applyUndoToken;

    public string AiBaseUrl
    {
        get => _aiBaseUrlDraft;
        set
        {
            if (!Set(ref _aiBaseUrlDraft, value)) return;
            AiKey = string.Empty;
            OnAiDraftChanged();
        }
    }

    public string AiModel
    {
        get => _aiModelDraft;
        set { if (Set(ref _aiModelDraft, value)) OnAiDraftChanged(); }
    }

    /// <summary>只用于输入新 Key；不从密钥库回读，不显示掩码。</summary>
    public string AiKey
    {
        get => _aiKeyDraft;
        set { if (Set(ref _aiKeyDraft, value)) OnAiDraftChanged(); }
    }

    public string AiStatus { get => _aiStatus; private set => Set(ref _aiStatus, value); }

    public bool AiConfigured => _decisions.IsConfigured;
    public bool ShowAi => AiConfigured || HasDecision;
    public bool AiBusy => _currentRequest is not null;
    public bool HasAiPlans => _aiSnapshot.Plans.Count > 0;
    public bool UncommittedAi => AiKey.Length > 0 || AiModel.Trim() != _session.State.Settings.Model
        || AiBaseUrl.Trim() != _session.State.Settings.ApiBaseUrl;
    private bool CanSend => !AiBusy && !UncommittedAi && AiConfigured;

    public string AiKeyState => !_secrets.HasSecret ? "未设置"
        : AiEndpoint.TryResolve(AiBaseUrl, out var target) && _secrets.CanUse(target) ? "已绑定本机和当前地址" : "需重新填写";
    public string AiTestHint => UncommittedAi ? "请先保存修改，测试只使用已保存的配置。"
        : AiConfigured ? $"测试将向 {AiDestination} 发送一条测试文本，可能产生费用。"
        : "请填写地址、模型和密钥，保存后可测试连接。";
    public string AiDestination => AiEndpoint.TryResolve(_session.State.Settings.ApiBaseUrl, out var target)
        ? target.AbsoluteUri : "尚未配置服务";
    public string AiSendSummary => !AiConfigured ? "当前没有可用的密钥，请前往设置。"
        : UncommittedAi ? "设置中有尚未保存的更改。请先保存配置。"
        : !HasAiPlans ? "今天没有可供安排的待办。可以新建计划，或将未排期计划加入今日建议。"
        : $"生成时将发送 {_aiSnapshot.Plans.Count} 项计划及备注、{_aiSnapshot.Courses.Count} 项课程的名称与时间。"
            + "不会发送备忘和课程地点。服务商可能收费。";
    public string AiPreviewText
    {
        get
        {
            var lines = _aiSnapshot.Plans.Select(p => $"{p.Start ?? "未排期"} · {p.Title} · {p.DurationMin} 分钟"
                + (p.Note.Length > 0 ? "\n    " + p.Note : ""));
            return string.Join("\n", lines.Concat(_aiSnapshot.Courses.Select(c => "课程 · " + c)));
        }
    }

    public bool HasDecision => LatestDecision is not null;
    public string DecisionVerdict => LatestDecision?.Verdict ?? string.Empty;
    public string DecisionSummary => LatestDecision?.Summary ?? string.Empty;
    public string DecisionMeta => LatestDecision is null
        ? string.Empty
        : "生成于 " + DateTimeOffset.FromUnixTimeMilliseconds(LatestDecision.CreatedAt).ToLocalTime().ToString("MM-dd HH:mm")
          + " · " + LatestDecision.Model
          + (LatestDecision.AppliedAt is null ? string.Empty : " · 已应用");
    public string DecisionOrderText
    {
        get
        {
            var decision = LatestDecision;
            if (decision is null || decision.Order.Count == 0) return "没有时间调整建议。";
            if (IsOutdated) return "日期或日程内容已变化，请重新生成建议。";
            if (decision.AppliedAt is not null) return "调整已写入计划，可在今日或计划中查看。";
            var preview = _decisions.Preview(decision);
            var lines = new List<string>(preview.Details);
            if (preview.Skipped > 0)
                lines.Add($"保留原安排或跳过 {preview.Skipped} 项（包含已完成、重复或已移除的计划）。");
            if (preview.Conflicts.Count > 0)
            {
                lines.Add("\n时间重叠");
                lines.AddRange(preview.Conflicts);
            }
            return string.Join("\n", lines);
        }
    }

    public bool HasApplyUndo => _decisions.CanUndo(_applyUndoToken);
    private bool IsOutdated => LatestDecision is { AppliedAt: null } current
        && !_decisions.MatchesContext(current, DateOnly.FromDateTime(DateTime.Now));
    public bool CanApplyDecision => LatestDecision is { AppliedAt: null } decision
        && !IsOutdated && !AiBusy && _decisions.Preview(decision).Changes.Count > 0;

    private Decision? LatestDecision => _session.State.Decisions.FirstOrDefault();

    private void OnAiDraftChanged()
    {
        CancelAi();
        AiStatus = string.Empty;
        NotifyRequestState();
    }

    private void NotifyRequestState()
    {
        OnPropertyChanged(nameof(AiTestHint));
        OnPropertyChanged(nameof(UncommittedAi));
        OnPropertyChanged(nameof(AiKeyState));
        OnPropertyChanged(nameof(AiSendSummary));
        OnPropertyChanged(nameof(AiBusy));
        OnPropertyChanged(nameof(CanApplyDecision));
        (TestConnectionCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
        (GenerateDecisionCommand as AsyncRelayCommand)?.RaiseCanExecuteChanged();
    }

    private void NotifyAi()
    {
        _aiSnapshot = AiContext.Build(_session.State, DateOnly.FromDateTime(DateTime.Now));
        OnPropertyChanged(nameof(ShowAi));
        OnPropertyChanged(nameof(AiDestination));
        OnPropertyChanged(nameof(HasAiPlans));
        OnPropertyChanged(nameof(AiPreviewText));
        OnPropertyChanged(nameof(AiConfigured));
        OnPropertyChanged(nameof(HasDecision));
        OnPropertyChanged(nameof(DecisionVerdict));
        OnPropertyChanged(nameof(DecisionSummary));
        OnPropertyChanged(nameof(DecisionMeta));
        OnPropertyChanged(nameof(DecisionOrderText));
        OnPropertyChanged(nameof(HasApplyUndo));
        if (HasNotice && _noticeVersion != _session.Version) DismissNotice();
        NotifyRequestState();
    }

    private void SaveAiConfig()
    {
        CancelAi();
        var result = _aiSettings.Save(AiBaseUrl, AiModel, AiKey);
        if (result.Ok)
        {
            AiBaseUrl = _session.State.Settings.ApiBaseUrl;
            AiModel = _session.State.Settings.Model;
            AiKey = string.Empty;
        }
        AiStatus = result.Message;
        NotifyAi();
        OnPropertyChanged(nameof(Version));
    }

    private void ClearAiKey()
    {
        CancelAi();
        var result = _aiSettings.Clear();
        if (result.Ok) AiKey = string.Empty;
        AiStatus = result.Message;
        NotifyAi();
    }

    private void ReportAiError(Exception _) => AiStatus = "请求失败，请检查配置和服务状态。";

    public void CancelAi()
    {
        if (_currentRequest is null) return;
        _currentRequest.Cancel();
        AiStatus = "已停止等待。已发送的内容无法撤回。";
    }

    private async Task RunAiAsync(bool test)
    {
        if (!CanSend) return;
        var today = DateOnly.FromDateTime(DateTime.Now);
        if (!test && today != _aiSnapshot.Today) { Refresh(); AiStatus = "日期已变化，请先核对今天的发送范围。"; return; }
        using var request = new CancellationTokenSource();
        _currentRequest = request;
        NotifyRequestState();
        try
        {
            if (test)
            {
                AiStatus = "正在测试连接…";
                var result = await _decisions.TestConnectionAsync(request.Token);
                if (!request.IsCancellationRequested)
                    AiStatus = result.Ok ? "连接成功 · " + result.Completion!.Model : "连接失败：" + DescribeAiFailure(result.Failure);
                return;
            }

            AiStatus = "正在生成建议…";
            var outcome = await _decisions.GenerateAsync("req-" + Guid.NewGuid().ToString("N")[..8],
                today, _session.Version, request.Token);
            if (request.IsCancellationRequested) return;
            AiStatus = outcome.Ok ? "建议已生成。确认时间后再应用。" : "生成失败：" + DescribeAiFailure(outcome.Failure);
        }
        catch (OperationCanceledException) when (request.IsCancellationRequested) { }
        finally
        {
            _currentRequest = null;
            NotifyAi();
            OnPropertyChanged(nameof(Version));
        }
    }

    private void ApplyDecision()
    {
        var decision = LatestDecision;
        if (decision is null || !CanApplyDecision) { NotifyAi(); return; }
        var version = _session.Version;
        var preview = _decisions.Preview(decision);
        var overlaps = preview.Conflicts.Count > 0;
        if (overlaps)
        {
            var example = string.Join("\n", preview.Conflicts.Take(3));
            var more = preview.Conflicts.Count > 3 ? "\n完整预览可在建议下方查看。" : "";
            var message = $"{example}{more}\n\n仍要应用这 {preview.Changes.Count} 项调整吗？";
            if (MessageBox.Show(message, "时间重叠", MessageBoxButton.YesNo,
                    MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes) return;
        }
        var outcome = _decisions.Apply(decision.Id, overlaps, version);
        if (!outcome.Ok)
        {
            AiStatus = outcome.Detail switch
            {
                "apply.stale" or "apply.conflicts" => "安排已变化，请重新查看时间后再应用。",
                "apply.nothing" => "没有可应用的调整。",
                _ => "无法保存调整，请检查文件状态。"
            };
            NotifyAi();
            return;
        }
        _applyUndoToken = outcome.UndoToken;
        AiStatus = $"已应用 {preview.Changes.Count} 项调整。下次修改前可以撤回。";
        Refresh();
    }

    private void UndoApply()
    {
        if (_applyUndoToken is null) return;
        var outcome = _decisions.Undo(_applyUndoToken);
        if (!outcome.Ok)
        {
            AiStatus = outcome.Detail == "undo.expired" ? "已有新的修改，保留了最新安排。" : "撤回未保存，请重试。";
            NotifyAi();
            return;
        }
        _applyUndoToken = null;
        AiStatus = "已撤回上次应用。";
        Refresh();
    }

    private static string DescribeAiFailure(AiFailure failure) => failure switch
    {
        AiFailure.NotConfigured => "尚未配置服务地址、模型或 Key",
        AiFailure.Unauthorized => "Key 无效或没有权限（401）",
        AiFailure.RateLimited => "被限流（429），请稍后再试；不会自动重试",
        AiFailure.Timeout => "请求超时；不会自动重试",
        AiFailure.Network => "网络不可达",
        AiFailure.ServerError => "服务端错误",
        AiFailure.Oversize => "响应过大被拒绝",
        AiFailure.InvalidResponse => "返回内容不符合约定结构",
        AiFailure.Cancelled => "请求已取消或内容已变化",
        _ => failure.ToString()
    };
}
