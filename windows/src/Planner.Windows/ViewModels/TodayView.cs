using Planner.Core.Localization;
using Planner.Core.Models;
using Planner.Core.Services;

namespace Planner.Windows.ViewModels;

/// <summary>用同一份本机状态生成今日卡片、计划列表和完成进度。刷新不会写入数据。</summary>
public sealed partial class MainViewModel
{
    public void RefreshClock()
    {
        var now = DateTime.Now;
        // 只在跨日、时钟回拨或计划起止时重建列表，保留其余时间的焦点和滚动位置。
        if (now.Date != _lastRefresh.Date || (IsToday && (now < _lastRefresh || now >= _nextTransition)))
        {
            Refresh();
            OnPropertyChanged(nameof(ScheduleSummary));
        }
    }

    public void Refresh()
    {
        var now = DateTime.Now;
        _lastRefresh = now;
        if (HasNotice && _noticeVersion != _session.Version) DismissNotice();
        var projection = _today.For(DateOnly.FromDateTime(now), now);

        Timeline.Clear();
        foreach (var item in projection.Timeline) Timeline.Add(ToRow(item));
        Overdue.Clear();
        foreach (var item in projection.Overdue) Overdue.Add(ToRow(item));
        Unscheduled.Clear();
        foreach (var plan in projection.Unscheduled) Unscheduled.Add(PlanRowOf(plan, false, false));

        TodayCourses.Clear();
        var schedule = _session.State.CourseSchedule;
        foreach (var course in projection.Courses)
        {
            var slot = CourseScheduleResolver.Resolve(course, projection.Date, schedule);
            var when = slot?.Start is not null
                ? slot.Start.Value.ToString("HH:mm") + "–" + (slot.End?.ToString("HH:mm") ?? "?")
                : course.StartPeriod is not null ? Ui.F("第 {0}–{1} 节", course.StartPeriod, course.EndPeriod) : Ui.T("待排");
            TodayCourses.Add(when + " · " + course.Title + (course.Location.Length > 0 ? " · " + course.Location : string.Empty));
        }

        CourseRows.Clear();
        foreach (var course in _courses.All())
        {
            var day = course.Weekday is null ? Ui.T("未定") : Ui.Weekday(course.Weekday.Value);
            string when;
            if (course.TimeMode == "periods" && course.StartPeriod is not null)
                when = Ui.F("第 {0}–{1} 节", course.StartPeriod, course.EndPeriod);
            else if (course.TimeMode == "fixed" && course.Start is not null)
                when = course.Start + " · " + course.DurationMin + " " + Ui.T("分钟");
            else when = Ui.T("待排");
            var weeks = CourseService.WeekLabel(course.Weeks);
            var meta = string.Join(" · ", new[] { when, weeks, course.Location.Length > 0 ? course.Location : null }.Where(x => x is not null));
            CourseRows.Add(new CourseRow(course.Id, day, course.Title, meta));
        }

        AllPlans.Clear();
        foreach (var plan in _session.State.Plans
                     .OrderBy(p => PlanSchedule.IsDoneOn(p, projection.Date))
                     .ThenBy(p => p.Repeat == "none" ? PlanSchedule.StartDate(p) ?? DateOnly.MaxValue
                         : PlanSchedule.NextOccurrence(p, projection.Date) ?? DateOnly.MaxValue)
                     .ThenBy(p => p.Start, StringComparer.Ordinal))
        {
            var done = PlanSchedule.IsDoneOn(plan, projection.Date);
            var due = plan.Repeat == "none" || PlanSchedule.OccursOn(plan, projection.Date);
            var when = plan.Repeat == "none" ? null : PlanSchedule.NextOccurrence(plan, projection.Date);
            var row = PlanRowOf(plan, done, false);
            if (plan.Repeat != "none")
                row = row with { When = when is { } day ? $"{Ui.DateLabel(day)}  {plan.Start}" : Ui.T("已结束"), CanCheck = due };
            AllPlans.Add(row);
        }

        UpdateToday(projection);
        RefreshMemos();
        Summary = Ui.F("待办 {0} 件 · 计划 {1} · 备忘 {2}", projection.OpenCount, _session.State.Plans.Count, _session.State.Memos.Count);
        OnPropertyChanged(nameof(HasOverdue));
        OnPropertyChanged(nameof(HasUnscheduled));
        OnPropertyChanged(nameof(HasTodayCourses));
        OnPropertyChanged(nameof(HasTimeline));
        OnPropertyChanged(nameof(PlansEmpty));
        OnPropertyChanged(nameof(CoursesEmpty));
        OnPropertyChanged(nameof(Version));
        OnPropertyChanged(nameof(VersionDescription));
        OnPropertyChanged(nameof(BackupSummary));
        NotifyAi();
    }

