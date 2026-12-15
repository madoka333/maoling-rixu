using System.Collections.ObjectModel;
using System.Globalization;
using System.Text.Json;

namespace Planner.Core.Localization;

public sealed record LanguageOption(string Id, string Name);

/// <summary>Embedded display strings only. User content never goes through a lookup.</summary>
public sealed class MessageCatalog
{
    public const string DefaultLanguage = "zh-CN";
    public static IReadOnlyList<LanguageOption> Languages { get; } = Array.AsReadOnly<LanguageOption>(
    [
        new(DefaultLanguage, "简体中文"), new("en", "English"), new("ja", "日本語"),
        new("de", "Deutsch"), new("fr", "Français")
    ]);

    public static string Normalize(string? id) => id is "en" or "ja" or "de" or "fr" ? id : DefaultLanguage;

    public string Language { get; }
    public CultureInfo Culture { get; }
    public IReadOnlyDictionary<string, string> Entries { get; }

    public MessageCatalog(string? language)
    {
        Language = Normalize(language);
        Culture = CultureInfo.GetCultureInfo(Language);
        int column = Language switch { "en" => 0, "ja" => 1, "de" => 2, "fr" => 3, _ => -1 };
        using var stream = typeof(MessageCatalog).Assembly.GetManifestResourceStream("MaolingRixu.messages.json")!;
        using var document = JsonDocument.Parse(stream);
        var messages = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var entry in document.RootElement.EnumerateObject())
        {
            var original = entry.Name;
            var text = column >= 0 ? entry.Value[column].GetString() : original;
            messages.Add(original, string.IsNullOrEmpty(text) ? original : text);
        }
        // Only the active column and the lookup keys live past a language change.
        Entries = new ReadOnlyDictionary<string, string>(messages);
    }

    public string Text(string original) => Entries.GetValueOrDefault(original, original);
    public string Format(string original, params object?[] values) => string.Format(Culture, Text(original), values);

    public string ShortDate(DateOnly date, int currentYear)
    {
        bool sameYear = date.Year == currentYear;
        return date.ToString(Language switch
        {
            "de" => sameYear ? "dd.MM." : "dd.MM.yyyy",
            "fr" => sameYear ? "dd/MM" : "dd/MM/yyyy",
            "en" => sameYear ? "MMM d" : "MMM d, yyyy",
            "ja" => sameYear ? "M/d" : "yyyy/M/d",
            _ => sameYear ? "MM-dd" : "yyyy-MM-dd"
        }, Culture);
    }

    public string Today(DateOnly date) => date.ToString(Language switch
    {
        "en" => "dddd, MMMM d",
        "de" => "dddd, d. MMMM",
        "fr" => "dddd d MMMM",
        "ja" => "M月d日（ddd）",
        _ => "M月d日  dddd"
    }, Culture);
}

/// <summary>The desktop app has one session. Replace a complete catalog on the UI thread.</summary>
public static class Ui
{
    private static readonly string[] Weekdays = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    private static MessageCatalog? _current;
    public static MessageCatalog Current => _current ??= new MessageCatalog(null);
    public static string Language => Current.Language;

    public static bool Select(string? language)
    {
        var id = MessageCatalog.Normalize(language);
        if (_current?.Language == id) return false;
        _current = new MessageCatalog(id);
        return true;
    }

    public static string T(string original) => Current.Text(original);
    public static string F(string original, params object?[] values) => Current.Format(original, values);
    public static string Weekday(int isoDay) => T(Weekdays[isoDay - 1]);
    public static string ListSeparator => Language is "zh-CN" or "ja" ? "、" : ", ";
    public static string Today(DateOnly date) => Current.Today(date);
    public static string DateLabel(DateOnly date) => Current.ShortDate(date, DateTime.Today.Year);
    public static string Timestamp(long milliseconds)
    {
        var local = DateTimeOffset.FromUnixTimeMilliseconds(milliseconds).LocalDateTime;
        return DateLabel(DateOnly.FromDateTime(local)) + " " + local.ToString("HH:mm", CultureInfo.InvariantCulture);
    }

    // Localize the answer, leaving the data, JSON protocol and context hash unchanged.
    public static string ReplyInstruction => Language switch
    {
        "en" => " Write verdict and summary in English.",
        "ja" => " verdict と summary は日本語で記述してください。",
        "de" => " Verfasse verdict und summary auf Deutsch.",
        "fr" => " Rédige verdict et summary en français.",
        _ => string.Empty
    };
}
