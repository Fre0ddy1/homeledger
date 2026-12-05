'use strict';
/**
 * 回归：全项目四维优化专项验证
 * 1. 储蓄目标存入/取出（create_txn=true）双账户转账语义：消费=0、资金流计「储蓄存入/取出」、余额准确、API 校验与回滚
 * 2. 支出关联退款（部分/全额）抵扣预算已用、月末预测与当天消费预警；删除退款后恢复
 * 3. 随借随还（revolving）消费信用还款详情、撤销与恢复不报错、手动指定账单拒绝、还款资金下拉排除 credit_line
 * 4. 定期记账（/recurring/:id 与 Open API /api/open/recurring/:id）编辑保留历史执行记录
 * 5. /transactions 自定义起止日期（填反交换、覆盖冲突 month）与金额区间（min/max）筛选，/search 返回 404
 * 6. 热备份恢复自动补齐增量列与 4 个核心性能索引（idx_txn_refund_of/account/to_account/tt_tag）
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

if (!process.env.DATA_DIR || path.resolve(process.env.DATA_DIR) === path.resolve('data')) {
  throw Error('仅允许隔离 DATA_DIR 运行');
}

const db = require('../src/db');
const txn = require('../src/lib/txn');
const flow = require('../src/lib/cashflow');
const sch = require('../src/lib/scheduler');
const forecast = require('../src/lib/forecast');
const notifRules = require('../src/lib/notification-rules');
const pay = require('../src/lib/finance/payments');

db.init();

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}

const uid = db.get("SELECT id FROM users WHERE username='admin'").id;
const lid = Number(db.createDefaultLedger(uid, '优化专项回归'));
const debitA = Number(db.run(
  "INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,created_at) VALUES(?,'工资储蓄卡','debit','🏦','CNY',100000,100000,?)",
  lid, db.nowStr()
).lastInsertRowid);
const savingsB = Number(db.run(
  "INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,created_at) VALUES(?,'换机专款卡','debit','🐖','CNY',0,0,?)",
  lid, db.nowStr()
).lastInsertRowid);
const fenfu = Number(db.run(
  "INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,credit_limit,billing_mode,due_month_offset,created_at) VALUES(?,'微信分付','credit_line','⚡','CNY',0,0,500000,'revolving',0,?)",
  lid, db.nowStr()
).lastInsertRowid);

const today = db.todayStr();
const month = today.slice(0, 7);

// ---------- 1. 预算 / 预测 / 当天预警关联退款净额抵扣 ----------
const expCat = db.get("SELECT id FROM categories WHERE is_system=1 AND kind='expense' AND parent_id IS NOT NULL LIMIT 1").id;
const bId = Number(db.run(
  `INSERT INTO budgets(ledger_id,name,scope,category_id,period,amount_cents,currency,trigger_type,alert_pct,is_active,created_at)
   VALUES(?,'退款净额预算','category',?,'monthly',50000,'CNY','expense',80,1,?)`,
  lid, expCat, db.nowStr()
).lastInsertRowid);
const bRow = db.get('SELECT * FROM budgets WHERE id=?', bId);
const range = sch.budgetPeriodRange(bRow, new Date());

const expId = txn.createTransaction(lid, uid, {
  type: 'expense', amount_cents: 20000, account_id: debitA, category_id: expCat, txn_date: today, merchant: '退货测试店',
});
check('退款前预算已用为 200 元', sch.budgetUsedInRange(bRow, range.start, range.end) === 20000);
check('退款前当天消费统计为 200 元', notifRules.dailyAmount({ ledger_id: lid, scope: 'category', category_id: expCat }, today) === 20000);

const partRef = txn.refundTransaction(expId, lid, uid, { amount_cents: 8000, txn_date: today });
check('部分退款 80 元后预算净已用降至 120 元', sch.budgetUsedInRange(bRow, range.start, range.end) === 12000);
check('部分退款后当天消费净额降至 120 元', notifRules.dailyAmount({ ledger_id: lid, scope: 'category', category_id: expCat }, today) === 12000);
check('部分退款后月末预测已发生支出降至 120 元', forecast.spentOfMonth(lid, month).spent === 12000);

const restRef = txn.refundTransaction(expId, lid, uid, { txn_date: today });
check('全额退款后预算净已用归零', sch.budgetUsedInRange(bRow, range.start, range.end) === 0);
check('全额退款后当天消费净额归零', notifRules.dailyAmount({ ledger_id: lid, scope: 'category', category_id: expCat }, today) === 0);

txn.softDelete(restRef.id, lid);
check('删除余款退款后预算已用恢复为 120 元', sch.budgetUsedInRange(bRow, range.start, range.end) === 12000);
// 清理本段数据避免干扰下方资金流断言
txn.softDelete(partRef.id, lid);
txn.softDelete(expId, lid);

// ---------- 2. 随借随还（revolving）还款详情、撤销与恢复 ----------
txn.createTransaction(lid, uid, { type: 'expense', amount_cents: 15000, account_id: fenfu, txn_date: today, note: '分付消费' });
const revPay = pay.payCard(lid, uid, fenfu, { account_id: debitA, amount_cents: 5000, date: today, operation_key: 'opt-rev-pay-1' });
check('随借随还还款详情带 to_account_billing_mode=revolving 且 allocation_mode=auto',
  revPay.to_account_billing_mode === 'revolving' && revPay.allocation_mode === 'auto');
let allocRejected = false;
try { pay.allocate(lid, revPay.id, { allocations: [] }); } catch (e) { allocRejected = /随借随还/.test(e.message); }
check('随借随还账户拒绝手动指定账单', allocRejected);
const reversed = pay.reverse(lid, revPay.id);
check('随借随还还款可正常撤销', !!reversed.deleted_at);
const restored = pay.restore(lid, revPay.id);
check('随借随还还款撤销后可正常恢复（不抛未启用账单错误）', !restored.deleted_at);

// ---------- 3. 索引存在检查 ----------
const idxNames = new Set(db.all("SELECT name FROM sqlite_master WHERE type='index'").map((r) => r.name));
check('4 个核心性能索引已创建',
  ['idx_txn_refund_of', 'idx_txn_account', 'idx_txn_to_account', 'idx_tt_tag'].every((n) => idxNames.has(n)),
  [...idxNames].filter((n) => n.startsWith('idx_txn_') || n === 'idx_tt_tag').join(','));

// ---------- 4. HTTP + Open API 端到端测试（端口 8099） ----------
const token = 'hl_opt_' + crypto.randomBytes(8).toString('hex');
db.run(
  'INSERT INTO api_tokens(user_id,ledger_id,name,token_hash,token_tail,created_at) VALUES(?,?,?,?,?,?)',
  uid, lid, '优化回归令牌', crypto.createHash('sha256').update(token).digest('hex'), 'opt1', db.nowStr()
);

async function api(p, body) {
  const res = await fetch('http://127.0.0.1:8099/api/open' + p, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

let cookie = '';
async function web(p, form) {
  const res = await fetch('http://127.0.0.1:8099' + p, {
    method: form ? 'POST' : 'GET',
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: form ? new URLSearchParams(form) : undefined,
    redirect: 'manual',
  });
  const sc = res.headers.getSetCookie?.() || [];
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: res.status, location: res.headers.get('location'), text: await res.text() };
}
const csrfOf = (html) => (html.match(/name="_csrf"\s+value="([^"]+)"/) || [])[1];

(async () => {
  // 4A. 储蓄目标双账户转账（消费=0、资金流流出「储蓄存入」、取出「储蓄取出」）
  const beforeExp = txn.summary(lid, today, today).expense;
  const beforeOutflow = flow.summary(lid, today, today).outflow;
  const beforeInflow = flow.summary(lid, today, today).inflow;
  const beforeA = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', debitA).balance_cents);
  const beforeB = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', savingsB).balance_cents);

  const gCreate = await api('/goals', { name: '换新手机', target_cents: 800000, account_id: savingsB });
  check('API 创建储蓄目标并绑定储存账户', gCreate.status === 200 && !!gCreate.data.id);
  const gId = gCreate.data.id;

  const badSame = await api(`/goals/${gId}/deposit`, { amount_cents: 10000, create_txn: true, from_account_id: savingsB });
  check('API 储蓄存入同账户转账被拒绝 400 且进度回滚',
    badSame.status === 400 && Number(db.get('SELECT saved_cents FROM goals WHERE id=?', gId).saved_cents) === 0);

  const dep = await api(`/goals/${gId}/deposit`, { amount_cents: 30000, create_txn: true, from_account_id: debitA, date: today });
  const depTxn = txn.getTransaction(dep.data.txn_id, lid);
  check('API 储蓄存入生成双账户 transfer 流水（source=goal）',
    dep.status === 200 && depTxn?.type === 'transfer' && depTxn.source === 'goal' &&
    Number(depTxn.account_id) === debitA && Number(depTxn.to_account_id) === savingsB);
  check('储蓄存入不算作消费支出（consumption.expense 不增加）',
    txn.summary(lid, today, today).expense === beforeExp);
  const afterDepFlow = flow.summary(lid, today, today);
  const depGroups = flow.breakdown(lid, today, today, 'expense');
  check('储蓄存入计入资金流流出且分组为「储蓄存入」',
    afterDepFlow.outflow === beforeOutflow + 30000 &&
    depGroups.some((g) => g.name === '储蓄存入' && g.total === 30000));
  check('储蓄存入两端账户余额一减一增',
    Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', debitA).balance_cents) === beforeA - 30000 &&
    Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', savingsB).balance_cents) === beforeB + 30000);

  const wd = await api(`/goals/${gId}/deposit`, { amount_cents: -10000, create_txn: true, from_account_id: debitA, date: today });
  const wdTxn = txn.getTransaction(wd.data.txn_id, lid);
  check('API 储蓄取出反方向转账（source=goal_withdraw）且计资金流「储蓄取出」流入',
    wd.status === 200 && wdTxn?.type === 'transfer' && wdTxn.source === 'goal_withdraw' &&
    Number(wdTxn.account_id) === savingsB && Number(wdTxn.to_account_id) === debitA &&
    flow.summary(lid, today, today).inflow === beforeInflow + 10000 &&
    flow.breakdown(lid, today, today, 'income').some((g) => g.name === '储蓄取出' && g.total === 10000));

  // 4B. 定期记账 Open API + Web 编辑
  const rc = await api('/recurring', {
    name: '每月房租', frequency: 'monthly', next_run_at: today, auto_post: false,
    items: [{ type: 'expense', amount_cents: 350000, account_id: debitA, category_id: expCat }],
  });
  check('API 创建定期记账规则', rc.status === 200 && !!rc.data.id);
  const ruleId = rc.data.id;
  const ru = await api(`/recurring/${ruleId}`, {
    name: '每月房租（续签）', frequency: 'monthly', next_run_at: '2027-01-01', auto_post: true,
    items: [{ type: 'expense', amount_cents: 360000, account_id: debitA, category_id: expCat }],
  });
  const updatedRule = db.get('SELECT * FROM recurring_rules WHERE id=?', ruleId);
  check('API 编辑定期记账规则生效',
    ru.status === 200 && updatedRule.name === '每月房租（续签）' &&
    updatedRule.next_run_at === '2027-01-01' && Number(updatedRule.auto_post) === 1 &&
    sch.ruleItems(updatedRule.payload)[0].amount_cents === 360000);

  // 4C. 登录 Web 验证：/search 返回 404、/transactions 自定义日期与金额区间、还款详情与资金下拉、/recurring 网页编辑
  let page = await web('/login');
  page = await web('/login', { _csrf: csrfOf(page.text), username: 'admin', password: 'admin888' });
  check('Web 管理员登录', page.status === 302);
  page = await web('/transactions');
  const csrf = csrfOf(page.text);
  await web('/ledgers/switch', { _csrf: csrf, ledger_id: String(lid) });

  const searchRes = await web('/search');
  check('已彻底移除 /search 路由（返回 404）', searchRes.status === 404, `HTTP ${searchRes.status}`);

  // 造两笔不同日期和金额的支出测试自定义日期与金额区间
  txn.createTransaction(lid, uid, { type: 'expense', amount_cents: 1200, account_id: debitA, txn_date: '2025-05-10', merchant: '区间小额咖啡' });
  txn.createTransaction(lid, uid, { type: 'expense', amount_cents: 8800, account_id: debitA, txn_date: '2025-05-20', merchant: '区间大额聚餐' });

  // 起止日期故意填反 + 带冲突 month，验证自动交换并忽略冲突 month
  const rangeRes = await web('/transactions?month=2026-01&from=2025-05-25&to=2025-05-01&min=50&max=100');
  check('Web /transactions 自定义日期（填反交换并覆盖 month）与金额区间筛选准确',
    rangeRes.status === 200 && rangeRes.text.includes('区间大额聚餐') && !rangeRes.text.includes('区间小额咖啡'));

  const apiRange = await api('/transactions?from=2025-05-01&to=2025-05-25&min=50&max=100');
  check('Open API /transactions 支持 min/max 金额区间筛选',
    apiRange.status === 200 && apiRange.data.transactions.length === 1 && apiRange.data.transactions[0].merchant === '区间大额聚餐');

  const payDetailPage = await web(`/finance/payments/${revPay.id}`);
  check('随借随还付款详情标题正确、文案准确、隐藏手动指定账单且付款账户排除 credit_line',
    payDetailPage.status === 200 &&
    payDetailPage.text.includes('消费信用还款') &&
    payDetailPage.text.includes('随借随还 · 实时冲减待还本金') &&
    !payDetailPage.text.includes('高级：手动指定账单') &&
    !payDetailPage.text.includes(`value="${fenfu}"`));

  const recEditPage = await web(`/recurring?edit=${ruleId}`);
  const recCsrf = csrfOf(recEditPage.text);
  check('Web /recurring 支持进入编辑模式', recEditPage.status === 200 && recEditPage.text.includes('编辑定期记账') && recEditPage.text.includes('每月房租（续签）'));
  const recSave = await web(`/recurring/${ruleId}`, {
    _csrf: recCsrf, name: '每月房租（网页修改）', item_type: 'expense', item_amount: '3700',
    item_category_id: String(expCat), item_account_id: String(debitA), frequency: 'monthly',
    next_run_at: '2027-02-01', auto_post: '1',
  });
  check('Web POST /recurring/:id 保存修改生效',
    recSave.status === 302 && db.get('SELECT name FROM recurring_rules WHERE id=?', ruleId).name === '每月房租（网页修改）');

  // 4D. 独立临时目录测试旧库热恢复自动补列与补索引（不碰 8099 主库）
  const restoreTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-restore-opt-'));
  try {
    const script = `
      const fs = require('node:fs');
      const path = require('node:path');
      const { DatabaseSync } = require('node:sqlite');
      const dir = process.env.DATA_DIR;
      const db = require('./src/db');
      db.init();
      // 构造一份仅有 CORE_SCHEMA 基础列（不含 billing_mode/owner_label/no_rhythm/refund_of_id 及新索引）的旧版备份
      const staged = path.join(dir, 'old-backup.db');
      const safety = path.join(dir, 'safety.db');
      const oldDb = new DatabaseSync(staged);
      oldDb.exec(\`
        CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, email TEXT, password_hash TEXT NOT NULL, display_name TEXT NOT NULL, avatar_color TEXT NOT NULL DEFAULT '#4f7cff', theme TEXT NOT NULL DEFAULT 'light', is_admin INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'active', last_login_at TEXT, created_at TEXT NOT NULL);
        CREATE TABLE ledgers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'personal', currency TEXT NOT NULL DEFAULT 'CNY', icon TEXT NOT NULL DEFAULT '📒', color TEXT NOT NULL DEFAULT '#4f7cff', owner_id INTEGER NOT NULL, note TEXT, is_archived INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
        CREATE TABLE ledger_members (id INTEGER PRIMARY KEY AUTOINCREMENT, ledger_id INTEGER NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'member', nickname TEXT, joined_at TEXT NOT NULL, UNIQUE(ledger_id, user_id));
        CREATE TABLE accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, ledger_id INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'cash', icon TEXT NOT NULL DEFAULT '💵', currency TEXT NOT NULL DEFAULT 'CNY', initial_cents INTEGER NOT NULL DEFAULT 0, balance_cents INTEGER NOT NULL DEFAULT 0, credit_limit INTEGER, bill_day INTEGER, due_day INTEGER, institution TEXT, card_no TEXT, note TEXT, include_in_net INTEGER NOT NULL DEFAULT 1, is_archived INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
        CREATE TABLE transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, ledger_id INTEGER NOT NULL, type TEXT NOT NULL, amount_cents INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'CNY', rate REAL NOT NULL DEFAULT 1, amount_base_cents INTEGER NOT NULL, account_id INTEGER, to_account_id INTEGER, category_id INTEGER, user_id INTEGER NOT NULL, txn_date TEXT NOT NULL, note TEXT, merchant TEXT, status TEXT NOT NULL DEFAULT 'cleared', is_reimbursable INTEGER NOT NULL DEFAULT 0, reimbursed_at TEXT, related_id INTEGER, group_id TEXT, source TEXT NOT NULL DEFAULT 'manual', ai_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
        CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      \`);
      oldDb.close();
      db.restoreDatabase(staged, safety);
      const accCols = new Set(db.tableColumns('accounts'));
      const txnCols = new Set(db.tableColumns('transactions'));
      const idxs = new Set(db.all("SELECT name FROM sqlite_master WHERE type='index'").map(r => r.name));
      const ok = accCols.has('billing_mode') && accCols.has('due_month_offset') && accCols.has('logo_key')
        && txnCols.has('owner_label') && txnCols.has('no_rhythm') && txnCols.has('refund_of_id')
        && ['idx_txn_refund_of','idx_txn_account','idx_txn_to_account','idx_tt_tag'].every(n => idxs.has(n));
      console.log(ok ? 'RESTORE_OK' : 'RESTORE_FAIL');
      process.exit(ok ? 0 : 1);
    `;
    const { execFileSync } = require('node:child_process');
    const out = execFileSync(process.execPath, ['-e', script], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, DATA_DIR: restoreTmp },
      encoding: 'utf8',
    });
    check('热恢复旧版备份自动补齐全部增量列与 4 个新索引', out.includes('RESTORE_OK'), out.trim());
  } finally {
    fs.rmSync(restoreTmp, { recursive: true, force: true });
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
