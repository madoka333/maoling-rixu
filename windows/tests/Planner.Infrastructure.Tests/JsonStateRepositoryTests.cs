using System.Text.Json;
using Planner.Core.Models;
using Planner.Core.Services;
using Planner.Infrastructure.Persistence;
using Xunit;

namespace Planner.Infrastructure.Tests;

public sealed class JsonStateRepositoryTests : IDisposable
{
    private readonly string _root;
    private readonly string _main;

    public JsonStateRepositoryTests()
    {
        _root = Path.Combine(Path.GetTempPath(), "maolingrixu-repo-" + Guid.NewGuid().ToString("N")[..10]);
        Directory.CreateDirectory(_root);
        _main = Path.Combine(_root, "state.json");
    }

    [Fact]
    public void UndoCannotOverwriteAnotherWindowAndRefreshReadsItsChanges()
    {
        var first = new StateSession(new JsonStateRepository(_main));
        first.Open();
        Assert.True(new MemoService(first).Create("first").Ok);
        var version = first.Version;
        var second = new StateSession(new JsonStateRepository(_main));
        Assert.True(second.Open().IsValid);
        Assert.True(new MemoService(second).Create("second").Ok);
        Assert.Equal(SaveStatus.Conflict, first.UndoLast(version).Status);
        Assert.Single(first.State.Memos);
        Assert.True(first.Reload().IsValid);
        Assert.Equal(second.Version, first.Version);
        Assert.Equal(new[] { "second", "first" }, first.State.Memos.Select(m => m.Body));
        Assert.False(first.HasPrevious);
        Assert.Equal(SaveStatus.Conflict, first.UndoLast(first.Version).Status);
        Assert.Equal(2, new JsonStateRepository(_main).Load().State!.Memos.Count);
    }

    public void Dispose()
    {
        try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
    }

    private JsonStateRepository Repo() => new(_main);
    private static AppState Seed(string title = "样例")
    {
        var state = new AppState();
        state.Plans.Add(new Plan { Id = "pl_1", Title = title, CreatedAt = 1, UpdatedAt = 1, Status = "todo", Priority = "medium", Repeat = "none" });
        return state;
    }

    [Fact]
    public void Load_MissingFile_ReturnsMissing()
    {
        var result = Repo().Load();
        Assert.Equal(StateLoadStatus.Missing, result.Status);
        Assert.Null(result.State);
    }

    [Fact]
    public void Load_JsonNull_IsCorruptNotEmptyState()
    {
        File.WriteAllText(_main, "null");
        var result = Repo().Load();
        Assert.Equal(StateLoadStatus.Corrupt, result.Status);
        Assert.Equal("root.null", result.Detail);
    }

    [Fact]
    public void Load_EmptyFile_IsCorrupt()
    {
        File.WriteAllText(_main, "   ");
        Assert.Equal(StateLoadStatus.Corrupt, Repo().Load().Status);
    }

    [Fact]
    public void Load_TruncatedJson_IsCorrupt()
    {
        File.WriteAllText(_main, "{\"schemaVersion\":2,\"plans\":[");
        Assert.Equal(StateLoadStatus.Corrupt, Repo().Load().Status);
    }

    [Fact]
    public void Load_FutureSchema_IsUnsupported()
    {
        File.WriteAllText(_main, "{\"schemaVersion\":99,\"plans\":[],\"memos\":[]}");
        var result = Repo().Load();
        Assert.Equal(StateLoadStatus.UnsupportedVersion, result.Status);
    }

    [Fact]
    public void Load_WrongRootType_IsCorrupt()
    {
        File.WriteAllText(_main, "[1,2,3]");
        Assert.Equal(StateLoadStatus.Corrupt, Repo().Load().Status);
    }

    [Fact]
    public void Save_ThenLoad_RoundTripsAndAdvancesVersion()
    {
        var repo = Repo();
        var save = repo.Save(Seed(), string.Empty);
        Assert.True(save.Ok, save.Detail);
        var load = repo.Load();
        Assert.Equal(StateLoadStatus.Valid, load.Status);
        Assert.Equal("样例", load.State!.Plans[0].Title);
        Assert.Equal(save.Version, load.Version);
    }

    [Fact]
    public void Save_StaleVersion_IsConflictAndKeepsFile()
    {
        var repo = Repo();
        Assert.True(repo.Save(Seed("第一"), string.Empty).Ok);
        var stale = repo.Save(Seed("第二"), "deadbeef");
        Assert.Equal(SaveStatus.Conflict, stale.Status);
        Assert.Equal("第一", repo.Load().State!.Plans[0].Title);
    }

    [Fact]
    public void Save_CorruptFile_IsBlockedAndNotOverwritten()
    {
        File.WriteAllText(_main, "not json at all");
        var repo = Repo();
        var result = repo.Save(Seed(), string.Empty);
        Assert.Equal(SaveStatus.BlockedByUnreadableState, result.Status);
        Assert.Equal("not json at all", File.ReadAllText(_main));
    }

