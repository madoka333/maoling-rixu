using Planner.Core.Localization;
using System.Text.RegularExpressions;
using Planner.Core.Models;

namespace Planner.Core.Services;

public sealed record CourseDraft(
    string Title,
    string Location = "",
    string Note = "",
    string TimeMode = "unscheduled",
    int? Weekday = null,
    IReadOnlyList<int>? Weeks = null,
    string? Start = null,
    int? DurationMin = null,
    int? StartPeriod = null,
    int? EndPeriod = null);

public sealed record CsvImportResult(IReadOnlyList<Course> Imported, IReadOnlyList<string> Warnings, bool Ok, string? Error);

/// <summary>课程与学期用例。课表开关关闭时保留数据，只是不参与今日/冲突/请求。</summary>
public sealed class CourseService
{
    private readonly StateSession _session;

    public CourseService(StateSession session) => _session = session;

    public bool TimetableEnabled => _session.State.Settings.TimetableEnabled;

    public SaveResult SetTimetableEnabled(bool enabled) =>
        _session.Commit(state => state.Settings.TimetableEnabled = enabled);

    public SaveResult SetTerm(string startDate, int totalWeeks)
    {
        if (!StateValidator.TryParseDate(startDate, out var date)) return SaveResult.Invalid("term.startDate");
        if (date.DayOfWeek != DayOfWeek.Monday) return SaveResult.Invalid("term.startNotMonday");
        if (totalWeeks is < 1 or > StateValidator.MaxWeeks) return SaveResult.Invalid("term.totalWeeks");
        return _session.Commit(state => state.Term = new Term { StartDate = startDate, TotalWeeks = totalWeeks });
    }

    public SaveResult SetSchedule(CourseSchedule schedule) =>
        _session.Commit(state => state.CourseSchedule = schedule);

    public SaveResult SeedDefaultSchedule() => SetSchedule(CourseScheduleResolver.CreateDefault());

    public SaveResult Create(CourseDraft draft)
    {
        var term = _session.State.Term;
        if (term is null) return SaveResult.Invalid("courses.needTerm");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var course = ToCourse(draft, "co_" + Guid.NewGuid().ToString("N"), now);
        return _session.Commit(state => state.Courses.Add(course));
    }

    public SaveResult Update(string courseId, CourseDraft draft)
    {
        if (_session.State.Courses.All(c => c.Id != courseId)) return SaveResult.Invalid("course.missing");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return _session.Commit(state =>
        {
            var index = state.Courses.FindIndex(c => c.Id == courseId);
            if (index < 0) return;
            var replacement = ToCourse(draft, courseId, state.Courses[index].CreatedAt);
            replacement.UpdatedAt = now;
            state.Courses[index] = replacement;
        });
    }

    public SaveResult Remove(string courseId) =>
        _session.Commit(state => state.Courses.RemoveAll(c => c.Id == courseId));

    public SaveResult ClearCourses()
    {
        var backup = _session.State.Courses.ToList();
        var result = _session.Commit(state => state.Courses.Clear());
        if (result.Ok) LastCleared = backup;
        return result;
    }

    /// <summary>供“撤销清空”使用；不参与持久化。</summary>
    public IReadOnlyList<Course> LastCleared { get; private set; } = Array.Empty<Course>();

    public SaveResult RestoreCourses(IReadOnlyList<Course> courses) =>
        _session.Commit(state => state.Courses.AddRange(courses));

    /// <summary>按星期与开始时间排序的课程列表；同名不同地点、同格重叠都保留。</summary>
    public IReadOnlyList<Course> All() =>
        _session.State.Courses
            .OrderBy(c => c.Weekday ?? 99)
            .ThenBy(c => c.Start ?? "99:99", StringComparer.Ordinal)
            .ThenBy(c => c.StartPeriod ?? 99)
            .ThenBy(c => c.Title, StringComparer.Ordinal)
            .ToList();

