using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using Planner.Core.Models;
using Planner.Core.Services;

namespace Planner.Windows.Views;

public partial class PlanEditorWindow : Window
{
    private readonly Plan? _existing;

    public PlanDraft? Result { get; private set; }

    public PlanEditorWindow(Plan? existing)
    {
        InitializeComponent();
        _existing = existing;
        if (existing is null)
        {
            var slot = NextSlot(DateTime.Now);
            DateBox.SelectedDate = slot.Date.ToDateTime(TimeOnly.MinValue);
            StartBox.Text = slot.Time.ToString("HH:mm");
            DurationBox.Text = PlanSchedule.DefaultDuration.ToString(CultureInfo.InvariantCulture);
            PriorityBox.SelectedIndex = 1;
            RepeatBox.SelectedIndex = 0;
            return;
        }

        Heading.Text = "编辑计划";
        TitleBox.Text = existing.Title;
        NoteBox.Text = existing.Note;
        var unscheduled = !PlanSchedule.IsScheduled(existing);
        UnscheduledBox.IsChecked = unscheduled;
        if (!unscheduled)
        {
            if (StateValidator.TryParseDate(existing.Date, out var date)) DateBox.SelectedDate = date.ToDateTime(TimeOnly.MinValue);
            StartBox.Text = existing.Start;
            DurationBox.Text = existing.DurationMin?.ToString(CultureInfo.InvariantCulture) ?? string.Empty;
        }
        PriorityBox.SelectedIndex = existing.Priority switch { "high" => 0, "low" => 2, _ => 1 };
        RepeatBox.SelectedIndex = existing.Repeat switch { "daily" => 1, "weekly" => 2, _ => 0 };
        RepeatDaysBox.Text = string.Join(",", existing.RepeatDays);
        if (existing.RepeatEndDate is not null && StateValidator.TryParseDate(existing.RepeatEndDate, out var end))
            RepeatEndBox.SelectedDate = end.ToDateTime(TimeOnly.MinValue);
        UpdateVisibility();
    }

    private static (DateOnly Date, TimeOnly Time) NextSlot(DateTime now)
    {
        var rounded = new DateTime(now.Year, now.Month, now.Day, now.Hour, now.Minute, 0).AddMinutes(30 - now.Minute % 30 == 30 ? 0 : 30 - now.Minute % 30);
        return (DateOnly.FromDateTime(rounded), TimeOnly.FromDateTime(rounded));
    }

    private bool Unscheduled => UnscheduledBox.IsChecked == true;

    private string SelectedTag(ComboBox box) =>
        (box.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? string.Empty;

    private void Unscheduled_Changed(object sender, RoutedEventArgs e) => UpdateVisibility();

    private void Repeat_Changed(object sender, SelectionChangedEventArgs e) => UpdateVisibility();

    private void UpdateVisibility()
    {
        if (SchedulePanel is null || WeeklyPanel is null || RepeatBox is null) return;
        SchedulePanel.Visibility = Unscheduled ? Visibility.Collapsed : Visibility.Visible;
        var weekly = !Unscheduled && SelectedTag(RepeatBox) == "weekly";
        WeeklyPanel.Visibility = weekly ? Visibility.Visible : Visibility.Collapsed;
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        string? date = null, start = null;
        int? duration = null;
        if (!Unscheduled)
        {
            if (DateBox.SelectedDate is null) { Fail("请选择日期，或勾选无规划"); return; }
            date = DateOnly.FromDateTime(DateBox.SelectedDate.Value).ToString("yyyy-MM-dd");
            start = StartBox.Text.Trim();
            if (!StateValidator.TryParseClock(start, out _)) { Fail("开始时间应为 HH:mm，例如 09:30"); return; }
            if (!int.TryParse(DurationBox.Text.Trim(), out var minutes) ||
                minutes < StateValidator.MinDurationMinutes || minutes > StateValidator.MaxDurationMinutes)
            { Fail("时长应为 5–480 分钟的整数"); return; }
            duration = minutes;
        }

        var repeat = Unscheduled ? "none" : SelectedTag(RepeatBox);
        var days = new List<int>();
        if (repeat == "weekly")
        {
            foreach (var part in RepeatDaysBox.Text.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
            {
                if (!int.TryParse(part, out var day) || day is < 0 or > 6) { Fail("星期应为 0–6 的整数，用逗号分隔"); return; }
                days.Add(day);
            }
            if (days.Count == 0) { Fail("每周重复至少要选一天"); return; }
        }

        string? repeatEnd = null;
        if (repeat != "none" && RepeatEndBox.SelectedDate is not null)
            repeatEnd = DateOnly.FromDateTime(RepeatEndBox.SelectedDate.Value).ToString("yyyy-MM-dd");

        Result = new PlanDraft(
            TitleBox.Text,
            date, start, duration,
            SelectedTag(PriorityBox) is { Length: > 0 } priority ? priority : "medium",
            NoteBox.Text,
            repeat,
            days,
            repeatEnd);
        DialogResult = true;
    }

    private void Fail(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}
