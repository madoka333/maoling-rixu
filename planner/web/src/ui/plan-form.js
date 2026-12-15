import { language, tr } from '../i18n/index.js';
import { addDays, localDate, nextSlot } from '../core/date.js';
import { humanDuration, monthDay } from './format.js';

export function planType(values) {
  if (values.planType) return values.planType;
  const unscheduled = values.unscheduled ?? (!values.date || !values.start || values.durationMin == null);
  return !unscheduled ? 'scheduled' : values.dailyMin != null || values.aiPlanningDate ? 'ai' : 'backlog';
}

export function readPlanValues(form, now = new Date()) {
  const read = selector => form.querySelector(selector);
  const type = form.dataset.planType || 'scheduled';
  const unscheduled = type !== 'scheduled';
  const daily = type === 'ai' && read('#plan-daily').checked;
  const longTerm = !unscheduled && read('#plan-longterm').checked;
  const repeatMode = read('[data-repeat-mode].selected')?.dataset.repeatMode || 'daily';
  const today = localDate(now);
  let aiPlanningDate = null;
  if (type === 'ai' && !daily) {
    if (read('#plan-ai-today').checked) aiPlanningDate = form.dataset.aiConfirmed === 'yes' ? today : form.dataset.aiTarget;
    else if (form.dataset.aiTouched !== 'true') aiPlanningDate = form.dataset.aiOriginal || null;
  }
  return {
    ...(read('[name=objectiveRef]') ? { objectiveRef: read('[name=objectiveRef]').value ? JSON.parse(read('[name=objectiveRef]').value) : null } : {}),
    title: read('[name="title"]').value.trim(), note: read('[name="note"]').value.trim(),
    date: unscheduled ? null : read('#plan-date').value,
    start: unscheduled ? null : read('#plan-start').value,
    durationMin: unscheduled ? null : read('#plan-duration').value === '' ? null : Number(read('#plan-duration').value),
    priority: read('[name="priority"]:checked')?.value || 'medium',
    repeat: longTerm ? repeatMode : 'none',
    repeatDays: longTerm && repeatMode === 'weekly' ? [...form.querySelectorAll('[data-repeat-day].selected')].map(el => Number(el.dataset.repeatDay)).sort((a, b) => a - b) : [],
    repeatEndDate: longTerm ? read('[name="repeatEndDate"]').value || null : null,
    aiPlanningDate,
    dailyMin: daily ? Number(read('#plan-daily-hours').value || 0) * 60 + Number(read('#plan-daily-minutes').value || 0) : null
  };
}

// 草稿保留各模式的原始输入，提交时才裁剪非当前模式的字段。
export function readPlanDraft(form) {
  const values = readPlanValues(form);
  const read = selector => form.querySelector(selector);
  return { ...values, title: read('[name="title"]').value, note: read('[name="note"]').value, planType: form.dataset.planType, unscheduled: form.dataset.planType !== 'scheduled',
    date: read('#plan-date').value, start: read('#plan-start').value,
    durationMin: read('#plan-duration').value === '' ? null : Number(read('#plan-duration').value),
    repeat: read('#plan-longterm').checked ? read('[data-repeat-mode].selected')?.dataset.repeatMode || 'daily' : 'none',
    repeatDays: [...form.querySelectorAll('[data-repeat-day].selected')].map(el => Number(el.dataset.repeatDay)).sort((a, b) => a - b),
    repeatEndDate: read('[name="repeatEndDate"]').value || null,
    dailyEnabled: read('#plan-daily').checked,
    dailyHours: read('#plan-daily-hours').value, dailyMinutes: read('#plan-daily-minutes').value
  };
}

export function setPlanType(form, type) {
  if (!['scheduled', 'ai', 'backlog'].includes(type) || form.dataset.goalChild === 'true') return;
  form.dataset.planType = type;
  if (type === 'ai') {
    form.querySelector('#plan-ai-today').checked = true;
    form.dataset.aiTouched = 'true';
    form.dataset.aiTarget = localDate();
    delete form.dataset.aiConfirmed;
  }
}

