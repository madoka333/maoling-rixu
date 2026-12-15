using Planner.Core.Models;
using Xunit;

namespace Planner.Core.Tests;

public sealed class AppearanceTests
{
    [Fact]
    public void LegacyOrUnknownPaletteUsesSeaWithoutLosingTheRecord()
    {
        Assert.Equal("sea", new AppSettings().Palette);
        Assert.Equal("sea", Appearance.Find(null).Id);
        Assert.Equal("sea", Appearance.Find("custom").Id);
        Assert.Equal(6, Appearance.Palettes.Select(p => p.Id).Distinct().Count());
        foreach (var palette in Appearance.Palettes)
        {
            Assert.NotEmpty(palette.Name);
            Assert.Equal(palette.Light.Keys.Order(), palette.Dark.Keys.Order());
            foreach (var hex in palette.Light.Values.Concat(palette.Dark.Values))
                Assert.Matches("^#[0-9a-f]{6}$", hex);
        }
    }

    [Fact]
    public void EachAppearanceDefinesItsOwnCardAndAccent()
    {
        foreach (var palette in Appearance.Palettes)
        {
            foreach (var key in new[] { "hero-start", "hero-end", "action-color", "action-faint" })
                Assert.NotEqual(palette.Light[key], palette.Dark[key]);
            foreach (var colors in new[] { palette.Light, palette.Dark })
                Assert.NotEqual(colors["hero-start"], colors["hero-end"]);
        }
    }

    [Theory]
    [InlineData("system", true, true)]
    [InlineData("system", false, false)]
    [InlineData("light", true, false)]
    [InlineData("dark", false, true)]
    public void OnlySystemModeFollowsTheDevice(string mode, bool device, bool expected)
        => Assert.Equal(expected, Appearance.IsDark(mode, device));
}
