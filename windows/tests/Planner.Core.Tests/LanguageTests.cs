using System.Text.Json;
using System.Text.RegularExpressions;
using Planner.Core.Localization;
using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public sealed class LanguageTests
{
    [Theory]
    [InlineData("zh-CN", "设置", "星期一")]
    [InlineData("en", "Settings", "Monday")]
    [InlineData("ja", "設定", "月")]
    [InlineData("de", "Einstellungen", "Montag")]
    [InlineData("fr", "Réglages", "lundi")]
    public void EveryLanguageKeepsTheFormatArgumentsAndCourseExample(string id, string settings, string monday)
    {
        var catalog = new MessageCatalog(id);
        Assert.Equal(id, catalog.Language);
        Assert.Equal(settings, catalog.Text("设置"));
        Assert.Contains(monday, catalog.Today(new DateOnly(2026, 9, 7)));
        Assert.All(Appearance.Palettes, palette => Assert.Contains(palette.Name, catalog.Entries.Keys));
        Assert.Contains("自填 {1}", catalog.Format("已完成「{0}」", "自填 {1}"));
        Assert.Equal("untouched", catalog.Text("untouched"));

        foreach (var (source, translation) in catalog.Entries)
        {
            Assert.False(string.IsNullOrWhiteSpace(translation));
            Assert.Equal(Arguments(source), Arguments(translation));
            Assert.DoesNotContain("\\n", translation);
            Assert.NotNull(catalog.Format(source, 1, 2, 3, 4, 5));
        }

        var example = catalog.Entries.Single(pair => pair.Key.Contains('\n')).Value;
        var (session, _) = TestSession.Create();
        var service = new CourseService(session);
        Assert.True(service.SetTerm("2026-09-07", 16).Ok);
        var preview = service.PreviewCsv(example);
        Assert.True(preview.CanApply);
        var course = Assert.Single(preview.Rows).Draft;
        Assert.Equal(1, course.Weekday);
        Assert.Equal("08:00", course.Start);
        Assert.Equal(new[] { 1, 3, 5, 7, 9, 11, 13, 15 }, course.Weeks);
        Assert.Empty(session.State.Courses);
    }

    [Theory]
    [InlineData("zh-CN", "09-07")]
    [InlineData("en", "Sep 7")]
    [InlineData("ja", "9/7")]
    [InlineData("de", "07.09.")]
    [InlineData("fr", "07/09")]
    public void ShortDatesUseTheSelectedLocaleWithoutHidingOtherYears(string language, string label)
    {
        var catalog = new MessageCatalog(language);
        var date = new DateOnly(2026, 9, 7);
        Assert.Equal(label, catalog.ShortDate(date, 2026));
        Assert.Contains("2026", catalog.ShortDate(date, 2027));
    }

    [Fact]
    public void PreviewLocalizesLabelsOnlyAndNeverIncludesPrivateCourseFields()
    {
        var date = new DateOnly(2026, 9, 7);
        var state = new AppState
        {
            Term = new Term { StartDate = "2026-09-07", TotalWeeks = 16 },
            Settings = new AppSettings { TimetableEnabled = true },
            Courses = [new Course { Title = "今日", Location = "ROOM_PRIVATE", Note = "NOTE_PRIVATE",
                Weekday = 1, TimeMode = "unscheduled" }]
        };
        var before = AiContext.BuildUserPrompt(AiContext.Build(state, date));
        var catalog = new MessageCatalog("de");
        var view = AiContext.Build(state, date, catalog);
        Assert.Equal(catalog.Text("待排") + " 今日", Assert.Single(view.Courses));
        Assert.DoesNotContain("PRIVATE", before);
        Assert.Equal(before, AiContext.BuildUserPrompt(AiContext.Build(state, date)));
    }

    private static string[] Arguments(string text) =>
        Regex.Matches(text, @"\{\d+\}").Select(m => m.Value).Order().ToArray();

    [Theory]
    [InlineData("{}")]
    [InlineData("{\"Language\":null}")]
    [InlineData("{\"Language\":\"unsupported\"}")]
    [InlineData("{\"Language\":\"../fr\"}")]
    public void OldOrUnknownPreferencesUseTheDefault(string json)
    {
        var settings = JsonSerializer.Deserialize<AppSettings>(json)!;
        Assert.Equal("zh-CN", settings.Language);
        Assert.Equal("sea", settings.Palette);
        Assert.Equal("system", settings.Theme);
    }

    [Fact]
    public void ALocaleChangePreservesUserTextAndAiContextAndCanBeUndone()
    {
        var (session, repository) = TestSession.Create();
        Assert.True(session.Commit(s =>
        {
            s.Settings.Palette = "sakura";
            s.Settings.Theme = "dark";
            s.Plans.Add(new Plan { Id = "pl_a", Title = "设置", Note = "Notes · {0}", CreatedAt = 1, UpdatedAt = 2,
                Date = "2026-09-07", Start = "12:15", DurationMin = 30 });
            s.Memos.Add(new Memo { Id = "me_1", Body = "今日", CreatedAt = 1, UpdatedAt = 2 });
        }).Ok);
        var original = repository.Dump();
        string Context() => AiContext.BuildUserPrompt(AiContext.Build(session.State, new DateOnly(2026, 9, 7)));
        var prompt = Context();
        Assert.True(session.Commit(s => s.Settings.Language = "fr").Ok);
        Assert.Equal("fr", session.State.Settings.Language);
        Assert.Equal("sakura", session.State.Settings.Palette);
        Assert.Equal("dark", session.State.Settings.Theme);
        Assert.Equal(prompt, Context());
        Assert.Equal("设置", Assert.Single(session.State.Plans).Title);
        Assert.Equal("今日", Assert.Single(session.State.Memos).Body);
        Assert.True(session.UndoLast(session.Version).Ok);
        Assert.Equal(original, repository.Dump());
    }

    [Fact]
    public void FailedSavesDoNotChangeTheSelectedLanguage()
    {
        var (session, repository) = TestSession.Create();
        Assert.True(session.Commit(s => s.Settings.Language = "ja").Ok);
        repository.ForceConflict = true;
        Assert.False(session.Commit(s => s.Settings.Language = "de").Ok);
        Assert.Equal("ja", session.State.Settings.Language);
        Assert.Equal(new[] { "zh-CN", "en", "ja", "de", "fr" }, MessageCatalog.Languages.Select(x => x.Id));
    }
}
