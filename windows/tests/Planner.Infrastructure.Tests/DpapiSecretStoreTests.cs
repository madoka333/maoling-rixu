using System.Security.Cryptography;
using System.Text;
using Planner.Core.Services;
using Planner.Infrastructure.Security;
using Xunit;

namespace Planner.Infrastructure.Tests;

public sealed class DpapiSecretStoreTests : IDisposable
{
    private readonly string _root = Directory.CreateTempSubdirectory("rixu-dpapi-").FullName;
    private string Target => Path.Combine(_root, "test.bin");
    private static Uri Endpoint => AiEndpoint.Resolve("https://example.invalid/a/v1");

    [Fact]
    public void RoundTripUsesTheActualEndpointAcrossRestarts()
    {
        if (!OperatingSystem.IsWindows()) return;
        var original = new DpapiSecretStore(Target);
        var value = Guid.NewGuid().ToString("N");
        original.Write(Endpoint, value);
        var reopened = new DpapiSecretStore(Target);
        Assert.DoesNotContain(value, Encoding.UTF8.GetString(File.ReadAllBytes(Target)));
        Assert.True(reopened.CanUse(Endpoint));
        Assert.Equal(value, reopened.Read(AiEndpoint.Resolve("https://EXAMPLE.invalid:443/a/v1/chat/completions/")));
        foreach (var address in new[] { "https://other.invalid/a/v1", "https://example.invalid/b/v1",
                     "https://example.invalid:8443/a/v1", "https://example.invalid/A/v1" })
        {
            Assert.False(reopened.CanUse(AiEndpoint.Resolve(address)));
            Assert.Null(reopened.Read(AiEndpoint.Resolve(address)));
        }
        Assert.Equal(value, reopened.Read(Endpoint));
        reopened.Clear();
        reopened.Clear();
        Assert.Null(original.Read(Endpoint));
        Assert.Empty(Directory.GetFiles(_root));
    }

    [Fact]
    public void UnboundOldOrDamagedDataIsNotReused()
    {
        if (!OperatingSystem.IsWindows()) return;
        var store = new DpapiSecretStore(Target);
        File.WriteAllBytes(Target, ProtectedData.Protect(Encoding.UTF8.GetBytes("test-value"),
            Encoding.UTF8.GetBytes("maolingrixu.ai.key.v1"), DataProtectionScope.CurrentUser));
        Assert.False(store.CanUse(Endpoint));
        Assert.Null(store.Read(Endpoint));
        File.WriteAllBytes(Target, [1, 2, 3, 4]);
        Assert.Null(store.Read(Endpoint));
        File.WriteAllBytes(Target, new byte[33 * 1024]);
        Assert.Null(store.Read(Endpoint));
        store.Write(Endpoint, "replacement");
        Assert.Equal("replacement", store.Read(Endpoint));
        Assert.Single(Directory.GetFiles(_root));
    }

    public void Dispose() => Directory.Delete(_root, true);
}
