using Planner.Core.Localization;
using System.Text;

namespace Planner.Core.Services;

/// <summary>保留物理行号，按引号边界读取逗号或制表符分隔的记录。</summary>
internal static class CourseCsvReader
{
    internal sealed record Row(int Line, IReadOnlyList<string> Cells);

    internal static IEnumerable<Row> Read(string text)
    {
        using var input = new StringReader(text.TrimStart('\uFEFF'));
        var cells = new List<string>();
        var field = new StringBuilder();
        int line = 0, start = 0;
        char delimiter = '\0';
        bool quoted = false, closed = false;
        while (input.ReadLine() is { } raw)
        {
            line++;
            if (!quoted)
            {
                if (string.IsNullOrWhiteSpace(raw)) continue;
                start = line;
                if (delimiter == '\0') delimiter = raw.Count(c => c == '\t') > raw.Count(c => c == ',') ? '\t' : ',';
            }
            else field.Append('\n');

            for (var i = 0; i < raw.Length; i++)
            {
                var ch = raw[i];
                if (quoted)
                {
                    if (ch != '"') field.Append(ch);
                    else if (i + 1 < raw.Length && raw[i + 1] == '"') { field.Append('"'); i++; }
                    else { quoted = false; closed = true; }
                }
                else if (ch == delimiter)
                {
                    if (cells.Count >= 127) throw new FormatException(Ui.F("第 {0} 行的列数超过 128，请仅保留课表相关列。", start));
                    cells.Add(field.ToString().Trim());
                    field.Clear();
                    closed = false;
                }
                else if (closed)
                {
                    if (!char.IsWhiteSpace(ch)) throw BadQuotes(start);
                }
                else if (ch == '"')
                {
                    if (field.Length > 0) throw BadQuotes(start);
                    quoted = true;
                }
                else if (field.Length != 0 || !char.IsWhiteSpace(ch)) field.Append(ch);
            }
            if (quoted) continue;
            cells.Add(field.ToString().Trim());
            yield return new Row(start, cells);
            cells = [];
            field.Clear();
            closed = false;
        }
        // An unclosed field could span later courses. Never commit a guessed prefix.
        if (quoted) throw BadQuotes(start);
    }

    private static FormatException BadQuotes(int line) =>
        new(Ui.F("第 {0} 行引号有误，请检查成对的英文双引号。", line));

    internal static string? FieldName(string header) => header.ToLowerInvariant().Replace(" ", "") switch
    {
        "课程" or "课程名" or "课程名称" or "名称" or "title" or "course" or "name" => "title",
        "地点" or "教室" or "location" or "room" => "location",
        "备注" or "note" or "notes" => "note",
        "星期" or "周几" or "星期几" or "weekday" or "day" => "weekday",
        "开始" or "开始时间" or "start" => "start",
        "结束" or "结束时间" or "end" => "end",
        "时长" or "分钟" or "duration" or "durationmin" => "duration",
        "周次" or "教学周" or "周数" or "weeks" or "week" => "weeks",
        "节次" or "课程节次" or "periods" or "period" => "periods",
        _ => null
    };
}
