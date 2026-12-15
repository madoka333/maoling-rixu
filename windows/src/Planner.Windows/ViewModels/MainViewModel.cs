using System.Collections.ObjectModel;
using System.IO;
using System.Windows;
using System.Windows.Input;
using Planner.Core.Models;
using Planner.Core.Ports;
using Planner.Core.Services;
using Planner.Infrastructure.Persistence;
using Planner.Windows.Common;

namespace Planner.Windows.ViewModels;

public sealed record PlanRow(string Id, string When, string Title, string Meta, bool Done, bool Active,
    bool CanCheck = true)
{
    public string ToggleLabel => !CanCheck ? "非今日" : Done ? "恢复" : "完成";
    public string ToggleHint => !CanCheck ? "今天没有这项重复计划" : Done ? "恢复为待办" : "标记完成";
}

public sealed record CourseRow(string Id, string When, string Title, string Meta);

public sealed partial class MainViewModel : ObservableObject
{
    private readonly StateSession _session;
    private readonly PlanService _plans;
    private readonly MemoService _memos;
    private readonly CourseService _courses;
    private readonly TodayQuery _today;
    private readonly DecisionService _decisions;
    private readonly ISecretStore _secrets;

    private string _route = "today";
    private string _header = "今日";
    private string _summary = string.Empty;
    private string _memoSearch = string.Empty;
    private string? _undoLabel;
    private Action? _undoAction;
    private string _noticeVersion = string.Empty;

    public MainViewModel(StateSession session, ISecretStore secrets, IAiClient aiClient)
    {
        _session = session;
        _secrets = secrets;
        _decisions = new DecisionService(session, aiClient, secrets);
        _aiSettings = new AiSettingsService(session, secrets);
        _plans = new PlanService(session);
        _memos = new MemoService(session);
        _courses = new CourseService(session);
        _today = new TodayQuery(session);

        NewPlanCommand = new RelayCommand(() => CreatePlan());
        EditPlanCommand = new RelayCommand(parameter => EditPlan(parameter as PlanRow));
        TogglePlanCommand = new RelayCommand(parameter => TogglePlan(parameter as PlanRow));
        DeletePlanCommand = new RelayCommand(parameter => DeletePlan(parameter as PlanRow));
        NewMemoCommand = new RelayCommand(() => CreateMemo());
        EditMemoCommand = new RelayCommand(parameter => EditMemo(parameter as MemoRow));
        TogglePinCommand = new RelayCommand(parameter => TogglePin(parameter as MemoRow));
        DeleteMemoCommand = new RelayCommand(parameter => DeleteMemo(parameter as MemoRow));
        UndoCommand = new RelayCommand(Undo);
        ExportBackupCommand = new RelayCommand(ExportBackup);
        ImportBackupCommand = new RelayCommand(ImportBackup);
        RefreshCommand = new RelayCommand(Reload);
        DismissNoticeCommand = new RelayCommand(DismissNotice);
        GoTodayCommand = new RelayCommand(() => Navigate("today"));
        GoPlansCommand = new RelayCommand(() => Navigate("plans"));
        GoMemosCommand = new RelayCommand(() => Navigate("memos"));
        GoSettingsCommand = new RelayCommand(() => Navigate("settings"));
        GoCoursesCommand = new RelayCommand(() => Navigate("courses"));
        NewCourseCommand = new RelayCommand(() => CreateCourse());
        EditCourseCommand = new RelayCommand(parameter => EditCourse(parameter as CourseRow));
        DeleteCourseCommand = new RelayCommand(parameter => DeleteCourse(parameter as CourseRow));
        ImportCsvCommand = new RelayCommand(() => ImportCsv());
        ClearCoursesCommand = new RelayCommand(() => ClearCourses());
        SeedScheduleCommand = new RelayCommand(() => Run(_courses.SeedDefaultSchedule(), "已填入默认冬夏作息"));
        SaveTermCommand = new RelayCommand(() => SaveTerm());
        ToggleTimetableCommand = new RelayCommand(() => ToggleTimetable());

        GoAiCommand = new RelayCommand(() => Navigate("ai"));
        SaveAiConfigCommand = new RelayCommand(SaveAiConfig);
        ClearAiKeyCommand = new RelayCommand(ClearAiKey);
        CancelAiCommand = new RelayCommand(CancelAi);
        TestConnectionCommand = new AsyncRelayCommand(() => RunAiAsync(test: true), () => CanSend, ReportAiError);
        GenerateDecisionCommand = new AsyncRelayCommand(() => RunAiAsync(test: false), () => CanSend && HasAiPlans, ReportAiError);
        ApplyDecisionCommand = new RelayCommand(ApplyDecision);
        UndoApplyCommand = new RelayCommand(UndoApply);
        _termStartDraft = session.State.Term?.StartDate ?? string.Empty;
        _termWeeksDraft = session.State.Term?.TotalWeeks.ToString() ?? string.Empty;
        _aiBaseUrlDraft = session.State.Settings.ApiBaseUrl;
        _aiModelDraft = session.State.Settings.Model;
        Refresh();
    }

