using Planner.Core.Models;

namespace Planner.Windows.Common;

internal static class SaveFeedback
{
    public static string Describe(SaveResult result)
    {
        return result.Status switch
        {
            SaveStatus.Conflict => "其他窗口已修改数据。请先保留本次输入，再返回主窗口刷新。",
            SaveStatus.InvalidCandidate => result.Detail switch
            {
                "term.startDate" => "请用年-月-日填写学期开始日期，例如 2026-09-07。",
                "term.startNotMonday" => "学期的第一天应当是周一。",
                "term.totalWeeks" => $"总周数应为 1–{StateValidator.MaxWeeks} 的整数。",
                "plan.notDueToday" => "今天没有这项重复计划，请核对日期。",
                "course.weeks.outOfTerm" => "有课程超出了新学期的周数，请先调整课程。",
                "plan.repeatDays.empty" => "请至少选择一个星期。",
                "plan.repeatEnd.beforeStart" => "重复结束日期不能早于开始日期。",
                "plan.repeat.noOccurrence" => "日期范围内没有选中的星期，请调整日期或星期。",
                "plan.title.empty" => "请输入计划标题。",
                _ => "请检查填写的内容。" + result.Detail
            },
            SaveStatus.BlockedByUnreadableState => "本地数据不可读，已停止写入",
            SaveStatus.PersistFailed => "写入失败，原数据未改动",
            _ => result.Detail ?? "未知错误"
        };
    }
}
