using System.Windows;
using System.Windows.Controls;
using Planner.Core.Models;
using Planner.Core.Services;

namespace Planner.Windows.Views;

public partial class CourseEditorWindow : Window
{
    private readonly Course? _existing;
    private readonly int _totalWeeks;

    public CourseDraft? Result { get; private set; }

    public CourseEditorWindow(Course? existing, int totalWeeks)
    {
        InitializeComponent();
        _existing = existing;
        _totalWeeks = totalWeeks;
        WeeksBox.Text = "1-" + totalWeeks;
        ModeBox.SelectedIndex = 0;
        StartPeriodBox.Text = "1";
        EndPeriodBox.Text = "2";
        WeekdayBox.SelectedIndex = 0;
        if (existing is null) return;

        Heading.Text = "编辑课程";
        TitleBox.Text = existing.Title;
        LocationBox.Text = existing.Location;
        WeekdayBox.SelectedIndex = Math.Clamp((existing.Weekday ?? 1) - 1, 0, 6);
        WeeksBox.Text = existing.Weeks.Count == 0 ? "1-" + totalWeeks : string.Join(",", existing.Weeks);
        ModeBox.SelectedIndex = existing.TimeMode switch { "fixed" => 1, "unscheduled" => 2, _ => 0 };
        StartPeriodBox.Text = existing.StartPeriod?.ToString() ?? "1";
        EndPeriodBox.Text = existing.EndPeriod?.ToString() ?? "2";
        StartBox.Text = existing.Start ?? "08:00";
        DurationBox.Text = existing.DurationMin?.ToString() ?? "95";
        UpdateMode();
    }

    private string SelectedTag(ComboBox box) => (box.SelectedItem as ComboBoxItem)?.Tag?.ToString() ?? "periods";

    private void Mode_Changed(object sender, SelectionChangedEventArgs e) => UpdateMode();

    private void UpdateMode()
    {
        if (PeriodsPanel is null || FixedPanel is null) return;
        var mode = SelectedTag(ModeBox);
        PeriodsPanel.Visibility = mode == "periods" ? Visibility.Visible : Visibility.Collapsed;
        FixedPanel.Visibility = mode == "fixed" ? Visibility.Visible : Visibility.Collapsed;
    }

    private void Cancel_Click(object sender, RoutedEventArgs e) => DialogResult = false;

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        var title = TitleBox.Text.Trim();
        if (title.Length == 0) { Fail("课程名不能为空"); return; }
        if (WeekdayBox.SelectedItem is null) { Fail("请选择星期"); return; }
        var weekday = int.Parse(SelectedTag(WeekdayBox));

        IReadOnlyList<int> weeks;
        try { weeks = CourseService.ParseWeeks(WeeksBox.Text, _totalWeeks); }
        catch (ArgumentException ex) { Fail("教学周无效：" + ex.Message); return; }

        var mode = SelectedTag(ModeBox);
        int? startPeriod = null, endPeriod = null, duration = null;
        string? start = null;
        if (mode == "periods")
        {
            if (!int.TryParse(StartPeriodBox.Text.Trim(), out var from) || from is < 1 or > 20) { Fail("开始节次应为 1–20"); return; }
            if (!int.TryParse(EndPeriodBox.Text.Trim(), out var to) || to < from) { Fail("结束节次应不小于开始节次"); return; }
            startPeriod = from; endPeriod = to;
        }
        else if (mode == "fixed")
        {
            start = StartBox.Text.Trim();
            if (!StateValidator.TryParseClock(start, out _)) { Fail("开始时间应为 HH:mm"); return; }
            if (!int.TryParse(DurationBox.Text.Trim(), out var minutes) || minutes is < 5 or > 480) { Fail("时长应为 5–480 分钟"); return; }
            duration = minutes;
        }

        Result = new CourseDraft(title, LocationBox.Text.Trim(), string.Empty, mode, weekday, weeks, start, duration, startPeriod, endPeriod);
        DialogResult = true;
    }

    private void Fail(string message)
    {
        ErrorText.Text = message;
        ErrorText.Visibility = Visibility.Visible;
    }
}
