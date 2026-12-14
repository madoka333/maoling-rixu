# 猫铃日序 · Android 和浏览器版的第三方说明

## 随应用提供

- Bricolage Grotesque 700，Copyright 2022 The Bricolage Grotesque Project Authors。来源 https://github.com/ateliertriay/bricolage 。详见 OFL-bricolage.txt。
- IBM Plex Sans 400、IBM Plex Mono 400 和 500。来源 https://github.com/IBM/plex 。详见 OFL-plex-sans.txt 和 OFL-plex-mono.txt。四个 WOFF2 文件及其许可原文位于 web/assets/fonts，均按 SIL Open Font License 1.1 分发。
- Feather 界面图标，Copyright (c) 2013-2023 Cole Bemis。来源 https://github.com/feathericons/feather/tree/3dc050d97405062eba78aa57115c0a15c63abdaa/icons 。根据页面需要以 SVG 片段嵌入，映射见 licenses/feather-sources.json，MIT 原文见 licenses/Feather-MIT.txt。
- 猫咪与日记本图标是本项目用 OpenAI 图像生成工具制作的素材。图标及名称的使用范围见仓库的 BRAND.md。

## 仅用于构建和测试

Gradle Wrapper 8.2.1 随源码提供，遵循 Apache License 2.0。见 licenses/Apache-2.0.txt 和 licenses/Gradle-NOTICE.txt。Gradle 发行包和 Android SDK 由构建者另行取得。

esbuild（MIT，https://github.com/evanw/esbuild ）和 playwright-core（Apache 2.0，https://github.com/microsoft/playwright ）只用于打包或测试。它们的版本由 package-lock.json 锁定。原生小组件测试可另行使用 JSON-java 20240303，并不打入 APK。

## 设计参考

感谢 ezBookkeeping（https://github.com/mayswind/ezbookkeeping ）的个人记账思路，以及 Semester Desk 和 Folia 的界面探索。应用的主题、布局背景与图标由本项目独立实现。这里的致谢不代表相关项目或服务提供方参与开发或为本项目背书。
