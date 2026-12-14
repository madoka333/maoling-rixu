using System.IO;
using System.Windows;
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
        _viewModel.PropertyChanged += (_, change) =>
        {
            if (change.PropertyName == nameof(MainViewModel.AiKey) && _viewModel.AiKey.Length == 0)
                AiKeyBox.Clear();
        };
        DataContext = _viewModel;
    }

    /// <summary>读取状态。主文件不可信时停在恢复提示，不进入工作界面、不自动覆盖。</summary>
    private bool OpenState(StateSession session, JsonStateRepository repository)
    {
        var result = session.Open();
        if (result.IsValid || result.Status == StateLoadStatus.Missing) return true;

        var exportPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            "maolingrixu-state-raw-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".json");
        var answer = MessageBox.Show(
            "本地数据无法读取，为避免覆盖已停止自动保存。\n\n原因：" + result.Status + " · " + (result.Detail ?? "-") +
            "\n\n是否把原始文件复制到桌面以便自救？",
            "猫铃日序 · 数据无法读取",
            MessageBoxButton.YesNo,
            MessageBoxImage.Warning);
        if (answer == MessageBoxResult.Yes)
        {
            var ok = repository.TryExportRaw(exportPath, out var detail);
            MessageBox.Show(ok ? "已复制到：" + detail : "复制失败：" + detail, "猫铃日序", MessageBoxButton.OK,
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
