# 版本记录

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
