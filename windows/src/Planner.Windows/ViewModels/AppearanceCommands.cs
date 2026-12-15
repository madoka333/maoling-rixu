using System.Windows.Media;
using Planner.Core.Models;
using Planner.Windows.Common;

namespace Planner.Windows.ViewModels;

public sealed record PaletteOption(string Id, string Name, Brush Deep, Brush Pale, Brush Mark);

public sealed partial class MainViewModel
{
    public IReadOnlyList<PaletteOption> Palettes { get; } = Appearance.Palettes.Select(p =>
        new PaletteOption(p.Id, p.Name, ThemeResources.Brush(p.Start),
            ThemeResources.Brush(p.Light["action-faint"]), ThemeResources.Brush(p.Highlight))).ToArray();

    public string SelectedPalette
    {
        get => Appearance.Find(_session.State.Settings.Palette).Id;
        set
        {
            if (value is null || value == SelectedPalette || Appearance.Find(value).Id != value) return;
            ChangeAppearance(s => s.Palette = value);
        }
    }

    public string SelectedTheme
    {
        get => _session.State.Settings.Theme;
        set
        {
            if (value is not ("light" or "dark" or "system") || value == SelectedTheme) return;
            ChangeAppearance(s => s.Theme = value);
        }
    }

    private void ChangeAppearance(Action<AppSettings> apply)
    {
        var result = _session.Commit(s => apply(s.Settings));
        if (result.Ok) SetUndo("外观已保存");
        else ShowError(result);
        NotifyAppearance();
    }

    private void NotifyAppearance()
    {
        OnPropertyChanged(nameof(SelectedPalette));
        OnPropertyChanged(nameof(SelectedTheme));
    }
}
