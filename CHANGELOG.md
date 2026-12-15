# 版本记录

## [2.3.0](https://github.com/madoka333/maoling-rixu/releases/tag/v2.3.0) · 2026-12-16

- Android 与浏览器批量预览账目时只扫描一次旧账，保留原有的首条匹配和整批回滚规则。[#32](https://github.com/madoka333/maoling-rixu/pull/32)
- 目标页一次汇总有效投入，复用选中目标的卡片进度，按小目标分组显示关联计划。[#33](https://github.com/madoka333/maoling-rixu/pull/33)
- 排期预览跳过与改动无关的冲突，保留课程、重复日程与跨夜检查。修复导入编号含竖线时两组冲突可能合并的问题。[#34](https://github.com/madoka333/maoling-rixu/pull/34)
- 修改备忘时复用其他模块的只读数据。仍按 v6 格式整体保存，本机写入成功后再更新列表。[#35](https://github.com/madoka333/maoling-rixu/pull/35)
- 新增[离线性能复测方法](docs/performance.md)。测试脚本不随安装包分发。[#36](https://github.com/madoka333/maoling-rixu/pull/36)
- 账本每次多显示 40 笔，切月后恢复首屏数量。末页按钮按实际剩余笔数显示，五种语言同步更新。[#37](https://github.com/madoka333/maoling-rixu/pull/37)
- Android 版本码升至 29，保留原有应用 ID 和签名证书。Windows 同步版本号。两端沿用现有备份格式。

## [2.2.2](https://github.com/madoka333/maoling-rixu/releases/tag/v2.2.2) · 2026-12-15

- Android 与浏览器的备忘置顶、取消置顶、编辑、新建和删除，会等本机保存成功后再更新列表。保存失败时保留输入或确认窗口。
- 应用 AI 时间建议失败时保留预览和冲突确认。撤回失败时可以在当前会话重试，后续手动编辑仍受保护。
- 小屏上的长提示可以换行，德语和法语界面能完整显示重试与关闭按钮。
- Android 沿用原应用 ID 和签名证书，版本码升至 28。Windows 两个版本同步更新版本号。两端均保留原有存储和备份格式。

## [2.2.1](https://github.com/madoka333/maoling-rixu/releases/tag/v2.2.1) · 2026-12-15

- 六套云霞配色在日间和夜间分别取色。晴空蓝配淡紫，樱花粉配杏色，列表使用中性底色。沿用原有主题选择和五种离线语言。[#22](https://github.com/madoka333/maoling-rixu/pull/22)
- 外观设置可预览实际渐变和按钮色。手机的完成按钮保持 48 × 48 px 点击范围，固定导航不再实时模糊背景。[#23](https://github.com/madoka333/maoling-rixu/pull/23)
- 复用图标并压缩样式，APK 约 544 KiB，Windows 轻量 ZIP 约 616 KiB。应用 ID 和 Android 签名证书与上一版相同，versionCode 为 27。[#24](https://github.com/madoka333/maoling-rixu/pull/24)
- 修复窄屏点击区与详情行重叠，保留时钟右对齐和优先级文字的完整性。[#25](https://github.com/madoka333/maoling-rixu/pull/25)
- 修复手机底部导航下方露字、误触的问题。列表末尾和提示会为系统手势区留出空间。

## [2.2.0](https://github.com/madoka333/maoling-rixu/releases/tag/v2.2.0) · 2026-12-15

- Android 和浏览器支持离线切换简体中文、英语、日语、德语和法语。更新提醒、小组件与设置，保留草稿和原始记录。[#19](https://github.com/madoka333/maoling-rixu/pull/19)
- Windows 支持相同五种语言，更新日期、表单、备份提示和课表导入预览。可撤回最近一次语言切换。[#20](https://github.com/madoka333/maoling-rixu/pull/20)
- APK 和 Windows 轻量包分别约 696 KiB 和 777 KiB。新增[五语言上手指南](docs/languages.md)和[发版检查](docs/release-checklist.md)。
- 继续使用原应用 ID 和签名证书，Android versionCode 为 26。升级前请[备份并校验](docs/install.md)。

## [2.1.0](https://github.com/madoka333/maoling-rixu/releases/tag/v2.1.0) · 2026-12-15

首个公开安装包版本。日程、备忘、课表可离线使用。

- Android 与浏览器加入六套主题配色。切换时保留输入和焦点，系统栏跟随应用主题。[#16](https://github.com/madoka333/maoling-rixu/pull/16)
- Windows 加入同一套配色、深浅模式、跟随系统和外观撤回。[#17](https://github.com/madoka333/maoling-rixu/pull/17)
- Windows x64 可选依赖本机 .NET 8 桌面运行时的轻量包和内置运行时的独立包。两个版本共用同一份本地数据。
- 沿用原应用 ID 和 Android 发布证书。备份导入保持本机外观。[安装与校验](docs/install.md)
