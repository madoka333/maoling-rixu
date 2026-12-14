using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public sealed class CourseCsvTests
{
    private const string Sample = "课程,星期,开始,结束,周次\n音乐,周一,08:00,09:30,1-16单";
    private static (StateSession Session, CourseService Courses, InMemoryRepository Repo) Open()
    {
        var (session, repo) = TestSession.Create();
        var courses = new CourseService(session);
        Assert.True(courses.SetTerm("2026-09-07", 16).Ok);
        Assert.True(courses.SeedDefaultSchedule().Ok);
        return (session, courses, repo);
    }

    [Fact]
    public void PreviewDoesNotWriteAndTheWholeImportCanBeUndone()
    {
        var (session, courses, repo) = Open();
        var before = repo.Dump();
        var preview = courses.PreviewCsv(Sample + "\n阅读,礼拜天,19:00,19:30,全");
        Assert.Equal(before, repo.Dump());
        Assert.Empty(session.State.Courses);
        Assert.Equal(2, preview.Rows.Count);
        Assert.Equal(7, preview.Rows[1].Draft.Weekday);
        Assert.Equal(8, preview.Rows[0].Draft.Weeks!.Count);
        Assert.True(preview.Apply().Ok);
        Assert.Equal(2, session.State.Courses.Count);
        Assert.Equal(SaveStatus.Conflict, preview.Apply().Status);
        Assert.True(session.UndoLast(session.Version).Ok);
        Assert.Equal(before, repo.Dump());
    }

    [Fact]
    public void StalePreviewAndRepositoryConflictNeverReplaceNewerData()
    {
        var (session, courses, repo) = Open();
        var first = courses.PreviewCsv(Sample);
        Assert.True(courses.SetTerm("2026-09-14", 16).Ok);
        var newer = repo.Dump();
        Assert.Equal(SaveStatus.Conflict, first.Apply().Status);
        Assert.Equal(newer, repo.Dump());
        var next = courses.PreviewCsv(Sample);
        repo.ForceConflict = true;
        Assert.Equal(SaveStatus.Conflict, next.Apply().Status);
        Assert.Empty(session.State.Courses);
        Assert.Equal(newer, repo.Dump());
    }

    [Theory]
    [InlineData("invalid", "08:00", "09:30", "1", "星期")]
    [InlineData("大一", "08:00", "09:30", "1", "星期")]
    [InlineData("MondayX", "08:00", "09:30", "1", "星期")]
    [InlineData("周一天", "08:00", "09:30", "1", "星期")]
    [InlineData("周六", "08:00", "09:30", "1-20", "周次")]
    [InlineData("周六", "08:00", "09:30", "1-16单双", "周次")]
    [InlineData("周六", "08:00", "", "1-3", "时长")]
    [InlineData("周六", "", "09:45", "1", "开始时间")]
    [InlineData("周六", "08:00", "08:04", "1", "时长")]
    [InlineData("周六", "08:00", "07:30", "1", "结束时间")]
    [InlineData("周六", "08:00", "09:85", "1", "结束时间")]
    public void InvalidRowsAreSkippedWithPhysicalLineNumber(string day, string start, string end, string week, string reason)
    {
        var (session, courses, _) = Open();
        var preview = courses.PreviewCsv(Sample + $"\n\n错误,{day},{start},{end},{week}");
        Assert.Equal(1, preview.Skipped);
        Assert.Contains("第 4 行", Assert.Single(preview.Warnings));
        Assert.Contains(reason, preview.Warnings[0]);
        Assert.True(preview.Apply().Ok);
        var saved = Assert.Single(session.State.Courses);
        Assert.Equal("音乐", saved.Title);
        Assert.Equal(90, saved.DurationMin);
    }

    [Theory]
    [InlineData("1-,3")]
    [InlineData("-2")]
    [InlineData("1--3")]
    [InlineData("1,,2")]
    [InlineData("1双")]
    [InlineData("周")]
    [InlineData("双单")]
    [InlineData("1 2")]
    [InlineData("1-8单周,9-16双周")]
    public void BadWeeksNeverExpandIntoAValidSchedule(string text) =>
        Assert.Throws<ArgumentException>(() => CourseService.ParseWeeks(text, 16));

    [Fact]
    public void QuotedCommasEscapesMultilineNotesAndBlankLinesKeepLineNumbers()
    {
        var (_, courses, _) = Open();
        var preview = courses.PreviewCsv("\uFEFF课程,周几,节次,周次,备注\r\n" +
            "\"艺术,史\",Wed,第3-4节,\"第1周,第3周\",\"带\"\"笔\"\"\r\n和纸\"\r\n\r\n跑步,7,3,双周,");
        Assert.Empty(preview.Warnings);
        Assert.Equal(2, preview.Rows.Count);
        Assert.Equal("艺术,史", preview.Rows[0].Draft.Title);
        Assert.Equal("带\"笔\"\n和纸", preview.Rows[0].Draft.Note);
        Assert.Equal([1, 3], preview.Rows[0].Draft.Weeks!);
        Assert.Equal(5, preview.Rows[1].Line);
        Assert.Equal(8, preview.Rows[1].Draft.Weeks!.Count);
    }

    [Theory]
    [InlineData("\"未闭合,周二,10:00,11:00,2")]
    [InlineData("错\"误,周二,10:00,11:00,2")]
    [InlineData("\"错误\"x,周二,10:00,11:00,2")]
    public void BrokenQuoteRejectsEvenPreviouslyParsedRows(string bad)
    {
        var (session, courses, _) = Open();
        var preview = courses.PreviewCsv(Sample + "\n" + bad);
        Assert.Equal("csv.structure", preview.Error);
        Assert.Contains("第 3 行", preview.Warnings[0]);
        Assert.Empty(preview.Rows);
        Assert.False(preview.Apply().Ok);
        Assert.Empty(session.State.Courses);
    }

    [Fact]
    public void MissingOrExtraFieldsCannotShiftWeekNumbers()
    {
        var (_, courses, _) = Open();
        var preview = courses.PreviewCsv(Sample + "\nA,周一,08:00,09:00,1,3,5\nB,周二,09:00,09:30");
        Assert.Equal(2, preview.Skipped);
        Assert.Single(preview.Rows);
        Assert.Equal("csv.duplicateHeader", courses.PreviewCsv("名称,星期,Title\nA,1,B").Error);
    }

    [Fact]
    public void ReimportSkipsOnlyExactMatchesAndKeepsRoomsOrNotesDistinct()
    {
        var (session, courses, _) = Open();
        var text = "title\tweekday\tperiods\tweeks\troom\tnote\n音乐\tmonday\t1-2\t1-16(单周)\t南楼\t";
        var first = courses.PreviewCsv(text);
        Assert.True(first.Apply().Ok);
        var preview = courses.PreviewCsv(text + "\n音乐\t1\t1-2\t1-15单\t南楼\t\n音乐\t周一\t1-2\t1-15单\t北楼\t\n音乐\t周一\t1-2\t1-15单\t北楼\t分组");
        Assert.Equal(2, preview.Duplicates);
        Assert.Equal(2, preview.Skipped);
        Assert.Equal(2, preview.Rows.Count);
        Assert.True(preview.Apply().Ok);
        Assert.Equal(3, session.State.Courses.Count);
        Assert.False(courses.PreviewCsv(text).CanApply);
    }

    [Theory]
    [InlineData("1--3,,,,1")]
    [InlineData("3-2,,,,1")]
    [InlineData("1-21,,,,1")]
    [InlineData("3,08:00,09:30,,1")]
    [InlineData(",08:00,09:30,95,1")]
    [InlineData(",23:55,,10,1")]
    [InlineData(",08:00,,481,1")]
    [InlineData(",08:00,,1e2,1")]
    public void AmbiguousClockAndPeriodRowsAreNotImported(string fields)
    {
        var (_, courses, _) = Open();
        var preview = courses.PreviewCsv("课程,星期,节次,开始,结束,分钟,周次\nA,周四," + fields);
        Assert.Equal("csv.noRows", preview.Error);
        Assert.False(preview.Apply().Ok);
        Assert.Equal(1, preview.Skipped);
    }

    [Fact]
    public void MissingPeriodAndUnknownColumnAreDisclosedAndBlankTimeStaysUnscheduled()
    {
        var (_, courses, _) = Open();
        var p = courses.PreviewCsv("课程,星期,节次,其他\n早读,周四,15-16,x\n跑步,周一,,y");
        Assert.Equal(3, p.Warnings.Count);
        Assert.Contains(p.Warnings, w => w.Contains("作息"));
        Assert.Contains(p.Warnings, w => w.Contains("全学期"));
        Assert.Contains(p.Warnings, w => w.Contains("第 4 列"));
        Assert.Equal("unscheduled", p.Rows[1].Draft.TimeMode);
        Assert.Null(p.Rows[1].Draft.DurationMin);
    }

    [Fact]
    public void CapacityIsCheckedBeforeCommittingAnyRows()
    {
        var (session, courses, _) = Open();
        var text = "课程,星期\n" + string.Join('\n', Enumerable.Range(1, 201).Select(n => $"课程{n},周一"));
        var tooMany = courses.PreviewCsv(text);
        Assert.Equal("csv.capacity", tooMany.Error);
        Assert.False(tooMany.Apply().Ok);
        Assert.Empty(session.State.Courses);
        var fit = courses.PreviewCsv(text[..text.LastIndexOf('\n')]);
        Assert.Equal(200, fit.Rows.Count);
        Assert.True(fit.Apply().Ok);
    }
}
