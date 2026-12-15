using System.Windows;
using System.Windows.Markup;
using Planner.Core.Localization;

namespace Planner.Windows.Common;

internal static class TextResources
{
    private sealed class Labels : ResourceDictionary
    {
        public string Language { get; } = Ui.Language;

        public Labels()
        {
            foreach (var (source, value) in Ui.Current.Entries)
            {
                var id = source.StartsWith("课程,星期,开始,结束,地点,周次\n", StringComparison.Ordinal) ? "CsvExample" : source;
                Add("Ui." + id, value);
            }
        }
    }

    public static void Apply(Window window)
    {
        window.Language = XmlLanguage.GetLanguage(Ui.Language);
        var dictionaries = Application.Current.Resources.MergedDictionaries;
        var previous = dictionaries.OfType<Labels>().FirstOrDefault();
        if (previous?.Language == Ui.Language) return;
        if (previous is null) dictionaries.Add(new Labels());
        else dictionaries[dictionaries.IndexOf(previous)] = new Labels();
    }
}
