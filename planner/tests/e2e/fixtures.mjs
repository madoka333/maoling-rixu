import { emptyState } from '../../web/src/index.js';

const pad = n => String(n).padStart(2, '0');
const localDate = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());

function at(minutesFromNow, now = new Date()) {
  const d = new Date(now.getTime() + minutesFromNow * 60000);
  d.setSeconds(0, 0);
  return { date: localDate(d), start: pad(d.getHours()) + ':' + pad(d.getMinutes()) };
}
function day(offset, now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12);
  return localDate(d);
}
function plan(id, title, slot, durationMin, priority, extra = {}) {
  const now = Date.now();
  return {
    id: 'pl_' + id,
    title,
    note: extra.note || '',
    date: slot.date,
    start: slot.start,
    durationMin,
    priority,
    status: extra.status || 'todo',
    createdAt: now - 86400000,
    updatedAt: now - 3600000,
    completedAt: extra.status === 'done' ? now - 7200000 : null
  };
}
function memo(id, body, pinned, hoursAgo = 2) {
  return {
    id: 'me_' + id,
    body,
    pinned,
    createdAt: Date.now() - hoursAgo * 3600000,
    updatedAt: Date.now() - hoursAgo * 3600000
  };
}

export function buildSeed({ theme = 'light', withData = true, provider = false, apiBaseUrl = 'https://planner.invalid/mock/v1', model = 'deepseek-chat', timetable = false } = {}) {
  const state = emptyState();
  state.settings.theme = theme;
  state.settings.timetableEnabled = timetable;
  if (provider) {
    state.settings.apiBaseUrl = apiBaseUrl;
    state.settings.apiKey = 'test-only';
    state.settings.model = model;
  }
  if (!withData) return state;
  const now = new Date();
  state.plans = [
    plan('report', '写课程报告提纲', at(35, now), 45, 'high', {
      note: '明天上午截止。先写三级提纲，不要直接改正文。'
    }),
    plan('reading', '读《深度工作》第 3 章', at(115, now), 30, 'medium'),
    plan('lab', '整理周四组会材料', { date: day(1, now), start: '09:30' }, 60, 'high', {
      note: '把上周的图和结论放到同一页。'
    }),
    plan('email', '回复导师邮件', { date: day(-1, now), start: '14:00' }, 40, 'medium', {
      note: '确认实验时间与设备。'
    }),
    plan('done', '交实验记录', { date: localDate(now), start: '10:00' }, 30, 'low', { status: 'done' })
  ];
  state.memos = [
    memo('lab-time', '周五前确认实验室时间', true, 1),
    memo('report-note', '报告要写清楚 baseline 与消融，不要只报最好结果。', true, 3),
    memo('idea', '把「猫铃日序」的 AI 裁决做成一份可执行的纸面结果，而不是聊天。', false, 6),
    memo('shopping', '周末补充咖啡豆和打印纸。', false, 26)
  ];
  return state;
}
