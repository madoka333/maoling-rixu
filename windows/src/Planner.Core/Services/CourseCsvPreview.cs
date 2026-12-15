using Planner.Core.Localization;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using Planner.Core.Models;

namespace Planner.Core.Services;

public sealed record CourseCsvRow(int Line, CourseDraft Draft);

/// <summary>一次只读预览。确认时复用已经核对的行，检查状态版本后一次写入。</summary>
public sealed class CourseCsvPreview
{
    public const int MaxBytes = 2_000_000;
    private readonly StateSession _session;
    private readonly string _version;
    private readonly List<CourseCsvRow> _rows = [];
    private readonly List<string> _warnings = [];

    private CourseCsvPreview(StateSession session)
    {
        _session = session;
        _version = session.Version;
        Rows = _rows.AsReadOnly();
        Warnings = _warnings.AsReadOnly();
    }

    public IReadOnlyList<CourseCsvRow> Rows { get; }
    public IReadOnlyList<string> Warnings { get; }
    public int Skipped { get; private set; }
    public int Duplicates { get; private set; }
    public string? Error { get; private set; }
    public bool CanApply => Error is null && Rows.Count > 0;

    internal static CourseCsvPreview Parse(StateSession session, string csv)
    {
        var preview = new CourseCsvPreview(session);
        if (session.State.Term is not { } term) return preview.Fail("courses.needTerm");
        if (string.IsNullOrWhiteSpace(csv)) return preview.Fail("csv.empty");
        if (Encoding.UTF8.GetByteCount(csv) > MaxBytes) return preview.Fail("csv.tooLarge");
        if (csv.Contains('\0')) return preview.Fail("csv.encoding");
        try { preview.Read(csv, term); }
        catch (FormatException e)
        {
            preview._warnings.Clear();
            preview._warnings.Add(e.Message);
            preview.Fail("csv.structure");
        }
        return preview;
    }

    private CourseCsvPreview Fail(string code)
    {
        _rows.Clear();
        Error = code;
        return this;
    }

    public SaveResult Apply()
    {
        if (!CanApply) return SaveResult.Invalid(Error ?? "csv.noRows");
        if (_version != _session.Version) return SaveResult.Conflict("csv.expired");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return _session.Commit(state =>
        {
            foreach (var row in Rows)
                state.Courses.Add(CourseService.ToCourse(row.Draft, "co_" + Guid.NewGuid().ToString("N"), now));
        });
    }

    private void Read(string csv, Term term)
    {
        var columns = new Dictionary<string, int>();
        int width = 0, count = 0;
        var existing = _session.State.Courses;
        var keys = existing.Select(c => Key(new CourseDraft(c.Title, c.Location, c.Note, c.TimeMode,
            c.Weekday, c.Weeks, c.Start, c.DurationMin, c.StartPeriod, c.EndPeriod), term.TotalWeeks)).ToHashSet();
        foreach (var row in CourseCsvReader.Read(csv))
        {
            if (width == 0)
            {
                width = row.Cells.Count;
                for (var i = 0; i < width; i++)
                {
                    var name = CourseCsvReader.FieldName(row.Cells[i]);
                    if (name is null) { _warnings.Add(Ui.F("第 {0} 列的表头无法识别，该列不会导入。", i + 1)); continue; }
                    if (!columns.TryAdd(name, i)) { Fail("csv.duplicateHeader"); return; }
                }
                if (!columns.ContainsKey("title") || !columns.ContainsKey("weekday")) { Fail("csv.header"); return; }
                if (!columns.ContainsKey("weeks")) _warnings.Add(Ui.T("没有周次列，课程将按全学期安排。"));
                continue;
            }
            if (++count > 5000) { Fail("csv.tooManyRows"); return; }
            if (row.Cells.Count != width)
            {
                Skip(row.Line, Ui.F("列数与表头不符，应有 {0} 列。含逗号的单元格请用双引号包住。", width));
                continue;
            }
            string Cell(string field) => columns.TryGetValue(field, out var index) ? row.Cells[index] : "";
            var issue = ParseRow(Cell, term.TotalWeeks, out var course);
            if (issue is not null) { Skip(row.Line, issue); continue; }
            var draft = course!;
            if (!keys.Add(Key(draft, term.TotalWeeks)))
            {
                Duplicates++;
                Skip(row.Line, Ui.T("与已有课程或前面的记录完全相同。"));
                continue;
            }
            if (existing.Count + _rows.Count >= StateValidator.MaxCourses) { Fail("csv.capacity"); return; }
            if (draft.TimeMode == "periods" && !HasSchedule(draft, term))
                _warnings.Add(Ui.F("第 {0} 行的节次在当前作息中不完整，对应日期可能不显示时间。", row.Line));
            _rows.Add(new CourseCsvRow(row.Line, draft));
        }
        if (count == 0) Fail("csv.header");
        else if (_rows.Count == 0) Fail("csv.noRows");
    }

    private void Skip(int line, string reason)
    {
        Skipped++;
        _warnings.Add(Ui.F("跳过第 {0} 行 · {1}", line, reason));
    }

