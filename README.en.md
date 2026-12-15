# Maoling Rixu · 猫铃日序

A lightweight, local-first planner for Android and Windows. Keep appointments and recurring plans on a timeline, pin notes, and optionally add a course timetable. The interface supports Simplified Chinese, English, Japanese, German and French. The apps work offline without an account. Each platform has its own data format and storage.

The Android client bundles the web UI in a WebView. It also supports goals, routines, a personal ledger, important dates, reminders and widgets. The native Windows WPF app focuses on plans, memos and courses. Both clients can ask a user-selected HTTPS service for scheduling suggestions. This is optional and can send personal content to that service. Review [the privacy notes](PRIVACY.md) first.

[User guide in Chinese](docs/guide.md) · [Sample timetable](docs/course-example.csv) · [Data flow in Chinese](docs/data-flow.md) · [中文首页](README.md)

![Windows Today view with fictional appointments](docs/art/windows.png)

## Choose a language

Select **设置 → 外观 → 界面语言** and choose **English**. On Windows, 设置 is in the left sidebar. On Android, use the gear at the top. The switch works offline and keeps your plans and notes in their original language. [Quick start in all five languages](docs/languages.md)

## Download

[Latest release](https://github.com/madoka333/maoling-rixu/releases/latest) · [All versions](https://github.com/madoka333/maoling-rixu/releases)

- Android 8 or later — install the signed APK (about 544 KiB in v2.3.0).
- Windows x64 — choose the Lite ZIP with [.NET 8 Desktop Runtime x64](https://dotnet.microsoft.com/download/dotnet/8.0) installed. The standalone ZIP includes the runtime. Both editions use the same data folder. Extract the entire archive, then run `MaolingRixu.exe`.
- Export a backup first. Verify your file against `SHA256SUMS.txt`. The Windows executable does not have an Authenticode signature.

The v2.3.0 Lite download is about 616 KiB. Choose a light, dark or system theme in Settings. The six previews show the gradient on your next plan and the color of the action button. Restoring a backup keeps this device’s appearance preferences. [Preview dark mode](docs/art/windows-night.png)

## Local preview and tests

Use Node.js 20 or newer. Run `npm ci` inside `planner`, followed by `npm run dev`. Use the loopback URL printed in the terminal. Run `npm test` for unit tests. Set `CHROME_PATH` to a local Chromium executable and run `npm run e2e:all` for browser tests. The tests do not require API credentials.

Run `node planner/scripts/measure-local.mjs` from the repository root for a local performance check using synthetic records. It runs offline and reports median timings. [Method and results in Chinese](docs/performance.md)

## Native builds

- Android requires JDK 17 and Android SDK 34. Set JAVA_HOME and ANDROID_HOME, then run `npm run apk` in `planner`. Sign the unsigned APK with your own key before installation.
- On Windows, install .NET 8 SDK and PowerShell 7. Run `dotnet test windows/Planner.sln -c Release`, then `./windows/Package.ps1` from the repository root. Extract the complete ZIP before launching MaolingRixu.exe.

## License

Project code and documentation are under [MIT](LICENSE). See [brand assets](BRAND.md), [Android and web notices](planner/THIRD_PARTY_NOTICES.md) and [Windows notices](windows/THIRD_PARTY_NOTICES.md) for separately covered items. See [contributing](CONTRIBUTING.md) and [security reporting](SECURITY.md).
