using Planner.Core.Models;
using Planner.Core.Ports;
using Planner.Core.Services;

namespace Planner.Core.Tests;

/// <summary>测试用内存仓库：模拟版本化提交与损坏状态。</summary>
public sealed class InMemoryRepository : IStateRepository
{
    private string _json = string.Empty;
    public bool ForceConflict { get; set; }
    public bool ForceCorrupt { get; set; }

    public string Dump() => _json;
    public void Seed(string json) => _json = json;

    public StateLoadResult Load()
    {
        if (ForceCorrupt) return StateLoadResult.Corrupt("seeded", "mem");
        if (_json.Length == 0) return StateLoadResult.Missing("mem");
        var state = System.Text.Json.JsonSerializer.Deserialize<AppState>(_json);
        return StateLoadResult.Valid(state!, _json.GetHashCode().ToString(), "mem");
    }

    public SaveResult Save(AppState candidate, string expectedVersion)
    {
        if (ForceCorrupt) return SaveResult.Blocked("corrupt");
        if (ForceConflict) return SaveResult.Conflict("stale");
        _json = System.Text.Json.JsonSerializer.Serialize(candidate);
        return SaveResult.Committed(_json.GetHashCode().ToString());
    }

    public bool TryExportRaw(string destinationPath, out string detail)
    {
        detail = destinationPath;
        return true;
    }
}

public static class TestSession
{
    public static (StateSession session, InMemoryRepository repo) Create()
    {
        var repo = new InMemoryRepository();
        var session = new StateSession(repo);
        session.Open();
        return (session, repo);
    }
}
