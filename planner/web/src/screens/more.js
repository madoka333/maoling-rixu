import { tr } from '../i18n/index.js';
import { esc } from '../ui/components.js';
import { icon } from '../ui/icons.js';

function group(title, rows) {
  return '<section><h2>' + esc(title) + '</h2><div class="tools-section">' +
    rows.map(([route, glyph, name, hint]) => {
      const body = icon(glyph, 19) + '<span><b>' + esc(name) + '</b><small>' + esc(hint) + '</small></span>' + icon('right', 15);
      return route === 'courses'
        ? '<button class="tool-row" type="button" data-action="open-courses">' + body + '</button>'
        : '<a class="tool-row" href="#/' + route + '">' + body + '</a>';
    }).join('') + '</div></section>';
}

export function renderMore({ state }) {
  const focus = [
    ['goals', 'plans', tr('目标推进'), tr('拆成小目标，记录每次投入')],
    ['steps', 'spark', tr('小步'), tr('从一件容易做到的小事开始')],
    ['rewards', 'sun', tr('心愿奖励'), tr('查看积分、心愿和实现记录')],
    ['routines', 'check', tr('日常'), tr('按顺序完成每天的清单')]
  ];
  const personal = [
    ['ledger', 'inbox', tr('记账'), tr('收支、转账与账单识别')],
    ['important-days', 'calendar', tr('重要日'), tr('生日、考试和纪念日倒计时')]
  ];
  if (state.settings.timetableEnabled) personal.push(['courses', 'clock', tr('课表'), tr('管理本学期的课程')]);
  personal.push(['settings', 'settings', tr('设置'), tr('主题、备份、提醒、课表与 AI 服务')]);
  return '<div class="page-enter tools-page"><h1>' + tr('更多功能') + '</h1><div class="tools-list">' +
    group(tr('日常与目标'), focus) + group(tr('生活与设置'), personal) + '</div></div>';
}
