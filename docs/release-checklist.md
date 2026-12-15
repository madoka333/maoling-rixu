# 发布前检查

## 审查即将公开的内容

1. 只暂存本次 PR 所需的文件。用 `git diff --cached --check` 和 `git diff --cached --stat` 检查范围，再逐项阅读实际差异。确认分支名、作者、提交者、提交说明、PR 标题和正文只包含可公开内容。
2. 在本地用密钥扫描器检查暂存区、待推送历史及待上传目录，启用脱敏输出和压缩包递归检查。对每个命中核对原始上下文。不要上传原始报告、用户备份、构建日志、设备信息或签名材料。
3. 截图使用隔离的虚构记录。查看画面、文件名、EXIF、文本注释等元数据。检查二进制中的构建路径与签名证书的公开字段，保留原始第三方许可。
4. 确认简体中文、英语、日语、德语和法语可离线使用，切换和撤回后用户内容不变。重点检查长标签、窄窗口、深色输入框和导入预览。

## 核验分发包

从同一提交生成签名 APK、Windows 轻量版和独立版。单独准备发布目录，只放三个安装包和 `SHA256SUMS.txt`。若本地另存同版本的 `-source.zip`，它仅用于检查和留档。GitHub 会生成版本源码。

在仓库根目录用 PowerShell 7 运行以下命令。版本和目录应对应实际产物。

```powershell
./tools/Verify-Release.ps1 -Directory ./release-output -Version 2.2.0
```

脚本检查目录名单、三个包的 SHA-256、必要文件、重复路径、链接和常见的本地数据文件。APK 与 Windows 轻量 ZIP 的下载体积目标均低于 1 MiB。独立版包含 .NET 桌面运行时，单独记录体积。脚本只读取文件，不上传内容。它不验证证书，也无法发现所有文件内部的密钥或个人信息。

另用 Android SDK 的 `apksigner verify --verbose --print-certs` 检查 APK，核对[发布证书指纹](install.md)和上一版签名。分别解压 Windows 两个版本，用虚构记录验证语言、外观、保存和撤回。记录实际运行环境、测试范围与未测试部分。

## 发布与复查

仅上传三个已验证的安装包和校验文件。先保存草稿，复核标题、说明、链接、图片、标签所指提交和附件摘要，再发布。回下载公开附件并与本地逐个比较。若发现真实密钥，立即停止分发、撤销或轮换凭证，并按 [GitHub 的敏感数据移除说明](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)评估历史与缓存。
