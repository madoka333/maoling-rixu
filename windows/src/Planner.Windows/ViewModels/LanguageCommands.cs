using Planner.Core.Localization;

namespace Planner.Windows.ViewModels;

public sealed partial class MainViewModel
{
    public IReadOnlyList<LanguageOption> Languages => MessageCatalog.Languages;
    public string VersionDescription => Ui.F("数据版本 {0}", Version);
    public string KeyDescription => Ui.F("密钥：{0}", AiKeyState);

    public string SelectedLanguage
    {
        get => _session.State.Settings.Language;
        set
        {
            if (value == SelectedLanguage || MessageCatalog.Normalize(value) != value) return;
            var result = _session.Commit(s => s.Settings.Language = value);
            if (!result.Ok)
            {
                OnPropertyChanged(nameof(SelectedLanguage));
                ShowError(result);
                return;
            }

            NotifySettings();
            SetUndo(Ui.T("语言已保存"));
            Refresh();
        }
    }

    private void NotifyLanguage()
    {
        if (!Ui.Select(SelectedLanguage)) return;
        OnPropertyChanged(nameof(SelectedLanguage));
        Header = RouteTitle(Route);
        foreach (var palette in Palettes) palette.RefreshName();
        if (!AiBusy) AiStatus = string.Empty;
    }
}
