import { tr } from '../i18n/index.js';
import { AppError, assert, text } from '../core/errors.js';
import { id } from '../core/id.js';
import { validDate } from '../core/date.js';

export const LEDGER_CURRENCIES = Object.freeze(['CNY', 'USD', 'EUR', 'HKD', 'TWD', 'JPY', 'GBP', 'AUD', 'CAD', 'SGD', 'CHF', 'KRW']);
export const LEDGER_CATEGORIES = Object.freeze(['餐饮', '交通', '购物', '居住', '日用', '医疗', '学习', '娱乐', '工资', '退款', '其他']);
const MAX_CENTS = 100_000_000_000;
const MAX_ENTRIES = 20_000;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function currency(value) {
  assert(LEDGER_CURRENCIES.includes(value), tr('货币无效或暂不支持'));
  return value;
}
function cents(value, signed = false) {
  assert(Number.isSafeInteger(value) && Math.abs(value) <= MAX_CENTS && (signed || value > 0),
    signed ? tr('期初余额应为范围内的整数分') : tr('金额应为大于零、范围内的整数分'));
  return value;
}
// Parse a decimal string without rounding through binary floating point.
export function parseLedgerAmount(value, { signed = false } = {}) {
  assert(typeof value === 'string' && (signed ? /^-?\d+(?:\.\d{1,2})?$/ : /^\d+(?:\.\d{1,2})?$/).test(value.trim()), tr('金额最多两位小数'));
  const raw = value.trim(), negative = raw.startsWith('-');
  const [whole, fraction = ''] = raw.replace(/^-/, '').split('.');
  return cents((Number(whole) * 100 + Number(fraction.padEnd(2, '0'))) * (negative ? -1 : 1), signed);
}
export function validLedgerTime(value) {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value);
}
function accountFields(input) {
  assert(object(input), tr('账户无效'));
  return { name: text(input.name, 60, tr('账户名称')), currency: currency(input.currency),
    openingBalanceCents: cents(input.openingBalanceCents ?? 0, true) };
}
function entryFields(input, accounts) {
  assert(object(input), tr('账目无效'));
  assert(['expense', 'income', 'transfer'].includes(input.type), tr('收支类型无效'));
  assert(validDate(input.date) && validLedgerTime(input.time), tr('交易日期或时间无效'));
  const account = accounts.find(a => a.id === input.accountId);
  assert(account, tr('请选择有效账户'));
  const unit = currency(input.currency);
  assert(account.currency === unit, tr('货币与账户不一致'));
  let toAccountId = null;
  if (input.type === 'transfer') {
    const target = accounts.find(a => a.id === input.toAccountId);
    assert(target && target.id !== account.id, tr('请选择不同的转入账户'));
    assert(target.currency === unit, tr('暂不支持跨币种转账'));
    toAccountId = target.id;
  } else assert(input.toAccountId == null || input.toAccountId === '', tr('收支不能设置转入账户'));
  return { type: input.type, title: text(input.title, 80, tr('标题')),
    amountCents: cents(input.amountCents), currency: unit, date: input.date,
    time: input.time.length === 5 ? input.time + ':00' : input.time,
    accountId: account.id, toAccountId,
    category: input.type === 'transfer' ? '转账' : text(input.category, 40, '分类'),
    note: text(input.note ?? '', 1000, tr('备注'), true),
    sourceKey: text(input.sourceKey ?? '', 160, tr('导入标识'), true) };
}
function metadata(input) {
  const key = text(input.id, 100, tr('标识'));
  assert(Number.isSafeInteger(input.createdAt) && input.createdAt >= 0 && Number.isSafeInteger(input.updatedAt)
    && input.updatedAt >= input.createdAt, tr('记账创建或更新时间无效'));
  return { id: key, createdAt: input.createdAt, updatedAt: input.updatedAt };
}
export function validateLedger(input) {
  if (input === undefined) return { accounts: [], entries: [] };
  assert(object(input) && Array.isArray(input.accounts) && Array.isArray(input.entries), tr('账本无效'));
  assert(input.accounts.length <= 200 && input.entries.length <= MAX_ENTRIES, tr('账本数量超过限制'));
  const accounts = input.accounts.map(a => ({ ...accountFields(a), ...metadata(a) }));
  assert(new Set(accounts.map(a => a.id)).size === accounts.length, tr('账户标识重复'));
  const entries = input.entries.map(e => ({ ...entryFields(e, accounts), ...metadata(e) }));
  assert(new Set(entries.map(e => e.id)).size === entries.length, tr('账目标识重复'));
  // Existing duplicates can be restored from backups; new imports are checked separately.
  return { accounts, entries };
}
function fingerprint(entry) {
  return JSON.stringify([entry.type, entry.amountCents, entry.currency, entry.date, entry.time.slice(0, 5),
    entry.accountId, entry.toAccountId, entry.title.replace(/\s/g, '').toLocaleLowerCase()]);
}
function duplicate(entry, existing) {
  const key = fingerprint(entry);
  return existing.find(e => (entry.sourceKey && entry.sourceKey === e.sourceKey)
    || (e.amountCents === entry.amountCents && fingerprint(e) === key));
}
function checkedNow(clock) {
  const now = clock();
  assert(Number.isSafeInteger(now) && now >= 0, tr('记账时钟无效'));
  return now;
}
export function ledgerMonth(ledger, month) {
  assert(typeof month === 'string' && validDate(month + '-01'), tr('月份无效'));
  const entries = ledger.entries.filter(e => e.date.startsWith(month + '-'))
    .sort((a, b) => b.date.localeCompare(a.date) || b.time.localeCompare(a.time) || b.createdAt - a.createdAt);
  const totals = new Map();
  for (const e of entries) {
    if (e.type === 'transfer') continue;
    if (!totals.has(e.currency)) totals.set(e.currency, { currency: e.currency, incomeCents: 0, expenseCents: 0, netCents: 0 });
    const row = totals.get(e.currency);
    row[e.type === 'income' ? 'incomeCents' : 'expenseCents'] += e.amountCents;
    row.netCents += (e.type === 'income' ? 1 : -1) * e.amountCents;
  }
  return { entries, totals: [...totals.values()] };
}
export function ledgerBalances(ledger) {
  const balances = new Map(ledger.accounts.map(a => [a.id, { ...a, balanceCents: a.openingBalanceCents }]));
  for (const e of ledger.entries) {
    balances.get(e.accountId).balanceCents += (e.type === 'income' ? 1 : -1) * e.amountCents;
    if (e.type === 'transfer') balances.get(e.toAccountId).balanceCents += e.amountCents;
  }
  return [...balances.values()];
}
export function previewLedgerBatch(ledger, inputs) {
  assert(Array.isArray(inputs) && inputs.length > 0 && inputs.length <= 100, tr('一次请选择 1–100 条账目'));
  const duplicates = [], issues = [], entries = [], candidates = [];
  const sources = new Map(), contents = new Map(), amounts = new Set();
  inputs.forEach((input, index) => {
    try {
      const entry = entryFields(input, ledger.accounts), key = fingerprint(entry);
      entries.push(entry);
      candidates.push({ index, entry, key });
      amounts.add(entry.amountCents);
      contents.set(key, Infinity);
      if (entry.sourceKey) sources.set(entry.sourceKey, Infinity);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      issues.push({ index, message: error.message });
      entries.push(null);
    }
  });

  // Index only the requested keys. Keep the first position in ledger order,
  // even when the receipt ID and the content point to different transactions.
  const old = ledger.entries;
  let missing = contents.size + sources.size;
  for (let i = 0; i < old.length && missing; i++) {
    const row = old[i];
    if (sources.get(row.sourceKey) === Infinity) {
      sources.set(row.sourceKey, i);
      missing--;
    }
    if (!amounts.has(row.amountCents)) continue;
    const key = fingerprint(row);
    if (contents.get(key) === Infinity) {
      contents.set(key, i);
      missing--;
    }
  }

  // Batch positions follow all saved rows. A duplicate can still introduce
  // a new key for later candidates, so register each key independently.
  for (const { index, entry, key } of candidates) {
    const source = sources.get(entry.sourceKey), content = contents.get(key);
    const first = Math.min(source ?? Infinity, content);
    if (first < old.length) duplicates.push({ index, duplicateOf: old[first].id, batchIndex: null });
    else if (first !== Infinity) duplicates.push({ index, duplicateOf: '', batchIndex: first - old.length });
    if (source === Infinity) sources.set(entry.sourceKey, old.length + index);
    if (content === Infinity) contents.set(key, old.length + index);
  }
  return { entries, duplicates, issues, valid: duplicates.length === 0 && issues.length === 0 };
}
export function createLedger(store, clock = Date.now) {
  function commit(mutator) {
    return store.update(state => {
      const ledger = validateLedger(state.ledger);
      const result = mutator(ledger);
      state.ledger = validateLedger(ledger);
      return result;
    }, { requirePersist: true });
  }
  function assertUnique(entry, existing) {
    assert(!duplicate(entry, existing), tr('疑似重复账目，请核对已有记录'), 'DUPLICATE');
  }
  return {
    createAccount(input) {
      const now = checkedNow(clock), account = { ...accountFields(input), id: id('la'), createdAt: now, updatedAt: now };
      commit(ledger => { ledger.accounts.push(account); });
      return account.id;
    },
    updateAccount(accountId, patch) {
      commit(ledger => {
        const account = ledger.accounts.find(a => a.id === accountId);
        assert(account, tr('账户已不存在'), 'NOT_FOUND');
        const fields = accountFields({ ...account, ...patch });
        assert(fields.currency === account.currency || !ledger.entries.some(e => e.accountId === accountId || e.toAccountId === accountId), tr('已有流水的账户不能更换货币'));
        Object.assign(account, fields, { updatedAt: Math.max(account.updatedAt, checkedNow(clock)) });
      });
    },
    removeAccount(accountId) {
      return commit(ledger => {
        const index = ledger.accounts.findIndex(a => a.id === accountId);
        assert(index >= 0, tr('账户已不存在'), 'NOT_FOUND');
        assert(!ledger.entries.some(e => e.accountId === accountId || e.toAccountId === accountId), tr('账户仍有关联流水，不能删除'));
        return ledger.accounts.splice(index, 1)[0];
      });
    },
    create(input) {
      return commit(ledger => {
        const now = checkedNow(clock), fields = entryFields(input, ledger.accounts);
        assertUnique(fields, ledger.entries);
        const entry = { ...fields, id: id('le'), createdAt: now, updatedAt: now };
        ledger.entries.push(entry);
        return entry.id;
      });
    },
    update(entryId, patch) {
      commit(ledger => {
        const entry = ledger.entries.find(e => e.id === entryId);
        assert(entry, tr('账目已不存在'), 'NOT_FOUND');
        const fields = entryFields({ ...entry, ...patch }, ledger.accounts);
        assertUnique(fields, ledger.entries.filter(e => e.id !== entryId));
        Object.assign(entry, fields, { updatedAt: Math.max(entry.updatedAt, checkedNow(clock)) });
      });
    },
    remove(entryId) {
      return commit(ledger => {
        const index = ledger.entries.findIndex(e => e.id === entryId);
        assert(index >= 0, tr('账目已不存在'), 'NOT_FOUND');
        return ledger.entries.splice(index, 1)[0];
      });
    },
    previewBatch(inputs) { return previewLedgerBatch(validateLedger(store.getState().ledger), inputs); },
    confirmBatch(inputs) {
      return commit(ledger => {
        const preview = previewLedgerBatch(ledger, inputs);
        if (preview.issues.length) throw new AppError('VALIDATION', tr('请补全并修正候选账目'), { issues: preview.issues });
        if (preview.duplicates.length) throw new AppError('DUPLICATE', tr('发现重复账目，未导入任何候选'), { duplicates: preview.duplicates });
        const now = checkedNow(clock);
        const entries = preview.entries.map(fields => ({ ...fields, id: id('le'), createdAt: now, updatedAt: now }));
        ledger.entries.push(...entries);
        return entries.map(e => e.id);
      });
    }
  };
}
