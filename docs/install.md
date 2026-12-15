# 安装、升级与校验

[最新版](https://github.com/madoka333/maoling-rixu/releases/latest) · [历史版本](https://github.com/madoka333/maoling-rixu/releases)

## 首次安装

- Android 8.0 及以上下载 `-android.apk`。请使用支持现代 JavaScript 的 Android System WebView。日常计划无需登录。仅在需要提醒时授予通知权限，悬浮提示是可选功能。
- Windows x64 如已安装 [.NET 8 桌面运行时 x64](https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0)，优先下载 `-win-x64-lite.zip`。在 PowerShell 查询 `dotnet --list-runtimes`，查找 `Microsoft.WindowsDesktop.App 8.0.x`。没有对应运行时或不确定时可直接选择 `-win-x64.zip` 独立版。
- Windows 请完整解压到普通文件夹，阅读 `START-HERE.txt`，再打开 `MaolingRixu.exe`。无需管理员权限。两种包共用当前 Windows 用户的本地数据。
- GitHub 的 Source code 供开发者构建。两个 Windows 包未做 Authenticode 签名。若校验不符或系统报告风险，请停止安装并核实下载来源。

## 第一次打开

默认显示简体中文。点击齿轮或左侧的「设置」，在「外观」顶部选择界面语言。可直接选 English、日本語、Deutsch 或 Français。[多语言上手说明](languages.md)

v2.2.0 的 Android 安装包与 Windows 轻量压缩包均小于 1 MiB。这里指下载文件大小，不包括系统组件、本地保存的记录及解压后的占用。

## 校验

把下载的文件与同一版本的 `SHA256SUMS.txt` 放在同一目录，打开 PowerShell。下面的命令仅校验已下载的安装包。只下载其中一个也可以核对。

```powershell
$checked = 0
foreach ($line in Get-Content -LiteralPath ./SHA256SUMS.txt) {
    if ($line -notmatch '^([a-fA-F0-9]{64})  (MaolingRixu-[a-zA-Z0-9.-]+\.(?:apk|zip))$') { continue }
    $expected = $Matches[1]
    $name = $Matches[2]
    if (!(Test-Path -LiteralPath $name -PathType Leaf)) { continue }
    if ((Get-FileHash -LiteralPath $name -Algorithm SHA256).Hash -ne $expected) { throw "校验失败 $name" }
    $checked++
    Write-Output "校验通过 $name"
}
if ($checked -eq 0) { throw '未找到匹配的安装包，请检查版本和文件名。' }
```

Android 应用 ID 为 `io.github.madoka333.maolingrixu`，发布证书的 SHA-256 指纹如下。

```text
C66BE32124424282497FA9E4AFD515058D9B714E8813950614BB214E79643201
```

文件校验值随版本变化。证书指纹用于核对签名身份，和 APK 文件的 SHA-256 用途不同。

## 升级

1. 在原应用的「设置 → 备份与恢复」导出数据，单独保存一份。请勿公开上传备份。
2. Android 在原安装上更新。遇到签名冲突时保留原应用，先核实来源和备份。Windows 先退出应用，把新版解压到新目录再启动。
3. 抽查日程、备忘、课程和提醒，再清理旧文件。Windows 与 Android 使用不同的备份格式，详见[备份与换机](guide.md#备份和换机)。
