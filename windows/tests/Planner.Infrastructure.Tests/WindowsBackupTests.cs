using System.Text;
using System.Text.Json;
using Planner.Core.Models;
using Planner.Core.Services;
using Planner.Infrastructure.Persistence;
using Xunit;

namespace Planner.Infrastructure.Tests;

public sealed class WindowsBackupTests : IDisposable
{
    private readonly string _directory = Directory.CreateTempSubdirectory("rixu-test-").FullName;
    private string BackupPath => Path.Combine(_directory, "backup.json");
    private string DataPath => Path.Combine(_directory, "state.json");

    private StateSession Open(string? path = null)
    {
        var session = new StateSession(new JsonStateRepository(path ?? DataPath));
        session.Open();
        return session;
    }

    private static void Populate(StateSession session)
    {
        var result = session.Commit(s =>
        {
            s.Settings.ApiBaseUrl = "https://unshared.invalid/v1";
            s.Settings.Model = "unshared-model";
            s.Settings.TimetableEnabled = true;
            s.Settings.Theme = "dark";
            s.Settings.Palette = "sky";
            s.Settings.Language = "de";
            s.Plans.Add(new Plan { Id = "pl_1", Title = "散步", CreatedAt = 1, UpdatedAt = 2 });
            s.Memos.Add(new Memo { Id = "me_1", Body = "带伞", CreatedAt = 3, UpdatedAt = 4 });
            s.Term = new Term { StartDate = "2026-10-26", TotalWeeks = 16 };
            s.CourseSchedule = CourseScheduleResolver.CreateDefault();
            s.Courses.Add(new Course { Id = "co_1", Title = "音乐", TimeMode = "periods", Weekday = 3,
                StartPeriod = 2, EndPeriod = 3, CreatedAt = 5, UpdatedAt = 6 });
            s.Decisions.Add(new Decision { Id = "de_1", CreatedAt = 3, Model = "unshared-model",
                ContextHash = "hash", Verdict = "出门" });
        });
        Assert.True(result.Ok, result.Detail);
    }

    [Fact]
    public void FullRoundTrip_PreservesLocalProviderAndPreferences_UndoSurvivesReloadCheck()
    {
        var source = Open();
        Populate(source);
        WindowsBackup.WriteNew(source, BackupPath);
        var json = File.ReadAllText(BackupPath);
        Assert.Contains(WindowsBackup.Platform, json);
        Assert.DoesNotContain("unshared", json);
        Assert.DoesNotContain("settings", json);
        Assert.DoesNotContain("language", json);
        var target = Path.Combine(_directory, "target.json");
        var local = Open(target);
        Assert.True(local.Commit(s =>
        {
            s.Settings.ApiBaseUrl = "https://local.invalid";
            s.Settings.Model = "local";
            s.Settings.Palette = "sakura";
            s.Settings.Language = "ja";
            s.Memos.Add(new Memo { Id = "me_before", Body = "原有", CreatedAt = 2, UpdatedAt = 3 });
        }).Ok);
        var before = File.ReadAllText(target);
        var preview = WindowsBackup.Preview(local, BackupPath);
        Assert.Contains("1 项计划", preview.Summary);
        Assert.Equal(before, File.ReadAllText(target));
        Assert.True(preview.Apply(out var undo).Ok);
        var saved = Open(target).State;
        Assert.Equal("散步", saved.Plans.Single().Title);
        Assert.Equal("带伞", saved.Memos.Single().Body);
        Assert.Equal("音乐", saved.Courses.Single().Title);
        Assert.NotNull(saved.CourseSchedule);
        Assert.Equal("出门", saved.Decisions.Single().Verdict);
        Assert.Equal("https://local.invalid", saved.Settings.ApiBaseUrl);
        Assert.Equal("local", saved.Settings.Model);
        Assert.False(saved.Settings.TimetableEnabled);
        Assert.Equal("system", saved.Settings.Theme);
        Assert.Equal("sakura", saved.Settings.Palette);
        Assert.Equal("ja", saved.Settings.Language);
        Assert.True(undo!.Apply(out _).Ok);
        Assert.Equal(before, File.ReadAllText(target));
        Assert.Equal(SaveStatus.Conflict, undo.Apply(out _).Status);
    }

    [Fact]
    public void LegacyState_AcceptsPascalCaseAndBom_WhileDroppingAllServicePreferences()
    {
        var source = Open();
        Populate(source);
        var json = JsonSerializer.Serialize(source.State);
        File.WriteAllText(BackupPath, json, new UTF8Encoding(true));
        var target = Open(Path.Combine(_directory, "other.json"));
        Assert.True(WindowsBackup.Preview(target, BackupPath).Apply(out _).Ok);
        Assert.Equal("散步", target.State.Plans.Single().Title);
        Assert.Equal(string.Empty, target.State.Settings.ApiBaseUrl);
        Assert.Equal(string.Empty, target.State.Settings.Model);
    }

