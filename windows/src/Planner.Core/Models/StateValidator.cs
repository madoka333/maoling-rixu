using System.Globalization;
using System.Text.RegularExpressions;

namespace Planner.Core.Models;

/// <summary>状态与记录的单一校验入口。UI、仓库、导入、AI 应用都必须经过这里。
/// Windows 独立使用 schemaVersion 2，并在反序列化之后验证不可为空的字段。</summary>
public static partial class StateValidator
{
    public const int CurrentSchemaVersion = 2;
    private const long LastTimestamp = 253402300799999L;
    private static bool InvalidTime(long? timestamp) => timestamp is < 0 or > LastTimestamp;

    // Deserializers can populate non-nullable properties with explicit nulls.
    private static bool MissingFields(AppState state) =>
        state.Settings is not { ApiBaseUrl: not null, Model: not null, Theme: not null }
        || state.Plans is null || state.Memos is null || state.Courses is null || state.Decisions is null
        || state.Plans.Any(p => p is not { Note: not null, RepeatDays: not null })
        || state.Memos.Any(m => m is null)
        || state.Courses.Any(c => c is not { Note: not null, Location: not null, Weeks: not null })
        || state.Decisions.Any(d => d?.Order is null || d.Order.Any(change => change is null))
        || (state.CourseSchedule is { } schedule &&
            (schedule is not { Winter: not null, Summer: not null, SummerStart: not null, WinterStart: not null }
             || schedule.Winter.Any(p => p is null) || schedule.Summer.Any(p => p is null)));

    public const int MaxTitleLength = 80;
    public const int MaxPlanNoteLength = 1000;
    public const int MaxMemoLength = 2000;
    public const int MaxCourseTitleLength = 80;
    public const int MaxCourseLocationLength = 100;
    public const int MaxCourseNoteLength = 300;
    public const int MaxApiUrlLength = 2048;
    public const int MaxModelLength = 200;
    public const int MinDurationMinutes = 5;
    public const int MaxDurationMinutes = 480;
    public const int MaxRecords = 10000;
    public const int MaxCourses = 200;
    public const int MaxDecisions = 20;
    public const int MaxWeeks = 30;

    private static readonly string[] Priorities = ["high", "medium", "low"];
    private static readonly string[] Statuses = ["todo", "done"];
    private static readonly string[] Repeats = ["none", "daily", "weekly"];
    private static readonly string[] Themes = ["system", "light", "dark"];
    private static readonly string[] TimeModes = ["fixed", "periods", "unscheduled"];
    private static readonly string[] ScheduleModes = ["auto", "winter", "summer"];

    [GeneratedRegex(@"^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")]
    private static partial Regex MonthDayPattern();

    public static IReadOnlyList<string> Validate(AppState? state)
    {
        var errors = new List<string>();
        if (state is null) { errors.Add("state.null"); return errors; }
        if (state.SchemaVersion > CurrentSchemaVersion) errors.Add("schema.future");
        if (state.SchemaVersion < 1) errors.Add("schema.invalid");

        if (MissingFields(state)) { errors.Add("state.required"); return errors; }
        if (state.Plans.Any(p => InvalidTime(p.CreatedAt) || InvalidTime(p.UpdatedAt) || InvalidTime(p.CompletedAt))
            || state.Memos.Any(m => InvalidTime(m.CreatedAt) || InvalidTime(m.UpdatedAt))
            || state.Courses.Any(c => InvalidTime(c.CreatedAt) || InvalidTime(c.UpdatedAt))
            || state.Decisions.Any(d => InvalidTime(d.CreatedAt) || InvalidTime(d.AppliedAt)))
            errors.Add("state.timestamp");
        ValidateSettings(state.Settings, errors);
        ValidateTerm(state.Term, errors);
        ValidateSchedule(state.CourseSchedule, errors);

        var ids = new HashSet<string>(StringComparer.Ordinal);
        if (state.Plans.Count > MaxRecords) errors.Add("plans.tooMany");
        if (state.Memos.Count > MaxRecords) errors.Add("memos.tooMany");
        if (state.Courses.Count > MaxCourses) errors.Add("courses.tooMany");
        if (state.Decisions.Count > MaxDecisions) errors.Add("decisions.tooMany");

        foreach (var plan in state.Plans) ValidatePlan(plan, ids, errors);
        foreach (var memo in state.Memos) ValidateMemo(memo, ids, errors);
        foreach (var course in state.Courses) ValidateCourse(course, state.Term, ids, errors);
        foreach (var decision in state.Decisions) ValidateDecision(decision, ids, errors);

        if (state.Courses.Count > 0 && state.Term is null) errors.Add("courses.needTerm");
        return errors;
    }

