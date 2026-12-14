namespace Planner.Core.Ports;

public enum AiFailure
{
    None,
    NotConfigured,
    Unauthorized,
    RateLimited,
    Timeout,
    Network,
    ServerError,
    Oversize,
    InvalidResponse,
    Cancelled
}

public sealed record AiCompletion(string Content, string Model, int? PromptTokens = null, int? CompletionTokens = null);

public sealed record AiResult(AiFailure Failure, AiCompletion? Completion, string? Detail)
{
    public bool Ok => Failure == AiFailure.None && Completion is not null;

    public static AiResult Success(AiCompletion completion) => new(AiFailure.None, completion, null);
    public static AiResult Fail(AiFailure failure, string? detail = null) => new(failure, null, detail);
}

/// <summary>OpenAI 兼容的补全端口。实现负责超时、取消、响应大小上限与错误分类；
/// 不得对用户主动付费请求做自动重试。</summary>
public interface IAiClient
{
    Task<AiResult> CompleteAsync(AiPrompt prompt, CancellationToken cancellationToken);
}

/// <summary>一次请求的全部输入。不包含凭据本体（凭据由实现自行读取）。</summary>
public sealed record AiPrompt(string BaseUrl, string Model, string SystemPrompt, string UserPrompt, int MaxResponseBytes = 1_000_000);
