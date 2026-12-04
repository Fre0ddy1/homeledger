'use strict';
/**
 * 回归：金融投资账户、证券/基金持仓与 0 点后自动日盈亏账单
 * 全部行情拉取通过注入 mock fetcher 离线完成，确保 CI 与本地 100% 稳定可重复。
 */
const path = require('node:path');
const crypto = require('node:crypto');

if (!process.env.DATA_DIR || path.resolve(process.env.DATA_DIR) === path.resolve('data')) {
  throw Error('仅允许隔离 DATA_DIR 运行');
}

const db = require('../src/db');
const txn = require('../src/lib/txn');
const flow = require('../src/lib/cashflow');
const sch = require('../src/lib/scheduler');
const auth = require('../src/lib/auth');
const quotes = require('../src/lib/market-quotes');
const inv = require('../src/lib/investments');

db.init();

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}

function makeResponse(body, { status = 200, encoding = 'utf8' } = {}) {
  const buf = Buffer.from(body, encoding);
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return buf.toString('utf8'); },
    async json() { return JSON.parse(buf.toString('utf8')); },
    async arrayBuffer() { return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); },
  };
}

function createMockFetcher(quoteMap) {
  return async (url) => {
    const u = String(url);
    if (u.includes('FundSearchAPI.ashx')) {
      const m = /key=([^&]+)/.exec(u);
      const code = m ? decodeURIComponent(m[1]) : '';
      const entry = quoteMap[`cn_fund:${code}`];
      if (!entry) return makeResponse(JSON.stringify({ Datas: [] }));
      return makeResponse(JSON.stringify({
        Datas: [{ CODE: code, NAME: entry.name, FundBaseInfo: { FTYPE: entry.ftype || '混合型-偏股' } }],
      }));
    }
    if (u.includes('api.fund.eastmoney.com/f10/lsjz')) {
      const m = /fundCode=([^&]+)/.exec(u);
      const code = m ? decodeURIComponent(m[1]) : '';
      const entry = quoteMap[`cn_fund:${code}`];
      if (!entry) return makeResponse(JSON.stringify({ Data: { LSJZList: [] } }));
      return makeResponse(JSON.stringify({
        Data: {
          LSJZList: [
            { FSRQ: entry.quote_date, DWJZ: String(entry.price), JZZZL: entry.change_pct != null ? String(entry.change_pct) : '' },
            ...(entry.prev_price != null ? [{ FSRQ: entry.prev_date || '2026-11-09', DWJZ: String(entry.prev_price) }] : []),
          ],
        },
      }));
    }
    if (u.includes('qt.gtimg.cn/q=')) {
      const sym = u.split('q=')[1].split('&')[0];
      const entry = quoteMap[`qt:${sym}`];
      if (!entry) return makeResponse(`v_pv_none_match="1";`);
      const parts = new Array(40).fill('');
      parts[1] = entry.name;
      parts[2] = entry.code;
      parts[3] = String(entry.price);
      parts[4] = String(entry.prev_price ?? entry.price);
      parts[30] = entry.ts || `${entry.quote_date.replaceAll('-', '')}150000`;
      parts[32] = String(entry.change_pct ?? 0);
      return makeResponse(`v_${sym}="${parts.join('~')}";`);
    }
    throw new Error('unexpected mock url: ' + u);
  };
}

const uid = db.get("SELECT id FROM users WHERE username='admin'").id;
const lid = Number(db.createDefaultLedger(uid, '投资持仓回归账本'));
const debitA = Number(db.run(
  "INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,created_at) VALUES(?,'招行储蓄卡','debit','🏦','CNY',5000000,5000000,?)",
  lid, db.nowStr()
).lastInsertRowid);
const creditA = Number(db.run(
  "INSERT INTO accounts(ledger_id,name,type,icon,currency,initial_cents,balance_cents,credit_limit,created_at) VALUES(?,'测试信用卡','credit','💳','CNY',0,0,2000000,?)",
  lid, db.nowStr()
).lastInsertRowid);

