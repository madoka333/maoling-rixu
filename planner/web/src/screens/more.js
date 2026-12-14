import { pageHead, panel, esc } from '../ui/components.js';

export function renderMore({ state }) {
  const links = [
    ['goals', '目标推进', '拆分小目标额度，把计划执行变成实际进展'],
    ['steps', '小步', '完成一个很小的目标，让心愿前进一点'],
    ['rewards', '心愿奖励', '查看当前心愿、积分来源和已实现历史'],
    ['routines', '日常', '按周期完成一次的小事，可组成有顺序的清单'],
    ['ledger', '记账', '记录收支与转账，核对图片中的账单'],
    ['important-days', '重要日', '为生日、考试和纪念日设置倒计时'],
    ['settings', '设置', '管理 AI、提醒、课表、主题与备份']
  ];
  return '<div class="page-enter">' + pageHead({ title: '桌边的工具。', lede: '把日常记录放在一起，需要时再打开。' }) +
    panel({ title: '更多功能', body: '<div class="form-stack">' + links.map(([route, title, hint]) =>
      '<a class="choice-card" href="#/' + route + '"><b>' + esc(title) + '</b><span>' + esc(hint) + '</span></a>').join('') + '</div>' }) +
    (state.settings.timetableEnabled ? panel({ title: '课表', body: '<button class="btn" type="button" data-action="open-courses">管理本学期课程</button>' }) : '') + '</div>';
}