    [Fact]
    public void NoOverwrite_DiskConflictsAndStalePreviews_PreserveNewerChanges()
    {
        var session = Open();
        Populate(session);
        WindowsBackup.WriteNew(session, BackupPath);
        Assert.Throws<IOException>(() => WindowsBackup.WriteNew(session, BackupPath));
        Assert.Throws<IOException>(() => WindowsBackup.WriteNew(session, DataPath));
        var preview = WindowsBackup.Preview(session, BackupPath);
        Assert.True(session.Commit(s => s.Plans[0].Title = "本地改动").Ok);
        Assert.Equal(SaveStatus.Conflict, preview.Apply(out _).Status);
        var next = WindowsBackup.Preview(session, BackupPath);
        Assert.True(Open().Commit(s => s.Plans[0].Title = "另一窗口").Ok);
        Assert.Equal(SaveStatus.Conflict, next.Apply(out var undo).Status);
        Assert.Null(undo);
        Assert.Equal("另一窗口", Open().State.Plans.Single().Title);
        Assert.Equal("本地改动", session.State.Plans.Single().Title);
    }

    [Fact]
    public void OversizedFile_RejectedBeforeAllocation()
    {
        using (var file = File.Create(BackupPath)) file.SetLength(WindowsBackup.MaxBytes + 1);
        Assert.Throws<InvalidDataException>(() => WindowsBackup.Preview(Open(), BackupPath));
    }

    [Theory]
    [InlineData("null")]
    [InlineData("{}")]
    [InlineData("""{"schemaVersion":2,"plans":[],"memos":[]}""")]
    [InlineData("""{"schemaVersion":6,"platform":"maoling-rixu/mobile","plans":[],"memos":[],"courses":[],"decisions":[]}""")]
    [InlineData("""{"schemaVersion":2,"settings":{"apiKey":"foreign"},"plans":[],"memos":[],"courses":[],"decisions":[]}""")]
    [InlineData("""{"schemaVersion":2,"settings":{},"plans":[null],"memos":[],"courses":[],"decisions":[]}""")]
    [InlineData("""{"schemaVersion":2,"settings":{},"plans":[],"memos":[],"courses":[],"decisions":[],"ledger":{}}""")]
    [InlineData("""{"schemaVersion":2,"settings":{},"plans":[{"id":"p","title":"one","Title":"two"}],"memos":[],"courses":[],"decisions":[]}""")]
    [InlineData("""{"schemaVersion":2,"settings":{},"plans":[],"memos":[{"id":"m","body":"x","updatedAt":9223372036854775807}],"courses":[],"decisions":[]}""")]
    [InlineData("""{"schemaVersion":2,"settings":{},"plans":[{"id":"p","title":"x","date":"2026-02-29","start":"09:00","durationMin":5}],"memos":[],"courses":[],"decisions":[]}""")]
    public void InvalidBackup_NeverReplacesHealthyData(string json)
    {
        var current = Open();
        Populate(current);
        var original = File.ReadAllText(DataPath);
        File.WriteAllText(BackupPath, json);
        Assert.Throws<InvalidDataException>(() => WindowsBackup.Preview(current, BackupPath));
        Assert.Equal(original, File.ReadAllText(DataPath));
    }

    [Theory]
    [InlineData("""{"schemaVersion":2,"settings":null,"plans":[],"memos":[]}""")]
    [InlineData("""{"schemaVersion":2,"plans":[{"id":"p","title":"x","note":null}],"memos":[]}""")]
    [InlineData("""{"schemaVersion":2,"plans":[],"memos":[],"decisions":[{"order":[null]}]}""")]
    [InlineData("""{"schemaVersion":2,"plans":[],"memos":[],"courseSchedule":{"summer":null}}""")]
    [InlineData("""{"schemaVersion":2,"plans":[],"memos":[{"body":"A","body":"B"}]}""")]
    [InlineData("""{"schemaVersion":2,"plans":[],"memos":[],"":1}""")]
    public void MalformedLocalRecords_BlockWritesInsteadOfCrashing(string json)
    {
        File.WriteAllText(DataPath, json);
        var session = Open();
        Assert.Equal(StateLoadStatus.Corrupt, session.LoadStatus);
        Assert.False(session.CanWrite);
        Assert.Equal(json, File.ReadAllText(DataPath));
    }

    public void Dispose() => Directory.Delete(_directory, true);
}
