using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public class CourseServiceTests
{
    private static (CourseService svc, StateSession session) Make(bool withTerm = true, bool timetable = true)
    {
        var (session, _) = TestSession.Create();
        session.Commit(s =>
        {
            s.Settings.TimetableEnabled = timetable;
            if (withTerm) s.Term = new Term { StartDate = "2026-08-31", TotalWeeks = 20 };
            s.CourseSchedule = CourseScheduleResolver.CreateDefault();
        });
        return (new CourseService(session), session);
    }

    [Fact]
    public void Season_SwitchesAtMayFirstAndOctoberFirst()
    {
        var schedule = CourseScheduleResolver.CreateDefault();
        Assert.Equal("winter", CourseScheduleResolver.SeasonOn(schedule, new DateOnly(2026, 4, 30)));
        Assert.Equal("summer", CourseScheduleResolver.SeasonOn(schedule, new DateOnly(2026, 5, 1)));
        Assert.Equal("summer", CourseScheduleResolver.SeasonOn(schedule, new DateOnly(2026, 9, 30)));
        Assert.Equal("winter", CourseScheduleResolver.SeasonOn(schedule, new DateOnly(2026, 10, 1)));
    }

    [Fact]
    public void Season_ForcedModeIgnoresDate()
    {
        var schedule = CourseScheduleResolver.CreateDefault();
        schedule.Mode = "summer";
        Assert.Equal("summer", CourseScheduleResolver.SeasonOn(schedule, new DateOnly(2026, 1, 15)));
        schedule.Mode = "winter";
        Assert.Equal("winter", CourseScheduleResolver.SeasonOn(schedule, new DateOnly(2026, 6, 15)));
    }

    [Fact]
    public void Periods_ResolveUsesSeasonTable()
    {
        var schedule = CourseScheduleResolver.CreateDefault();
        var course = new Course { Id = "co_1", Title = "第五节", TimeMode = "periods", Weekday = 1, StartPeriod = 5, EndPeriod = 6, CreatedAt = 1, UpdatedAt = 1 };
        var winter = CourseScheduleResolver.Resolve(course, new DateOnly(2026, 11, 2), schedule)!;
        var summer = CourseScheduleResolver.Resolve(course, new DateOnly(2026, 5, 4), schedule)!;
        Assert.Equal(new TimeOnly(13, 30), winter.Start);
        Assert.Equal(new TimeOnly(15, 5), winter.End);
        Assert.Equal(new TimeOnly(14, 0), summer.Start);
        Assert.Equal(new TimeOnly(15, 35), summer.End);
    }

    [Fact]
    public void Periods_ResolveMissingPeriodReturnsNull()
    {
        var schedule = CourseScheduleResolver.CreateDefault();
        var course = new Course { Id = "co_2", Title = "无此节", TimeMode = "periods", StartPeriod = 15, EndPeriod = 16, CreatedAt = 1, UpdatedAt = 1 };
        Assert.Null(CourseScheduleResolver.Resolve(course, new DateOnly(2026, 11, 2), schedule));
    }

    [Theory]
    [InlineData("1-16", 16)]
    [InlineData("1-16单", 8)]
    [InlineData("1-16双", 8)]
    [InlineData("3,5,7", 3)]
    [InlineData("全", 20)]
    [InlineData("第1周至第4周", 4)]
    public void ParseWeeks_HandlesCommonForms(string spec, int expected)
    {
        Assert.Equal(expected, CourseService.ParseWeeks(spec, 20).Count);
    }

    [Theory]
    [InlineData("1-16单", "第 1–15 周（单周）")]
    [InlineData("2-16双", "第 2–16 周（双周）")]
    [InlineData("1-16", "第 1–16 周")]
    [InlineData("1,2,4,5,7,8,10,12", "第 1、2、4、5、7、8、10、12 周")]
    public void WeekLabelShowsOnlySelectedWeeks(string spec, string expected)
    {
        var weeks = CourseService.ParseWeeks(spec, 20);
        Assert.Equal(expected, CourseService.WeekLabel(weeks.Reverse()));
        Assert.Equal("全学期", CourseService.WeekLabel([]));
    }

    [Fact]
    public void ParseWeeks_RejectsOutOfTerm()
    {
        Assert.Throws<ArgumentException>(() => CourseService.ParseWeeks("1-99", 20));
    }

    [Fact]
    public void Create_RequiresTerm()
    {
        var (svc, _) = Make(withTerm: false);
        Assert.Equal("courses.needTerm", svc.Create(new CourseDraft("高数", Weekday: 1, Weeks: new[] { 1 })).Detail);
    }

    [Fact]
    public void Create_KeepsOverlappingCoursesAndSameTitleDifferentRooms()
    {
        var (svc, session) = Make();
        Assert.True(svc.Create(new CourseDraft("高数", "教三-201", TimeMode: "fixed", Weekday: 1, Weeks: new[] { 1, 2 }, Start: "08:00", DurationMin: 90)).Ok);
        Assert.True(svc.Create(new CourseDraft("高数", "教三-305", TimeMode: "fixed", Weekday: 1, Weeks: new[] { 1, 2 }, Start: "08:00", DurationMin: 90)).Ok);
        Assert.Equal(2, session.State.Courses.Count);
    }

    [Fact]
    public void Update_KeepsCreatedAt()
    {
        var (svc, session) = Make();
        svc.Create(new CourseDraft("旧名", TimeMode: "unscheduled", Weekday: 3, Weeks: new[] { 1 }));
        var course = session.State.Courses[0];
        Assert.True(svc.Update(course.Id, new CourseDraft("新名", "A101", TimeMode: "unscheduled", Weekday: 4, Weeks: new[] { 2 })).Ok);
        Assert.Equal("新名", session.State.Courses[0].Title);
        Assert.Equal(course.CreatedAt, session.State.Courses[0].CreatedAt);
    }

    [Fact]
    public void ToggleTimetable_KeepsCourses()
    {
        var (svc, session) = Make();
        svc.Create(new CourseDraft("高数", TimeMode: "unscheduled", Weekday: 1, Weeks: new[] { 1 }));
        Assert.True(svc.SetTimetableEnabled(false).Ok);
        Assert.Single(session.State.Courses);
        Assert.False(session.State.Settings.TimetableEnabled);
    }

    [Fact]
    public void ClearCourses_CanBeUndone()
    {
        var (svc, session) = Make();
        svc.Create(new CourseDraft("A", TimeMode: "unscheduled", Weekday: 1, Weeks: new[] { 1 }));
        svc.Create(new CourseDraft("B", TimeMode: "unscheduled", Weekday: 2, Weeks: new[] { 1 }));
        Assert.True(svc.ClearCourses().Ok);
        Assert.Empty(session.State.Courses);
        Assert.True(svc.RestoreCourses(svc.LastCleared).Ok);
        Assert.Equal(2, session.State.Courses.Count);
    }

    [Fact]
    public void ImportCsv_CreatesFixedAndPeriodCourses()
    {
        var (svc, session) = Make();
        var csv = "课程,星期,开始,结束,地点,周次\n高等数学,周一,08:00,09:40,教三-201,1-16\n大学物理,周三,,,教二-101,1-16单\n";
        var csvWithPeriods = "课程,星期,节次,地点,周次\n体育,周五,3-4,操场,1-16\n";
        var result = svc.ImportCsv(csv);
        Assert.True(result.Ok, result.Error);
        Assert.Equal(2, session.State.Courses.Count);
        Assert.Equal("fixed", session.State.Courses[0].TimeMode);
        Assert.Equal(100, session.State.Courses[0].DurationMin);

        var second = svc.ImportCsv(csvWithPeriods);
        Assert.True(second.Ok, second.Error);
        Assert.Contains(session.State.Courses, c => c.TimeMode == "periods" && c.StartPeriod == 3 && c.EndPeriod == 4);
    }

    [Fact]
    public void ImportCsv_RejectsEmptyAndBadHeader()
    {
        var (svc, _) = Make();
        Assert.Equal("csv.empty", svc.ImportCsv("").Error);
        Assert.Equal("csv.header", svc.ImportCsv("a,b\n1,2").Error);
        Assert.Equal("csv.noRows", svc.ImportCsv("课程,星期\n,周一").Error);
    }

    [Fact]
    public void SetTerm_RejectsNonMonday()
    {
        var (svc, _) = Make(withTerm: false);
        Assert.Equal("term.startNotMonday", svc.SetTerm("2026-09-01", 20).Detail);
        Assert.True(svc.SetTerm("2026-08-31", 20).Ok);
    }
}
