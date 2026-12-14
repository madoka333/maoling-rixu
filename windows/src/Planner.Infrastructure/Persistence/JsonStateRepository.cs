using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Planner.Core.Models;
using Planner.Core.Ports;

namespace Planner.Infrastructure.Persistence;

/// <summary>版本化 JSON 状态文件。
/// 事务：进程内串行门 + 跨进程命名互斥 → 重新校验磁盘版本 → 全量领域校验 → 临时文件 → 原子替换。
/// 备份只来自“已确认有效且版本匹配”的旧主文件；主文件不可读时一律拒绝常规写入。</summary>
public sealed class JsonStateRepository : IStateRepository
{
    private static readonly JsonSerializerOptions WriteOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.Never
    };

    private static readonly JsonSerializerOptions ReadOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    private readonly string _mainPath;
    private readonly string _previousPath;
    private readonly string _lockName;
    private static readonly SemaphoreSlim ProcessGate = new(1, 1);

    public string MainPath => _mainPath;
    public string PreviousPath => _previousPath;

    public JsonStateRepository(string mainPath)
    {
        _mainPath = Path.GetFullPath(mainPath);
        _previousPath = Path.ChangeExtension(_mainPath, ".previous.json");
        Directory.CreateDirectory(Path.GetDirectoryName(_mainPath)!);
        // 同一数据目录的跨进程互斥名：规范化路径哈希，避免随机名导致两人各持各的锁。
        var normalized = _mainPath.ToLowerInvariant();
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(normalized)))[..16];
        _lockName = "maolingrixu.state." + hash;
    }

    public StateLoadResult Load() => LoadFrom(_mainPath, isMain: true);

    private StateLoadResult LoadFrom(string path, bool isMain)
    {
        string text;
        try
        {
            if (!File.Exists(path))
                return StateLoadResult.Missing(path);
            text = File.ReadAllText(path);
        }
        catch (Exception ex)
        {
            return isMain ? StateLoadResult.ReadError(ex.GetType().Name, path) : StateLoadResult.Missing(path);
        }

        if (string.IsNullOrWhiteSpace(text))
            return StateLoadResult.Corrupt("empty", path);

        AppState? state;
        try
        {
            using var document = JsonDocument.Parse(text);
            var root = document.RootElement;
            if (root.ValueKind == JsonValueKind.Null) return StateLoadResult.Corrupt("root.null", path);
            if (root.ValueKind != JsonValueKind.Object || HasDuplicateNames(root))
                return StateLoadResult.Corrupt("naming.ambiguous", path);
            var fields = root.EnumerateObject().Select(p => p.Name).ToHashSet(StringComparer.OrdinalIgnoreCase);
            if (!fields.Contains("schemaVersion") || fields.Contains("platform"))
                return StateLoadResult.Corrupt("state.format", path);
            state = root.Deserialize<AppState>(ReadOptions);
            if (state?.SchemaVersion <= StateValidator.CurrentSchemaVersion
                && (!fields.Contains("plans") || !fields.Contains("memos")))
                return StateLoadResult.Corrupt("state.incomplete", path);
        }
        catch (JsonException ex)
        {
            return StateLoadResult.Corrupt("json: " + ex.Message.Split('.')[0], path);
        }

        if (state is null) return StateLoadResult.Corrupt("root.null", path);
        if (state.SchemaVersion > StateValidator.CurrentSchemaVersion)
            return StateLoadResult.Unsupported("schema " + state.SchemaVersion, path);

        var errors = StateValidator.Validate(state);
        if (errors.Count > 0) return StateLoadResult.Corrupt("invalid: " + string.Join(",", errors.Take(4)), path);

        return StateLoadResult.Valid(state, Fingerprint(text), path);
    }

    public SaveResult Save(AppState candidate, string expectedVersion)
    {
        var errors = StateValidator.Validate(candidate);
        if (errors.Count > 0) return SaveResult.Invalid(string.Join(",", errors.Take(4)));

        ProcessGate.Wait();
        try
        {
            using var mutex = new Mutex(false, _lockName);
            var held = false;
            try
            {
                try { held = mutex.WaitOne(TimeSpan.FromSeconds(10)); }
                catch (AbandonedMutexException) { held = true; }
                if (!held) return SaveResult.Conflict("state.locked");

                // 重新校验磁盘现状：主文件缺失或不可信时不允许常规写入。
                var disk = LoadFrom(_mainPath, isMain: true);
                if (disk.Status is StateLoadStatus.Corrupt or StateLoadStatus.UnsupportedVersion or StateLoadStatus.ReadError)
                    return SaveResult.Blocked(disk.Status + ":" + disk.Detail);
                if (disk.Status == StateLoadStatus.Missing && expectedVersion.Length > 0)
                    return SaveResult.Conflict("state.missing");
                if (disk.Status == StateLoadStatus.Valid && disk.Version != expectedVersion)
                    return SaveResult.Conflict("state.stale");

                var json = JsonSerializer.Serialize(candidate, WriteOptions);
                var tmp = _mainPath + "." + Guid.NewGuid().ToString("N")[..8] + ".tmp";
                try
                {
                    WriteDurable(tmp, json);
                    // 备份只来自通过校验且版本匹配的旧主文件。
                    if (disk.Status == StateLoadStatus.Valid && File.Exists(_mainPath))
                        File.Copy(_mainPath, _previousPath, overwrite: true);
                    ReplaceAtomically(tmp, _mainPath);
                }
                catch (Exception ex)
                {
                    TryDelete(tmp);
                    return SaveResult.Failed(ex.GetType().Name);
                }
                return SaveResult.Committed(Fingerprint(json));
            }
            finally
            {
                if (held) { try { mutex.ReleaseMutex(); } catch (ApplicationException) { /* 未持有 */ } }
            }
        }
        finally
        {
            ProcessGate.Release();
        }
    }

    public bool TryExportRaw(string destinationPath, out string detail)
    {
        try
        {
            if (!File.Exists(_mainPath)) { detail = "state.missing"; return false; }
            File.Copy(_mainPath, destinationPath, overwrite: false);
            detail = destinationPath;
            return true;
        }
        catch (Exception ex) { detail = ex.GetType().Name; return false; }
    }

    internal static bool HasDuplicateNames(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var property in element.EnumerateObject())
                if (property.Name.Length == 0 || !names.Add(property.Name) || HasDuplicateNames(property.Value))
                    return true;
        }
        else if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
                if (HasDuplicateNames(item)) return true;
        }
        return false;
    }

    private static void WriteDurable(string path, string content)
    {
        using var stream = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None);
        using var writer = new StreamWriter(stream, new UTF8Encoding(false));
        writer.Write(content);
        writer.Flush();
        stream.Flush(flushToDisk: true);
    }

    private static void ReplaceAtomically(string tmp, string main)
    {
        if (File.Exists(main))
        {
            // File.Replace 在同卷上是原子替换；失败时退回 Move(overwrite) 并保留原文件。
            try { File.Replace(tmp, main, null); return; }
            catch (PlatformNotSupportedException) { }
            catch (IOException) { }
        }
        File.Move(tmp, main, overwrite: true);
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    internal static string Fingerprint(string content) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content)))[..32];
}
