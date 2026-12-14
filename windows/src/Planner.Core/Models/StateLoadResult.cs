namespace Planner.Core.Models;

/// <summary>读取状态的确定性结果。禁止用空集合/ null 隐式表达不同失败情形。</summary>
public enum StateLoadStatus
{
    /// <summary>主文件存在且完整通过校验。</summary>
    Valid,
    /// <summary>主文件不存在。</summary>
    Missing,
    /// <summary>JSON 语法损坏、根类型错误或必需字段缺失。</summary>
    Corrupt,
    /// <summary>schemaVersion 高于当前程序支持范围。</summary>
    UnsupportedVersion,
    /// <summary>文件存在但无法读取（权限、占用、IO 错误）。</summary>
    ReadError
}

public sealed record StateLoadResult(
    StateLoadStatus Status,
    AppState? State,
    string Version,
    string? Detail,
    string? Path)
{
    public bool IsValid => Status == StateLoadStatus.Valid;

    /// <summary>是否可以安全地在其之上创建全新状态（只在没有可用副本时成立）。</summary>
    public bool CanStartFresh => Status == StateLoadStatus.Missing;

    public static StateLoadResult Valid(AppState state, string version, string path) =>
        new(StateLoadStatus.Valid, state, version, null, path);

    public static StateLoadResult Missing(string path) =>
        new(StateLoadStatus.Missing, null, string.Empty, null, path);

    public static StateLoadResult Corrupt(string detail, string path) =>
        new(StateLoadStatus.Corrupt, null, string.Empty, detail, path);

    public static StateLoadResult Unsupported(string detail, string path) =>
        new(StateLoadStatus.UnsupportedVersion, null, string.Empty, detail, path);

    public static StateLoadResult ReadError(string detail, string path) =>
        new(StateLoadStatus.ReadError, null, string.Empty, detail, path);
}

public enum SaveStatus
{
    Committed,
    /// <summary>磁盘版本与 expectedVersion 不一致，写入被拒绝。</summary>
    Conflict,
    /// <summary>候选数据未通过领域校验。</summary>
    InvalidCandidate,
    /// <summary>当前主文件不可信（损坏/未知版本/读取失败），常规保存必须被阻止。</summary>
    BlockedByUnreadableState,
    /// <summary>IO 失败，旧快照仍可恢复。</summary>
    PersistFailed
}

public sealed record SaveResult(SaveStatus Status, string Version, string? Detail)
{
    public bool Ok => Status == SaveStatus.Committed;

    public static SaveResult Committed(string version) => new(SaveStatus.Committed, version, null);
    public static SaveResult Conflict(string detail) => new(SaveStatus.Conflict, string.Empty, detail);
    public static SaveResult Invalid(string detail) => new(SaveStatus.InvalidCandidate, string.Empty, detail);
    public static SaveResult Blocked(string detail) => new(SaveStatus.BlockedByUnreadableState, string.Empty, detail);
    public static SaveResult Failed(string detail) => new(SaveStatus.PersistFailed, string.Empty, detail);
}
