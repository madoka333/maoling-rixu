using Planner.Core.Localization;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using Planner.Core.Models;
using Planner.Core.Services;

namespace Planner.Infrastructure.Persistence;

/// <summary>A validated snapshot and its expected session revision. No provider settings are portable.</summary>
public sealed class WindowsBackup
{
    public const int MaxBytes = 32 * 1024 * 1024;
    public const string Platform = "maoling-rixu/windows";
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        Encoder = JavaScriptEncoder.Create(System.Text.Unicode.UnicodeRanges.All),
        MaxDepth = 32
    };

    private readonly StateSession _session;
    private readonly string _expectedVersion;
    private readonly AppState _contents;

    private WindowsBackup(StateSession session, AppState contents)
    {
        _session = session;
        _expectedVersion = session.Version;
        _contents = contents;
    }

    public string Summary => Describe(_contents);

    public static string Describe(AppState state) =>
        Ui.F("{0} 项计划 · {1} 条备忘 · {2} 门课程 · {3} 条建议", state.Plans.Count, state.Memos.Count, state.Courses.Count, state.Decisions.Count)
        + (state.Term is null ? " " + Ui.T("· 无学期") : " " + Ui.F("· 学期从 {0} 开始", state.Term.StartDate));

    public static void WriteNew(StateSession session, string path)
    {
        var state = session.Clone(session.State);
        if (StateValidator.Validate(state).Count != 0) throw new InvalidDataException(Ui.T("当前数据未通过校验。"));
        state.SchemaVersion = StateValidator.CurrentSchemaVersion;
        state.Settings = new AppSettings();
        foreach (var decision in state.Decisions) decision.Model = "本地备份";
        var document = JsonSerializer.SerializeToNode(state, Options)!.AsObject();
        document.Remove("settings");
        document["platform"] = Platform;
        var bytes = JsonSerializer.SerializeToUtf8Bytes(document, Options);
        if (bytes.Length > MaxBytes) throw new InvalidDataException(Ui.T("完整备份超过 32 MB，未写入文件。"));

        // Publish only the complete file and never overwrite an existing backup or live state.
        var target = Path.GetFullPath(path);
        var temp = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
        if (File.Exists(target)) throw new IOException(Ui.T("请选择一个新文件名。"));
        var created = false;
        try
        {
            using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                created = true;
                stream.Write(bytes);
                stream.Flush(flushToDisk: true);
            }
            File.Move(temp, target, overwrite: false);
        }
        catch
        {
            if (created) File.Delete(temp);
            throw;
        }
    }

    public static WindowsBackup Preview(StateSession session, string path)
    {
        using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
        if (stream.Length is <= 0 or > MaxBytes) throw new InvalidDataException(Ui.T("请选择不超过 32 MB 的 Windows 备份。"));
        var bytes = new byte[checked((int)stream.Length)];
        stream.ReadExactly(bytes);
        var offset = bytes.AsSpan().StartsWith(Encoding.UTF8.Preamble) ? Encoding.UTF8.Preamble.Length : 0;
        try
        {
            using var doc = JsonDocument.Parse(bytes.AsMemory(offset), new JsonDocumentOptions { MaxDepth = 32 });
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object || JsonStateRepository.HasDuplicateNames(root))
                throw new InvalidDataException(Ui.T("备份格式无效或包含重复字段。"));
            var fields = root.EnumerateObject().ToDictionary(p => p.Name, p => p.Value, StringComparer.OrdinalIgnoreCase);
            var marked = fields.TryGetValue("platform", out var marker);
            if (marked && (marker.ValueKind != JsonValueKind.String || marker.GetString() != Platform))
                throw new InvalidDataException(Ui.T("请选择 Windows 版备份。手机备份请在 Android 或浏览器中恢复。"));
            if (!fields.TryGetValue("schemaVersion", out var version) || version.ValueKind != JsonValueKind.Number
                || !version.TryGetInt32(out var v) || v != StateValidator.CurrentSchemaVersion)
                throw new InvalidDataException(Ui.T("仅支持 Windows 第 2 版数据格式。"));
            foreach (var name in new[] { "plans", "memos", "courses", "decisions" })
                if (!fields.TryGetValue(name, out var rows) || rows.ValueKind != JsonValueKind.Array)
                    throw new InvalidDataException(Ui.T("数据不完整，请选择完整的 Windows 备份。"));

            // Also recognize a complete v2 Windows state.json. Discard all foreign preferences,
            // including the address and model, before validating the payload.
            if (!marked && (!fields.TryGetValue("settings", out var settings)
                || settings.ValueKind != JsonValueKind.Object
                || settings.EnumerateObject().Any(p => p.Name.Equals("apiKey", StringComparison.OrdinalIgnoreCase))))
                throw new InvalidDataException(Ui.T("无法识别来源，请使用 Windows 版的完整状态文件。"));
            fields.Remove("platform");
            fields.Remove("settings");
            var contents = JsonSerializer.Deserialize<AppState>(JsonSerializer.SerializeToUtf8Bytes(fields, Options), Options);
            if (contents is null || StateValidator.Validate(contents).Count != 0)
                throw new InvalidDataException(Ui.T("备份中存在无效的日期、记录或引用，未导入。"));
            return new WindowsBackup(session, contents);
        }
        catch (JsonException e)
        {
            throw new InvalidDataException(Ui.T("无法读取 JSON，请核对格式、编码和数据版本。"), e);
        }
    }

    public SaveResult Apply(out WindowsBackup? undo)
    {
        undo = null;
        if (_session.Version != _expectedVersion) return SaveResult.Conflict("backup.stale");
        var before = _session.State;
        var next = _session.Clone(_contents);
        next.Settings = _session.Clone(before).Settings;
        var save = _session.Save(next);
        if (save.Ok) undo = new WindowsBackup(_session, before);
        return save;
    }
}
