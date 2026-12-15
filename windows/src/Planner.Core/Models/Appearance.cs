using System.Text.Json;
using System.Text.Json.Serialization;

namespace Planner.Core.Models;

public sealed record Palette(
    string Id, string Name,
    [property: JsonPropertyName("hero-start")] string Start,
    [property: JsonPropertyName("hero-end")] string End,
    string Highlight, Dictionary<string, string> Light, Dictionary<string, string> Dark);

public static class Appearance
{
    public static IReadOnlyList<Palette> Palettes { get; } = Load();
    public static Palette Find(string? id) => Palettes.FirstOrDefault(p => p.Id == id) ?? Palettes[0];

    public static bool IsDark(string theme, bool systemDark) =>
        theme == "dark" || (theme == "system" && systemDark);

    private static IReadOnlyList<Palette> Load()
    {
        using var stream = typeof(Appearance).Assembly.GetManifestResourceStream("MaolingRixu.palettes.json")!;
        return JsonSerializer.Deserialize<Palette[]>(stream, new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        }) ?? throw new InvalidDataException("Missing palette data");
    }
}