export function syncPlanForm(form, { fillMissing = false, now = new Date() } = {}) {
  if (!form) return;
  const read = selector => form.querySelector(selector);
  const type = form.dataset.planType;
  const unscheduled = type !== 'scheduled';
  const child = form.dataset.goalChild === 'true';
  const date = read('#plan-date'), start = read('#plan-start'), duration = read('#plan-duration');
  if (!unscheduled && fillMissing) {
    const slot = nextSlot(now);
    if (!date.value) date.value = slot.date;
    if (!start.value) start.value = slot.start;
    if (!duration.value) duration.value = '45';
  }
  read('#plan-unscheduled').checked = unscheduled;
  read('[data-schedule-fields]').hidden = unscheduled;
  read('[data-ai-plan-target]').hidden = type !== 'ai';
  read('[data-backlog-hint]').hidden = type !== 'backlog';
  form.querySelectorAll('button[data-plan-type]').forEach(button => {
    const selected = button.dataset.planType === type;
    button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected));
    button.disabled = child;
  });
  date.disabled = unscheduled || child; start.disabled = unscheduled; duration.disabled = unscheduled || child;
  date.closest('.field').hidden = child;
  read('[data-date-shortcuts]').hidden = child;
  read('[data-duration-shortcuts]').hidden = child;
  read('#plan-longterm').closest('.toggle-row').hidden = child;
  const daily = read('#plan-daily').checked;
  read('[data-daily-fields]').hidden = !daily;
  for (const input of form.querySelectorAll('[data-daily-fields] input')) input.disabled = type !== 'ai' || !daily;
  read('#plan-ai-today').closest('.toggle-row').hidden = daily;
  read('#plan-ai-today').disabled = type !== 'ai' || daily;
  form.querySelectorAll('[data-ai-kind]').forEach(button => {
    const selected = (button.dataset.aiKind === 'daily') === daily;
    button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected));
  });
  const longTerm = !unscheduled && !child && read('#plan-longterm').checked;
  const mode = read('[data-repeat-mode].selected')?.dataset.repeatMode || 'daily';
  if (longTerm && mode === 'weekly' && !read('[data-repeat-day].selected') && date.value) {
    const day = new Date(date.value + 'T12:00:00').getDay();
    const button = read('[data-repeat-day="' + day + '"]');
    button?.classList.add('selected'); button?.setAttribute('aria-pressed', 'true');
  }
  read('[data-repeat-panel]').hidden = !longTerm;
  read('[data-repeat-days]').hidden = !longTerm || mode !== 'weekly';
  read('[data-repeat-date-label]').textContent = longTerm ? tr('开始日期') : tr('日期');
  const end = read('[name="repeatEndDate"]'); end.disabled = !longTerm; end.min = date.value;
  const labels = { 1: tr('一'), 2: tr('二'), 3: tr('三'), 4: tr('四'), 5: tr('五'), 6: tr('六'), 0: tr('日') };
  const days = [1, 2, 3, 4, 5, 6, 0].filter(day => read('[data-repeat-day="' + day + '"].selected'));
  const rule = mode === 'daily' || days.length === 7 ? tr('每天') : tr('每周{0}', days.map(day => labels[day]).join(['zh-CN', 'ja'].includes(language()) ? '、' : ', '));
  const range = date.value ? end.value ? monthDay(date.value) + '—' + monthDay(end.value) : tr('从 {0} 开始', monthDay(date.value)) : '';
  read('[data-repeat-summary]').textContent = longTerm ? rule + (range ? ' · ' + range : '') : '';
  const values = readPlanValues(form, now);
  const summary = type === 'backlog' ? tr('先保存在待办池，暂不参与 AI 规划。')
    : type === 'ai' ? daily ? tr('每天投入') + ' ' + humanDuration(values.dailyMin) + tr('，由 AI 安排当天钟点。') : values.aiPlanningDate ? (values.aiPlanningDate === localDate(now) ? tr('今天') : monthDay(values.aiPlanningDate)) + tr('完成一次，由 AI 建议时间。') : tr('尚未选择今天完成，暂不参与 AI 规划。')
      : child ? tr('当天执行项：保留原日期和目标时长，可调整开始钟点。') : [longTerm ? rule : date.value, start.value, duration.value ? humanDuration(Number(duration.value)) : tr('时长待填写')].filter(Boolean).join(' · ');
  read('[data-plan-summary]').textContent = summary;
  form.querySelectorAll('[data-duration]').forEach(button => button.classList.toggle('selected', Number(button.dataset.duration) === Number(duration.value)));
  form.querySelectorAll('[data-daily-duration]').forEach(button => button.classList.toggle('selected', Number(button.dataset.dailyDuration) === values.dailyMin));
  if (unscheduled) { const hint = read('#plan-conflict'); hint.textContent = ''; hint.classList.remove('show'); }
}

export function applyPlanShortcut(form, target, now = new Date()) {
  if (target.dataset.dateShortcut !== undefined && form.dataset.goalChild !== 'true') form.querySelector('#plan-date').value = addDays(localDate(now), Number(target.dataset.dateShortcut));
  if (target.dataset.duration && form.dataset.goalChild !== 'true') form.querySelector('#plan-duration').value = target.dataset.duration;
  if (target.dataset.dailyDuration) {
    const minutes = Number(target.dataset.dailyDuration);
    form.querySelector('#plan-daily-hours').value = String(Math.floor(minutes / 60));
    form.querySelector('#plan-daily-minutes').value = String(minutes % 60);
  }
}
