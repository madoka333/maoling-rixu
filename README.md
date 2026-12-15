<div align="center">
  <img src="docs/art/kitten.png" width="92" height="92" alt="抱着记事本的铃铛猫">
  <h1>猫铃日序</h1>
  <p>轻量、离线的日程本。打开就能安排今天，随手记下一件事。</p>
  <p>Android · Windows x64 · 五种界面语言 · 六套云霞配色</p>
  <p><a href="https://github.com/madoka333/maoling-rixu/releases/latest">下载最新版</a> · <a href="#开始使用">开始使用</a> · <a href="#从源码构建">构建与测试</a> · <a href="PRIVACY.md">隐私</a> · <a href="README.en.md">English</a></p>
</div>

<p align="center">
  <img src="docs/art/today.png" width="29%" alt="今日安排和下一件事">
  <img src="docs/art/night.png" width="29%" alt="深色模式的时间线">
  <img src="docs/art/tools.png" width="29%" alt="常用工具和设置">
</p>
<p align="center"><sub>浏览器移动宽度预览 · 数据均为虚构示例</sub></p>

## 下载与安装

**v2.3.0 的 Android 安装包约 544 KiB，Windows 轻量包约 616 KiB。** 记日程、写备忘、查看课表和切换语言均可离线完成，无需注册。