    [Fact]
    public void Save_InvalidCandidate_IsRejectedWithoutTouchingDisk()
    {
        var repo = Repo();
        repo.Save(Seed(), string.Empty);
        var before = File.ReadAllText(_main);
        var bad = Seed();
        bad.Plans[0].Title = "";
        var result = repo.Save(bad, "");
        Assert.Equal(SaveStatus.InvalidCandidate, result.Status);
        Assert.Equal(before, File.ReadAllText(_main));
    }

    [Fact]
    public void Save_RotatesPreviousFromValidMainOnly()
    {
        var repo = Repo();
        var first = repo.Save(Seed("一"), string.Empty);
        Assert.True(repo.Save(Seed("二"), first.Version).Ok);
        var previousPath = Path.ChangeExtension(_main, ".previous.json");
        Assert.True(File.Exists(previousPath));
        // 序列化默认把非 ASCII 转义为 \uXXXX，这里按 JSON 语义断言而不是字符串包含。
        var previous = JsonSerializer.Deserialize<AppState>(File.ReadAllText(previousPath),
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true })!;
        Assert.Equal("一", previous.Plans[0].Title);
    }

    [Fact]
    public void Load_RejectsInvalidRecordsFromDisk()
    {
        var state = Seed();
        state.Plans[0].Priority = "urgent";
        File.WriteAllText(_main, JsonSerializer.Serialize(state, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase }));
        var result = Repo().Load();
        Assert.Equal(StateLoadStatus.Corrupt, result.Status);
        Assert.Contains("priority", result.Detail);
    }

    [Fact]
    public void Session_CommitPersistsAndSessionBlocks_WhenCorrupt()
    {
        var repo = Repo();
        var session = new StateSession(repo);
        Assert.True(session.Open().CanStartFresh);
        Assert.True(session.Commit(s => s.Plans.Add(new Plan { Id = "pl_x", Title = "经会话写入", CreatedAt = 1, UpdatedAt = 1 })).Ok);
        Assert.Single(repo.Load().State!.Plans);

        File.WriteAllText(_main, "{ broken");
        var session2 = new StateSession(repo);
        session2.Open();
        Assert.False(session2.CanWrite);
        Assert.Equal(SaveStatus.BlockedByUnreadableState, session2.Commit(s => s.Plans.Clear()).Status);
    }

    [Fact]
    public void Session_CommitFailureKeepsInMemorySnapshot()
    {
        var repo = Repo();
        var session = new StateSession(repo);
        session.Open();
        Assert.True(session.Commit(s => s.Plans.Add(new Plan { Id = "pl_a", Title = "保留", CreatedAt = 1, UpdatedAt = 1 })).Ok);
        var versionBefore = session.Version;
        var failed = session.Commit(s => s.Plans[0].Title = "");
        Assert.Equal(SaveStatus.InvalidCandidate, failed.Status);
        Assert.Equal("保留", session.State.Plans[0].Title);
        Assert.Equal(versionBefore, session.Version);
    }

    [Fact]
    public void Load_LegacyPascalCaseP0File_IsAcceptedAndRewrittenAsCamelCase()
    {
        // 旧 Windows P0 用 PascalCase 序列化；读取要能兼容，下一次提交必须写成 camelCase。
        File.WriteAllText(_main, "{\"SchemaVersion\":2,\"Plans\":[{\"Id\":\"pl_legacy\",\"Title\":\"旧记录\",\"Note\":\"\",\"Priority\":\"medium\",\"Status\":\"todo\",\"Repeat\":\"none\",\"RepeatDays\":[],\"CreatedAt\":1,\"UpdatedAt\":1}],\"Memos\":[]}");
        var repo = Repo();
        var load = repo.Load();
        Assert.Equal(StateLoadStatus.Valid, load.Status);
        Assert.Equal("旧记录", load.State!.Plans[0].Title);
        Assert.True(repo.Save(load.State, load.Version).Ok);
        var rewritten = File.ReadAllText(_main);
        Assert.Contains("\"plans\"", rewritten);
        Assert.DoesNotContain("\"Plans\"", rewritten);
    }

    [Fact]
    public void Load_AmbiguousNaming_IsRejected()
    {
        File.WriteAllText(_main, "{\"schemaVersion\":2,\"Plans\":[],\"plans\":[],\"memos\":[]}");
        var result = Repo().Load();
        Assert.Equal(StateLoadStatus.Corrupt, result.Status);
        Assert.StartsWith("naming.ambiguous", result.Detail);
    }

    [Fact]
    public void Save_WritesCamelCaseAndSchemaVersion()
    {
        var repo = Repo();
        Assert.True(repo.Save(Seed(), string.Empty).Ok);
        var json = File.ReadAllText(_main);
        Assert.Contains("\"schemaVersion\": 2", json);
        Assert.Contains("\"plans\"", json);
        Assert.Contains("\"settings\"", json);
        Assert.Contains("\"decisions\"", json);
        Assert.DoesNotContain("\"Plans\"", json);
    }

    [Fact]
    public void TryExportRaw_CopiesUnreadableFile()
    {
        File.WriteAllText(_main, "<html>not json</html>");
        var target = Path.Combine(_root, "export.json");
        Assert.True(Repo().TryExportRaw(target, out _));
        Assert.Equal("<html>not json</html>", File.ReadAllText(target));
    }
}