    private static void ValidateSettings(AppSettings settings, List<string> errors)
    {
        if (!Themes.Contains(settings.Theme)) errors.Add("settings.theme");
        if (settings.ApiBaseUrl.Length > MaxApiUrlLength) errors.Add("settings.url.tooLong");
        if (settings.Model.Length > MaxModelLength) errors.Add("settings.model.tooLong");
        if (settings.ApiBaseUrl.Length > 0)
        {
            if (!Uri.TryCreate(settings.ApiBaseUrl, UriKind.Absolute, out var uri) ||
                uri.Scheme != Uri.UriSchemeHttps || uri.Host.Length == 0 ||
                settings.ApiBaseUrl.Any(char.IsWhiteSpace) || settings.ApiBaseUrl.Contains('\\') ||
                uri.UserInfo.Length > 0 || uri.Query.Length > 0 || uri.Fragment.Length > 0)
                errors.Add("settings.url.invalid");
        }
    }

    private static void ValidateTerm(Term? term, List<string> errors)
    {
        if (term is null) return;
        if (!TryParseDate(term.StartDate, out var date)) { errors.Add("term.startDate"); return; }
        if (date.DayOfWeek != DayOfWeek.Monday) errors.Add("term.startNotMonday");
        if (term.TotalWeeks is < 1 or > MaxWeeks) errors.Add("term.totalWeeks");
    }

    private static bool ValidBoundary(string value) =>
        MonthDayPattern().IsMatch(value) && TryParseDate("2000-" + value, out _);

    private static void ValidateSchedule(CourseSchedule? schedule, List<string> errors)
    {
        if (schedule is null) return;
        if (!ScheduleModes.Contains(schedule.Mode)) errors.Add("schedule.mode");
        if (!ValidBoundary(schedule.SummerStart)) errors.Add("schedule.summerStart");
        if (!ValidBoundary(schedule.WinterStart)) errors.Add("schedule.winterStart");
        ValidateSeason(schedule.Winter, "winter", errors);
        ValidateSeason(schedule.Summer, "summer", errors);
    }

    private static void ValidateSeason(List<SeasonPeriod> rows, string label, List<string> errors)
    {
        if (rows.Count is < 1 or > 20) { errors.Add("schedule." + label + ".size"); return; }
        var seen = new HashSet<int>();
        foreach (var row in rows)
        {
            if (row.Period is < 1 or > 20 || !seen.Add(row.Period)) { errors.Add("schedule." + label + ".period"); return; }
            if (!TryParseClock(row.Start, out var start) || !TryParseClock(row.End, out var end))
            { errors.Add("schedule." + label + ".time"); return; }
            if (end <= start) { errors.Add("schedule." + label + ".order"); return; }
        }
    }

    private static void ValidatePlan(Plan plan, HashSet<string> ids, List<string> errors)
    {
        if (string.IsNullOrWhiteSpace(plan.Id)) errors.Add("plan.id.empty");
        else if (!ids.Add(plan.Id)) errors.Add("plan.id.duplicate");

        if (string.IsNullOrWhiteSpace(plan.Title)) errors.Add("plan.title.empty");
        else if (plan.Title.Length > MaxTitleLength) errors.Add("plan.title.tooLong");

        if (plan.Note.Length > MaxPlanNoteLength) errors.Add("plan.note.tooLong");
        if (!Priorities.Contains(plan.Priority)) errors.Add("plan.priority.invalid");
        if (!Statuses.Contains(plan.Status)) errors.Add("plan.status.invalid");
        if (!Repeats.Contains(plan.Repeat)) errors.Add("plan.repeat.invalid");

        if (plan.Date is not null && !TryParseDate(plan.Date, out _)) errors.Add("plan.date.invalid");
        if (plan.Start is not null && !TryParseClock(plan.Start, out _)) errors.Add("plan.start.invalid");
        if (plan.DurationMin is < MinDurationMinutes or > MaxDurationMinutes) errors.Add("plan.duration.range");

        // 无规划计划：日期/钟点/时长必须同为 null，不允许半空。
        var unscheduled = plan.Date is null && plan.Start is null && plan.DurationMin is null;
        if (!unscheduled && (plan.Date is null || plan.Start is null || plan.DurationMin is null)) errors.Add("plan.schedule.partial");
        if (unscheduled && plan.Repeat != "none") errors.Add("plan.repeat.unscheduled");

        // 计划星期：0=周日 … 6=周六
        foreach (var d in plan.RepeatDays)
        {
            if (d is < 0 or > 6) { errors.Add("plan.repeatDays.invalid"); break; }
        }
        if (plan.Repeat == "weekly" && plan.RepeatDays.Count == 0) errors.Add("plan.repeatDays.empty");

        if (plan.RepeatDays.Count > 7 || plan.RepeatDays.Distinct().Count() != plan.RepeatDays.Count) errors.Add("plan.repeatDays.invalid");
        if (plan.RepeatEndDate is not null && !TryParseDate(plan.RepeatEndDate, out _)) errors.Add("plan.repeatEnd.invalid");
        if (plan.RepeatEndDate is not null && plan.Date is not null &&
            string.CompareOrdinal(plan.RepeatEndDate, plan.Date) < 0) errors.Add("plan.repeatEnd.beforeStart");
        if (plan.LastDoneDate is not null && !TryParseDate(plan.LastDoneDate, out _)) errors.Add("plan.lastDone.invalid");
        if (plan.AiPlanningDate is not null && !TryParseDate(plan.AiPlanningDate, out _)) errors.Add("plan.aiDate.invalid");
        if (plan.AiPlanningDate is not null && !unscheduled) errors.Add("plan.aiDate.scheduled");
    }