    public ObservableCollection<PlanRow> Timeline { get; } = new();
    public ObservableCollection<PlanRow> Overdue { get; } = new();
    public ObservableCollection<PlanRow> Unscheduled { get; } = new();
    public ObservableCollection<PlanRow> AllPlans { get; } = new();
    public ObservableCollection<MemoRow> Memos { get; } = new();
    public ObservableCollection<string> TodayCourses { get; } = new();
    public ObservableCollection<CourseRow> CourseRows { get; } = new();

    public ICommand NewPlanCommand { get; }
    public ICommand EditPlanCommand { get; }
    public ICommand TogglePlanCommand { get; }
    public ICommand DeletePlanCommand { get; }
    public ICommand NewMemoCommand { get; }
    public ICommand EditMemoCommand { get; }
    public ICommand TogglePinCommand { get; }
    public ICommand DeleteMemoCommand { get; }
    public ICommand UndoCommand { get; }
    public ICommand RefreshCommand { get; }
    public ICommand DismissNoticeCommand { get; }
    public ICommand GoTodayCommand { get; }
    public ICommand GoPlansCommand { get; }
    public ICommand GoMemosCommand { get; }
    public ICommand GoSettingsCommand { get; }
    public ICommand GoCoursesCommand { get; }
    public ICommand NewCourseCommand { get; }
    public ICommand EditCourseCommand { get; }
    public ICommand DeleteCourseCommand { get; }
    public ICommand ImportCsvCommand { get; }
    public ICommand ClearCoursesCommand { get; }
    public ICommand SeedScheduleCommand { get; }
    public ICommand SaveTermCommand { get; }
    public ICommand ToggleTimetableCommand { get; }
    public ICommand GoAiCommand { get; }
    public ICommand SaveAiConfigCommand { get; }
    public ICommand ClearAiKeyCommand { get; }
    public ICommand CancelAiCommand { get; }
    public ICommand TestConnectionCommand { get; }
    public ICommand GenerateDecisionCommand { get; }
    public ICommand ApplyDecisionCommand { get; }
    public ICommand UndoApplyCommand { get; }

    public string Route
    {
        get => _route;
        private set
        {
            if (!Set(ref _route, value)) return;
            OnPropertyChanged(nameof(IsToday));
            OnPropertyChanged(nameof(IsPlans));
            OnPropertyChanged(nameof(IsMemos));
            OnPropertyChanged(nameof(IsSettings));
            OnPropertyChanged(nameof(IsCourses));
            OnPropertyChanged(nameof(IsAi));
        }
    }

    public bool IsToday => Route == "today";
    public bool IsPlans => Route == "plans";
    public bool IsMemos => Route == "memos";
    public bool IsSettings => Route == "settings";
    public bool IsCourses => Route == "courses";
    public bool IsAi => Route == "ai";