[下载最新版](https://github.com/madoka333/maoling-rixu/releases/latest) · [查看所有版本](https://github.com/madoka333/maoling-rixu/releases) · [版本记录](CHANGELOG.md)

| 使用环境 | 文件名结尾 | 安装方法 |
| --- | --- | --- |
| Android 8.0 及以上 | `-android.apk` | 下载已签名 APK，使用系统安装器打开。 |
| Windows x64，已装 .NET 8 桌面运行时 | `-win-x64-lite.zip` | 首选轻量版。完整解压后启动 `MaolingRixu.exe`。 |
| Windows x64，未安装运行时或不确定 | `-win-x64.zip` | 独立版自带运行时，同样需要完整解压。 |

两个 Windows 包的功能和本地数据目录相同。Windows 程序尚未进行 Authenticode 签名。请从本仓库下载并[核对 SHA-256 和升级注意事项](docs/install.md)。GitHub 自动生成的 Source code 是开发源码。

## 五种界面语言

在「设置 → 外观 → 界面语言」选择 **简体中文、English、日本語、Deutsch 或 Français**。立即生效，无需重启或下载语言包。已有日程与备忘保留原文。

[English · 日本語 · Deutsch · Français 快速上手](docs/languages.md) · [Windows 设置预览](docs/art/windows-languages.png)

## 选择云霞配色

打开「设置 → 外观」，先选浅色、深色或跟随系统，再从六个预览里选择海盐青、晴空蓝、樱花粉、丁香紫、杏子橙或青芽绿。色块展示「下一件事」的渐变，圆点展示按钮颜色。导入备份时保留当前设备的外观。

晴空蓝从浅蓝过渡到淡紫，樱花粉从柔粉过渡到杏色。夜间用深色底衬托当天的重点。[查看 Windows 深色预览](docs/art/windows-night.png)

<p align="center">
  <img src="docs/art/palettes.png" width="29%" alt="晴空蓝配色设置">
  <img src="docs/art/sakura.png" width="29%" alt="樱花粉今日页">
  <img src="docs/art/sky-night.png" width="29%" alt="晴空蓝深色今日页">
</p>

## 开始使用

1. 打开「今日」看下一件事。手机点底部「记录 → 安排任务」，Windows 点「新建计划」或按 `Ctrl+N`。还没定时间的事可以留在计划里。
2. 要记一句话，手机点「记录 → 写下备忘」，Windows 按 `Ctrl+Shift+N`。常用的备忘可以置顶。
3. 有固定课程时，在设置里启用课表，保存学期首个周一和总周数，再预览并导入 [示例 CSV](docs/course-example.csv)。
4. 需要安排建议时，再配置兼容 Chat Completions 的 HTTPS 服务。发出前检查内容，收到后核对时间和冲突，再决定是否应用。

[使用指南](docs/guide.md) · [备份和换机](docs/guide.md#备份和换机) · [开发者流程图](docs/data-flow.md)

<p align="center">
  <img src="docs/art/windows.png" width="880" alt="Windows 今日页，展示下一件事和按时间排列的计划">
  <br><sub>Windows 桌面版 · 数据均为虚构示例</sub>
</p>

日常记录不需要注册或 API Key。没有自建同步服务，两端分别保存数据。目前两种数据格式不可直接互导。

| 功能 | Android 和浏览器 | Windows |
| --- | --- | --- |
| 五种界面语言、六套配色、深浅模式 | 支持 | 支持 |
| 日程、重复计划、备忘、课表 | 支持 | 支持 |
| 可选的 AI 安排建议 | 支持 | 支持 |
| 目标投入、心愿积分、日常清单、账本、重要日 | 支持 | 暂无 |
| 桌面小组件与系统提醒 | 仅 Android | 暂无 |

## 从源码构建

### 浏览器预览

使用 Node.js 20.10 或更新版本。在仓库根目录运行以下命令。

```sh
cd planner
npm ci
npm run dev
```

访问终端输出的本机地址。固定使用同一来源和端口才能读到之前的浏览器数据。请使用虚构数据测试。

### Android

安装 JDK 17、Android SDK Platform 34 与 Build Tools 34。设置 JAVA_HOME 和 ANDROID_HOME。应用要求 Android 8.0 或更高版本，并使用支持现代 JavaScript 的 Android System WebView。

```sh
cd planner
npm ci
npm run apk
```

输出在 `planner/android/app/build/outputs/apk/release/`。仓库构建的是未签名 APK，需自行签名才能安装。首次构建会下载 Gradle 和 Android 构建依赖。应用 ID 为 `io.github.madoka333.maolingrixu`。换包名或签名不会自动迁移旧安装的数据。

若只需本机调试，在 `planner` 执行 `npm run build`，然后进入 `android` 运行 `./gradlew assembleDebug` 或 `.\gradlew.bat assembleDebug`。请避免用不同签名的包覆盖有数据的安装。

### Windows

在 Windows 上使用 .NET 8 SDK 和 PowerShell 7，从仓库根目录运行。

```powershell
dotnet run --project windows/src/Planner.Windows/Planner.Windows.csproj
./windows/Package.ps1 -Lite
./windows/Package.ps1
```

带 -Lite 的命令生成依赖系统桌面运行时的轻量包，默认命令生成自带运行时的 Windows x64 ZIP。完整解压后打开 `MaolingRixu.exe`。重新打包可以传入新的 `-OutputDirectory`。依赖从 NuGet 获取，脚本将实际运行时版本、许可和第三方声明一起放进压缩包。

## 开发与测试

| 从仓库根目录运行 | 范围 |
| --- | --- |
| `npm --prefix planner test` | 领域逻辑、本地存储、解析与恢复 |
| `node planner/scripts/measure-local.mjs` | [用虚构数据复测轻量化改动](docs/performance.md) |
| `npm --prefix planner run e2e:all` | 浏览器实际交互、横向溢出、暗色和键盘操作 |
| `dotnet test windows/Planner.sln -c Release` | Windows 核心服务、持久化和模拟网络 |
| [原生小组件测试](planner/tests/native/README.md) | 在 JDK 上验证 Android 小组件状态与文案 |

浏览器测试使用 playwright-core。用环境变量 `CHROME_PATH` 指向本机 Chrome 或 Chromium 可执行文件。首次运行前在 `planner` 下执行 `npm ci`。自动化用例只使用模拟数据与服务。设备权限、通知投递、小组件和个别厂商定制行为还需在目标设备上核对。

## 许可与参与

自有代码和文档按 [MIT](LICENSE) 许可。名称及图标见 [品牌说明](BRAND.md)。字体、界面图标、Gradle 和运行时保留各自许可，详见 [移动端第三方清单](planner/THIRD_PARTY_NOTICES.md) 与 [Windows 分发说明](windows/THIRD_PARTY_NOTICES.md)。

欢迎带着具体场景和复现步骤参与改进。请先阅读 [贡献指南](CONTRIBUTING.md)、[隐私说明](PRIVACY.md) 和 [安全报告方式](SECURITY.md)。
