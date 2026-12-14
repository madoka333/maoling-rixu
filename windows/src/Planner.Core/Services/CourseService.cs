using System.Text;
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

    private Course ToCourse(CourseDraft draft, string id, long createdAt) => new()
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
        if (sorted.Length == 0) return "全学期";
        if (sorted.Length >= 3)
        {
            if (sorted[^1] - sorted[0] == sorted.Length - 1) return $"第 {sorted[0]}–{sorted[^1]} 周";
            if (sorted.Select((week, i) => week - 2 * i).All(n => n == sorted[0]))
                return $"第 {sorted[0]}–{sorted[^1]} 周（{(sorted[0] % 2 == 1 ? "单周" : "双周")}）";
        }
        return "第 " + string.Join("、", sorted) + " 周";
    }

    /// <summary>解析教学周表达式：1-16、1-16单、3,5,7、全。</summary>
    public static IReadOnlyList<int> ParseWeeks(string spec, int totalWeeks)
    {
        if (totalWeeks is < 1 or > StateValidator.MaxWeeks) throw new ArgumentException("term.totalWeeks");
        var text = (spec ?? string.Empty).Trim().ToLowerInvariant()
            .Replace(" ", string.Empty).Replace("第", string.Empty).Replace("周", string.Empty);
        var parity = "all";
        if (text.Contains('单') || text.Contains("odd")) parity = "odd";
        if (text.Contains('双') || text.Contains("even")) parity = "even";
        text = text.Replace("单", string.Empty).Replace("双", string.Empty)
            .Replace("odd", string.Empty).Replace("even", string.Empty)
            .Replace("(", string.Empty).Replace(")", string.Empty)
            .Replace("[", string.Empty).Replace("]", string.Empty);
        text = text.Replace("（", string.Empty).Replace("）", string.Empty);

        var numbers = new List<int>();
        if (text.Length == 0 || text == "全" || text == "all")
        {
            for (var i = 1; i <= totalWeeks; i++) numbers.Add(i);
        }
        else
        {
            foreach (var part in text.Split(new[] { ',', '，', '、' }, StringSplitOptions.RemoveEmptyEntries))
            {
                var range = part.Split(new[] { '-', '~', '—', '–', '至' }, StringSplitOptions.RemoveEmptyEntries);
                if (range.Length == 2)
                {
                    if (!int.TryParse(range[0], out var from) || !int.TryParse(range[1], out var to)) throw new ArgumentException("course.weeks.invalid");
                    if (from < 1 || to > totalWeeks || from > to) throw new ArgumentException("course.weeks.outOfTerm");
                    for (var i = from; i <= to; i++) numbers.Add(i);
                }
                else if (range.Length == 1 && int.TryParse(range[0], out var single))
                {
                    if (single < 1 || single > totalWeeks) throw new ArgumentException("course.weeks.outOfTerm");
                    numbers.Add(single);
                }
                else throw new ArgumentException("course.weeks.invalid");
            }
        }

        var filtered = numbers.Distinct().OrderBy(n => n)
            .Where(n => parity switch { "odd" => n % 2 == 1, "even" => n % 2 == 0, _ => true })
            .ToList();
        if (filtered.Count == 0) throw new ArgumentException("course.weeks.empty");
        return filtered;
    }

    /// <summary>解析 CSV（表头：课程/星期/开始/结束/时长/地点/周次/节次）。</summary>
    public CsvImportResult ImportCsv(string csv)
    {
        var term = _session.State.Term;
        if (term is null) return new CsvImportResult(Array.Empty<Course>(), Array.Empty<string>(), false, "courses.needTerm");
        if (string.IsNullOrWhiteSpace(csv)) return new CsvImportResult(Array.Empty<Course>(), Array.Empty<string>(), false, "csv.empty");

        var lines = csv.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n')
            .Where(l => l.Trim().Length > 0).ToList();
        if (lines.Count < 2) return new CsvImportResult(Array.Empty<Course>(), Array.Empty<string>(), false, "csv.header");

        var header = SplitCsvLine(lines[0]).Select(Normalize).ToList();
        var index = new Dictionary<string, int>();
        void Map(string key, params string[] names)
        {
            for (var i = 0; i < header.Count; i++)
                if (names.Contains(header[i])) { index[key] = i; return; }
        }
        Map("title", "课程", "课程名", "名称", "title", "course", "name");
        Map("location", "地点", "教室", "location", "room");
        Map("weekday", "星期", "周几", "weekday", "day");
        Map("start", "开始", "开始时间", "start");
        Map("end", "结束", "结束时间", "end");
        Map("duration", "时长", "分钟", "duration", "durationmin");
        Map("weeks", "周次", "教学周", "周数", "weeks", "week");
        Map("periods", "节次", "课程节次", "periods", "period");
        if (!index.ContainsKey("title") || !index.ContainsKey("weekday"))
            return new CsvImportResult(Array.Empty<Course>(), Array.Empty<string>(), false, "csv.header");

        var imported = new List<Course>();
        var warnings = new List<string>();
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        for (var line = 1; line < lines.Count; line++)
        {
            var cells = SplitCsvLine(lines[line]);
            string Cell(string key) => index.TryGetValue(key, out var i) && i < cells.Count ? cells[i].Trim() : string.Empty;
            var title = Cell("title");
            if (title.Length == 0) continue;
            var weekday = ParseWeekday(Cell("weekday"));
            if (weekday is null) { warnings.Add("第 " + (line + 1) + " 行星期无法识别，已跳过"); continue; }

            IReadOnlyList<int> weeks;
            try { weeks = ParseWeeks(Cell("weeks"), term.TotalWeeks); }
            catch (ArgumentException) { warnings.Add("第 " + (line + 1) + " 行周次无法识别，已按全学期处理"); weeks = Enumerable.Range(1, term.TotalWeeks).ToList(); }

            var periods = Cell("periods");
            var start = Cell("start");
            var end = Cell("end");
            var duration = Cell("duration");

            string mode; int? startPeriod = null, endPeriod = null, durationMin = null;
            string? startTime = null;
            if (periods.Length > 0 && TryParsePeriods(periods, out var from, out var to))
            {
                mode = "periods"; startPeriod = from; endPeriod = to;
            }
            else if (start.Length > 0 && StateValidator.TryParseClock(start, out var from2))
            {
                mode = "fixed"; startTime = start;
                if (end.Length > 0 && StateValidator.TryParseClock(end, out var to2))
                    durationMin = (int)Math.Round((to2 - from2).TotalMinutes);
                else if (int.TryParse(duration, out var mins)) durationMin = mins;
                if (durationMin is null or < 5 or > 480) { durationMin = 95; warnings.Add("第 " + (line + 1) + " 行缺少可用时长，按 95 分钟处理"); }
            }
            else
            {
                mode = "unscheduled";
            }

            imported.Add(new Course
            {
                Id = "co_" + Guid.NewGuid().ToString("N"),
                Title = title,
                Location = Cell("location"),
                Note = string.Empty,
                TimeMode = mode,
                Weekday = weekday,
                Weeks = weeks.ToList(),
                Start = startTime,
                DurationMin = durationMin,
                StartPeriod = startPeriod,
                EndPeriod = endPeriod,
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        if (imported.Count == 0)
            return new CsvImportResult(Array.Empty<Course>(), warnings, false, "csv.noRows");

        var result = _session.Commit(state => state.Courses.AddRange(imported));
        return result.Ok
            ? new CsvImportResult(imported, warnings, true, null)
            : new CsvImportResult(Array.Empty<Course>(), warnings, false, result.Detail ?? result.Status.ToString());
    }

    private static int? ParseWeekday(string value)
    {
        var text = Normalize(value);
        if (text.Length == 0) return null;
        var map = new Dictionary<string, int>
        {
            ["周一"] = 1, ["星期二"] = 2, ["周三"] = 3, ["周四"] = 4, ["周五"] = 5, ["周六"] = 6, ["周日"] = 7,
            ["周天"] = 7, ["星期一"] = 1, ["礼拜一"] = 1
        };
        // 兼容“周一/周一/一/1”等多种写法
        for (var day = 1; day <= 7; day++)
        {
            var cn = "周" + "一二三四五六日"[day - 1];
            var cn2 = "星期" + "一二三四五六日"[day - 1];
            if (text == cn || text == cn2 || text == "周天" && day == 7) return day;
            if (text == day.ToString()) return day;
        }
        if (text == "7" || text == "日") return 7;
        if (text.Contains('一')) return 1;
        if (text.Contains('二')) return 2;
        if (text.Contains('三')) return 3;
        if (text.Contains('四')) return 4;
        if (text.Contains('五')) return 5;
        if (text.Contains('六')) return 6;
        if (text.Contains('日') || text.Contains('天')) return 7;
        return null;
    }

    private static bool TryParsePeriods(string spec, out int from, out int to)
    {
        from = 0; to = 0;
        var text = Normalize(spec).Replace("第", string.Empty).Replace("节", string.Empty);
        var parts = text.Split(new[] { '-', '~', '—', '–', '至' }, StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 1 && int.TryParse(parts[0], out var single)) { from = to = single; return single >= 1; }
        if (parts.Length == 2 && int.TryParse(parts[0], out var a) && int.TryParse(parts[1], out var b) && a >= 1 && b >= a)
        { from = a; to = b; return true; }
        return false;
    }

    private static List<string> SplitCsvLine(string line)
    {
        var cells = new List<string>();
        var current = new StringBuilder();
        var quoted = false;
        for (var i = 0; i < line.Length; i++)
        {
            var ch = line[i];
            if (ch == '"')
            {
                if (quoted && i + 1 < line.Length && line[i + 1] == '"') { current.Append('"'); i++; }
                else quoted = !quoted;
            }
            else if (ch == ',' && !quoted) { cells.Add(current.ToString()); current.Clear(); }
            else current.Append(ch);
        }
        cells.Add(current.ToString());
        return cells;
    }

    private static string Normalize(string value) =>
        (value ?? string.Empty).Trim().ToLowerInvariant().Replace(" ", string.Empty).Replace("：", ":");
}