    public string Header { get => _header; private set => Set(ref _header, value); }
    public string Summary { get => _summary; private set => Set(ref _summary, value); }
    public string Version => _session.Version.Length > 8 ? _session.Version[..8] : "新";

    public string MemoSearch
    {
        get => _memoSearch;
        set { if (Set(ref _memoSearch, value)) RefreshMemos(); }
    }

    public string? UndoLabel
    {
        get => _undoLabel;
        private set { Set(ref _undoLabel, value); OnPropertyChanged(nameof(HasUndo)); OnPropertyChanged(nameof(HasNotice)); }
    }

    public bool HasNotice => !string.IsNullOrEmpty(UndoLabel);
    public bool HasUndo => HasNotice && _undoAction is not null && _noticeVersion == _session.Version;
    public bool HasTimeline => Timeline.Count > 0;
    public bool PlansEmpty => AllPlans.Count == 0;
    public bool MemosEmpty => Memos.Count == 0;
    public string MemoPlaceholder => string.IsNullOrWhiteSpace(MemoSearch) ? "还没有备忘。把想到的事记下来吧。" : "没有匹配的备忘，试试其他关键词。";
    public bool CoursesEmpty => CourseRows.Count == 0;
    public string TodayDate { get; private set; } = "";
    public string TodayProgress { get; private set; } = "";
    public string NextLabel { get; private set; } = "";
    public string NextTitle { get; private set; } = "";
    public string NextDetail { get; private set; } = "";
    public PlanRow? NextPlan { get; private set; }
    public bool HasNext => NextPlan is not null;
    public int CompletionPercent { get; private set; }
    private DateTime _lastRefresh;
    private DateTime _nextTransition;
    public bool HasOverdue => Overdue.Count > 0;
    public bool HasUnscheduled => Unscheduled.Count > 0;
    public bool HasTodayCourses => TodayCourses.Count > 0;

    public void Navigate(string route)
    {
        if (route == "courses" && !TimetableEnabled) route = "settings";
        Route = route;
        Header = route switch
        {
            "plans" => "计划",
            "memos" => "备忘",
            "settings" => "设置",
            "courses" => "课表",
            "ai" => "AI 建议",
            _ => "今日"
        };
        NotifySettings();
        Refresh();
    }

    private void Reload()
    {
        var version = _session.Version;
        var result = _session.Reload();
        if (!result.IsValid && !(result.Status == StateLoadStatus.Missing && version.Length == 0))
        {
            MessageBox.Show("暂时无法读取最新数据。窗口中的内容已保留，请检查本机文件。", "猫铃日序");
            return;
        }
        if (version != _session.Version)
        {
            CancelAi();
            AiBaseUrl = _session.State.Settings.ApiBaseUrl;
            AiModel = _session.State.Settings.Model;
            AiKey = string.Empty;
            _termStartDraft = _session.State.Term?.StartDate ?? string.Empty;
            _termWeeksDraft = _session.State.Term?.TotalWeeks.ToString() ?? string.Empty;
            NotifySettings();
            if ((IsCourses && !TimetableEnabled) || (IsAi && !AiConfigured)) Navigate("today");
        }
        Refresh();
    }

    private void CreatePlan()
    {
        ShowPlanEditor(null);
    }

    private void EditPlan(PlanRow? row)
    {
        if (row is null) return;
        var existing = _session.State.Plans.FirstOrDefault(item => item.Id == row.Id);
        if (existing is not null) ShowPlanEditor(existing);
    }

    private void ShowPlanEditor(Plan? existing)
    {
        var editor = new Views.PlanEditorWindow(existing, (draft) =>
            existing is null ? _plans.Create(draft) : _plans.Update(existing.Id, draft))
        { Owner = Application.Current.MainWindow };
        if (editor.ShowDialog() != true) return;
        SetUndo(existing is null ? "已记下计划" : "已更新计划");
        Refresh();
    }

