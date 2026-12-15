using Planner.Core.Localization;
using System.Windows.Media;
using Planner.Core.Models;
using Planner.Windows.Common;

namespace Planner.Windows.ViewModels;

public sealed class PaletteOption(Palette palette) : ObservableObject
{
    private bool? _dark;
    public string Id => palette.Id;
    public string Name => Ui.T(palette.Name);
    public Brush Card { get; private set; } = Brushes.Transparent;
    public Brush Accent { get; private set; } = Brushes.Transparent;
    internal void RefreshName() => OnPropertyChanged(nameof(Name));

    internal void Preview(bool dark)
    {
        if (_dark == dark) return;
        _dark = dark;
        var colors = dark ? palette.Dark : palette.Light;
        Card = ThemeResources.Card(colors);
        Accent = ThemeResources.Brush(colors["action-color"]);
        OnPropertyChanged(nameof(Card));
        OnPropertyChanged(nameof(Accent));
    }
}

public sealed partial class MainViewModel
{
    public IReadOnlyList<PaletteOption> Palettes { get; } = Appearance.Palettes
        .Select(p => new PaletteOption(p)).ToArray();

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
