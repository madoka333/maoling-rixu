using System.Text.Json;
using Planner.Core.Models;

namespace Planner.Core.Services;

public sealed record ParsedDecision(string Verdict, string Summary, IReadOnlyList<DecisionChange> Order);

/// <summary>把模型输出当成不可信数据处理：只接受严格结构，未知 id、非法时间一律拒绝。
/// 不做“尽力修复”——宁可失败也不写入半懂的结果。</summary>
public static class DecisionParser
{
    public const int MaxVerdictLength = 200;
    public const int MaxSummaryLength = 1000;
    public const int MaxOrderItems = 40;

    public static bool TryParse(string? content, IReadOnlySet<string> allowedIds, out ParsedDecision? decision, out string? error)
    {
        decision = null;
        if (string.IsNullOrWhiteSpace(content)) { error = "empty"; return false; }

        var json = ExtractJson(content);
        if (json is null) { error = "notJson"; return false; }

        JsonDocument document;
        try { document = JsonDocument.Parse(json); }
        catch (JsonException) { error = "badJson"; return false; }

        using (document)
        {
            var root = document.RootElement;
            if (root.ValueKind != JsonValueKind.Object) { error = "notObject"; return false; }

            if (!root.TryGetProperty("verdict", out var verdictElement) || verdictElement.ValueKind != JsonValueKind.String)
            { error = "verdict"; return false; }
            var verdict = verdictElement.GetString()?.Trim() ?? string.Empty;
            if (verdict.Length == 0 || verdict.Length > MaxVerdictLength) { error = "verdict"; return false; }

            var summary = string.Empty;
            if (root.TryGetProperty("summary", out var summaryElement))
            {
                if (summaryElement.ValueKind != JsonValueKind.String) { error = "summary"; return false; }
                summary = summaryElement.GetString()?.Trim() ?? string.Empty;
            }
            if (summary.Length > MaxSummaryLength) { error = "summary"; return false; }

            var order = new List<DecisionChange>();
            if (root.TryGetProperty("order", out var orderElement))
            {
                if (orderElement.ValueKind != JsonValueKind.Array) { error = "order"; return false; }
                if (orderElement.GetArrayLength() > MaxOrderItems) { error = "orderTooLong"; return false; }
                foreach (var item in orderElement.EnumerateArray())
                {
                    if (item.ValueKind != JsonValueKind.Object) { error = "orderItem"; return false; }
                    if (!item.TryGetProperty("id", out var idElement) || idElement.ValueKind != JsonValueKind.String)
                    { error = "orderItem.id"; return false; }
                    var id = idElement.GetString() ?? string.Empty;
                    if (!allowedIds.Contains(id)) { error = "orderItem.unknownId"; return false; }

                    string? date = null, start = null;
                    if (item.TryGetProperty("date", out var dateElement) && dateElement.ValueKind != JsonValueKind.Null)
                    {
                        if (dateElement.ValueKind != JsonValueKind.String) { error = "orderItem.date"; return false; }
                        date = dateElement.GetString();
                        if (!StateValidator.TryParseDate(date, out _)) { error = "orderItem.date"; return false; }
                    }
                    if (item.TryGetProperty("start", out var startElement) && startElement.ValueKind != JsonValueKind.Null)
                    {
                        if (startElement.ValueKind != JsonValueKind.String) { error = "orderItem.start"; return false; }
                        start = startElement.GetString();
                        if (!StateValidator.TryParseClock(start, out _)) { error = "orderItem.start"; return false; }
                    }
                    if (date is null && start is not null) { error = "orderItem.partial"; return false; }
                    if (date is not null && start is null) { error = "orderItem.partial"; return false; }

                    if (order.Any(c => c.Id == id)) continue;   // 重复 id 只保留第一条
                    order.Add(new DecisionChange { Id = id, Date = date, Start = start });
                }
            }

            decision = new ParsedDecision(verdict, summary, order);
            error = null;
            return true;
        }
    }

    /// <summary>允许模型把 JSON 包在 ```json 代码块或散文里，但只截取第一个完整对象。</summary>
    internal static string? ExtractJson(string content)
    {
        var text = content.Trim();
        var fence = text.IndexOf("```", StringComparison.Ordinal);
        if (fence >= 0)
        {
            var start = text.IndexOf('\n', fence);
            if (start > 0)
            {
                var end = text.IndexOf("```", start, StringComparison.Ordinal);
                if (end > start) text = text[(start + 1)..end].Trim();
            }
        }

        var firstBrace = text.IndexOf('{');
        if (firstBrace < 0) return null;
        var depth = 0;
        var inString = false;
        var escaped = false;
        for (var i = firstBrace; i < text.Length; i++)
        {
            var ch = text[i];
            if (escaped) { escaped = false; continue; }
            if (ch == '\\') { escaped = true; continue; }
            if (ch == '"') { inString = !inString; continue; }
            if (inString) continue;
            if (ch == '{') depth++;
            else if (ch == '}')
            {
                depth--;
                if (depth == 0) return text[firstBrace..(i + 1)];
            }
        }
        return null;
    }
}