    private void TogglePlan(PlanRow? row)
    {
        if (row is null || !row.CanCheck) return;
        if (_lastRefresh.Date != DateTime.Today)
        {
            Refresh();
            _noticeVersion = _session.Version;
            _undoAction = null;
            UndoLabel = "日期已更新，请重新核对要完成的计划。";
            return;
        }
        var today = DateOnly.FromDateTime(DateTime.Now);
        var plan = _session.State.Plans.FirstOrDefault(p => p.Id == row.Id);
        if (plan is null || PlanSchedule.IsDoneOn(plan, today) != row.Done) { Refresh(); return; }
        if (!row.Done && PlanSchedule.StartDate(plan) is { } date && date > today &&
            MessageBox.Show($"「{plan.Title}」安排在 {date:yyyy-MM-dd}。确定提前完成吗？", "提前完成",
                MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No) != MessageBoxResult.Yes) return;
        var result = _plans.ToggleDone(row.Id, today);
        if (!result.Ok) { ShowError(result); return; }
        SetUndo((row.Done ? "已恢复「" : "已完成「") + row.Title + "」");
        Refresh();
    }

    private void DeletePlan(PlanRow? row)
    {
        if (row is null) return;
        var plan = _session.State.Plans.FirstOrDefault(p => p.Id == row.Id);
        if (plan is null) return;
        var result = _plans.Remove(row.Id);
        if (!result.Ok) { ShowError(result); return; }
        SetUndo("已删除「" + plan.Title + "」");
        Refresh();
    }

    private void CreateMemo()
    {
        ShowMemoEditor(null);
    }

    private void EditMemo(MemoRow? row)
    {
        if (row is null) return;
        var existing = _session.State.Memos.FirstOrDefault(item => item.Id == row.Id);
        if (existing is not null) ShowMemoEditor(existing);
    }

    private void ShowMemoEditor(Memo? existing)
    {
        var editor = new Views.MemoEditorWindow(existing, (body, pinned) =>
            existing is null ? _memos.Create(body, pinned) : _memos.Update(existing.Id, body, pinned))
        { Owner = Application.Current.MainWindow };
        if (editor.ShowDialog() != true) return;
        SetUndo(existing is null ? "已记下备忘" : "已更新备忘");
        Refresh();
    }

    private void TogglePin(MemoRow? row)
    {
        if (row is null) return;
        var result = _memos.TogglePin(row.Id);
        if (!result.Ok) { ShowError(result); return; }
        SetUndo(row.Pinned ? "已取消置顶" : "备忘已置顶");
        Refresh();
    }

    private void DeleteMemo(MemoRow? row)
    {
        if (row is null) return;
        var memo = _session.State.Memos.FirstOrDefault(m => m.Id == row.Id);
        if (memo is null) return;
        var result = _memos.Remove(row.Id);
        if (!result.Ok) { ShowError(result); return; }
        SetUndo("已删除备忘");
        Refresh();
    }

    // ---- 课表与学期 ----

    public bool TimetableEnabled => _session.State.Settings.TimetableEnabled;

    public string TermStart
    {
        get => _termStartDraft;
        set => Set(ref _termStartDraft, value);
    }
    private string _termStartDraft = string.Empty;

    public string TermWeeks
    {
        get => _termWeeksDraft;
        set => Set(ref _termWeeksDraft, value);
    }
    private string _termWeeksDraft = string.Empty;

    public string ScheduleMode
    {
        get => _session.State.CourseSchedule?.Mode ?? "auto";
        set { if (!string.IsNullOrEmpty(value) && value != ScheduleMode) UpdateSchedule(mode: value); }
    }

    public string SummerStart
    {
        get => _session.State.CourseSchedule?.SummerStart ?? "05-01";
        set { if (value != SummerStart) UpdateSchedule(summerStart: value); }
    }

    public string WinterStart
    {
        get => _session.State.CourseSchedule?.WinterStart ?? "10-01";
        set { if (value != WinterStart) UpdateSchedule(winterStart: value); }
    }

