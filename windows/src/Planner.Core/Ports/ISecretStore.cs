namespace Planner.Core.Ports;

/// <summary>本机凭据存储。实现必须把内容加密（Windows 用 DPAPI CurrentUser），
/// 且不得写入状态文件、备份、日志或任何导出物。</summary>
public interface ISecretStore
{
    bool HasSecret { get; }
    bool CanUse(Uri endpoint);
    string? Read(Uri endpoint);
    void Write(Uri endpoint, string secret);
    void Clear();
}
