using System.Text.Json;
using Planner.Core.Models;
using Planner.Core.Ports;

namespace Planner.Core.Services;

/// <summary>应用级状态会话：持有“已验证快照 + 版本 + 持久化状态”。
/// 页面只读取 State；任何修改都经 Commit 走一次完整校验 + 版本化事务。
/// 读取本身不推进版本，只有真实提交才更新。</summary>
public sealed class StateSession
{
    private static readonly JsonSerializerOptions CloneOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly IStateRepository _repository;

    public StateSession(IStateRepository repository) => _repository = repository;

    public AppState State { get; private set; } = new();
    public string Version { get; private set; } = string.Empty;
    public StateLoadStatus LoadStatus { get; private set; } = StateLoadStatus.Missing;
    public string? LoadDetail { get; private set; }

    /// <summary>主文件不可信时禁止常规写入，UI 必须展示恢复入口。</summary>
    public bool CanWrite => LoadStatus is StateLoadStatus.Valid or StateLoadStatus.Missing;

    /// <summary>主文件缺失但存在可用 previous 时必须提示恢复，而不是当作首次使用。</summary>
    public StateLoadResult Open()
    {
        var result = _repository.Load();
        LoadStatus = result.Status;
        LoadDetail = result.Detail;
        if (result.IsValid)
        {
            State = result.State!;
            Version = result.Version;
        }
        else
        {
            State = new AppState();
            Version = string.Empty;
        }
        return result;
    }

    /// <summary>只允许在 LoadStatus 为 Missing 且用户明确确认后调用。</summary>
    public SaveResult StartFresh()
    {
        if (LoadStatus != StateLoadStatus.Missing)
            return SaveResult.Blocked("state." + LoadStatus);
        State = new AppState();
        return Save(State);
    }

    public SaveResult Save(AppState candidate)
    {
        if (!CanWrite)
            return SaveResult.Blocked("state." + LoadStatus);
        var result = _repository.Save(candidate, Version);
        if (result.Ok)
        {
            State = candidate;
            Version = result.Version;
            LoadStatus = StateLoadStatus.Valid;
            LoadDetail = null;
        }
        return result;
    }

    /// <summary>在副本上执行修改；只有持久化成功才采纳，失败时内存快照保持原样。</summary>
    public SaveResult Commit(Action<AppState> mutate)
    {
        if (!CanWrite)
            return SaveResult.Blocked("state." + LoadStatus);
        var working = Clone(State);
        mutate(working);
        var errors = StateValidator.Validate(working);
        if (errors.Count > 0) return SaveResult.Invalid(string.Join(",", errors.Take(4)));
        return Save(working);
    }

    public AppState Clone(AppState source) =>
        JsonSerializer.Deserialize<AppState>(JsonSerializer.Serialize(source, CloneOptions), CloneOptions) ?? new AppState();
}