// 写入离线参考汇率，保证港股/美股折算本位币可预测
db.run("INSERT OR REPLACE INTO exchange_rates(base,quote,rate,noted_at,source) VALUES('CNY','HKD',1.08,'2026-11-10','manual')");
db.run("INSERT OR REPLACE INTO exchange_rates(base,quote,rate,noted_at,source) VALUES('CNY','USD',0.14,'2026-11-10','manual')");

const today = db.todayStr();
const expCat = db.get("SELECT id FROM categories WHERE is_system=1 AND kind='expense' AND parent_id IS NOT NULL LIMIT 1").id;
const budgetId = Number(db.run(
  `INSERT INTO budgets(ledger_id,name,scope,category_id,period,amount_cents,currency,trigger_type,alert_pct,is_active,created_at)
   VALUES(?,'总消费预算','total',NULL,'monthly',100000,'CNY','expense',80,1,?)`,
  lid, db.nowStr()
).lastInsertRowid);
const budgetRow = db.get('SELECT * FROM budgets WHERE id=?', budgetId);
const budgetRange = sch.budgetPeriodRange(budgetRow, new Date());

async function main() {
  // ---------- 1. 多标的挂在同一投资账户 & 账户策略边界 ----------
  const h1Res = inv.createHolding(lid, uid, {
    new_account_name: '支付宝基金',
    market: 'cn_fund',
    code: '005827',
    name: '易方达蓝筹精选混合',
    shares: 1000,
    cost_amount: '2000.00',
    last_price: '2.0000',
    last_price_date: '2026-11-10',
    sync_opening_adjust: true,
  });
  const investAccId = Number(h1Res.holding.account_id);
  check('建仓支持顺带新建 investment 账户并生成期初调整', investAccId > 0 && !!h1Res.txn_id);
  check('期初调整使投资账户余额等于期初市值 2000.00', Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents) === 200000);

  const h2Res = inv.createHolding(lid, uid, {
    account_id: investAccId,
    market: 'cn_fund',
    code: '000198',
    name: '天弘余额宝货币',
    valuation_mode: 'mmf',
    shares: 50000,
    cost_amount: '50000.00',
    sync_opening_adjust: true,
  });
  check('同一投资账户支持挂多只基金/证券', Number(h2Res.holding.account_id) === investAccId && h2Res.holding.valuation_mode === 'mmf');

  const hUsRes = inv.createHolding(lid, uid, {
    new_account_name: '港美股券商',
    market: 'us_stock',
    code: 'aapl',
    name: 'Apple Inc.',
    shares: 10,
    cost_amount: '2000.00',
    last_price: '210.00',
    last_price_date: '2026-11-10',
    auto_sync: 1,
  });
  const hkRes = inv.createHolding(lid, uid, {
    account_id: hUsRes.holding.account_id,
    market: 'hk_stock',
    code: '700',
    name: '腾讯控股',
    shares: 100,
    cost_amount: '40000.00',
    last_price: '420.00',
    last_price_date: '2026-11-10',
    auto_sync: 0,
  });
  const manualRes = inv.createHolding(lid, uid, {
    account_id: investAccId,
    market: 'manual',
    code: 'GOLD999',
    name: '积存金',
    shares: 20,
    cost_amount: '12000.00',
    last_price: '620.00',
    last_price_date: '2026-11-10',
  });
  check('港股 5 位补零与美股大写规范化', hkRes.holding.code === '00700' && hUsRes.holding.code === 'AAPL' && manualRes.holding.auto_sync === 0);

  let nonInvRejected = false;
  try {
    inv.createHolding(lid, uid, { account_id: debitA, market: 'cn_fund', code: '110011', shares: 100, cost_amount: '100' });
  } catch (e) { nonInvRejected = /投资账户/.test(e.message); }
  check('非投资账户禁止绑定证券/基金持仓', nonInvRejected);

  let pnlDebitRejected = false;
  let pnlCreditRejected = false;
  try {
    txn.createTransaction(lid, uid, { type: 'invest_pnl', amount_cents: 100, account_id: debitA, txn_date: today });
  } catch { pnlDebitRejected = true; }
  try {
    txn.createTransaction(lid, uid, { type: 'invest_pnl', amount_cents: 100, account_id: creditA, txn_date: today });
  } catch { pnlCreditRejected = true; }
  check('invest_pnl 仅允许用于投资账户（储蓄卡/信用卡均拒绝）', pnlDebitRejected && pnlCreditRejected);

  // ---------- 2. 行情解析器（公募/货基/A股ETF/港股/美股/手工） ----------
  const parserFetcher = createMockFetcher({
    'cn_fund:005827': { name: '易方达蓝筹精选混合', ftype: '混合型-偏股', quote_date: '2026-11-11', price: 2.1285, prev_price: 2.0, change_pct: 6.43 },
    'cn_fund:000198': { name: '天弘余额宝货币', ftype: '货币型', quote_date: '2026-11-11', price: 0.4200, change_pct: 0 },
    'qt:sh510300': { name: '300ETF', code: '510300', quote_date: '2026-11-11', price: 4.125, prev_price: 4.05, change_pct: 1.85 },
    'qt:hk00700': { name: 'TENCENT', code: '00700', quote_date: '2026-11-11', price: 430.0, prev_price: 420.0, change_pct: 2.38, ts: '2026/11/11 16:08:00' },
    'qt:usAAPL': { name: 'Apple', code: 'AAPL', quote_date: '2026-11-11', price: 215.5, prev_price: 210.0, change_pct: 2.62, ts: '2026-11-11 16:00:00' },
  });
  const qFund = await quotes.fetchQuote('cn_fund', '005827', { fetcher: parserFetcher });
  const qMmf = await quotes.fetchQuote('cn_fund', '000198', { fetcher: parserFetcher });
  const qEtf = await quotes.fetchQuote('cn_stock', '510300', { fetcher: parserFetcher });
  const qHk = await quotes.fetchQuote('hk_stock', '700', { fetcher: parserFetcher });
  const qUs = await quotes.fetchQuote('us_stock', 'aapl', { fetcher: parserFetcher });
  const qManual = await quotes.fetchQuote('manual', 'GOLD999', { fetcher: parserFetcher });
  check('行情解析器正确识别公募净值与货币基金 mmf', qFund.valuation_mode === 'nav' && qFund.price === 2.1285 && qMmf.valuation_mode === 'mmf' && qMmf.price === 0.42);
  check('行情解析器正确识别 A股ETF/港股/美股 与手工返回 null', qEtf.price === 4.125 && qHk.quote_date === '2026-11-11' && qUs.price === 215.5 && qManual === null);

  // ---------- 3. 自动同步日盈亏、幂等去重、亏损负值与口径隔离 ----------
  const balBeforeSync = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents);
  const s1 = await inv.syncHolding(lid, uid, h1Res.holding.id, { fetcher: parserFetcher });
  check('基金上涨日盈亏准确生成 +128.50 独立 invest_pnl 账单', !s1.skipped && s1.pnl_cents === 12850 && !!s1.txn_id);
  const s1Txn = db.get('SELECT * FROM transactions WHERE id=?', s1.txn_id);
  check('invest_pnl 账单字段与来源准确', s1Txn.type === 'invest_pnl' && s1Txn.source === 'investment_pnl' && Number(s1Txn.amount_cents) === 12850);

  const s1Dup = await inv.syncHolding(lid, uid, h1Res.holding.id, { fetcher: parserFetcher });
  check('同日重复同步严格幂等跳过，不生成重复账单', s1Dup.skipped && s1Dup.reason === 'already_synced' && s1Dup.txn_id === s1.txn_id);

  const sMmf = await inv.syncHolding(lid, uid, h2Res.holding.id, { fetcher: parserFetcher });
  check('货币基金按每万份收益计算日收益（50000 份 * 0.42/万 = 2.10 元）', !sMmf.skipped && sMmf.pnl_cents === 210 && !!sMmf.txn_id);

  const balAfterGain = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents);
  check('投资账户余额准确增加 +128.50 + 2.10 = +130.60', balAfterGain - balBeforeSync === 13060);

  // 亏损日盈亏（有符号负数）
  const lossFetcher = createMockFetcher({
    'cn_fund:005827': { name: '易方达蓝筹精选混合', ftype: '混合型-偏股', quote_date: '2026-11-12', price: 2.0785, prev_price: 2.1285, change_pct: -2.35 },
  });
  const sLoss = await inv.syncHolding(lid, uid, h1Res.holding.id, { fetcher: lossFetcher });
  check('基金下跌生成有符号负数 -50.00 invest_pnl 账单', !sLoss.skipped && sLoss.pnl_cents === -5000 && !!sLoss.txn_id);
  const balAfterLoss = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents);
  check('亏损后投资账户余额准确减少 50.00', balAfterGain - balAfterLoss === 5000);

  // 手工更正同日净值：先软删旧账单再建新账单，不重复累计
  const manualFix = inv.applyQuote(lid, uid, h1Res.holding.id, { quote_date: '2026-11-12', price: 2.0985 }, { source: 'manual' });
  const oldLossDeleted = !!db.get('SELECT deleted_at FROM transactions WHERE id=?', sLoss.txn_id).deleted_at;
  const balAfterFix = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents);
  check('手工覆盖同日净值自动软删旧盈亏并准确重算余额', oldLossDeleted && manualFix.pnl_cents === -3000 && balAfterGain - balAfterFix === 3000);

  // 口径隔离验证：投资盈亏绝不污染消费支出/收入、消费预算、日常现金流
  const consSummary = txn.summary(lid, '2026-01-01', '2026-12-31');
  const cfSummary = flow.summary(lid, '2026-01-01', '2026-12-31');
  check('invest_pnl 不污染日常消费收支与消费预算',
    consSummary.expense === 0 && consSummary.income === 0 && sch.budgetUsedInRange(budgetRow, budgetRange.start, budgetRange.end) === 0);
  check('invest_pnl 不污染日常现金流（仅真实买卖划转计现金流）', cfSummary.outflow === 0 && cfSummary.inflow === 0);

  // ---------- 4. 加仓买入 / 减仓卖出与现金流闭环 ----------
  const debitBeforeTrade = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', debitA).balance_cents);
  const invBeforeTrade = Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents);
  const buyRes = inv.tradeHolding(lid, uid, h1Res.holding.id, {
    side: 'buy', shares: 500, amount: '1050.00', funding_account_id: debitA, date: '2026-11-12', note: '定投加仓',
  });
  check('加仓买入更新份额与成本，并生成 invest_buy 资金划转',
    buyRes.holding.shares === 1500 && buyRes.holding.cost_cents === 305000 && !!buyRes.txn_id);
  check('买入后储蓄卡扣 1050、投资账户增 1050',
    Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', debitA).balance_cents) === debitBeforeTrade - 105000 &&
    Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents) === invBeforeTrade + 105000);

  const sellRes = inv.tradeHolding(lid, uid, h1Res.holding.id, {
    side: 'sell', shares: 300, amount: '660.00', funding_account_id: debitA, date: '2026-11-12', note: '止盈部分',
  });
  check('减仓卖出按比例扣减份额与成本，并生成 transfer 回款流水',
    sellRes.holding.shares === 1200 && sellRes.holding.cost_cents === Math.round(305000 * (1200 / 1500)) && !!sellRes.txn_id);
  check('卖出后储蓄卡回流 660、投资账户减 660',
    Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', debitA).balance_cents) === debitBeforeTrade - 105000 + 66000 &&
    Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', investAccId).balance_cents) === invBeforeTrade + 105000 - 66000);

  const cfAfterTrade = flow.summary(lid, '2026-11-01', '2026-11-30');
  const consAfterTrade = txn.summary(lid, '2026-11-01', '2026-11-30');
  check('现金流准确记录投资转入 1050 与投资转回 660，消费收支仍为 0',
    cfAfterTrade.outflow === 105000 && cfAfterTrade.inflow === 66000 && consAfterTrade.expense === 0 && consAfterTrade.income === 0);

  // ---------- 5. 每日 00:15 后定时自动同步 + 站内通知去重 ----------
  const earlyRes = await inv.runScheduledSync({ now: new Date('2026-11-13T00:05:00'), fetcher: parserFetcher, forceWindow: false });
  check('00:15 之前调度器自动跳过等待官方净值落库', earlyRes.skippedWindow === true && earlyRes.checked === 0);

  // 清空 last_sync_at 模拟跨日 00:20 触发
  db.run('UPDATE investment_holdings SET last_sync_at = NULL WHERE ledger_id = ?', lid);
  const autoFetcher = createMockFetcher({
    'cn_fund:005827': { name: '易方达蓝筹精选混合', ftype: '混合型-偏股', quote_date: '2026-11-13', price: 2.1500, change_pct: 2.45 },
    'cn_fund:000198': { name: '天弘余额宝货币', ftype: '货币型', quote_date: '2026-11-13', price: 0.4100, change_pct: 0 },
    'qt:usAAPL': { name: 'Apple', code: 'AAPL', quote_date: '2026-11-13', price: 218.0, prev_price: 210.0, change_pct: 3.81 },
  });
  const afterMidnight = await inv.runScheduledSync({ now: new Date('2026-11-13T00:20:00'), fetcher: autoFetcher, forceWindow: false });
  check('00:20 定时任务自动同步 3 只 auto_sync=1 持仓并跳过 manual/auto_sync=0',
    afterMidnight.checked === 3 && afterMidnight.updated === 3 && afterMidnight.failed === 0,
    JSON.stringify(afterMidnight));

  const notifCount = Number(db.get("SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND title LIKE '投资日盈亏已同步%'", uid).c);
  check('定时同步生成投资日盈亏站内通知', notifCount === 1);

  const secondAuto = await inv.runScheduledSync({ now: new Date('2026-11-13T00:25:00'), fetcher: autoFetcher, forceWindow: false });
  check('同日短时间重复调度不重复抓取也不重复发通知', secondAuto.updated === 0 &&
    Number(db.get("SELECT COUNT(*) AS c FROM notifications WHERE user_id=? AND title LIKE '投资日盈亏已同步%'", uid).c) === 1);

  // ---------- 6. 组合汇总与外币折算 ----------
  const pf = inv.portfolio(lid);
  check('portfolio 汇总包含外币折算与最近同步记录',
    pf.summary.holding_count === 5 && pf.summary.account_count === 2 && pf.recentQuotes.length >= 5 && pf.summary.market_value_base_cents > 0);

  // ---------- 7. Open API & RBAC & 网页端到端验证（端口 8099） ----------
  const writerToken = 'hl_inv_w_' + crypto.randomBytes(8).toString('hex');
  db.run('INSERT INTO api_tokens(user_id,ledger_id,name,token_hash,token_tail,created_at) VALUES(?,?,?,?,?,?)',
    uid, lid, '投资写令牌', crypto.createHash('sha256').update(writerToken).digest('hex'), 'invw', db.nowStr());

  const viewerId = Number(db.run(
    "INSERT INTO users(username,password_hash,display_name,status,created_at) VALUES('inv_viewer',?,'投资只读','active',?)",
    auth.hashPassword('testpass123'), db.nowStr()
  ).lastInsertRowid);
  db.run("INSERT INTO ledger_members(ledger_id,user_id,role,joined_at) VALUES(?,?,'viewer',?)", lid, viewerId, db.nowStr());
  const viewerToken = 'hl_inv_r_' + crypto.randomBytes(8).toString('hex');
  db.run('INSERT INTO api_tokens(user_id,ledger_id,name,token_hash,token_tail,created_at) VALUES(?,?,?,?,?,?)',
    viewerId, lid, '投资只读令牌', crypto.createHash('sha256').update(viewerToken).digest('hex'), 'invr', db.nowStr());

  async function api(tok, p, body) {
    const res = await fetch('http://127.0.0.1:8099/api/open' + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  }

  const rViewerGet = await api(viewerToken, '/investments');
  const rViewerPost = await api(viewerToken, '/investments/holdings', { account_id: investAccId, market: 'manual', code: 'V1', shares: 1, cost_amount: '10' });
  check('Open API 只读成员可读取 /investments 但写入返回 403',
    rViewerGet.status === 200 && rViewerGet.data.ok && rViewerGet.data.holdings.length === 5 && rViewerPost.status === 403);

  const rCreate = await api(writerToken, '/investments/holdings', {
    account_id: investAccId, market: 'manual', code: 'BANK001', name: '招行朝朝宝', shares: 1000, cost_amount: '1000', last_price: '1.0000', last_price_date: '2026-11-10',
  });
  const createdId = rCreate.data?.holding?.id;
  check('Open API POST /investments/holdings 创建持仓成功', rCreate.status === 200 && rCreate.data.ok && createdId > 0);

  const rQuote = await api(writerToken, `/investments/holdings/${createdId}/quote`, { quote_date: '2026-11-11', price: 1.015 });
  check('Open API POST /investments/holdings/:id/quote 手工净值生成盈亏账单',
    rQuote.status === 200 && rQuote.data.ok && rQuote.data.pnl_cents === 1500 && !!rQuote.data.txn_id);

  const rUpdate = await api(writerToken, `/investments/holdings/${createdId}`, { name: '招行朝朝宝升级版' });
  check('Open API POST /investments/holdings/:id 更新持仓成功', rUpdate.status === 200 && rUpdate.data.holding.name === '招行朝朝宝升级版');

  const rDel = await api(writerToken, `/investments/holdings/${createdId}/delete`, {});
  check('Open API POST /investments/holdings/:id/delete 删除持仓成功', rDel.status === 200 && rDel.data.deleted === createdId);

  // Web 端登录 + 页面渲染验证（含负盈亏无 -- 双负号）
  const cookieJar = [];
  async function webFetch(p, opts = {}) {
    const res = await fetch('http://127.0.0.1:8099' + p, {
      redirect: 'manual',
      ...opts,
      headers: { ...(opts.headers || {}), ...(cookieJar.length ? { cookie: cookieJar.join('; ') } : {}) },
    });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const kv = sc.split(';')[0];
      const k = kv.split('=')[0];
      const idx = cookieJar.findIndex((c) => c.startsWith(k + '='));
      if (idx >= 0) cookieJar[idx] = kv; else cookieJar.push(kv);
    }
    return { status: res.status, headers: res.headers, text: await res.text() };
  }

  const loginPage = await webFetch('/login');
  const csrf = /name="_csrf"\s+value="([^"]+)"/.exec(loginPage.text)?.[1] || '';
  const loginRes = await webFetch('/login', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: csrf, username: 'admin', password: 'admin888' }).toString(),
  });
  check('Web 登录成功', loginRes.status === 302);

  // 切换到投资测试账本
  const dash = await webFetch('/');
  const dashCsrf = /name="_csrf"\s+value="([^"]+)"/.exec(dash.text)?.[1] || csrf;
  await webFetch('/ledgers/switch', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ _csrf: dashCsrf, ledger_id: String(lid) }).toString(),
  });

  const invPage = await webFetch('/investments');
  check('Web GET /investments 渲染 200 且含持仓与盈亏表',
    invPage.status === 200 && invPage.text.includes('易方达蓝筹精选混合') && invPage.text.includes('天弘余额宝货币') && invPage.text.includes('最近净值同步与日盈亏账单'));

  const txnPage = await webFetch('/transactions?from=2026-11-01&to=2026-11-30');
  check('Web /transactions 正确展示投资盈亏负值且无 -- 双负号',
    txnPage.status === 200 && txnPage.text.includes('日盈亏') && !txnPage.text.includes('--¥') && !txnPage.text.includes('- -¥'));

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
