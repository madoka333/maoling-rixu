using Planner.Core.Localization;
using Microsoft.Win32;
using Planner.Windows.Common;
using System.IO;
using System.Windows;
using System.Windows.Threading;
using System.Windows.Input;
using Planner.Core.Models;
using Planner.Core.Services;
using Planner.Infrastructure.Networking;
using Planner.Infrastructure.Persistence;
using Planner.Infrastructure.Security;
using Planner.Windows.ViewModels;

namespace Planner.Windows.Shell;

public partial class MainWindow : Window
{
    private readonly MainViewModel? _viewModel;

    public MainWindow() : this(Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MaolingRixu")) { }

    internal MainWindow(string dataDir)
    {
        InitializeComponent();
        var repository = new JsonStateRepository(Path.Combine(dataDir, "state.json"));
        var session = new StateSession(repository);
        if (!OpenState(session, repository)) return;

        var secrets = new DpapiSecretStore(Path.Combine(dataDir, "ai-key.bin"));
        var aiClient = new HttpAiClient(secrets);
        _viewModel = new MainViewModel(session, secrets, aiClient);
        ApplyAppearance();
        TextResources.Apply(this);
        _viewModel.PropertyChanged += (_, change) =>
        {
            if (change.PropertyName is nameof(MainViewModel.SelectedPalette) or nameof(MainViewModel.SelectedTheme))
                ApplyAppearance();
            if (change.PropertyName == nameof(MainViewModel.SelectedLanguage)) TextResources.Apply(this);
            if (change.PropertyName == nameof(MainViewModel.AiKey) && _viewModel.AiKey.Length == 0)
                AiKeyBox.Clear();
        };
        DataContext = _viewModel;
        var clock = new DispatcherTimer(DispatcherPriority.Background) { Interval = TimeSpan.FromSeconds(10) };
        clock.Tick += (_, _) => _viewModel.RefreshClock();
        Activated += (_, _) => { _viewModel.RefreshClock(); clock.Start(); };
        Deactivated += (_, _) => clock.Stop();
        SourceInitialized += (_, _) => SystemEvents.UserPreferenceChanged += SystemAppearanceChanged;
        Closed += (_, _) =>
        {
            SystemEvents.UserPreferenceChanged -= SystemAppearanceChanged;
            clock.Stop();
            _viewModel.CancelAi();
            aiClient.Dispose();
        };
    }

    private (string Palette, string Mode)? _applied;
    private void ApplyAppearance(bool force = false)
    {
        if (_viewModel is null) return;
        var selection = (_viewModel.SelectedPalette, _viewModel.SelectedTheme);
        if (!force && _applied == selection) return;
        var dark = ThemeResources.Apply(selection.SelectedPalette, selection.SelectedTheme);
        foreach (var option in _viewModel.Palettes) option.Preview(dark);
        _applied = selection;
    }

    private void SystemAppearanceChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        Dispatcher.InvokeAsync(() =>
        {
            if (_viewModel?.SelectedTheme == "system") ApplyAppearance(force: true);
        });
    }

    private void RunShortcut(object sender, KeyEventArgs e)
    {
        if (_viewModel is null || e.IsRepeat) return;
        var command = (Keyboard.Modifiers, e.Key) switch
        {
            (ModifierKeys.Control, Key.N) => _viewModel.NewPlanCommand,
            (ModifierKeys.Control | ModifierKeys.Shift, Key.N) => _viewModel.NewMemoCommand,
            (ModifierKeys.Control, Key.D1) => _viewModel.GoTodayCommand,
            (ModifierKeys.Control, Key.D2) => _viewModel.GoPlansCommand,
            (ModifierKeys.Control, Key.D3) => _viewModel.GoMemosCommand,
            (ModifierKeys.None, Key.F5) => _viewModel.RefreshCommand,
            _ => null
        };
        if (command is null || !command.CanExecute(null)) return;
        e.Handled = true;
        command.Execute(null);
    }

    /// <summary>读取状态。主文件不可信时停在恢复提示，不进入工作界面、不自动覆盖。</summary>
    private bool OpenState(StateSession session, JsonStateRepository repository)
    {
        var result = session.Open();
        if (result.IsValid) return true;
        if (result.Status == StateLoadStatus.Missing)
        {
            if (!File.Exists(repository.PreviousPath)) return true;
            try
            {
                var previous = WindowsBackup.Preview(session, repository.PreviousPath);
                var choice = MessageBox.Show(
                    Ui.T("找不到当前数据文件，发现上一份本机快照。") + "\n\n" + previous.Summary
                    + "\n\n" + Ui.T("要恢复这些记录吗？服务地址和模型需重新设置。选择否会退出并保留快照。"),
                    Ui.T("猫铃日序 · 恢复快照"), MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No);
                if (choice == MessageBoxResult.Yes)
                {
                    if (previous.Apply(out _).Ok) return true;
                    MessageBox.Show(Ui.T("恢复未写入，快照已保留。请检查其他窗口和写入权限。"), Ui.T("猫铃日序"));
                }
            }
            catch (Exception error) when (error is InvalidDataException or IOException or UnauthorizedAccessException)
            {
                MessageBox.Show(Ui.T("找不到当前数据，上一份快照也无法读取。请先保留数据目录，文件未改动。"), Ui.T("猫铃日序"));
            }
            Application.Current.Shutdown(1);
            return false;
        }

        var exportPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            "maolingrixu-state-raw-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".json");
        var answer = MessageBox.Show(
            Ui.T("本地数据无法读取，为避免覆盖已停止自动保存。") + "\n\n" + Ui.T("原因：") + result.Status + " · " + (result.Detail ?? "-") +
            "\n\n" + Ui.T("是否把原始文件复制到桌面以便自救？"),
            Ui.T("猫铃日序 · 数据无法读取"),
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning, MessageBoxResult.No);
        if (answer == MessageBoxResult.Yes)
        {
            var ok = repository.TryExportRaw(exportPath, out var detail);
            MessageBox.Show(ok ? Ui.T("已复制到：") + detail : Ui.T("复制失败：") + detail, Ui.T("猫铃日序"), MessageBoxButton.OK,
                ok ? MessageBoxImage.Information : MessageBoxImage.Error);
        }
        Application.Current.Shutdown(1);
        return false;
    }

    /// <summary>PasswordBox 不支持绑定，这里把输入转交给 ViewModel 的草稿字段。</summary>
    private void AiKey_Changed(object sender, RoutedEventArgs e)
    {
        if (_viewModel is null || sender is not System.Windows.Controls.PasswordBox box) return;
        _viewModel.AiKey = box.Password;
    }
}
