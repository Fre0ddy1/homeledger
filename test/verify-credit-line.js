'use strict';
if (!process.env.DATA_DIR) throw Error('需要隔离 DATA_DIR');
const crypto = require('node:crypto');
const db = require('../src/db');
const txn = require('../src/lib/txn');
const cashflow = require('../src/lib/cashflow');
const importers = require('../src/lib/importers');
const cards = require('../src/lib/finance/cards');

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' :: ' + extra : ''));
  ok ? pass++ : fail++;
};

const uid = db.get("SELECT id FROM users WHERE username='admin'").id;
const lid = 1;
const cashId = db.get("SELECT id FROM accounts WHERE ledger_id=? AND type='cash'", lid).id;
const token = 'hl_credit_line_verify';
db.run(
  "INSERT INTO api_tokens(user_id,ledger_id,name,token_hash,token_tail,created_at)VALUES(?,?,'消费信用测试',?,'cl01',?)",
  uid, lid, crypto.createHash('sha256').update(token).digest('hex'), db.nowStr()
);

async function api(path, body) {
  const r = await fetch('http://127.0.0.1:8099/api/open' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, data: await r.json() };
}

let cookie = '';
async function page(path, form) {
  const r = await fetch('http://127.0.0.1:8099' + path, {
    method: form ? 'POST' : 'GET',
    redirect: 'manual',
    headers: { cookie, ...(form ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form) : undefined,
  });
  if (r.headers.getSetCookie().length) cookie = r.headers.getSetCookie().map((s) => s.split(';')[0]).join('; ');
  return { status: r.status, html: await r.text() };
}

(async () => {
  const login = await page('/login');
  const csrf = login.html.match(/name="_csrf"\s+value="([^"]+)"/)[1];
  await page('/login', { _csrf: csrf, username: 'admin', password: 'admin888' });
  const accPage = await page('/accounts');
  const accCsrf = accPage.html.match(/name="_csrf"\s+value="([^"]+)"/)[1];

  // 1. Web 创建花呗（账单制 + 正数期初欠款 + 同月还款偏移0 + 自动开启账单管理）
  const createHuabei = await page('/accounts', {
    _csrf: accCsrf,
    name: '支付宝花呗',
    type: 'credit_line',
    icon: '⚡',
    currency: 'CNY',
    initial_debt: '500.00',
    credit_limit: '30000.00',
    billing_mode: 'statement',
    bill_day: '1',
    due_day: '9',
    due_month_offset: '0',
    institution: '蚂蚁消费金融',
    include_in_net: '1',
    auto_enable_billing: '1',
  });
  const huabei = db.get("SELECT * FROM accounts WHERE ledger_id=? AND name='支付宝花呗'", lid);
  const huabeiProfile = huabei && db.get('SELECT * FROM credit_profiles WHERE ledger_id=? AND account_id=?', lid, huabei.id);
  check('网页创建花呗：正数欠款自动按负负债存入且自动开启同月账期', createHuabei.status === 302 && huabei && huabei.type === 'credit_line' && Number(huabei.initial_cents) === -50000 && Number(huabei.balance_cents) === -50000 && Number(huabei.credit_limit) === 3000000 && huabeiProfile && Number(huabeiProfile.due_month_offset) === 0);

  // 2. Open API 创建微信分付（随借随还 revolving 模式）
  const createFenfu = await api('/accounts', {
    name: '微信分付',
    type: 'credit_line',
    billing_mode: 'revolving',
    credit_limit: 10000,
    initial_debt: 200,
    institution: '财付通',
  });
  const fenfuId = createFenfu.data.id;
  check('Open API 创建随借随还微信分付', createFenfu.status === 200 && createFenfu.data.type === 'credit_line' && createFenfu.data.billing_mode === 'revolving');

  // 3. 花呗消费 + 部分退款 + 可用额度/使用率/总负债/净资产核算
  const today = db.todayStr();
  const spendHuabei = await api('/transactions', { type: 'expense', amount: 1000, account_id: huabei.id, date: today, merchant: '山姆' });
  check('花呗支持普通消费记账', spendHuabei.status === 200);
  const refundHuabei = await api('/transactions/' + spendHuabei.data.id + '/refund', { amount: 300, date: today });
  check('花呗消费支持部分退款并自动冲减待还', refundHuabei.status === 200);

  // 花呗应为：期初 -500 - 1000 + 300 = -1200 元（-120000 分），可用 28800 元，使用率 4%
  const ov = txn.accountOverview(lid);
  const hbOv = ov.accounts.find((a) => Number(a.id) === Number(huabei.id));
  const ffOv = ov.accounts.find((a) => Number(a.id) === Number(fenfuId));
  check('花呗待还/可用额度/使用率计算精确', hbOv && hbOv.used_cents === 120000 && hbOv.available_cents === 2880000 && hbOv.utilization_pct === 4);
  check('微信分付随借随还待还/可用额度计算精确', ffOv && ffOv.used_cents === 20000 && ffOv.available_cents === 980000 && ffOv.billing_mode === 'revolving');
  check('账本总负债与信用汇总包含花呗和微信分付', ov.liabilities >= 140000 && ov.creditSummary.used_cents === 140000 && ov.creditSummary.credit_line_count === 2 && ov.creditSummary.limit_cents === 4000000 && ov.creditSummary.available_cents === 3860000);

  // 4. 账户资格校验：普通转账拒绝 credit_line，必须走统一还款入口
  const badTransfer = await api('/transactions', { type: 'transfer', amount: 100, account_id: cashId, to_account_id: huabei.id, date: today });
  check('普通转账拒绝直接转入花呗（引导走统一还款）', badTransfer.status === 400);

  // 5. 统一还款选项包含花呗（账单制）和微信分付（随借随还）
  const opts = await api('/finance/repayment-options');
  const optIds = (opts.data.targets || []).map((t) => t.target_id);
  check('统一还款对象同时包含账单制花呗与随借随还微信分付', opts.status === 200 && optIds.includes(huabei.id) && optIds.includes(fenfuId));

  // 6. 还款花呗 & 还款微信分付（含按日利息 3.50 元）
  const payHb = await api('/finance/repayments', { target_kind: 'card', target_id: huabei.id, account_id: cashId, amount_cents: 120000, date: today, operation_key: 'cl-pay-hb' });
  const payFf = await api('/finance/repayments', { target_kind: 'card', target_id: fenfuId, account_id: cashId, amount_cents: 20000, interest_cents: 350, date: today, operation_key: 'cl-pay-ff' });
  check('花呗统一还款清零待还并恢复全额可用', payHb.status === 200 && Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', huabei.id).balance_cents) === 0);
  check('微信分付随借随还还款清零本金并记录实际利息支出', payFf.status === 200 && Number(db.get('SELECT balance_cents FROM accounts WHERE id=?', fenfuId).balance_cents) === 0 && payFf.data.interest_cents === 350);

  // 7. 资金流口径将 credit_line 还款归为「信用账单还款」且不重复计消费支出
  const cfOut = cashflow.breakdown(lid, today, today, 'expense');
  const clRepayGroup = cfOut.find((g) => g.name === '信用账单还款');
  check('资金流将花呗/分付还款归类为「信用账单还款」且金额等于本金和', clRepayGroup && Number(clRepayGroup.total) === 140000);

  // 8. 账单导入自动将「京东白条」「美团月付」「抖音月付」识别为 credit_line（而非 virtual）
  const imp = importers.importRecords({
    ledgerId: lid,
    userId: uid,
    records: [
      { type: 'expense', amount_cents: 8800, txn_date: today, account_hint: '京东白条', merchant: '京东自营', note: '白条消费', text: '京东白条' },
      { type: 'expense', amount_cents: 3200, txn_date: today, account_hint: '美团月付', merchant: '美团外卖', note: '月付消费', text: '美团月付' },
    ],
    autoCreateAccount: true,
    defaultAccountId: cashId,
    source: 'generic',
    fileName: 'credit-line.csv',
  });
  const baitiao = db.get("SELECT * FROM accounts WHERE ledger_id=? AND name='京东白条'", lid);
  const meituan = db.get("SELECT * FROM accounts WHERE ledger_id=? AND name='美团月付'", lid);
  check('账单导入自动将京东白条与美团月付建为 credit_line 负债账户', imp.imported === 2 && baitiao && baitiao.type === 'credit_line' && meituan && meituan.type === 'credit_line');

  // 9. Open API GET /accounts 返回 credit_summary 与独立 credit_line 字段；页面保持消费信用与信用卡独立分组
  const apiAcc = await api('/accounts');
  const htmlAfter = (await page('/accounts')).html;
  check('Open API GET /accounts 返回 credit_summary 与完整信用指标', apiAcc.status === 200 && apiAcc.data.credit_summary && apiAcc.data.accounts.some((a) => a.type === 'credit_line' && a.billing_mode === 'revolving'));
  check('账户管理页保持消费信用(#account-type-credit_line)与信用卡(#account-type-credit)独立分组', htmlAfter.includes('id="account-type-credit_line"') && htmlAfter.includes('id="account-type-credit"'));

  // 10. 随借随还详情页可正常渲染（不报缺少账期错误）
  const fenfuDetailPage = await page('/finance/cards/' + fenfuId);
  check('随借随还信用账户详情页正常打开且展示随借随还标识', fenfuDetailPage.status === 200 && fenfuDetailPage.html.includes('随借随还'));

  console.log(`\n=== 消费信用账户测试：${pass} 通过 / ${fail} 失败 ===`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
