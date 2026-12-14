using System.Net;
using System.Text;
using Planner.Core.Ports;
using Planner.Infrastructure.Networking;
using Xunit;

namespace Planner.Infrastructure.Tests;

public class HttpAiClientTests
{
    [Theory]
    [InlineData("http://service.invalid/v1")]
    [InlineData("https://person:password@service.invalid")]
    [InlineData("https://service.invalid/v1?debug=yes")]
    [InlineData("https://service.invalid/v1#fragment")]
    [InlineData("file:///example")]
    public void BuildEndpoint_RequiresCleanHttpsAddress(string input)
    {
        Assert.Throws<UriFormatException>(() => HttpAiClient.BuildEndpoint(input));
    }

    private sealed class MemorySecret : ISecretStore
    {
        private string? _value = "test-key";
        public bool HasSecret => !string.IsNullOrEmpty(_value);
        private string _endpoint = "https://api.example.com/v1/chat/completions";
        public bool CanUse(Uri endpoint) => HasSecret && endpoint.AbsoluteUri == _endpoint;
        public string? Read(Uri endpoint) => CanUse(endpoint) ? _value : null;
        public void Write(Uri endpoint, string secret) { _value = secret; _endpoint = endpoint.AbsoluteUri; }
        public void Clear() => _value = null;
    }

    private sealed class StubHandler : HttpMessageHandler
    {
        private readonly Func<HttpResponseMessage> _factory;
        public HttpRequestMessage? LastRequest { get; private set; }
        public string? LastBody { get; private set; }
        public StubHandler(Func<HttpResponseMessage> factory) => _factory = factory;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            LastRequest = request;
            LastBody = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            return _factory();
        }
    }

    private static HttpAiClient Make(StubHandler handler, TimeSpan? timeout = null) =>
        new(new MemorySecret(), new HttpClient(handler), timeout ?? TimeSpan.FromSeconds(5));

    private static HttpResponseMessage Json(string body, HttpStatusCode code = HttpStatusCode.OK) =>
        new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static AiPrompt Prompt() => new("https://api.example.com/v1", "mock-model", "sys", "user");

    [Theory]
    [InlineData("https://api.example.com/v1", "https://api.example.com/v1/chat/completions")]
    [InlineData("https://api.example.com/v1/", "https://api.example.com/v1/chat/completions")]
    [InlineData("https://api.example.com/v1/chat/completions", "https://api.example.com/v1/chat/completions")]
    public void BuildEndpoint_Normalizes(string input, string expected)
    {
        Assert.Equal(expected, HttpAiClient.BuildEndpoint(input).ToString());
    }

    [Fact]
    public async Task Complete_ParsesContentAndSendsBearerKey()
    {
        var handler = new StubHandler(() => Json("{\"model\":\"m\",\"choices\":[{\"message\":{\"content\":\"OK\"}}]}"));
        using var client = Make(handler);
        var result = await client.CompleteAsync(Prompt(), CancellationToken.None);
        Assert.True(result.Ok, result.Detail);
        Assert.Equal("OK", result.Completion!.Content);
        Assert.Contains("Bearer test-key", handler.LastRequest!.Headers.GetValues("Authorization").First());
        Assert.Contains("\"model\":\"mock-model\"", handler.LastBody);
    }

    [Fact]
    public async Task Complete_MapsStatusCodes()
    {
        foreach (var (code, expected) in new[]
                 {
                     (HttpStatusCode.Unauthorized, AiFailure.Unauthorized),
                     ((HttpStatusCode)429, AiFailure.RateLimited),
                     (HttpStatusCode.InternalServerError, AiFailure.ServerError),
                     (HttpStatusCode.BadGateway, AiFailure.ServerError)
                 })
        {
            var handler = new StubHandler(() => Json("{}", code));
            using var client = Make(handler);
            var result = await client.CompleteAsync(Prompt(), CancellationToken.None);
            Assert.Equal(expected, result.Failure);
        }
    }

    [Fact]
    public async Task Complete_RejectsOversizeResponse()
    {
        var big = "{\"choices\":[{\"message\":{\"content\":\"" + new string('x', 300_000) + "\"}}]}";
        var handler = new StubHandler(() => Json(big));
        using var client = Make(handler);
        var prompt = Prompt() with { MaxResponseBytes = 1024 };
        var result = await client.CompleteAsync(prompt, CancellationToken.None);
        Assert.Equal(AiFailure.Oversize, result.Failure);
    }

    [Fact]
    public async Task Complete_TimesOut()
    {
        var handler = new StubHandler(() =>
        {
            Thread.Sleep(400);
            return Json("{\"choices\":[{\"message\":{\"content\":\"late\"}}]}");
        });
        using var client = Make(handler, TimeSpan.FromMilliseconds(80));
        var result = await client.CompleteAsync(Prompt(), CancellationToken.None);
        Assert.Equal(AiFailure.Timeout, result.Failure);
    }

    [Fact]
    public async Task Complete_RejectsBadJsonAndEmptyContent()
    {
        using (var client = Make(new StubHandler(() => Json("not json"))))
            Assert.Equal(AiFailure.InvalidResponse, (await client.CompleteAsync(Prompt(), CancellationToken.None)).Failure);

        using (var client = Make(new StubHandler(() => Json("{\"choices\":[]}"))))
            Assert.Equal(AiFailure.InvalidResponse, (await client.CompleteAsync(Prompt(), CancellationToken.None)).Failure);

        using (var client = Make(new StubHandler(() => Json("{\"choices\":[{\"message\":{\"content\":\"  \"}}]}"))))
            Assert.Equal(AiFailure.InvalidResponse, (await client.CompleteAsync(Prompt(), CancellationToken.None)).Failure);
    }

    [Theory]
    [InlineData("https://example.invalid/v1")]
    [InlineData("https://api.example.com/other")]
    [InlineData("https://api.example.com:8443/v1")]
    public async Task DifferentTargetMakesNoNetworkCall(string address)
    {
        var handler = new StubHandler(() => Json("{}"));
        using var client = Make(handler);
        var result = await client.CompleteAsync(Prompt() with { BaseUrl = address }, CancellationToken.None);
        Assert.Equal(AiFailure.NotConfigured, result.Failure);
        Assert.Null(handler.LastRequest);
    }

    [Theory]
    [InlineData("[]")]
    [InlineData("null")]
    [InlineData("{\"choices\":[null]}")]
    [InlineData("{\"choices\":[{\"message\":{\"content\":{}}}]}")]
    public async Task UnexpectedJsonTypesReturnAnErrorWithoutThrowing(string body)
    {
        using var client = Make(new StubHandler(() => Json(body)));
        var result = await client.CompleteAsync(Prompt(), CancellationToken.None);
        Assert.Equal(AiFailure.InvalidResponse, result.Failure);
    }

    [Fact]
    public async Task Complete_WithoutKeyFailsAsNotConfigured()
    {
        var secrets = new MemorySecret();
        secrets.Clear();
        using var client = new HttpAiClient(secrets, new HttpClient(new StubHandler(() => Json("{}"))));
        Assert.Equal(AiFailure.NotConfigured, (await client.CompleteAsync(Prompt(), CancellationToken.None)).Failure);
    }
}
