using Planner.Core.Localization;
using System.Diagnostics.CodeAnalysis;

namespace Planner.Core.Services;

/// <summary>设置、密钥绑定和发送共用同一条 HTTPS 目标地址。</summary>
public static class AiEndpoint
{
    public static bool TryResolve(string? baseUrl, [NotNullWhen(true)] out Uri? endpoint)
    {
        endpoint = null;
        var text = (baseUrl ?? string.Empty).Trim().TrimEnd('/');
        if (text.Length == 0 || text.Any(char.IsWhiteSpace) || text.Any(char.IsControl)
            || text.IndexOfAny(['\\', '?', '#']) >= 0
            || !Uri.TryCreate(text, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps || uri.Host.Length == 0 || uri.UserInfo.Length > 0)
            return false;
        if (!text.EndsWith("/chat/completions", StringComparison.OrdinalIgnoreCase)) text += "/chat/completions";
        return Uri.TryCreate(text, UriKind.Absolute, out endpoint);
    }

    public static Uri Resolve(string? baseUrl) =>
        TryResolve(baseUrl, out var uri) ? uri : throw new UriFormatException(Ui.T("请填写不含账号、查询或片段的 HTTPS 地址。"));
}
