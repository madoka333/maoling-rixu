# 维护者指南 · 一条计划如何走完一天

打开应用先看「今日」，新建时只填写已知信息。确定日期和时间后进入时间线。完成时按具体日期记账，下一次重复仍然保留。课表、AI 和备份都可以独立使用。

## 一次操作的路径

```mermaid
flowchart TD
    Home["今日 · 读取本机状态"] --> Action{"用户要做什么"}
    Action -->|新增或编辑| Draft["保留输入并校验字段"]
    Action -->|完成| Occurrence["定位计划和发生日期"]
    Action -->|导入或排期| Preview["预览范围、差异或冲突"]
    Draft --> Check["确认必要信息，检查当前状态"]
    Occurrence --> Check
    Preview -->|用户接受| Check
    Preview -->|取消| View["继续查看原内容"]
    Check -->|通过| Write["提交到本机存储"]
    Check -->|内容变化或无效| Retry["纠正输入或重新预览"]
    Write -->|成功| Refresh["刷新今日与相关列表"]
    Write -->|失败| Retry
    Refresh -->|请求撤回| Guard{"上次操作仍有效吗"}
    Guard -->|有效| Restore["恢复对应记录或快照"]
    Guard -->|过期| Keep["保留最新修改"]
```

图中是需要可靠保存的交互路径。手机有些非关键更新允许先更新内存，界面会提示存储错误。涉及导入、积分和恢复的操作必须在持久化成功后才能报告成功。

## 从行为找到实现

| 场景 | Android 与浏览器共用 | Windows |
| --- | --- | --- |
| 展示今天和跨夜计划 | [今日页](../planner/web/src/screens/today.js)、[计划规则](../planner/web/src/domain/plans.js) | [TodayQuery](../windows/src/Planner.Core/Services/TodayQuery.cs) |
| 确认本次完成 | [按次完成与撤回](../planner/web/src/domain/plan-checkoff.js) | [PlanService](../windows/src/Planner.Core/Services/PlanService.cs) |
| 导入课表 | [文件解析](../planner/web/src/domain/course-csv.js)、[按批次提交](../planner/web/src/domain/courses.js) | [CourseCsvPreview](../windows/src/Planner.Core/Services/CourseCsvPreview.cs) |
| 发送数据与核对建议 | [Context](../planner/web/src/ai/context.js)、[建议处理](../planner/web/src/domain/decisions.js) | [AiContext](../windows/src/Planner.Core/Services/AiContext.cs)、[冲突预览](../windows/src/Planner.Core/Services/SchedulePreview.cs) |
| 写入和恢复 | [Store](../planner/web/src/core/store.js)、[Storage](../planner/web/src/core/storage.js) | [StateSession](../windows/src/Planner.Core/Services/StateSession.cs)、[JSON 仓库](../windows/src/Planner.Infrastructure/Persistence/JsonStateRepository.cs)、[备份](../windows/src/Planner.Infrastructure/Persistence/WindowsBackup.cs) |

## 修改前先看四个边界

1. **一次完成对应一次发生。** 昨晚 23:45 开始、持续 45 分钟的重复计划，在今天 00:05 仍可完成昨晚那次。不要把点击时的日期当成发生日期。手机按计划、日期和完成记录核对撤回，避免一条旧提示撤销新一轮积分。
2. **预览不写盘。** 课表先解析，再给用户看行号、重复和错误。确认后才批量写入。Windows 按会话版本校验，手机撤回课表时核对提交后的修订号。手机进程内的修订号无法协调多个浏览器标签页。
3. **先算最终日程，再看重叠。** 两项任务互换时间时，检查旧位置会产生误报。Windows 先放好整批目标时间，再与其他计划、重复项、跨夜时段和启用的课程对照。两个时段首尾相接可以共存。
4. **备份与服务配置分开。** 手机读取 v1 到 v6，写出 v6。Windows 读取完整的 Windows v2 数据。导入不改变本机 AI 服务目标。更换地址后凭证需按目标重新配置。发送范围和设备限制见 [隐私说明](../PRIVACY.md)。

## 建议的回归顺序

- 先跑 [单元测试和 Windows 测试](../README.md#开发与测试)。用 [示例 CSV](course-example.csv) 在 16 周的空课表上预览，应有三门课，周次数量依次为 8、8、3。确认导入后立即撤回，检查原数据是否恢复。再试重复导入和错误行。
- 再跑浏览器交互。让时间跨过一分钟，检查搜索框、弹层和列表翻页的焦点。检查窄屏、浅深色和键盘操作。模拟配额不足后重试，确认不会重复写入。
- 改动 Android 桥接或系统权限时，另做设备验证，覆盖冷启动、拒绝和重新授予通知权限、文件选择取消、小组件刷新及重启后的提醒。改动 Windows 文件层时，覆盖并发写入、损坏文件和上一份快照恢复。

[贡献指南](../CONTRIBUTING.md) · [使用指南](guide.md)