    public string ScheduleSummary
    {
        get
        {
            var schedule = _session.State.CourseSchedule;
            if (schedule is null) return "尚未设置作息";
            var season = CourseScheduleResolver.SeasonOn(schedule, DateOnly.FromDateTime(DateTime.Now));
            var periods = CourseScheduleResolver.PeriodsFor(schedule, DateOnly.FromDateTime(DateTime.Now));
            return "当前 " + (season == "summer" ? "夏季" : "冬季") + "作息 · " + periods.Count + " 节 · 夏始 " + schedule.SummerStart + " / 冬始 " + schedule.WinterStart;
        }
    }

    public string TimetableAction => TimetableEnabled ? "关闭课表" : "开启课表";
    public string TimetableStatus => TimetableEnabled ? "课表已开启" : "课表已关闭（数据保留）";

    private void UpdateSchedule(string? mode = null, string? summerStart = null, string? winterStart = null)
    {
        var current = _session.State.CourseSchedule ?? CourseScheduleResolver.CreateDefault();
        var next = new CourseSchedule
        {
            Mode = mode ?? current.Mode,
            SummerStart = summerStart ?? current.SummerStart,
            WinterStart = winterStart ?? current.WinterStart,
            Winter = current.Winter,
            Summer = current.Summer
        };
        var result = _courses.SetSchedule(next);
        if (!result.Ok) { ShowError(result); NotifySettings(); return; }
        SetUndo("作息已更新");
        NotifySettings();
        Refresh();
    }

    private void NotifySettings()
    {
        NotifyAppearance();
        OnPropertyChanged(nameof(TimetableEnabled));
        OnPropertyChanged(nameof(TimetableStatus));
        OnPropertyChanged(nameof(TimetableAction));
        OnPropertyChanged(nameof(TermStart));
        OnPropertyChanged(nameof(TermWeeks));
        OnPropertyChanged(nameof(ScheduleMode));
        OnPropertyChanged(nameof(SummerStart));
        OnPropertyChanged(nameof(WinterStart));
        OnPropertyChanged(nameof(ScheduleSummary));
        OnPropertyChanged(nameof(NavCourses));
    }

    public bool NavCourses => TimetableEnabled;

    private void SaveTerm()
    {
        var weeks = int.TryParse(TermWeeks, out var value) ? value : 0;
        var result = _courses.SetTerm(TermStart.Trim(), weeks);
        if (!result.Ok) { ShowError(result); return; }
        TermStart = _session.State.Term!.StartDate;
        TermWeeks = _session.State.Term.TotalWeeks.ToString();
        SetUndo("学期已更新");
        NotifySettings();
        Refresh();
    }

    private void ToggleTimetable()
    {
        var result = _courses.SetTimetableEnabled(!TimetableEnabled);
        if (!result.Ok) { ShowError(result); return; }
        SetUndo(TimetableEnabled ? "已开启课表" : "已关闭课表，课程数据保留");
        NotifySettings();
        if (!TimetableEnabled && Route == "courses") Navigate("today");
        Refresh();
    }

    private void CreateCourse()
    {
        if (_session.State.Term is null)
        {
            Navigate("settings");
            MessageBox.Show("请先在课表设置中保存学期的第一个周一和总周数。", "猫铃日序");
            return;
        }
        ShowCourseEditor(null);
    }

    private void EditCourse(CourseRow? row)
    {
        if (row is null) return;
        var existing = _session.State.Courses.FirstOrDefault(item => item.Id == row.Id);
        if (existing is not null) ShowCourseEditor(existing);
    }

    private void ShowCourseEditor(Course? existing)
    {
        var editor = new Views.CourseEditorWindow(existing, _session.State.Term?.TotalWeeks ?? 20, (draft) =>
            existing is null ? _courses.Create(draft) : _courses.Update(existing.Id, draft))
        { Owner = Application.Current.MainWindow };
        if (editor.ShowDialog() != true) return;
        SetUndo(existing is null ? "已添加课程" : "已更新课程");
        Refresh();
    }

