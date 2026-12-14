import fs from 'node:fs';
import path from 'node:path';

// 许可全文同时进入文件产物和 JS，WebView 使用 file:// 时也能离线阅读。
export function readThirdPartyLicenses(root) {
  const sources = [
    ['../LICENSE', '猫铃日序 · MIT'],
    ['../BRAND.md', '名称与图标'],
    ['THIRD_PARTY_NOTICES.md', '第三方来源与许可'],
    ['web/assets/fonts/OFL-bricolage.txt', 'Bricolage Grotesque · SIL OFL 1.1'],
    ['web/assets/fonts/OFL-plex-sans.txt', 'IBM Plex Sans · SIL OFL 1.1'],
    ['web/assets/fonts/OFL-plex-mono.txt', 'IBM Plex Mono · SIL OFL 1.1'],
    ['licenses/Feather-MIT.txt', 'Feather · MIT'],
    ['licenses/Apache-2.0.txt', 'Gradle wrapper · Apache 2.0（源码工具）'],
    ['licenses/Gradle-NOTICE.txt', 'Gradle 发行版 NOTICE（源码工具）']
  ];
  return sources.map(([file, title]) => {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    if (!text.trim()) throw new Error('许可文件为空：' + file);
    return { file, title, text };
  });
}
