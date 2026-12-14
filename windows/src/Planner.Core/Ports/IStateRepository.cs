using Planner.Core.Models;

namespace Planner.Core.Ports;

/// <summary>状态持久化端口。
/// 读取返回确定性结果而不是空对象；提交必须携带预期版本，冲突时不得静默覆盖。</summary>
public interface IStateRepository
{
    /// <summary>读取主文件。版本是内容指纹，用于后续提交的乐观并发控制。</summary>
    StateLoadResult Load();

    /// <summary>提交候选状态。expectedVersion 来自最近一次成功读取/提交。</summary>
    SaveResult Save(AppState candidate, string expectedVersion);

    /// <summary>把当前不可读的主文件复制到指定路径，供用户自救。</summary>
    bool TryExportRaw(string destinationPath, out string detail);
}