    private void DeleteCourse(CourseRow? row)
    {
        if (row is null) return;
        var course = _session.State.Courses.FirstOrDefault(c => c.Id == row.Id);
        if (course is null) return;
        var result = _courses.Remove(row.Id);
        if (!result.Ok) { ShowError(result); return; }
        SetUndo("已删除「" + course.Title + "」");
        Refresh();
    }

    private void ImportCsv()
    {
        if (_session.State.Term is null) { MessageBox.Show("请先在设置里填学期开始日期与总周数。", "猫铃日序"); return; }
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = "选择课表 CSV",
            Filter = "CSV 文件 (*.csv)|*.csv|所有文件 (*.*)|*.*",
            CheckFileExists = true
        };
        if (dialog.ShowDialog(Application.Current.MainWindow) != true) return;
        CourseCsvPreview preview;
        try { preview = _courses.PreviewCsv(CourseCsvFile.Read(dialog.FileName)); }
        catch (Exception ex) when (ex is IOException or InvalidDataException or UnauthorizedAccessException or ArgumentException)
        {
            var message = ex is InvalidDataException ? ex.Message : "无法打开课表，请确认文件可读后再试。";
            MessageBox.Show(message, "猫铃日序");
            return;
        }
        var review = new Views.CourseCsvPreviewWindow(preview) { Owner = Application.Current.MainWindow };
        if (review.ShowDialog() != true) return;
        var result = preview.Apply();
        if (!result.Ok) { ShowError(result); return; }
        SetUndo($"已导入 {preview.Rows.Count} 门课程");
        Refresh();
    }

    private void ClearCourses()
    {
        if (_session.State.Courses.Count == 0) return;
        if (MessageBox.Show("清空全部课程？下次修改前可以撤回。", "猫铃日序", MessageBoxButton.YesNo) != MessageBoxResult.Yes) return;
        var result = _courses.ClearCourses();
        if (!result.Ok) { ShowError(result); return; }
        SetUndo("已清空课程");
        Refresh();
    }

    private void Run(SaveResult result, string label)
    {
        if (!result.Ok) { ShowError(result); return; }
        SetUndo(label);
        NotifySettings();
        Refresh();
    }

    private void SetUndo(string label, Action? action = null)
    {
        _noticeVersion = _session.Version;
        _undoAction = action ?? (_session.HasPrevious ? RestorePrevious : null);
        UndoLabel = label;
    }

    private void DismissNotice()
    {
        _undoAction = null;
        UndoLabel = null;
    }

    private void RestorePrevious()
    {
        var term = _session.State.Term;
        var result = _session.UndoLast(_noticeVersion);
        var wasTermChange = term?.StartDate != _session.State.Term?.StartDate || term?.TotalWeeks != _session.State.Term?.TotalWeeks;
        if (!result.Ok)
        {
            ShowError(result);
            if (result.Status == SaveStatus.PersistFailed) SetUndo("撤回没有保存，可重试。");
            return;
        }
        if (wasTermChange)
        {
            _termStartDraft = _session.State.Term?.StartDate ?? string.Empty;
            _termWeeksDraft = _session.State.Term?.TotalWeeks.ToString() ?? string.Empty;
        }
        NotifySettings();
        if (IsCourses && !TimetableEnabled) Navigate("today");
        else Refresh();
    }

    private void Undo()
    {
        var action = HasUndo ? _undoAction : null;
        DismissNotice();
        action?.Invoke();
    }

    private void ShowError(SaveResult result)
    {
        var message = SaveFeedback.Describe(result);
        MessageBox.Show(message, "猫铃日序", MessageBoxButton.OK, MessageBoxImage.Warning);
    }
}

public sealed record MemoRow(string Id, string Body, bool Pinned, string When)
{
    public string PinLabel => Pinned ? "取消置顶" : "置顶";
}