    private static void ValidateMemo(Memo memo, HashSet<string> ids, List<string> errors)
    {
        if (string.IsNullOrWhiteSpace(memo.Id)) errors.Add("memo.id.empty");
        else if (!ids.Add(memo.Id)) errors.Add("memo.id.duplicate");
        if (string.IsNullOrWhiteSpace(memo.Body)) errors.Add("memo.body.empty");
        else if (memo.Body.Length > MaxMemoLength) errors.Add("memo.body.tooLong");
    }

    private static void ValidateCourse(Course course, Term? term, HashSet<string> ids, List<string> errors)
    {
        if (string.IsNullOrWhiteSpace(course.Id)) errors.Add("course.id.empty");
        else if (!ids.Add(course.Id)) errors.Add("course.id.duplicate");

        if (string.IsNullOrWhiteSpace(course.Title) || course.Title.Length > MaxCourseTitleLength) errors.Add("course.title");
        if (course.Location.Length > MaxCourseLocationLength) errors.Add("course.location");
        if (course.Note.Length > MaxCourseNoteLength) errors.Add("course.note");
        if (!TimeModes.Contains(course.TimeMode)) errors.Add("course.timeMode");

        // 课程星期：1=周一 … 7=周日（与计划的 0–6 不同）
        if (course.Weekday is < 1 or > 7) errors.Add("course.weekday");

        if (course.Weeks.Count > MaxWeeks) errors.Add("course.weeks.tooMany");
        foreach (var w in course.Weeks)
        {
            if (w < 1) { errors.Add("course.weeks.invalid"); break; }
            if (term is not null && w > term.TotalWeeks) { errors.Add("course.weeks.outOfTerm"); break; }
        }

        switch (course.TimeMode)
        {
            case "fixed":
                if (!TryParseClock(course.Start, out _)) errors.Add("course.start");
                if (course.DurationMin is null or < MinDurationMinutes or > MaxDurationMinutes) errors.Add("course.duration");
                break;
            case "periods":
                if (course.StartPeriod is null or < 1 or > 20 || course.EndPeriod is null or < 1 or > 20) errors.Add("course.periods");
                else if (course.EndPeriod < course.StartPeriod) errors.Add("course.periods.order");
                break;
        }
    }

    private static void ValidateDecision(Decision decision, HashSet<string> ids, List<string> errors)
    {
        if (string.IsNullOrWhiteSpace(decision.Id) || !decision.Id.StartsWith("de_", StringComparison.Ordinal))
            errors.Add("decision.id");
        else if (!ids.Add(decision.Id)) errors.Add("decision.id.duplicate");
        if (decision.Verdict?.Length > 200 || decision.Summary?.Length > 1000 || decision.Model?.Length > MaxModelLength)
            errors.Add("decision.length");
        if (string.IsNullOrWhiteSpace(decision.ContextHash)) errors.Add("decision.contextHash");
        if (string.IsNullOrWhiteSpace(decision.Model)) errors.Add("decision.model");
        if (decision.Order.Count > 40) { errors.Add("decision.order.tooMany"); return; }
        foreach (var change in decision.Order)
        {
            if (string.IsNullOrWhiteSpace(change.Id)) { errors.Add("decision.order.id"); break; }
            if ((change.Date is null) != (change.Start is null)) { errors.Add("decision.order.partial"); break; }
            if (change.Date is not null && !TryParseDate(change.Date, out _)) { errors.Add("decision.order.date"); break; }
            if (change.Start is not null && !TryParseClock(change.Start, out _)) { errors.Add("decision.order.start"); break; }
        }
    }

    public static bool TryParseDate(string? value, out DateOnly date) =>
        DateOnly.TryParseExact(value ?? string.Empty, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out date);

    public static bool TryParseClock(string? value, out TimeOnly time) =>
        TimeOnly.TryParseExact(value ?? string.Empty, "HH:mm", CultureInfo.InvariantCulture, DateTimeStyles.None, out time);
}
