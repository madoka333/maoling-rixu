using System.Windows;
using System.Windows.Media;
using Microsoft.Win32;
using Planner.Core.Models;

namespace Planner.Windows.Common;

internal static class ThemeResources
{
    internal static SolidColorBrush Brush(string value)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(value));
        brush.Freeze();
        return brush;
    }

    internal static LinearGradientBrush Card(IReadOnlyDictionary<string, string> colors)
    {
        var brush = new LinearGradientBrush((Color)ColorConverter.ConvertFromString(colors["hero-start"]),
            (Color)ColorConverter.ConvertFromString(colors["hero-end"]), 24);
        brush.Freeze();
        return brush;
    }

    private static bool SystemDark()
    {
        try
        {
            return Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme", null) is 0;
        }
        catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException or System.IO.IOException)
        {
            return false;
        }
    }

    private static ResourceDictionary? _active;

    internal static bool Apply(string selected, string mode)
    {
        var resources = new ResourceDictionary();
        var palette = Appearance.Find(selected);
        var dark = Appearance.IsDark(mode, mode == "system" && SystemDark());
        var colors = dark ? palette.Dark : palette.Light;
        void Set(string key, string hex) => resources[key + "Brush"] = Brush(hex);
        Set("Bg", colors["canvas"]);
        Set("Panel", colors["paper"]);
        Set("Quiet", colors["surface-2"]);
        Set("Raised", colors["surface-3"]);
        Set("Ink", colors["text-primary"]);
        Set("Ink2", colors["text-secondary"]);
        Set("Muted", colors["text-muted"]);
        Set("Accent", colors["action-color"]);
        Set("OnAccent", dark ? colors["canvas"] : "#ffffff");
        Set("Selected", colors["action-faint"]);
        Set("Rule", colors["border-normal"]);
        Set("Border", colors["border-strong"]);
        Set("Stamp", dark ? "#ffa096" : "#9d3029");
        Set("Ok", dark ? "#86d8bc" : "#21715e");
        Set("Notice", dark ? colors["surface-3"] : colors["text-primary"]);
        Set("OnNotice", dark ? colors["text-primary"] : colors["paper"]);
        Set("Hover", dark ? "#12ffffff" : "#0d000000");
        Set("Pressed", dark ? "#1affffff" : "#18000000");
        resources["HeroBrush"] = Card(colors);

        // Publish all colors together, avoiding a layout pass for every replacement.
        var dictionaries = Application.Current.Resources.MergedDictionaries;
        var index = _active is null ? -1 : dictionaries.IndexOf(_active);
        if (index < 0) dictionaries.Add(resources);
        else dictionaries[index] = resources;
        _active = resources;
        return dark;
    }
}
