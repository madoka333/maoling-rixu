using Planner.Core.Ports;

namespace Planner.Core.Tests;

public sealed class MemorySecretStore : ISecretStore
{
    private string? _value;
    public int WriteCount { get; private set; }
    public bool HasSecret => !string.IsNullOrEmpty(_value);
    public string? Read() => _value;
    public void Write(string? secret) { _value = secret; WriteCount++; }
    public void Clear() => _value = null;
}

/// <summary>可编排的假客户端：记录调用次数、可注入失败、可延迟、可取消。</summary>
public sealed class FakeAiClient : IAiClient
{
    public int Calls { get; private set; }
    public AiFailure Failure { get; set; } = AiFailure.None;
    public string Content { get; set; } = "{\"verdict\":\"先写报告\",\"summary\":\"两小时\",\"order\":[]}";
    public TimeSpan Delay { get; set; } = TimeSpan.Zero;
    public Action? OnBeforeReturn { get; set; }

    public async Task<AiResult> CompleteAsync(AiPrompt prompt, CancellationToken cancellationToken)
    {
        Calls++;
        if (Delay > TimeSpan.Zero)
        {
            try { await Task.Delay(Delay, cancellationToken); }
            catch (OperationCanceledException) { return AiResult.Fail(AiFailure.Cancelled); }
        }
        OnBeforeReturn?.Invoke();
        if (Failure != AiFailure.None) return AiResult.Fail(Failure, "fake");
        return AiResult.Success(new AiCompletion(Content, prompt.Model));
    }
}