    private void RefreshMemos()
    {
        Memos.Clear();
        foreach (var memo in _memos.Query(MemoSearch)) Memos.Add(MemoRowOf(memo));
        OnPropertyChanged(nameof(MemosEmpty));
        OnPropertyChanged(nameof(MemoPlaceholder));
    }

    private void UpdateToday(TodayProjection day)
    {
        _nextTransition = day.Timeline
            .SelectMany(i => new[] { PlanSchedule.StartAt(i.Occurrence), PlanSchedule.EndAt(i.Occurrence) })
            .Where(t => t > _lastRefresh).Min() ?? _lastRefresh.Date.AddDays(1);
        int completed = day.Timeline.Count(item => item.Done), total = day.Timeline.Count;
        TodayDate = Ui.Today(day.Date);
        TodayProgress = total > 0 ? Ui.F("今日已完成 {0} / {1}", completed, total) : Ui.T("今日暂无计划");
        CompletionPercent = total > 0 ? completed * 100 / total : 0;
        NextPlan = day.Next is null ? null : ToRow(day.Next);
        NextLabel = day.Next?.Active == true ? Ui.T("进行中")
            : day.Next is { } item && PlanSchedule.EndAt(item.Occurrence) <= _lastRefresh ? Ui.T("今天待补办")
            : HasNext ? Ui.T("下一件事") : total > 0 ? Ui.T("今日进度") : Ui.T("新的一天");
        NextTitle = NextPlan?.Title ?? (total > 0 ? Ui.T("今天的计划都完成了")
            : day.Courses.Count > 0 ? Ui.F("今天有 {0} 门课", day.Courses.Count) : Ui.T("今天还没有安排"));
        NextDetail = day.Next is { } next ? Ui.F("{0}–{1}    ·    {2} 分钟", next.Occurrence.Start, PlanSchedule.EndAt(next.Occurrence)?.ToString("HH:mm"), next.Occurrence.DurationMin)
            : day.Overdue.Count + day.Unscheduled.Count > 0
                ? Ui.F("还有 {0} 项逾期、{1} 项未排期", day.Overdue.Count, day.Unscheduled.Count) : Ui.T("可以写一条备忘，或安排接下来的事。");
        foreach (var name in new[] { nameof(TodayDate), nameof(TodayProgress), nameof(CompletionPercent),
                     nameof(NextPlan), nameof(HasNext), nameof(NextLabel), nameof(NextTitle), nameof(NextDetail) })
            OnPropertyChanged(name);
    }

    private static PlanRow ToRow(TodayItem item)
    {
        var occurrence = item.Occurrence;
        var meta = string.Join(" · ", new[]
        {
            occurrence.DurationMin is null ? null : occurrence.DurationMin + " " + Ui.T("分钟"),
            occurrence.Repeat == "none" ? null : occurrence.Repeat == "daily" ? Ui.T("每天") : Ui.T("每周"),
            occurrence.Priority == "high" ? Ui.T("高优先") : occurrence.Priority == "low" ? Ui.T("低优先") : null
        }.Where(x => x is not null));
        var row = PlanRowOf(occurrence, item.Done, item.Active, meta);
        var date = PlanSchedule.StartDate(occurrence);
        if (item.Overdue) return row;
        return row with { When = (date < DateOnly.FromDateTime(DateTime.Today) ? Ui.T("昨晚") + " " : "") + occurrence.Start };
    }

    private static PlanRow PlanRowOf(Plan plan, bool done, bool active, string? meta = null)
    {
        var when = PlanSchedule.StartDate(plan) is { } date ? Ui.DateLabel(date) + "  " + plan.Start : Ui.T("未排期");
        if (meta is null)
        {
            meta = string.Join(" · ", new[]
            {
                plan.AiPlanningDate == DateTime.Today.ToString("yyyy-MM-dd") ? Ui.T("纳入今日建议") : null,
                plan.DurationMin is null ? null : plan.DurationMin + " " + Ui.T("分钟"),
                plan.Repeat == "none" ? null : plan.Repeat == "daily" ? Ui.T("每天") : Ui.T("每周"),
                plan.Priority == "high" ? Ui.T("高优先") : plan.Priority == "low" ? Ui.T("低优先") : null
            }.Where(x => x is not null));
        }
        return new PlanRow(plan.Id, when, plan.Title, meta, done, active);
    }

    private static MemoRow MemoRowOf(Memo memo) => new(memo.Id, memo.Body, memo.Pinned,
        Ui.Timestamp(memo.UpdatedAt));
}
