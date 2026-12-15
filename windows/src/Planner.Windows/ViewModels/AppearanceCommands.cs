using Planner.Core.Localization;
using System.Windows.Media;
using Planner.Core.Models;
using Planner.Windows.Common;

namespace Planner.Windows.ViewModels;

public sealed class PaletteOption(string id, string label, Brush deep, Brush pale, Brush mark) : ObservableObject
{
    public string Id { get; } = id;
    public string Name => Ui.T(label);
    public Brush Deep { get; } = deep;
    public Brush Pale { get; } = pale;
    public Brush Mark { get; } = mark;
    internal void RefreshName() => OnPropertyChanged(nameof(Name));
}

public sealed partial class MainViewModel
{
    public IReadOnlyList<PaletteOption> Palettes { get; } = Appearance.Palettes.Select(p =>
        new PaletteOption(p.Id, p.Name, ThemeResources.Brush(p.Light["action-color"]),
            ThemeResources.Brush(p.Light["hero-start"]), ThemeResources.Brush(p.Light["hero-end"]))).ToArray();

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
        if (result.Ok) SetUndo(Ui.T("外观已保存"));
        else ShowError(result);
        NotifyAppearance();
    }

    private void NotifyAppearance()
    {
        NotifyLanguage();
        OnPropertyChanged(nameof(SelectedPalette));
        OnPropertyChanged(nameof(SelectedTheme));
    }
}
