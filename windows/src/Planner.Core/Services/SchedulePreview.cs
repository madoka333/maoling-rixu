using Planner.Core.Localization;
using Planner.Core.Models;

namespace Planner.Core.Services;

/// <summary>先将整批计划放到建议的时间，再检查它们与其他计划、课程的重叠。</summary>
internal static class SchedulePreview
{
    private const int MinutesPerDay = 1440;
    private const int ConflictDisplayLimit = 25;
    private sealed record Slot(string Title, long Start, long End)
    {
        public bool Intersects(Slot other) => Start < other.End && other.Start < End;
    }

    private static long Minute(DateOnly date, TimeOnly time) =>
        (long)date.DayNumber * MinutesPerDay + time.Hour * 60 + time.Minute;

    public static ApplyPreview Build(AppState state, Decision decision)
    {
        var byId = state.Plans.ToDictionary(p => p.Id, StringComparer.Ordinal);
        var movedIds = new HashSet<string>(StringComparer.Ordinal);
        var changes = new List<DecisionChange>();
        var details = new List<string>();
        var targets = new List<Slot>();
        foreach (var change in decision.Order.Take(DecisionParser.MaxOrderItems))
        {
            if (!byId.TryGetValue(change.Id, out var plan) || plan.Status == "done" || plan.Repeat != "none"
                || !StateValidator.TryParseDate(change.Date, out var day)
                || !StateValidator.TryParseClock(change.Start, out var time)
                || (change.Date == plan.Date && change.Start == plan.Start)
                || !movedIds.Add(plan.Id)) continue;

            var duration = plan.DurationMin ?? PlanSchedule.DefaultDuration;
            var start = Minute(day, time);
            var before = PlanSchedule.IsScheduled(plan) ? $"{plan.Date} {plan.Start}" : Ui.T("未排期");
            details.Add(Ui.F("{0}    {1} → {2} {3} · {4} 分钟", plan.Title, before, change.Date, change.Start, duration));
            targets.Add(new Slot(plan.Title, start, start + duration));
            changes.Add(change);
        }

        var conflicts = new List<string>();
        var count = 0;
        void Compare(Slot a, Slot b)
        {
            if (!a.Intersects(b)) return;
            if (++count > ConflictDisplayLimit) return;
            var minute = Math.Max(a.Start, b.Start);
            var day = DateOnly.FromDayNumber((int)(minute / MinutesPerDay));
            conflicts.Add(Ui.F("{0} {1}:{2}    {3} 与 {4} 重叠", day.ToString("yyyy-MM-dd"), (minute / 60 % 24).ToString("00"), (minute % 60).ToString("00"), a.Title, b.Title));
        }

        for (var i = 0; i < targets.Count; i++)
            for (var j = 0; j < i; j++) Compare(targets[i], targets[j]);

        // 计划最多 8 小时。对每个涉及的日期只展开一次，并照顾跨午夜的前后两天。
        var days = targets.Select(t => (int)(t.Start / MinutesPerDay))
            .SelectMany(day => new[] { day - 1, day, day + 1 }).Distinct()
            .Where(day => day >= 0 && day <= DateOnly.MaxValue.DayNumber).Order();
        foreach (var number in days)
        {
            var day = DateOnly.FromDayNumber(number);
            var from = (long)number * MinutesPerDay;
            var nearby = targets.Where(t => t.End > from && t.Start < from + 2 * MinutesPerDay).ToList();
            foreach (var plan in state.Plans)
            {
                if (movedIds.Contains(plan.Id) || !PlanSchedule.IsScheduled(plan)
                    || !PlanSchedule.OccursOn(plan, day) || PlanSchedule.IsDoneOn(plan, day)
                    || PlanSchedule.StartTime(plan) is not { } time) continue;
                var start = Minute(day, time);
                var slot = new Slot(plan.Title, start, start + plan.DurationMin!.Value);
                foreach (var item in nearby) Compare(item, slot);
            }
            foreach (var course in TodayQuery.CoursesOn(day, state))
            {
                var courseSlot = CourseScheduleResolver.Resolve(course, day, state.CourseSchedule);
                if (courseSlot?.Start is not { } time || courseSlot.End is not { } end) continue;
                var start = Minute(day, time);
                var finish = Minute(day, end);
                if (finish < start) finish += MinutesPerDay;
                var slot = new Slot(Ui.F("课程「{0}」", course.Title), start, finish);
                foreach (var item in nearby) Compare(item, slot);
            }
        }
        if (count > conflicts.Count) conflicts.Add(Ui.F("另有 {0} 处重叠", count - conflicts.Count));
        return new ApplyPreview(changes, conflicts, decision.Order.Count - changes.Count, details);
    }
}
