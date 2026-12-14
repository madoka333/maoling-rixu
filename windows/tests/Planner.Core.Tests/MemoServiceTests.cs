using Planner.Core.Models;
using Planner.Core.Services;
using Xunit;

namespace Planner.Core.Tests;

public class MemoServiceTests
{
    private static (MemoService svc, StateSession session) Make()
    {
        var (session, _) = TestSession.Create();
        return (new MemoService(session), session);
    }

    [Fact]
    public void Create_RejectsEmptyAndTooLong()
    {
        var (svc, _) = Make();
        Assert.Equal("memo.body.empty", svc.Create("   ").Detail);
        Assert.Equal("memo.body.tooLong", svc.Create(new string('x', 2001)).Detail);
    }

    [Fact]
    public void Create_PrependsAndTrims()
    {
        var (svc, session) = Make();
        Assert.True(svc.Create("  第一条  ").Ok);
        Assert.True(svc.Create("第二条").Ok);
        Assert.Equal("第二条", session.State.Memos[0].Body);
        Assert.Equal("第一条", session.State.Memos[1].Body);
    }

    [Fact]
    public void Update_ChangesBodyAndPin()
    {
        var (svc, session) = Make();
        svc.Create("原文");
        var id = session.State.Memos[0].Id;
        Assert.True(svc.Update(id, "新文", true).Ok);
        Assert.Equal("新文", session.State.Memos[0].Body);
        Assert.True(session.State.Memos[0].Pinned);
    }

    [Fact]
    public void Query_PinnedFirstThenUpdatedDesc()
    {
        var (svc, _) = Make();
        svc.Create("普通");
        svc.Create("置顶", pinned: true);
        var list = svc.Query();
        Assert.Equal("置顶", list[0].Body);
    }

    [Fact]
    public void Query_SearchIsCaseInsensitive()
    {
        var (svc, _) = Make();
        svc.Create("Hello World");
        svc.Create("其他");
        Assert.Single(svc.Query("hello"));
        Assert.Single(svc.Query("WORLD"));
        Assert.Equal(2, svc.Query("").Count);
    }

    [Fact]
    public void Remove_DeletesMemo()
    {
        var (svc, session) = Make();
        svc.Create("要删");
        var id = session.State.Memos[0].Id;
        Assert.True(svc.Remove(id).Ok);
        Assert.Empty(session.State.Memos);
    }
}
