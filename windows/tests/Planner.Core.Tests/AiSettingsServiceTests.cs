using Planner.Core.Ports;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public sealed class AiSettingsServiceTests
{
    private const string Url = "https://service.invalid/v1";

    [Fact]
    public void ChangingAddressRequiresNewCredentialsAndClearingDoesNotChangePlans()
    {
        var (session, repo) = TestSession.Create();
        var secrets = new MemorySecretStore();
        var settings = new AiSettingsService(session, secrets);
        Assert.True(settings.Save(Url, "mock", "local-test").Ok);
        Assert.DoesNotContain("local-test", repo.Dump());
        Assert.True(settings.Save(Url + "/chat/completions", "new-model", "").Ok);
        Assert.Equal(1, secrets.WriteCount);
        Assert.False(settings.Save(Url + "/other", "mock", "").Ok);
        Assert.True(secrets.CanUse(AiEndpoint.Resolve(Url)));
        Assert.True(settings.Save(Url + "/other", "mock", "new-value").Ok);
        Assert.Null(secrets.Read(AiEndpoint.Resolve(Url)));
        var version = session.Version;
        Assert.True(settings.Clear().Ok);
        Assert.False(secrets.HasSecret);
        Assert.Equal(version, session.Version);
    }

    [Theory]
    [InlineData("", "value")]
    [InlineData("http://service.invalid", "value")]
    [InlineData("https://service.invalid/?", "value")]
    [InlineData("https://service.invalid/#", "value")]
    [InlineData(Url, "line1\nline2")]
    public void RejectsInvalidTargetOrSecretBeforeWriting(string address, string credential)
    {
        var (session, _) = TestSession.Create();
        var secrets = new MemorySecretStore();
        Assert.False(new AiSettingsService(session, secrets).Save(address, "mock", credential).Ok);
        Assert.Empty(session.Version);
        Assert.False(secrets.HasSecret);
    }

    [Fact]
    public void VersionConflictCannotReplaceSavedCredentials()
    {
        var (session, repo) = TestSession.Create();
        var secrets = new MemorySecretStore();
        var settings = new AiSettingsService(session, secrets);
        Assert.True(settings.Save(Url, "mock", "first").Ok);
        repo.ForceConflict = true;
        Assert.False(settings.Save(Url + "/other", "new", "second").Ok);
        Assert.Equal("first", secrets.Read(AiEndpoint.Resolve(Url)));
        Assert.Equal(Url, session.State.Settings.ApiBaseUrl);
    }

    [Fact]
    public void AccessErrorsAreReportedWithoutEchoingSensitiveText()
    {
        var (session, _) = TestSession.Create();
        var settings = new AiSettingsService(session, new Denied());
        var write = settings.Save(Url, "mock", "temporary");
        var clear = settings.Clear();
        Assert.False(write.Ok);
        Assert.False(clear.Ok);
        Assert.DoesNotContain("temporary", write.Message + clear.Message);
    }

    private sealed class Denied : ISecretStore
    {
        public bool HasSecret => true;
        public bool CanUse(Uri endpoint) => false;
        public string? Read(Uri endpoint) => null;
        public void Write(Uri endpoint, string secret) => throw new UnauthorizedAccessException(secret);
        public void Clear() => throw new IOException("temporary");
    }
}
