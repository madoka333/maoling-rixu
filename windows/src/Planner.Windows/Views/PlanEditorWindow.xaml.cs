using Planner.Core.Localization;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using Planner.Core.Models;
using Planner.Core.Services;
using Planner.Windows.Common;

namespace Planner.Windows.Views;

public partial class PlanEditorWindow : Window
{
    private readonly DateOnly _openedOn = DateOnly.FromDateTime(DateTime.Now);

    private readonly Func<PlanDraft, SaveResult> _save;

    public PlanEditorWindow(Plan? existing, Func<PlanDraft, SaveResult> save)
    {
        InitializeComponent();
        Language = System.Windows.Markup.XmlLanguage.GetLanguage(Ui.Language);
        _save = save;
        if (existing is null || !PlanSchedule.IsScheduled(existing))
        {
            var slot = NextSlot(DateTime.Now);
            DateBox.SelectedDate = slot.Date.ToDateTime(TimeOnly.MinValue);
            StartBox.Text = slot.Time.ToString("HH:mm");
            DurationBox.Text = PlanSchedule.DefaultDuration.ToString(CultureInfo.InvariantCulture);
        }
        if (existing is null)
        {
            PriorityBox.SelectedIndex = 1;
            RepeatBox.SelectedIndex = 0;
            return;
        }

        Heading.Text = Ui.T("编辑计划");
        TitleBox.Text = existing.Title;
        NoteBox.Text = existing.Note;
        var unscheduled = !PlanSchedule.IsScheduled(existing);
        UnscheduledBox.IsChecked = unscheduled;
        IncludeTodayBox.IsChecked = unscheduled && existing.AiPlanningDate == _openedOn.ToString("yyyy-MM-dd");
        if (!unscheduled)
        {
            if (StateValidator.TryParseDate(existing.Date, out var date)) DateBox.SelectedDate = date.ToDateTime(TimeOnly.MinValue);
            StartBox.Text = existing.Start;
            DurationBox.Text = existing.DurationMin?.ToString(CultureInfo.InvariantCulture) ?? string.Empty;
        }
        PriorityBox.SelectedIndex = existing.Priority switch { "high" => 0, "low" => 2, _ => 1 };
        RepeatBox.SelectedIndex = existing.Repeat switch { "daily" => 1, "weekly" => 2, _ => 0 };
        foreach (var check in WeekChecks)
            check.IsChecked = existing.RepeatDays.Contains(Weekday(check));
        if (existing.RepeatEndDate is not null && StateValidator.TryParseDate(existing.RepeatEndDate, out var end))
            RepeatEndBox.SelectedDate = end.ToDateTime(TimeOnly.MinValue);
        UpdateVisibility();
    }

    private static (DateOnly Date, TimeOnly Time) NextSlot(DateTime now)
    {
        var rounded = now.Date.AddMinutes(now.Hour * 60 + now.Minute + (30 - now.Minute % 30) % 30);
        return (DateOnly.FromDateTime(rounded), TimeOnly.FromDateTime(rounded));
    }

    private bool Unscheduled => UnscheduledBox.IsChecked == true;

    private string SelectedTag(ComboBox box) =>
        (box.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? string.Empty;

    private void Unscheduled_Changed(object sender, RoutedEventArgs e) => UpdateVisibility();

    private IEnumerable<CheckBox> WeekChecks => WeeklyPanel.Children.OfType<CheckBox>();
    private static int Weekday(CheckBox check) => int.Parse((string)check.Tag, CultureInfo.InvariantCulture);

    private void Repeat_Changed(object sender, SelectionChangedEventArgs e)
    {
        UpdateVisibility();
        if (SelectedTag(RepeatBox) == "weekly" && !WeekChecks.Any(check => check.IsChecked == true))
        {
            var defaultDay = (int)(DateBox.SelectedDate ?? DateTime.Today).DayOfWeek;
            foreach (var check in WeekChecks) check.IsChecked = Weekday(check) == defaultDay;
        }
    }

    private void UpdateVisibility()
    {
        if (SchedulePanel is null || WeeklyPanel is null || EndPanel is null || RepeatBox is null) return;
        IncludeTodayBox.Visibility = Unscheduled ? Visibility.Visible : Visibility.Collapsed;
        RepeatPanel.Visibility = Unscheduled ? Visibility.Collapsed : Visibility.Visible;
        EndPanel.Visibility = !Unscheduled && SelectedTag(RepeatBox) is "daily" or "weekly"
            ? Visibility.Visible : Visibility.Collapsed;
        SchedulePanel.Visibility = Unscheduled ? Visibility.Collapsed : Visibility.Visible;
        var weekly = !Unscheduled && SelectedTag(RepeatBox) == "weekly";
        WeeklyPanel.Visibility = weekly ? Visibility.Visible : Visibility.Collapsed;
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrWhiteSpace(TitleBox.Text)) { Fail(Ui.T("请输入计划标题。")); TitleBox.Focus(); return; }
        string? date = null, start = null;
        int? duration = null;
        if (!Unscheduled)
        {
            if (DateBox.SelectedDate is null) { Fail(Ui.T("请选择日期，或勾选暂不排时间")); return; }
            date = DateOnly.FromDateTime(DateBox.SelectedDate.Value).ToString("yyyy-MM-dd");
            start = StartBox.Text.Trim();
            if (!StateValidator.TryParseClock(start, out _)) { Fail(Ui.T("开始时间应为 HH:mm，例如 09:30")); return; }
            if (!int.TryParse(DurationBox.Text.Trim(), out var minutes) ||
                minutes < StateValidator.MinDurationMinutes || minutes > StateValidator.MaxDurationMinutes)
            { Fail(Ui.T("时长应为 5–480 分钟的整数")); return; }
            duration = minutes;
        }

        var repeat = Unscheduled ? "none" : SelectedTag(RepeatBox);
        var days = repeat == "weekly"
            ? WeekChecks.Where(check => check.IsChecked == true).Select(Weekday).ToList()
            : new List<int>();
        if (repeat == "weekly" && days.Count == 0) { Fail(Ui.T("每周重复至少要选一天。")); return; }

        string? repeatEnd = null;
        if (repeat != "none" && RepeatEndBox.SelectedDate is not null)
            repeatEnd = DateOnly.FromDateTime(RepeatEndBox.SelectedDate.Value).ToString("yyyy-MM-dd");

        var includeToday = Unscheduled && IncludeTodayBox.IsChecked == true;
        if (includeToday && DateOnly.FromDateTime(DateTime.Now) != _openedOn)
        {
            IncludeTodayBox.IsChecked = false;
            Fail(Ui.T("已经跨日，请关闭后重新打开计划，或取消纳入后保存。"));
            return;
        }
        var draft = new PlanDraft(
            TitleBox.Text,
            date, start, duration,
            SelectedTag(PriorityBox) is { Length: > 0 } priority ? priority : "medium",
            NoteBox.Text,
            repeat,
            days,
            repeatEnd,
            includeToday ? _openedOn.ToString("yyyy-MM-dd") : null);
        var result = _save(draft);
        if (!result.Ok) { Fail(SaveFeedback.Describe(result)); return; }
        DialogResult = true;
    }

    private void TitleChanged(object sender, TextChangedEventArgs e)
    {
        if (ErrorText?.Text == Ui.T("请输入计划标题。") && !string.IsNullOrWhiteSpace(TitleBox.Text))
            ErrorText.Visibility = Visibility.Collapsed;
    }

    private void Fail(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}
