using System.Net;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using Planner.Core.Ports;

namespace Planner.Infrastructure.Networking;

/// <summary>OpenAI 兼容补全客户端。
/// 复用 HttpClient；请求级超时 + 取消；响应有界读取；错误按类映射。
/// 401/429/超时等不做自动重试 —— 用户主动付费请求重试一次就是多花一次钱。</summary>
public sealed class HttpAiClient : IAiClient, IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new() { PropertyNameCaseInsensitive = true };
    private readonly HttpClient _http;
    private readonly ISecretStore _secrets;
    private readonly TimeSpan _timeout;

    public HttpAiClient(ISecretStore secrets, HttpClient? http = null, TimeSpan? timeout = null)
    {
        _secrets = secrets;
        _http = http ?? new HttpClient(new SocketsHttpHandler { AllowAutoRedirect = false, UseCookies = false });
        _timeout = timeout ?? TimeSpan.FromSeconds(60);
    }

    public async Task<AiResult> CompleteAsync(AiPrompt prompt, CancellationToken cancellationToken)
    {
        var key = _secrets.Read();
        if (string.IsNullOrWhiteSpace(key) || key.Any(c => c is '\r' or '\n')) return AiResult.Fail(AiFailure.NotConfigured, "missingKey");

        Uri endpoint;
        try { endpoint = BuildEndpoint(prompt.BaseUrl); }
        catch (UriFormatException) { return AiResult.Fail(AiFailure.NotConfigured, "badUrl"); }

        using var request = new HttpRequestMessage(HttpMethod.Post, endpoint);
        request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + key);
        request.Headers.TryAddWithoutValidation("Accept", "application/json");
        var payload = JsonSerializer.Serialize(new
        {
            model = prompt.Model,
            temperature = 0.2,
            messages = new object[]
            {
                new { role = "system", content = prompt.SystemPrompt },
                new { role = "user", content = prompt.UserPrompt }
            }
        });
        request.Content = new StringContent(payload, Encoding.UTF8, "application/json");

        using var timeoutSource = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeoutSource.CancelAfter(_timeout);

        HttpResponseMessage response;
        try
        {
            response = await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, timeoutSource.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { return AiResult.Fail(AiFailure.Cancelled); }
        catch (OperationCanceledException) { return AiResult.Fail(AiFailure.Timeout); }
        catch (HttpRequestException ex) { return AiResult.Fail(AiFailure.Network, ex.GetType().Name); }

        using (response)
        {
            if (response.StatusCode == HttpStatusCode.Unauthorized) return AiResult.Fail(AiFailure.Unauthorized);
            if (response.StatusCode == (HttpStatusCode)429) return AiResult.Fail(AiFailure.RateLimited);

            byte[] body;
            try { body = await ReadBoundedAsync(response, prompt.MaxResponseBytes, timeoutSource.Token).ConfigureAwait(false); }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested) { return AiResult.Fail(AiFailure.Cancelled); }
            catch (OperationCanceledException) { return AiResult.Fail(AiFailure.Timeout); }
            catch (HttpRequestException) { return AiResult.Fail(AiFailure.Network); }
            catch (InvalidOperationException) { return AiResult.Fail(AiFailure.Oversize); }

            if (!response.IsSuccessStatusCode) return AiResult.Fail(AiFailure.ServerError, ((int)response.StatusCode).ToString());

            try
            {
                using var document = JsonDocument.Parse(body);
                var root = document.RootElement;
                if (!root.TryGetProperty("choices", out var choices) || choices.ValueKind != JsonValueKind.Array
                    || choices.GetArrayLength() == 0) return AiResult.Fail(AiFailure.InvalidResponse, "noChoices");
                var message = choices[0].GetProperty("message");
                var content = message.GetProperty("content").GetString();
                if (string.IsNullOrWhiteSpace(content)) return AiResult.Fail(AiFailure.InvalidResponse, "emptyContent");
                var model = root.TryGetProperty("model", out var modelElement) && modelElement.ValueKind == JsonValueKind.String
                    ? modelElement.GetString() ?? prompt.Model : prompt.Model;
                return AiResult.Success(new AiCompletion(content, model));
            }
            catch (KeyNotFoundException) { return AiResult.Fail(AiFailure.InvalidResponse, "shape"); }
            catch (JsonException) { return AiResult.Fail(AiFailure.InvalidResponse, "badJson"); }
        }
    }

    /// <summary>baseUrl 既可以填 “…/v1” 也可以直接填完整的 “…/v1/chat/completions”。</summary>
    public static Uri BuildEndpoint(string baseUrl)
    {
        var text = (baseUrl ?? string.Empty).Trim().TrimEnd('/');
        if (!Uri.TryCreate(text, UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttps || uri.Host.Length == 0
            || uri.UserInfo.Length > 0 || uri.Query.Length > 0 || uri.Fragment.Length > 0
            || text.Any(char.IsWhiteSpace) || text.Contains('\\'))
            throw new UriFormatException("请填写不含账号、查询或片段的 HTTPS 地址");
        if (!text.EndsWith("/chat/completions", StringComparison.OrdinalIgnoreCase)) text += "/chat/completions";
        return new Uri(text, UriKind.Absolute);
    }

    private static async Task<byte[]> ReadBoundedAsync(HttpResponseMessage response, int maxBytes, CancellationToken token)
    {
        await using var stream = await response.Content.ReadAsStreamAsync(token).ConfigureAwait(false);
        using var buffer = new MemoryStream();
        var chunk = new byte[16 * 1024];
        var total = 0;
        while (true)
        {
            var read = await stream.ReadAsync(chunk, token).ConfigureAwait(false);
            if (read == 0) break;
            total += read;
            if (total > maxBytes) throw new InvalidOperationException("response too large");
            buffer.Write(chunk, 0, read);
        }
        return buffer.ToArray();
    }

    public void Dispose() => _http.Dispose();
}
