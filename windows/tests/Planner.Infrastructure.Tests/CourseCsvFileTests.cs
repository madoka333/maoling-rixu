using System.Text;
using Planner.Core.Models;
using Planner.Core.Services;
using Planner.Infrastructure.Persistence;
using Xunit;

namespace Planner.Infrastructure.Tests;

public sealed class CourseCsvFileTests : IDisposable
{
    private readonly string _directory = Directory.CreateTempSubdirectory("rixu-csv-").FullName;
    private string Csv => Path.Combine(_directory, "courses.csv");

    [Fact]
    public void RejectsOversizedAndNonUtf8BeforeParsing()
    {
        using (var file = File.Create(Csv)) file.SetLength(CourseCsvPreview.MaxBytes + 1);
        Assert.Throws<InvalidDataException>(() => CourseCsvFile.Read(Csv));
        File.WriteAllBytes(Csv, [0xFF, 0xFE, 0x11]);
        Assert.Throws<InvalidDataException>(() => CourseCsvFile.Read(Csv));
        File.WriteAllBytes(Csv, [0x41, 0x00, 0x42]);
        Assert.Throws<InvalidDataException>(() => CourseCsvFile.Read(Csv));
        File.WriteAllText(Csv, new string('课', 666667));
        Assert.Throws<InvalidDataException>(() => CourseCsvFile.Read(Csv));
    }

    [Fact]
    public void FileChangesAfterPreviewCannotChangeTheConfirmedData()
    {
        var path = Path.Combine(_directory, "state.json");
        var session = new StateSession(new JsonStateRepository(path));
        session.Open();
        var courses = new CourseService(session);
        Assert.True(courses.SetTerm("2026-09-07", 16).Ok);
        var before = File.ReadAllText(path);
        File.WriteAllText(Csv, "课程,星期,开始,时长,周次\n读书,周二,10:00,30,1-16", new UTF8Encoding(true));
        var preview = courses.PreviewCsv(CourseCsvFile.Read(Csv));
        Assert.Equal(before, File.ReadAllText(path));
        File.WriteAllText(Csv, "课程,星期\n跑步,周三");
        Assert.True(preview.Apply().Ok);
        Assert.Equal("读书", Assert.Single(session.State.Courses).Title);
        Assert.True(session.UndoLast(session.Version).Ok);
        Assert.Equal(before, File.ReadAllText(path));
    }

    [Fact]
    public void ConcurrentDiskEditIsRetained()
    {
        var path = Path.Combine(_directory, "state.json");
        var first = new StateSession(new JsonStateRepository(path));
        first.Open();
        var courses = new CourseService(first);
        Assert.True(courses.SetTerm("2026-09-07", 16).Ok);
        var preview = courses.PreviewCsv("课程,星期\n读书,1");
        var other = new StateSession(new JsonStateRepository(path));
        other.Open();
        Assert.True(new CourseService(other).SetTerm("2026-09-14", 16).Ok);
        var latest = File.ReadAllText(path);
        Assert.Equal(SaveStatus.Conflict, preview.Apply().Status);
        Assert.Equal(latest, File.ReadAllText(path));
        Assert.Empty(first.State.Courses);
    }

    public void Dispose() => Directory.Delete(_directory, true);
}
