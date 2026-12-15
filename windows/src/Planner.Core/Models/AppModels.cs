using Planner.Core.Localization;

namespace Planner.Core.Models;

/// <summary>计划。字段与 Android schemaVersion 2 的 plan 对象一一对应。</summary>
public sealed class Plan
{
    public string Id { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string Note { get; set; } = string.Empty;
    public string? Date { get; set; }
    public string? Start { get; set; }
    public int? DurationMin { get; set; }
    public string Priority { get; set; } = "medium";
    public string Status { get; set; } = "todo";
    public string Repeat { get; set; } = "none";
    public List<int> RepeatDays { get; set; } = new();
    public string? RepeatEndDate { get; set; }
    public string? LastDoneDate { get; set; }
    public string? AiPlanningDate { get; set; }
    public long CreatedAt { get; set; }
    public long UpdatedAt { get; set; }
    public long? CompletedAt { get; set; }
}

public sealed class Memo
{
    public string Id { get; set; } = string.Empty;
    public string Body { get; set; } = string.Empty;
    public bool Pinned { get; set; }
    public long CreatedAt { get; set; }
    public long UpdatedAt { get; set; }
}

/// <summary>本机可见设置。API Key 不在状态里，由 ISecretStore（Windows DPAPI）单独保存。</summary>
public sealed class AppSettings
{
    public string ApiBaseUrl { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public string Theme { get; set; } = "system";
    private string _language = MessageCatalog.DefaultLanguage;
    public string Language
    {
        get => _language;
        set => _language = MessageCatalog.Normalize(value);
    }
    public string Palette { get; set; } = "sea";
    public bool TimetableEnabled { get; set; }
}

/// <summary>学期。startDate 必须是周一。</summary>
public sealed class Term
{
    public string StartDate { get; set; } = string.Empty;
    public int TotalWeeks { get; set; }
}

public sealed class SeasonPeriod
{
    public int Period { get; set; }
    public string Start { get; set; } = string.Empty;
    public string End { get; set; } = string.Empty;
}

/// <summary>学校作息。mode=auto 时按课程发生日期在 05-01 / 10-01 切换冬夏表。</summary>
public sealed class CourseSchedule
{
    public string Mode { get; set; } = "auto";
    public string SummerStart { get; set; } = "05-01";
    public string WinterStart { get; set; } = "10-01";
    public List<SeasonPeriod> Winter { get; set; } = new();
    public List<SeasonPeriod> Summer { get; set; } = new();
}

/// <summary>课程。weekday 使用 1=周一 … 7=周日，与计划的 0–6 是不同编码。</summary>
public sealed class Course
{
    public string Id { get; set; } = string.Empty;
    public string Title { get; set; } = string.Empty;
    public string Location { get; set; } = string.Empty;
    public string Note { get; set; } = string.Empty;
    public string TimeMode { get; set; } = "unscheduled";   // fixed|periods|unscheduled
    public int? Weekday { get; set; }
    public List<int> Weeks { get; set; } = new();
    public string? Start { get; set; }
    public int? DurationMin { get; set; }
    public int? StartPeriod { get; set; }
    public int? EndPeriod { get; set; }
    public long CreatedAt { get; set; }
    public long UpdatedAt { get; set; }
}

/// <summary>历史裁决。只保存不可信解析后的结构，不含可执行撤回快照。</summary>
public sealed class Decision
{
    public string Id { get; set; } = string.Empty;
    public long CreatedAt { get; set; }
    public string ContextHash { get; set; } = string.Empty;
    public string Model { get; set; } = string.Empty;
    public string? Verdict { get; set; }
    public string? Summary { get; set; }
    public List<DecisionChange> Order { get; set; } = new();
    public long? AppliedAt { get; set; }
}

public sealed class DecisionChange
{
    public string Id { get; set; } = string.Empty;
    public string? Date { get; set; }
    public string? Start { get; set; }
}

/// <summary>Windows 版的本地状态，与移动端独立演进。</summary>
public sealed class AppState
{
    public int SchemaVersion { get; set; } = 2;
    public AppSettings Settings { get; set; } = new();
    public Term? Term { get; set; }
    public CourseSchedule? CourseSchedule { get; set; }
    public List<Course> Courses { get; set; } = new();
    public List<Plan> Plans { get; set; } = new();
    public List<Memo> Memos { get; set; } = new();
    public List<Decision> Decisions { get; set; } = new();
}
