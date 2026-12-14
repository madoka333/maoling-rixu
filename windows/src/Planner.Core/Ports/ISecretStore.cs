namespace Planner.Core.Ports;

/// <summary>本机凭据存储。实现必须把内容加密（Windows 用 DPAPI CurrentUser），
/// 且不得写入状态文件、备份、日志或任何导出物。</summary>
public interface ISecretStore
{
    bool HasSecret { get; }
    string? Read();
    void Write(string? secret);
    void Clear();
}