    internal static Course ToCourse(CourseDraft draft, string id, long createdAt) => new()
    {
        Id = id,
        Title = draft.Title.Trim(),
        Location = draft.Location.Trim(),
        Note = draft.Note.Trim(),
        TimeMode = draft.TimeMode,
        Weekday = draft.Weekday,
        Weeks = (draft.Weeks ?? Array.Empty<int>()).Distinct().OrderBy(w => w).ToList(),
        Start = string.IsNullOrEmpty(draft.Start) ? null : draft.Start,
        DurationMin = draft.DurationMin,
        StartPeriod = draft.StartPeriod,
        EndPeriod = draft.EndPeriod,
        CreatedAt = createdAt,
        UpdatedAt = createdAt
    };

    /// <summary>只有连续周或完整的单双周序列才压缩显示，避免把隔周课程误读成每周。</summary>
    public static string WeekLabel(IEnumerable<int> weeks)
    {
        var sorted = weeks.Distinct().Order().ToArray();
        if (sorted.Length == 0) return Ui.T("全学期");
        if (sorted.Length >= 3)
        {
            if (sorted[^1] - sorted[0] == sorted.Length - 1) return Ui.F("第 {0}–{1} 周", sorted[0], sorted[^1]);
            if (sorted.Select((week, i) => week - 2 * i).All(n => n == sorted[0]))
                return Ui.F("第 {0}–{1} 周（{2}）", sorted[0], sorted[^1], sorted[0] % 2 == 1 ? Ui.T("单周") : Ui.T("双周"));
        }
        return Ui.F("第 {0} 周", string.Join(Ui.ListSeparator, sorted));
    }

    /// <summary>空白、全学期、连续区间、枚举和统一的单双周。非法片段不能扩大课程范围。</summary>
    public static IReadOnlyList<int> ParseWeeks(string spec, int totalWeeks)
    {
        if (totalWeeks is < 1 or > StateValidator.MaxWeeks) throw new ArgumentException("term.totalWeeks");
        var text = (spec ?? string.Empty).Trim().ToLowerInvariant().Replace('（', '(').Replace('）', ')');
        if (text.Length > 512) throw new ArgumentException("course.weeks.invalid");
        const string parity = @"(?:单周?|双周?|odd|even)";
        var suffix = Regex.Match(text, $@"(?:\(\s*{parity}\s*\)|\[\s*{parity}\s*\]|{parity})$");
        var label = suffix.Value;
        if (suffix.Success) text = text[..suffix.Index].TrimEnd();
        else
        {
            var prefix = Regex.Match(text, $"^{parity}");
            if (prefix.Success) { label = prefix.Value; text = text[prefix.Length..].TrimStart(); }
        }

        var selected = new SortedSet<int>();
        if (text is "" or "全" or "全周" or "全学期" or "all")
        {
            selected.UnionWith(Enumerable.Range(1, totalWeeks));
        }
        else
        {
            foreach (var part in text.Split(',', '，', '、'))
            {
                var range = Regex.Match(part,
                    @"^\s*第?\s*([0-9]{1,2})\s*周?(?:\s*[-~—–至]\s*第?\s*([0-9]{1,2})\s*周?)?\s*$");
                if (!range.Success) throw new ArgumentException("course.weeks.invalid");
                var from = int.Parse(range.Groups[1].Value);
                var to = range.Groups[2].Success ? int.Parse(range.Groups[2].Value) : from;
                if (from < 1 || to > totalWeeks || from > to) throw new ArgumentException("course.weeks.outOfTerm");
                for (var i = from; i <= to; i++) selected.Add(i);
            }
        }
        if (label.Contains('单') || label.Contains("odd")) selected.RemoveWhere(n => n % 2 == 0);
        if (label.Contains('双') || label.Contains("even")) selected.RemoveWhere(n => n % 2 != 0);
        if (selected.Count == 0) throw new ArgumentException("course.weeks.empty");
        return selected.ToList();
    }

    public CourseCsvPreview PreviewCsv(string csv) => CourseCsvPreview.Parse(_session, csv);

    public CsvImportResult ImportCsv(string csv)
    {
        var preview = PreviewCsv(csv);
        var result = preview.Apply();
        return new CsvImportResult(result.Ok ? _session.State.Courses.TakeLast(preview.Rows.Count).ToList() : [],
            preview.Warnings, result.Ok, result.Ok ? null : result.Detail ?? result.Status.ToString());
    }
}
