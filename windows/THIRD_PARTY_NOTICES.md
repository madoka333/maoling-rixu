# Windows 分发说明

传入 `-Lite` 时使用系统已安装的 .NET 8 桌面运行时，不会随包分发 Windows 桌面与 .NET Core 运行时。两种包都包含应用使用的依赖许可。

猫铃日序的自有代码按根目录 MIT 许可提供。软件包中的运行时、平台组件和依赖各有自己的许可。仅在 Windows 上使用此构建。

`Package.ps1` 从生成的 MaolingRixu.deps.json 读取实际发布版本，在压缩包的 licenses/versions.txt 记录以下组件，并复制它们的软件包许可和可用的第三方声明。

- Microsoft.NETCore.App.Runtime.win-x64
- Microsoft.WindowsDesktop.App.Runtime.win-x64
- System.Security.Cryptography.ProtectedData

请同时参阅 [Microsoft 关于 Windows 二进制文件的许可说明](https://github.com/dotnet/core/blob/main/license-information-windows.md)。该说明列出 .NET Library License 管理的 coreclr.dll、PresentationNative_cor3.dll、vcruntime140_cor3.dll、wpfgfx_cor3.dll 等组件。分发包随附对应 SDK 的 Microsoft-NET-Library-License.txt 与 Microsoft-ThirdPartyNotices.txt。

WPF 使用的 D3DCompiler_47_cor3.dll 适用 Microsoft Windows SDK 许可。请通过上面的微软文件打开其 Windows SDK License 链接核对适用条款。重新分发或修改打包方式前应核实相应组件的许可要求。

测试依赖由 NuGet 还原。测试运行器及测试数据不随应用分发。图标见 BRAND.md。
