using Planner.Core.Models;

namespace Planner.Core.Services;

/// <summary>备忘用例。与计划共用同一校验与事务入口。</summary>
public sealed class MemoService
{
    private readonly StateSession _session;

    public MemoService(StateSession session) => _session = session;

    public SaveResult Create(string body, bool pinned = false)
    {
        if (string.IsNullOrWhiteSpace(body)) return SaveResult.Invalid("memo.body.empty");
        if (body.Length > StateValidator.MaxMemoLength) return SaveResult.Invalid("memo.body.tooLong");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var memo = new Memo { Id = "me_" + Guid.NewGuid().ToString("N"), Body = body.Trim(), Pinned = pinned, CreatedAt = now, UpdatedAt = now };
        return _session.Commit(state => state.Memos.Insert(0, memo));
    }

    public SaveResult Update(string memoId, string body, bool pinned)
    {
        if (string.IsNullOrWhiteSpace(body)) return SaveResult.Invalid("memo.body.empty");
        if (body.Length > StateValidator.MaxMemoLength) return SaveResult.Invalid("memo.body.tooLong");
        if (_session.State.Memos.All(m => m.Id != memoId)) return SaveResult.Invalid("memo.missing");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return _session.Commit(state =>
        {
            var memo = state.Memos.Find(m => m.Id == memoId);
            if (memo is null) return;
            memo.Body = body.Trim();
            memo.Pinned = pinned;
            memo.UpdatedAt = now;
        });
    }

    public SaveResult TogglePin(string memoId)
    {
        if (_session.State.Memos.All(m => m.Id != memoId)) return SaveResult.Invalid("memo.missing");
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        return _session.Commit(state =>
        {
            var memo = state.Memos.Find(m => m.Id == memoId);
            if (memo is null) return;
            memo.Pinned = !memo.Pinned;
            memo.UpdatedAt = now;
        });
    }

    public SaveResult Remove(string memoId) =>
        _session.Commit(state => state.Memos.RemoveAll(m => m.Id == memoId));

    /// <summary>置顶优先，其余按更新时间倒序。搜索为不区分大小写的包含匹配。</summary>
    public IReadOnlyList<Memo> Query(string? search = null)
    {
        var keyword = (search ?? string.Empty).Trim();
        return _session.State.Memos
            .Where(m => keyword.Length == 0 || m.Body.Contains(keyword, StringComparison.OrdinalIgnoreCase))
            .OrderByDescending(m => m.Pinned)
            .ThenByDescending(m => m.UpdatedAt)
            .ToList();
    }
}
