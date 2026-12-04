'use strict';
/**
 * 后台定时任务
 *  - 周期账单自动记账
 *  - 预算超支 / 额度预警
 *  - 借贷到期提醒
 *  - 失效邀请码与会话清理
 * 每天执行一次 + 每 30 分钟兜底轮询
 */
const { all, get, run, tx, nowStr, todayStr } = require('../db');
const { notify, ledgerWriterIds, alreadyNotified } = require('./auth');
const { addMonths, pad, monthOf } = require('./util');

/* ------------------------------ 周期账单自动记账 ----------------------------- */

function advanceDate(dateStr, rule) {
  const d = new Date(`${dateStr}T00:00:00`);
  const n = Math.max(1, Number(rule.interval_n) || 1);
  switch (rule.frequency) {
    case 'daily':
      d.setDate(d.getDate() + n);
      break;
    case 'weekly':
      d.setDate(d.getDate() + 7 * n);
      break;
    case 'yearly': {
      // 2/29 年付钳到 02/28，避免 setFullYear 溢出成 3/1 后永久漂移
      const y2 = d.getFullYear() + n;
      const last = new Date(y2, 2, 0).getDate();
      d.setFullYear(y2, d.getMonth(), Math.min(d.getDate(), last));
      break;
    }
    case 'monthly':
    default: {
      // 月末锚点必须用纯算术先定年月再钳日：
      // setMonth 在 1/31 + 1 个月时会溢出成 3/2，后续再钳日就永远停在 3 月（整月跳账）
      const day = Number(rule.day_of_month) || d.getDate();
      const total = d.getMonth() + n;
      const y2 = d.getFullYear() + Math.floor(total / 12);
      const m2 = (total % 12) + 1;
      const last = new Date(y2, m2, 0).getDate();
      return `${y2}-${pad(m2)}-${pad(Math.min(day, last))}`;
    }
  }
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 解包周期账单 payload：兼容 {items:[…], user_id} 包装、纯数组、单对象三种历史格式 */
function ruleItems(payload) {
  let p = payload;
  try { p = typeof payload === 'string' ? JSON.parse(payload) : payload; } catch { return []; }
  if (Array.isArray(p)) return p;
  if (p && Array.isArray(p.items)) return p.items;
  return p ? [p] : [];
}

function runDueRecurring(today = todayStr()) {
  const rules = all('SELECT * FROM recurring_rules WHERE is_active = 1 AND next_run_at <= ?', today);
  let created = 0;
  for (const rule of rules) {
    if (rule.auto_post) {
      const payload=JSON.parse(rule.payload||'{}');
      const uid=Number(payload.user_id)||ledgerWriterIds(rule.ledger_id)[0];
      try { created+=require('./recurring').execute(rule.ledger_id,rule.id,uid,{scheduled_date:rule.next_run_at}).txn_ids.length; }
      catch(e) { console.error('[scheduler] 定期记账 #'+rule.id+': '+e.message); }
      continue;
    }
    // 非自动模式：只提醒（dedupe key 按计划日期去重，避免每 30 分钟轮询重复轰炸）
    const dedupeKey = `recurring:${rule.id}:${rule.next_run_at}`;
    if (!alreadyNotified(dedupeKey)) {
      for (const uid of ledgerWriterIds(rule.ledger_id)) {
        notify(uid, {
          kind: 'recurring', ledgerId: rule.ledger_id, eventType: 'recurring',
          details: { date: rule.next_run_at },
          title: `周期账单待确认：${rule.name}`,
          body: `计划日期 ${rule.next_run_at} |${dedupeKey}`,
          link: '/recurring',
        });
      }
    }
    run('UPDATE recurring_rules SET last_run_at = ? WHERE id = ?', nowStr(), rule.id);
  }
  return created;
}

/* -------------------------------- 预算预警 -------------------------------- */

/** 支出口径单笔净额：自动抵扣关联退款（refund_of_id），避免已退货商品虚高预算/日预警 */
const NET_EXPENSE_EXPR = `MAX(0, t.amount_base_cents - COALESCE((SELECT SUM(rf.amount_base_cents) FROM transactions rf WHERE rf.ledger_id = t.ledger_id AND rf.refund_of_id = t.id AND rf.deleted_at IS NULL AND rf.status = 'cleared'), 0))`;

/** 计算某预算在指定月的已用金额（分） */
function budgetUsed(b, month) {
  const start = `${month}-01`;
  const end = `${month}-31`;
  const params = [b.ledger_id, start, end];
  const isInc = b.trigger_type === 'income';
  const amtExpr = isInc ? 't.amount_base_cents' : NET_EXPENSE_EXPR;
  let sql = `SELECT COALESCE(SUM(${amtExpr}),0) AS s FROM transactions t
             WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.txn_date >= ? AND t.txn_date <= ?`;
  const typeCond = isInc ? "AND t.type IN ('income')" : "AND t.type IN ('expense','fee')";
  sql += ` ${typeCond}`;
  if (b.scope === 'category' && b.category_id) {
    sql += ' AND (t.category_id = ? OR t.category_id IN (SELECT id FROM categories WHERE parent_id = ?))';
    params.push(b.category_id, b.category_id);
  }
  if (b.scope === 'account' && b.account_id) {
    sql += ' AND t.account_id = ?';
    params.push(b.account_id);
  }
  const r = get(sql, ...params);
  return Number(r?.s || 0);
}

function budgetPeriodRange(b, ref = new Date()) {
  const month = `${ref.getFullYear()}-${pad(ref.getMonth() + 1)}`;
  switch (b.period) {
    case 'yearly':
      return { start: `${ref.getFullYear()}-01-01`, end: `${ref.getFullYear()}-12-31`, label: `${ref.getFullYear()}年`, key: String(ref.getFullYear()) };
    case 'weekly': {
      const d = new Date(ref);
      const wd = (d.getDay() + 6) % 7; // 周一为一周开始
      const s = new Date(d.getTime() - wd * 86400000);
      const e = new Date(s.getTime() + 6 * 86400000);
      const f = (x) => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
      const monday = f(s);
      return { start: f(s), end: f(e), label: `${monday} 当周`, key: monday };
    }
    case 'custom':
      const cs = b.start_date || `${month}-01`;
      const ce = b.end_date || `${month}-31`;
      // 起止填反时自动交换，否则统计区间恒空
      return ce < cs
        ? { start: ce, end: cs, label: '自定义周期', key: `${ce}_${cs}` }
        : { start: cs, end: ce, label: '自定义周期', key: `${cs}_${ce}` };
    case 'monthly':
    default:
      return { start: `${month}-01`, end: `${month}-31`, label: `${month}`, key: month };
  }
}

function budgetUsedInRange(b, start, end, { fixedOnly = false, clearedOnly = false } = {}) {
  const params = [b.ledger_id, start, end];
  const isInc = b.trigger_type === 'income';
  const amtExpr = isInc ? 't.amount_base_cents' : NET_EXPENSE_EXPR;
  const typeCond = isInc ? "AND t.type IN ('income')" : "AND t.type IN ('expense','fee')";
  // fixedOnly：只统计系统自动入账的固定扣费（订阅扣费/周期账单），供月末预测拆日常节奏用
  const fixedCond = fixedOnly ? "AND t.source IN ('subscription','recurring')" : '';
  let sql = `SELECT COALESCE(SUM(${amtExpr}),0) AS s FROM transactions t
             WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.txn_date BETWEEN ? AND ? ${typeCond} ${fixedCond}
             ${clearedOnly ? "AND t.status = 'cleared'" : ''}`;
  if (b.scope === 'category' && b.category_id) {
    sql += ' AND (t.category_id = ? OR t.category_id IN (SELECT id FROM categories WHERE parent_id = ?))';
    params.push(b.category_id, b.category_id);
  }
  if (b.scope === 'account' && b.account_id) {
    sql += ' AND t.account_id = ?';
    params.push(b.account_id);
  }
  return Number(get(sql, ...params)?.s || 0);
}

/**
 * 预算智能建议（P6）：按当前表单口径统计近 6 个完整自然月（不含本月，进行中的月份
 * 会把月均拉低）的月均，给出建议区间（近 6 月月均 × 1.05–1.1，取整到元）。
 * 纯本地统计零模型；窗口内有记录的月份不足 3 个视为历史不足，不推荐。
 * @param {object} o 与 budgets 表同形的最小口径 {ledger_id, scope, category_id, account_id, trigger_type}
 */
function budgetSuggestion(o, ref = new Date()) {
  const y = ref.getFullYear();
  const m = ref.getMonth();
  // 近 6 个完整月：上月起往前 6 个月（本月进行中，不计）；Date 数学自动处理跨年
  const monthAt = (back) => {
    const d = new Date(y, m - back, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  };
  const months = Array.from({ length: 6 }, (_, i) => monthAt(i + 1));
  const scope = { ...o, trigger_type: o.trigger_type === 'income' ? 'income' : 'expense' };

  // 有记录的月份数 + 近 6 月/近 3 月合计，一次查询按月分组
  const params = [o.ledger_id, `${months[5]}-01`, `${months[0]}-31`];
  const isInc = scope.trigger_type === 'income';
  const amtExpr = isInc ? 't.amount_base_cents' : NET_EXPENSE_EXPR;
  const typeCond = isInc ? "AND t.type IN ('income')" : "AND t.type IN ('expense','fee')";
  let sql = `SELECT strftime('%Y-%m', t.txn_date) AS mo, SUM(${amtExpr}) AS s, SUM(CASE WHEN ${amtExpr} > 0 THEN 1 ELSE 0 END) AS c
             FROM transactions t WHERE t.ledger_id = ? AND t.deleted_at IS NULL AND t.txn_date BETWEEN ? AND ? ${typeCond}`;
  if (scope.scope === 'category' && scope.category_id) {
    sql += ' AND (t.category_id = ? OR t.category_id IN (SELECT id FROM categories WHERE parent_id = ?))';
    params.push(scope.category_id, scope.category_id);
  }
  if (scope.scope === 'account' && scope.account_id) {
    sql += ' AND t.account_id = ?';
    params.push(scope.account_id);
  }
  sql += ' GROUP BY mo';
  const rows = all(sql, ...params);
  const byMonth = new Map(rows.map((r) => [r.mo, { sum: Number(r.s || 0), cnt: Number(r.c || 0) }]));

  const covered = [...byMonth.values()].filter((v) => v.cnt > 0).length;
  const sum6 = months.reduce((s, mo) => s + (byMonth.get(mo)?.sum || 0), 0);
  const sum3 = months.slice(0, 3).reduce((s, mo) => s + (byMonth.get(mo)?.sum || 0), 0);
  if (covered < 3) return { enough: false, months_covered: covered };

  const avg6 = Math.round(sum6 / 6);
  const avg3 = Math.round(sum3 / 3);
  return {
    enough: true,
    months_covered: covered,
    avg6_cents: avg6,
    avg3_cents: avg3,
    suggest_low_cents: Math.round((avg6 * 1.05) / 100) * 100,
    suggest_high_cents: Math.round((avg6 * 1.1) / 100) * 100,
  };
}

function checkBudgets() {
  const budgets = all('SELECT * FROM budgets WHERE is_active = 1');
  const ref = new Date();
  let alerted = 0;
  for (const b of budgets) {
    const range = budgetPeriodRange(b, ref);
    const used = budgetUsedInRange(b, range.start, range.end);
    const amount = Number(b.amount_cents) || 0;
    if (amount <= 0) continue;
    const ratio = (used / amount) * 100;
    const alertAt = Number(b.alert_pct) || 80;
    let level = null;
    if (ratio >= 100) level = 'over';
    else if (ratio >= alertAt) level = 'warn';
    if (!level) continue;
    const dedupeKey = `budget:${b.id}:${range.key}:${level}`;
    if (alreadyNotified(dedupeKey)) continue;
    const title = level === 'over'
      ? `预算超支：${b.name}`
      : `预算预警：${b.name}`;
    const body = `已用 ${(used / 100).toFixed(2)} / ${(amount / 100).toFixed(2)}（${ratio.toFixed(0)}%）|${dedupeKey}`;
    for (const uid of ledgerWriterIds(b.ledger_id)) {
      notify(uid, { kind: level === 'over' ? 'danger' : 'warn', ledgerId: b.ledger_id,
        title, body, link: '/budgets', eventType: 'budget', details: { amountCents: used, date: range.end } });
    }
    alerted++;
  }
  return alerted;
}

/* -------------------------------- 借贷到期 -------------------------------- */

function checkDebts() {
  const today = todayStr();
  const soon = all(
    `SELECT * FROM debts WHERE status = 'open' AND deleted_at IS NULL AND remind_enabled=1 AND due_date IS NOT NULL AND due_date <= date(?, '+3 day')`,
    today
  );
  let n = 0;
  for (const d of soon) {
    const dedupeKey = `debt:${d.id}:${d.due_date}`;
    if (alreadyNotified(dedupeKey)) continue;
    const overdue = d.due_date < today;
    const who = d.direction === 'receivable' ? `应收 ${d.counterparty}` : `应付 ${d.counterparty}`;
    for (const uid of ledgerWriterIds(d.ledger_id)) {
      notify(uid, {
        kind: overdue ? 'danger' : 'warn', eventType: 'debt',
        details: { date: d.due_date, amountCents: d.balance_cents },
        ledgerId: d.ledger_id,
        title: `${overdue ? '已逾期' : '即将到期'}：${who}`,
        body: `金额 ${(d.balance_cents / 100).toFixed(2)}，到期日 ${d.due_date} |${dedupeKey}`,
        link: '/debts',
      });
    }
    n++;
  }
  return n;
}

function checkFinance(today=todayStr()) {
  const end=require('./finance/common').nextDay(require('./finance/common').nextDay(require('./finance/common').nextDay(today)));let count=0;
  function remind(lid,key,title,due,amount,link,eventType, details = {}) {
    if (!amount || due > end || alreadyNotified(key)) return;
    for (const uid of ledgerWriterIds(lid)) notify(uid, {
      kind: due < today ? 'danger' : 'warn', ledgerId: lid, title, eventType,
      details: { date: due, amountCents: amount, ...details },
      body: `待还 ${(amount / 100).toFixed(2)}，还款日 ${due} |${key}`, link,
    });
    count++;
  }
  for(const loan of all('SELECT * FROM finance_contracts WHERE deleted_at IS NULL AND remind_enabled=1')){
    if(!get('SELECT id FROM ledgers WHERE id=?',loan.ledger_id))continue;
    for(const i of require('./finance/loans').installments(loan.ledger_id,loan.id))remind(loan.ledger_id,`finance:loan:${i.id}:${i.due_date}`,loan.name+'还款提醒',i.due_date,i.remaining_principal+i.remaining_interest+i.remaining_fee,'/finance/loans/'+loan.id,'loan');
  }
  const profiles = all(`SELECT p.*, a.name AS card_name, a.currency FROM credit_profiles p
    JOIN accounts a ON a.id=p.account_id JOIN ledgers l ON l.id=p.ledger_id
    WHERE a.is_archived=0 AND p.remind_enabled=1`);
  for (const p of profiles) {
    const statements = require('./finance/cards').refresh(p.ledger_id, p.account_id);
    const rules = require('./notification-rules');
    const rule = rules.cardRule(p.account_id);
    if (rule?.repayment_days) continue;
    for (const s of statements) remind(p.ledger_id, `finance:card:${s.id}:${s.due_date}`,
      '信用卡账单还款提醒' + (s.dirty ? '（待核对）' : ''), s.due_date, s.remaining_cents,
      '/finance/statements/' + s.id, 'card_repayment', { statementId: s.id });
  }
  return count;
}

/* ------------------------------- 储蓄目标提醒 ------------------------------ */

function checkGoals() {
  const today = todayStr();
  const goals = all("SELECT * FROM goals WHERE status = 'active' AND target_date IS NOT NULL AND target_date <= date(?, '+7 day')", today);
  let n = 0;
  for (const g of goals) {
    const dedupeKey = `goal:${g.id}:${g.target_date}`;
    if (alreadyNotified(dedupeKey)) continue;
    const left = Math.max(0, Number(g.target_cents) - Number(g.saved_cents));
    for (const uid of ledgerWriterIds(g.ledger_id)) {
      notify(uid, {
        kind: 'info', ledgerId: g.ledger_id, eventType: 'goal_due',
        details: { date: g.target_date, amountCents: left },
        title: `储蓄目标临近：${g.name}`,
        body: `还差 ${(left / 100).toFixed(2)}，目标日 ${g.target_date} |${dedupeKey}`,
        link: '/goals',
      });
    }
    n++;
  }
  return n;
}

/* -------------------------------- 订阅扣费 --------------------------------- */

/**
 * 订阅扣费（到期自动记账）与提醒
 * 逻辑都在 lib/subscriptions.js，这里只做调度兜底与日志
 */
function runSubscriptions(today = todayStr()) {
  const subs = require('./subscriptions');
  const r = subs.runDue(today);
  const reminded = subs.checkReminders(today);
  return { charged: r.charged, renewed: r.renewed, notified: r.notified + reminded };
}

/* -------------------------------- 清理任务 -------------------------------- */

function cleanup() {
  try {
    run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    run("DELETE FROM ledger_invites WHERE expires_at IS NOT NULL AND expires_at < ?", todayStr());
  } catch { /* ignore */ }
}

/* --------------------------------- 调度入口 -------------------------------- */

function runDaily() {
  const r = { recurring: 0, budgets: 0, forecasts: 0, debts: 0, goals: 0, subscriptions: { charged: 0, renewed: 0, notified: 0 } };
  try { r.recurring = runDueRecurring(); } catch (e) { console.error('[scheduler] 周期账单失败:', e.message); }
  try { r.subscriptions = runSubscriptions(); } catch (e) { console.error('[scheduler] 订阅扣费失败:', e.message); }
  try { r.budgets = checkBudgets(); } catch (e) { console.error('[scheduler] 预算检查失败:', e.message); }
  // P7 月末预测：惰性 require（forecast 依赖本模块的 advanceDate/budgetUsedInRange，避免加载环）
  try { r.forecasts = require('./forecast').checkForecasts(); } catch (e) { console.error('[scheduler] 月末预测失败:', e.message); }
  try { r.debts = checkDebts(); } catch (e) { console.error('[scheduler] 借贷检查失败:', e.message); }
  try { r.finance = checkFinance(); } catch (e) { console.error('[scheduler] 金融提醒失败:', e.message); }
  try { r.goals = checkGoals(); } catch (e) { console.error('[scheduler] 目标检查失败:', e.message); }
  try { cleanup(); } catch { /* ignore */ }
  return r;
}

function runInvestmentAutoSync() {
  if (process.env.NODE_ENV === 'test' || process.env.DISABLE_INVESTMENT_SYNC === '1') return;
  require('./investments').runScheduledSync().then((res) => {
    if (res && (res.updated || res.failed)) {
      console.log(`[scheduler] 投资净值同步完成：更新 ${res.updated} 只 / 失败 ${res.failed} 只`);
    }
  }).catch((e) => {
    console.error('[scheduler] 投资净值同步失败:', e.message);
  });
}

function initScheduler() {
  require('./notification-push').init();
  // 启动时先跑一次（补上次停机期间漏掉的周期账单与订阅扣费）
  setTimeout(() => {
    const r = runDaily();
    const sub = r.subscriptions || {};
    if (r.recurring || r.budgets || r.forecasts || r.debts || r.goals || sub.charged || sub.notified) {
      console.log(
        `[scheduler] 启动检查完成：周期账单 ${r.recurring} 笔 / 订阅扣费 ${sub.charged} 笔（转正 ${sub.renewed}）/ ` +
        `提醒 ${sub.notified} / 预算预警 ${r.budgets} / 月末预测 ${r.forecasts} / 借贷提醒 ${r.debts} / 目标提醒 ${r.goals}`
      );
    }
    runInvestmentAutoSync();
  }, 3000).unref?.();

  const timer = setInterval(() => {
    runDaily();
    runInvestmentAutoSync();
  }, 30 * 60 * 1000);
  timer.unref?.();
  return timer;
}

module.exports = { initScheduler, runDaily, runDueRecurring, runSubscriptions, checkBudgets, checkDebts, checkFinance, checkGoals, budgetPeriodRange, budgetUsedInRange, budgetUsed, budgetSuggestion, advanceDate, ruleItems };