    private bool HasSchedule(CourseDraft draft, Term term)
    {
        if (_session.State.CourseSchedule is not { } schedule || !StateValidator.TryParseDate(term.StartDate, out var start))
            return false;
        foreach (var week in draft.Weeks!)
        {
            var offset = (week - 1) * 7 + draft.Weekday!.Value - 1;
            if (offset > DateOnly.MaxValue.DayNumber - start.DayNumber) return false;
            var slots = CourseScheduleResolver.PeriodsFor(schedule, start.AddDays(offset));
            for (var p = draft.StartPeriod!.Value; p <= draft.EndPeriod!.Value; p++)
                if (!slots.Any(slot => slot.Period == p)) return false;
        }
        return true;
    }

    private static (string, string, string, int?, string, string?, int?, int?, int?, string) Key(CourseDraft d, int totalWeeks)
    {
        var weeks = d.Weeks is { Count: > 0 } ? d.Weeks.Distinct().Order() : Enumerable.Range(1, totalWeeks);
        return (d.Title, d.Location, d.Note, d.Weekday, d.TimeMode, d.Start, d.DurationMin,
            d.StartPeriod, d.EndPeriod, string.Join(',', weeks));
    }

    private static string? ParseRow(Func<string, string> cell, int totalWeeks, out CourseDraft? course)
    {
        course = null;
        var title = cell("title");
        if (title.Length is 0 or > StateValidator.MaxCourseTitleLength) return Ui.T("课程名需要 1–80 个字符。");
        if (cell("location").Length > StateValidator.MaxCourseLocationLength) return Ui.T("地点不能超过 100 个字符。");
        if (cell("note").Length > StateValidator.MaxCourseNoteLength) return Ui.T("备注不能超过 300 个字符。");
        var weekday = ParseDay(cell("weekday"));
        if (weekday is null) return Ui.T("星期应为周一至周日或数字 1–7。");
        IReadOnlyList<int> weeks;
        try { weeks = CourseService.ParseWeeks(cell("weeks"), totalWeeks); }
        catch (ArgumentException) { return Ui.F("周次无效，请填写 1–{0} 范围内的教学周。", totalWeeks); }
        var draft = new CourseDraft(title, cell("location"), cell("note"), Weekday: weekday,
            Weeks: Array.AsReadOnly(weeks.ToArray()));
        var period = cell("periods");
        var start = cell("start");
        var end = cell("end");
        var duration = cell("duration");
        var hasClock = start.Length + end.Length + duration.Length > 0;
        if (period.Length > 0)
        {
            if (period.Length > 64) return Ui.T("请填写连续节次，例如 1-2。");
            if (hasClock) return Ui.T("节次和固定时间只能选一种。");
            var match = Regex.Match(period, @"^第?\s*([0-9]{1,2})\s*节?(?:\s*[-~—–至]\s*第?\s*([0-9]{1,2})\s*节?)?$");
            if (!match.Success) return Ui.T("请填写连续节次，例如 1-2。");
            var from = int.Parse(match.Groups[1].Value);
            var to = match.Groups[2].Success ? int.Parse(match.Groups[2].Value) : from;
            if (from < 1 || to < from || to > 20) return Ui.T("节次请按升序填写 1–20。");
            course = draft with { TimeMode = "periods", StartPeriod = from, EndPeriod = to };
            return null;
        }
        if (!hasClock) { course = draft; return null; }
        if (!StateValidator.TryParseClock(start, out var startClock)) return Ui.T("开始时间应为 HH:mm。");
        int? minutes = null;
        if (end.Length > 0)
        {
            if (!StateValidator.TryParseClock(end, out var endClock) || endClock <= startClock)
                return Ui.T("结束时间应为 HH:mm，且晚于当天的开始时间。");
            minutes = (int)(endClock - startClock).TotalMinutes;
        }
        if (duration.Length > 0)
        {
            if (!int.TryParse(duration, NumberStyles.None, CultureInfo.InvariantCulture, out var value))
                return Ui.T("时长应为整数分钟。");
            if (minutes is not null && value != minutes) return Ui.T("时长与起止时间不一致。");
            minutes = value;
        }
        if (minutes is null or < StateValidator.MinDurationMinutes or > StateValidator.MaxDurationMinutes)
            return Ui.T("请填写结束时间或 5–480 分钟的时长。");
        if (startClock.ToTimeSpan().TotalMinutes + minutes.Value > 1440) return Ui.T("课程结束时间不能跨到下一天。");
        course = draft with { TimeMode = "fixed", Start = start, DurationMin = minutes };
        return null;
    }

    private static int? ParseDay(string text)
    {
        var day = text.ToLowerInvariant();
        var cn = Regex.Match(day, @"^(?:周|星期|礼拜)?\s*([一二三四五六日天1-7])$");
        if (cn.Success)
        {
            var value = cn.Groups[1].Value[0];
            if (char.IsAsciiDigit(value)) return value - '0';
            return value == '天' ? 7 : "一二三四五六日".IndexOf(value) + 1;
        }
        return day switch
        {
            "mon" or "monday" => 1, "tue" or "tuesday" => 2, "wed" or "wednesday" => 3,
            "thu" or "thursday" => 4, "fri" or "friday" => 5, "sat" or "saturday" => 6,
            "sun" or "sunday" => 7, _ => null
        };
    }
}
