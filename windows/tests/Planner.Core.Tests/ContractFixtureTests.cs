using System.Text.Json;
using System.Text.Json.Nodes;
using Planner.Core.Models;
using Xunit;

namespace Planner.Core.Tests;

/// <summary>跨端契约样例：C# 独立执行 tests/contracts/schema2.cases.json。
/// 预期由需求和人工核对确定，不照抄 Android 的既有实现。</summary>
public class ContractFixtureTests
{
    private static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    private static string FixturePath()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "tests", "contracts")))
            dir = dir.Parent;
        if (dir is null) throw new InvalidOperationException("tests/contracts not found");
        return Path.Combine(dir.FullName, "tests", "contracts", "schema2.cases.json");
    }

    private static JsonObject DefaultState() => new()
    {
        ["schemaVersion"] = 2,
        ["settings"] = new JsonObject { ["apiBaseUrl"] = "", ["model"] = "", ["theme"] = "system", ["timetableEnabled"] = false },
        ["term"] = null,
        ["courseSchedule"] = null,
        ["courses"] = new JsonArray(),
        ["plans"] = new JsonArray(),
        ["memos"] = new JsonArray(),
        ["decisions"] = new JsonArray()
    };

    public static IEnumerable<object[]> Cases()
    {
        var root = JsonNode.Parse(File.ReadAllText(FixturePath()))!;
        foreach (var node in root["cases"]!.AsArray())
        {
            yield return new object[] { node!["caseId"]!.GetValue<string>(), node.ToJsonString() };
        }
    }

    [Theory]
    [MemberData(nameof(Cases))]
    public void Fixture_MatchesExpectation(string caseId, string caseJson)
    {
        var fixture = JsonNode.Parse(caseJson)!;
        var state = DefaultState();
        foreach (var pair in fixture["input"]!.AsObject())
            state[pair.Key] = pair.Value?.DeepClone();

        var appState = state.Deserialize<AppState>(Options)!;
        var errors = StateValidator.Validate(appState);
        var expected = fixture["expect"]!;
        var shouldBeValid = expected["valid"]!.GetValue<bool>();

        if (shouldBeValid)
            Assert.True(errors.Count == 0, caseId + " 期望通过，实际：" + string.Join(",", errors));
        else
        {
            var code = expected["errorCode"]!.GetValue<string>();
            Assert.True(errors.Count > 0, caseId + " 期望被拒绝，实际通过");
            Assert.Contains(code, errors);
        }
    }

    [Fact]
    public void FixtureFile_HasNoDuplicateCaseIds()
    {
        var ids = Cases().Select(c => (string)c[0]).ToList();
        Assert.Equal(ids.Count, ids.Distinct().Count());
        Assert.True(ids.Count >= 12, "契约样例过少：只有 " + ids.Count + " 条");
    }
}
