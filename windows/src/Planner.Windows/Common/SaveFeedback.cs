using Planner.Core.Localization;
using Planner.Core.Models;

namespace Planner.Windows.Common;

internal static class SaveFeedback
{
    public static string Describe(SaveResult result)
    {
        return result.Status switch
        {
            SaveStatus.Conflict => Ui.T("其他窗口已修改数据。请先保留本次输入，再返回主窗口刷新。"),
            SaveStatus.InvalidCandidate => result.Detail switch
            {
                "term.startDate" => Ui.T("请用年-月-日填写学期开始日期，例如 2026-09-07。"),
                "term.startNotMonday" => Ui.T("学期的第一天应当是周一。"),
                "term.totalWeeks" => Ui.F("总周数应为 1–{0} 的整数。", StateValidator.MaxWeeks),
                "plan.notDueToday" => Ui.T("今天没有这项重复计划，请核对日期。"),
                "course.weeks.outOfTerm" => Ui.T("有课程超出了新学期的周数，请先调整课程。"),
                "plan.repeatDays.empty" => Ui.T("请至少选择一个星期。"),
                "plan.repeatEnd.beforeStart" => Ui.T("重复结束日期不能早于开始日期。"),
                "plan.repeat.noOccurrence" => Ui.T("日期范围内没有选中的星期，请调整日期或星期。"),
                "plan.title.empty" => Ui.T("请输入计划标题。"),
                _ => Ui.T("请检查填写的内容。") + result.Detail
            },
            SaveStatus.BlockedByUnreadableState => Ui.T("本地数据不可读，已停止写入"),
            SaveStatus.PersistFailed => Ui.T("写入失败，原数据未改动"),
            _ => result.Detail ?? Ui.T("未知错误")
        };
    }
}
