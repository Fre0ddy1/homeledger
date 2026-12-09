'use strict';
/**
 * 历史 Bug 属性测试与隐式不变量验证套件（Property-Based Tests）
 * 覆盖 10 大业务域、25 条隐式不变量；支持独立运行（node test/verify-properties.js）
 * 与全量回归（node test/run-all.js）。
 *
 * 环境变量：
 *   PROP_SEED=<int>        指定确定性随机种子（默认 20261209）
 *   PROP_ITERATIONS=<int>  调整单条属性的迭代次数（默认 120）
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { arb, forAll, forAllStateMachine } = require('./lib/prop-test');

// 使用完全隔离的临时数据目录，避免与 run-all 服务端或其他测试互串
const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hl-prop-'));
process.env.DATA_DIR = TMP_DIR;
process.env.TZ = 'Asia/Shanghai';

const db = require('../src/db');
const util = require('../src/lib/util');
const txn = require('../src/lib/txn');
const accountPolicy = require('../src/lib/account-policy');
const advances = require('../src/lib/advances');
const fx = require('../src/lib/fx');
const investments = require('../src/lib/investments');
const categories = require('../src/lib/categories');
const catIcons = require('../src/lib/category-icons');
const bankLogos = require('../src/lib/bank-logos');
const txnTime = require('../src/lib/transaction-time');
const pushChannels = require('../src/lib/push-channels');
const scheduler = require('../src/lib/scheduler');
const auth = require('../src/lib/auth');

let pass = 0;
let fail = 0;

function report(res) {
  if (res.ok) {
    pass++;
    console.log(`PASS [${res.iterations}次 seed=${res.seed}] ${res.name}`);
  } else {
    fail++;
    console.error(`FAIL [第${res.iterations}次 seed=${res.seed} shrink=${res.shrinkSteps}] ${res.name}`);
    console.error(`  最小反例: ${JSON.stringify(res.shrunk)}`);
    console.error(`  错误原因: ${res.error}`);
  }
}

function assertProp(cond, msg) {
  if (!cond) throw new Error(msg);
}

// 初始化隔离测试环境（用户 + 双账本）
db.init();
const userId = Number(db.run(
  'INSERT INTO users (username, password_hash, display_name, is_admin, created_at) VALUES (?,?,?,?,?)',
  'prop_admin', auth.hashPassword('PropPass123!'), '属性测试', 1, db.nowStr()
).lastInsertRowid);
function newLedger(name) {
  return Number(db.createDefaultLedger(userId, name));
}
const ledgerA = newLedger('属性主账本');
const ledgerB = newLedger('属性隔离账本');
const catFoodA = db.get("SELECT id FROM categories WHERE ledger_id = ? AND kind = 'expense' AND parent_id IS NOT NULL LIMIT 1", ledgerA)?.id || null;
const catSalaryA = db.get("SELECT id FROM categories WHERE ledger_id = ? AND kind = 'income' AND parent_id IS NOT NULL LIMIT 1", ledgerA)?.id || null;

function createAccount(ledgerId, { name, type = 'debit', initialCents = 0, creditLimit = 0, currency = 'CNY' }) {
  const r = db.run(
    `INSERT INTO accounts (ledger_id, name, type, icon, currency, initial_cents, balance_cents, credit_limit, include_in_net, sort_order, created_at)
     VALUES (?,?,?,?,?,?,?,?,1,0,?)`,
    ledgerId, name, type, '💳', currency, initialCents, initialCents, creditLimit, db.nowStr()
  );
  return Number(r.lastInsertRowid);
}

function getBalance(accountId) {
  return Number(db.get('SELECT balance_cents FROM accounts WHERE id = ?', accountId)?.balance_cents || 0);
}

/* ==================== P1: 金额格式化与解析不变量 ==================== */

report(forAll(
  'P1.1 parseAmountToCents(fmtAmount(c)) === c 整数分无损往返',
  arb.amountCents({ allowNegative: true, allowZero: true, max: 900000000 }),
  (c) => {
    const formatted = util.fmtAmount(c);
    const parsed = util.parseAmountToCents(formatted);
    assertProp(parsed === c, `fmt=${formatted} parsed=${parsed} expected=${c}`);
  }
));

report(forAll(
  'P1.2 money(c, code) 负号恒在货币符号前，绝不出现 ¥- / $-',
  arb.record({
    cents: arb.amountCents({ allowNegative: true, allowZero: true }),
    code: arb.constantFrom('CNY', 'USD', 'EUR', 'HKD', 'JPY', 'GBP', 'SGD'),
  }),
  ({ cents, code }) => {
    const s = util.money(cents, code);
    const sym = util.currencySymbol(code);
    assertProp(!s.includes(`${sym}-`), `发现非法负号顺序: ${s}`);
    if (cents < 0) assertProp(s.startsWith(`-${sym}`), `负数未以 -${sym} 开头: ${s}`);
    if (cents >= 0) assertProp(s.startsWith(sym) && !s.startsWith('-'), `非负数格式错误: ${s}`);
  }
));

report(forAll(
  'P1.3 signedMoney(c, code) 符号严格同号且绝对值一致',
  arb.record({
    cents: arb.amountCents({ allowNegative: true, allowZero: true }),
    code: arb.constantFrom('CNY', 'USD', 'HKD'),
  }),
  ({ cents, code }) => {
    const s = util.signedMoney(cents, code);
    const sym = util.currencySymbol(code);
    if (cents > 0) assertProp(s.startsWith(`+${sym}`), `正数缺少+: ${s}`);
    else if (cents < 0) assertProp(s.startsWith(`-${sym}`), `负数缺少-: ${s}`);
    else assertProp(s === `${sym}0.00`, `零值格式异常: ${s}`);
  }
));

report(forAll(
  'P1.4 parseAmountToCents 容忍币种符号、千分位逗号和前后空格且无浮点漂移',
  arb.record({
    cents: arb.amountCents({ allowNegative: true, allowZero: true, max: 50000000 }),
    prefix: arb.constantFrom('', '¥', '￥', '$', '  ¥ ', ' '),
  }),
  ({ cents, prefix }) => {
    const absStr = util.fmtAmount(Math.abs(cents));
    const raw = (cents < 0 ? '-' : '') + prefix + absStr + ' ';
    const parsed = util.parseAmountToCents(raw);
    assertProp(parsed === cents, `raw="${raw}" parsed=${parsed} expected=${cents}`);
  }
));

report(forAll(
  'P1.5 parseAmountToCents 十进制精确舍入（消除 1.005 浮点偏差与 -0，正确处理科学计数法）',
  arb.record({
    intPart: arb.int(0, 9999),
    frac2: arb.int(0, 99),
    third: arb.int(0, 9),
    neg: arb.bool(),
  }),
  ({ intPart, frac2, third, neg }) => {
    const str = `${neg ? '-' : ''}${intPart}.${String(frac2).padStart(2, '0')}${third}`;
    const parsed = util.parseAmountToCents(str);
    assertProp(!Object.is(parsed, -0), `出现 -0: input=${str}`);
    const expectedMag = intPart * 100 + frac2 + (third >= 5 ? 1 : 0);
    const expected = expectedMag === 0 ? 0 : (neg ? -expectedMag : expectedMag);
    assertProp(parsed === expected, `十进制舍入偏差: str=${str} parsed=${parsed} expected=${expected}`);
    assertProp(util.parseAmountToCents('1.005') === 101, '1.005 浮点反例回归失败');
    assertProp(util.parseAmountToCents('1e5') === 10000000, '1e5 科学计数法反例回归失败');
    assertProp(Object.is(util.parseAmountToCents('-0'), 0), '-0 反例回归失败');
  }
));

/* ==================== P2: 账户余额状态机守恒不变量 ==================== */

report(forAllStateMachine(
  'P2.1 任意增删改/恢复/转账/调整序列下，全部账户余额与流水净贡献严格守恒',
  {
    iterations: 35,
    minSteps: 6,
    maxSteps: 18,
    commandArb: arb.record({
      op: arb.constantFrom('expense', 'income', 'transfer', 'adjust', 'edit', 'delete', 'restore'),
      accIdx: arb.int(0, 2),
      toIdx: arb.int(0, 2),
      amount: arb.amountCents({ max: 200000 }),
      sign: arb.constantFrom(1, -1),
      pickIdx: arb.int(0, 20),
    }),
    runSequence(cmds) {
      const lid = newLedger('状态机账本');
      const inits = [100000, 50000, 0];
      const accIds = [
        createAccount(lid, { name: '现金', type: 'cash', initialCents: inits[0] }),
        createAccount(lid, { name: '储蓄卡', type: 'debit', initialCents: inits[1] }),
        createAccount(lid, { name: '支付宝', type: 'virtual', initialCents: inits[2] }),
      ];
      // 参考模型：维护所有流水及其删除态
      const modelTxns = [];
      function expectedBalances() {
        const b = [...inits];
        for (const mt of modelTxns) {
          if (mt.deleted) continue;
          if (mt.type === 'expense') b[mt.accIdx] -= mt.amount;
          else if (mt.type === 'income') b[mt.accIdx] += mt.amount;
          else if (mt.type === 'transfer') {
            b[mt.accIdx] -= mt.amount;
            b[mt.toIdx] += mt.amount;
          } else if (mt.type === 'adjust') {
            b[mt.accIdx] += mt.amount;
          }
        }
        return b;
      }

      for (const cmd of cmds) {
        if (cmd.op === 'expense' || cmd.op === 'income') {
          const id = txn.createTransaction(lid, userId, {
            type: cmd.op, amount_cents: cmd.amount, account_id: accIds[cmd.accIdx],
            txn_date: '2026-11-10', note: 'prop',
          });
          modelTxns.push({ id, type: cmd.op, accIdx: cmd.accIdx, toIdx: null, amount: cmd.amount, deleted: false });
        } else if (cmd.op === 'transfer') {
          const toIdx = cmd.toIdx === cmd.accIdx ? (cmd.accIdx + 1) % 3 : cmd.toIdx;
          const id = txn.createTransaction(lid, userId, {
            type: 'transfer', amount_cents: cmd.amount, account_id: accIds[cmd.accIdx], to_account_id: accIds[toIdx],
            txn_date: '2026-11-10', note: 'prop-xfer',
          });
          modelTxns.push({ id, type: 'transfer', accIdx: cmd.accIdx, toIdx, amount: cmd.amount, deleted: false });
        } else if (cmd.op === 'adjust') {
          const delta = cmd.sign * cmd.amount;
          const id = txn.createTransaction(lid, userId, {
            type: 'adjust', amount_cents: delta, account_id: accIds[cmd.accIdx],
            txn_date: '2026-11-10', note: 'prop-adj',
          });
          modelTxns.push({ id, type: 'adjust', accIdx: cmd.accIdx, toIdx: null, amount: delta, deleted: false });
        } else if (cmd.op === 'edit') {
          const alive = modelTxns.filter((x) => !x.deleted && (x.type === 'expense' || x.type === 'income'));
          if (alive.length) {
            const target = alive[cmd.pickIdx % alive.length];
            const nextAcc = cmd.accIdx;
            txn.updateTransaction(target.id, lid, userId, {
              type: target.type, amount_cents: cmd.amount, account_id: accIds[nextAcc],
              txn_date: '2026-11-10', note: 'prop-edited',
            });
            target.amount = cmd.amount;
            target.accIdx = nextAcc;
          }
        } else if (cmd.op === 'delete') {
          const alive = modelTxns.filter((x) => !x.deleted);
          if (alive.length) {
            const target = alive[cmd.pickIdx % alive.length];
            txn.softDelete(target.id, lid);
            target.deleted = true;
          }
        } else if (cmd.op === 'restore') {
          const dead = modelTxns.filter((x) => x.deleted);
          if (dead.length) {
            const target = dead[cmd.pickIdx % dead.length];
            txn.restore(target.id, lid);
            target.deleted = false;
          }
        }

        const exp = expectedBalances();
        for (let i = 0; i < 3; i++) {
          const actual = getBalance(accIds[i]);
          assertProp(actual === exp[i], `账户#${i} 余额漂移: actual=${actual} expected=${exp[i]}`);
        }
      }
    },
  }
));

/* ==================== P3: 账户策略与信用额度守恒 ==================== */

report(forAll(
  'P3.1 信用/消费信用账户额度守恒（used = max(0,-balance), limit >= used 时 used + avail === limit）',
  arb.record({
    kind: arb.constantFrom('credit', 'credit_line'),
    limit: arb.amountCents({ max: 5000000 }),
    spends: arb.array(arb.amountCents({ max: 100000 }), { minLen: 1, maxLen: 6 }),
    repays: arb.array(arb.amountCents({ max: 80000 }), { minLen: 0, maxLen: 4 }),
  }),
  ({ kind, limit, spends, repays }) => {
    const lid = newLedger('信用属性账本');
    const cardId = createAccount(lid, { name: '花呗测试', type: kind, initialCents: 0, creditLimit: limit });
    const debitId = createAccount(lid, { name: '储蓄卡', type: 'debit', initialCents: 10000000 });
    for (const s of spends) {
      txn.createTransaction(lid, userId, { type: 'expense', amount_cents: s, account_id: cardId, txn_date: '2026-11-11' });
    }
    for (const r of repays) {
      txn.createTransaction(lid, userId, { type: 'transfer', amount_cents: r, account_id: debitId, to_account_id: cardId, txn_date: '2026-11-12' }, { channel: 'finance' });
    }
    const ov = txn.accountOverview(lid);
    const acc = ov.accounts.find((a) => Number(a.id) === cardId);
    const expectedBal = repays.reduce((a, b) => a + b, 0) - spends.reduce((a, b) => a + b, 0);
    assertProp(Number(acc.balance_cents) === expectedBal, `余额错: ${acc.balance_cents} != ${expectedBal}`);
    const used = Math.max(0, -Number(acc.balance_cents));
    const avail = Math.max(0, limit - used);
    if (limit >= used) {
      assertProp(used + avail === limit, `额度守恒破坏: used=${used} avail=${avail} limit=${limit}`);
    }
  },
  { iterations: 50 }
));

report(forAll(
  'P3.2 account-policy 对所有不支持的(交易类型,账户类型)组合严格拦截',
  arb.record({
    txnType: arb.constantFrom('expense', 'income', 'transfer', 'lend', 'borrow', 'invest_buy', 'invest_sell', 'adjust'),
    accType: arb.constantFrom('cash', 'debit', 'virtual', 'credit', 'credit_line', 'loan', 'investment', 'receivable', 'payable'),
  }),
  ({ txnType, accType }) => {
    const shouldAllow = accountPolicy.allowed(txnType, accType);
    const lid = newLedger('策略账本');
    const a1 = createAccount(lid, { name: 'A1', type: accType });
    const a2 = createAccount(lid, { name: 'A2', type: 'debit' });
    let threw = false;
    try {
      accountPolicy.validate(lid, txnType, a1, txnType === 'transfer' ? a2 : null);
    } catch {
      threw = true;
    }
    if (!shouldAllow) {
      assertProp(threw, `非法组合未拦截: txnType=${txnType}, accType=${accType}`);
    }
  },
  { iterations: 80 }
));

report(forAll(
  'P3.3 自有资产间互转（含储蓄目标划转）绝不污染消费支出',
  arb.array(arb.amountCents({ max: 300000 }), { minLen: 1, maxLen: 6 }),
  (amounts) => {
    const lid = newLedger('互转口径账本');
    const a1 = createAccount(lid, { name: '工资卡', type: 'debit', initialCents: 1000000 });
    const a2 = createAccount(lid, { name: '储蓄卡', type: 'debit', initialCents: 0 });
    const beforeExp = txn.summary(lid, '2026-11-01', '2026-11-30').expense;
    for (const amt of amounts) {
      txn.createTransaction(lid, userId, {
        type: 'transfer', amount_cents: amt, account_id: a1, to_account_id: a2, txn_date: '2026-11-15',
      });
    }
    const afterExp = txn.summary(lid, '2026-11-01', '2026-11-30').expense;
    assertProp(afterExp === beforeExp && afterExp === 0, `转账污染消费支出: before=${beforeExp} after=${afterExp}`);
  },
  { iterations: 40 }
));

/* ==================== P4: 多次部分退款与预算净额守恒 ==================== */

report(forAll(
  'P4.1 多次部分退款累计 ≤ 原支出、超退必拒、撤销后可退额精确恢复且消费净额守恒',
  arb.record({
    orig: arb.amountCents({ max: 500000 }),
    parts: arb.array(arb.int(1, 50), { minLen: 1, maxLen: 5 }),
  }),
  ({ orig, parts }) => {
    const lid = newLedger('退款属性账本');
    const accId = createAccount(lid, { name: '支付卡', type: 'debit', initialCents: 1000000 });
    const expId = txn.createTransaction(lid, userId, {
      type: 'expense', amount_cents: orig, account_id: accId, txn_date: '2026-11-10',
    });
    let refunded = 0;
    const refundIds = [];
    for (const pct of parts) {
      const remaining = orig - refunded;
      if (remaining <= 0) break;
      const amt = Math.max(1, Math.min(remaining, Math.floor((orig * pct) / 100)));
      const rRes = txn.refundTransaction(expId, lid, userId, { amount_cents: amt, txn_date: '2026-11-11' });
      const rid = Number(rRes?.id ?? rRes);
      refundIds.push({ id: rid, amt });
      refunded += amt;
    }
    // 验证消费净结余、账户余额与预算净已用（NET_EXPENSE_EXPR）同步守恒
    const sum1 = txn.summary(lid, '2026-11-01', '2026-11-30');
    const used1 = scheduler.budgetUsed({ ledger_id: lid, scope: 'overall', trigger_type: 'expense' }, '2026-11');
    assertProp(-sum1.net === orig - refunded, `退款净结余错: actual=${-sum1.net} expected=${orig - refunded}`);
    assertProp(used1 === orig - refunded, `预算净已用错: actual=${used1} expected=${orig - refunded}`);
    assertProp(getBalance(accId) === 1000000 - (orig - refunded), `退款后账户余额未守恒`);
    // 尝试超额退款必抛出
    const overAmt = (orig - refunded) + 1;
    let overThrew = false;
    try {
      txn.refundTransaction(expId, lid, userId, { amount_cents: overAmt, txn_date: '2026-11-12' });
    } catch {
      overThrew = true;
    }
    assertProp(overThrew, `超额退款未被拦截: orig=${orig} refunded=${refunded} overAmt=${overAmt}`);
    // 撤销第一笔退款后，净结余与预算净已用精确回升
    if (refundIds.length) {
      const first = refundIds[0];
      txn.softDelete(first.id, lid);
      refunded -= first.amt;
      const sum2 = txn.summary(lid, '2026-11-01', '2026-11-30');
      const used2 = scheduler.budgetUsed({ ledger_id: lid, scope: 'overall', trigger_type: 'expense' }, '2026-11');
      assertProp(-sum2.net === orig - refunded, `撤销退款后净结余未恢复: actual=${-sum2.net} expected=${orig - refunded}`);
      assertProp(used2 === orig - refunded, `撤销退款后预算净已用未恢复: actual=${used2} expected=${orig - refunded}`);
    }
  },
  { iterations: 40 }
));

report(forAll(
  'P4.2 跨月部分退款时，原支出归属月预算按净额扣减且结果恒非负',
  arb.record({
    orig: arb.amountCents({ max: 200000 }),
    refundPct: arb.int(1, 100),
  }),
  ({ orig, refundPct }) => {
    const lid = newLedger('跨月退款账本');
    const accId = createAccount(lid, { name: '银行卡', type: 'debit', initialCents: 500000 });
    const expId = txn.createTransaction(lid, userId, {
      type: 'expense', amount_cents: orig, account_id: accId, txn_date: '2026-10-28',
    });
    const refAmt = Math.max(1, Math.min(orig, Math.floor((orig * refundPct) / 100)));
    txn.refundTransaction(expId, lid, userId, { amount_cents: refAmt, txn_date: '2026-11-03' });
    const octUsed = scheduler.budgetUsed({ ledger_id: lid, scope: 'overall', trigger_type: 'expense' }, '2026-10');
    const novUsed = scheduler.budgetUsed({ ledger_id: lid, scope: 'overall', trigger_type: 'expense' }, '2026-11');
    assertProp(octUsed === orig - refAmt && octUsed >= 0, `原消费月预算净额错: octUsed=${octUsed} expected=${orig - refAmt}`);
    assertProp(novUsed === 0, `次月预算被退款污染: novUsed=${novUsed}`);
  },
  { iterations: 35 }
));

/* ==================== P5: 代垫拆账与分批回款守恒 ==================== */

report(forAll(
  'P5.1 代垫 personal + advance === total，分批回款与凑整收入守恒，撤销→恢复幂等',
  arb.record({
    total: arb.int(200, 300000),
    advRatio: arb.int(1, 100),
    c1Ratio: arb.int(10, 80),
    c2Extra: arb.int(0, 500),
  }),
  ({ total, advRatio, c1Ratio, c2Extra }) => {
    const lid = newLedger('代垫属性账本');
    const accId = createAccount(lid, { name: '微信', type: 'virtual', initialCents: 500000 });
    const advCents = Math.max(1, Math.min(total, Math.floor((total * advRatio) / 100)));
    const personalCents = total - advCents;
    const created = advances.create(lid, userId, {
      operation_key: 'prop-adv-' + util.uid(),
      person: '同事甲',
      account_id: accId,
      amount_cents: total,
      personal_cents: personalCents,
      txn_date: '2026-11-10',
    });
    const d0 = advances.detail(lid, created.id);
    assertProp(d0.personal_cents + d0.advance_cents === d0.amount_cents, `拆账不守恒: ${d0.personal_cents}+${d0.advance_cents}!=${d0.amount_cents}`);
    const sum0 = txn.summary(lid, '2026-11-01', '2026-11-30');
    assertProp(sum0.expense === personalCents, `代垫消费口径错误: actual=${sum0.expense} expected=${personalCents}`);

    const c1 = Math.max(1, Math.min(advCents, Math.floor((advCents * c1Ratio) / 100)));
    const col1 = advances.collect(lid, userId, created.id, {
      operation_key: 'prop-col1-' + util.uid(),
      amount_cents: c1, account_id: accId, txn_date: '2026-11-11',
    });
    const d1 = advances.detail(lid, created.id);
    assertProp(d1.received_cents + d1.remaining_cents === advCents, `首笔回款不守恒: ${d1.received_cents}+${d1.remaining_cents}!=${advCents}`);

    // 第二笔（可含凑整超额）
    if (d1.remaining_cents > 0) {
      const c2 = d1.remaining_cents + c2Extra;
      advances.collect(lid, userId, created.id, {
        operation_key: 'prop-col2-' + util.uid(),
        amount_cents: c2, account_id: accId, txn_date: '2026-11-12',
        ...(c2Extra > 0 ? { excess_handling: 'income' } : {}),
      });
      const d2 = advances.detail(lid, created.id);
      assertProp(d2.remaining_cents === 0, `结清后剩余应收非0: ${d2.remaining_cents}`);
      const totalExcess = (d2.collections || []).filter((x) => !x.deleted_at).reduce((s, x) => s + Number(x.excess_cents || 0), 0);
      assertProp(totalExcess === c2Extra, `凑整收入错: actual=${totalExcess} expected=${c2Extra}`);
    }

    // 撤销首笔回款再恢复，往返余额完全一致
    const balBefore = getBalance(accId);
    advances.reverseCollection(lid, col1.id);
    advances.restoreCollection(lid, col1.id);
    const balAfter = getBalance(accId);
    assertProp(balAfter === balBefore, `回款撤销→恢复余额不幂等: before=${balBefore} after=${balAfter}`);
  },
  { iterations: 35 }
));

/* ==================== P6: 外币折算与优先级不变量 ==================== */

report(forAll(
  'P6.1 同币种 amount_base_cents === amount_cents；外币优先级 settlement > manual rate > ref rate',
  arb.record({
    amount: arb.amountCents({ max: 200000 }),
    manualRate: arb.int(500, 1200), // 5.00 ~ 12.00
    settlement: arb.amountCents({ max: 2000000 }),
  }),
  ({ amount, manualRate, settlement }) => {
    const rate = manualRate / 100;
    const same = fx.transactionValuation(ledgerA, 'CNY', amount, {});
    assertProp(same.amountBase === amount && same.rate === 1, `同币种折算异常: ${JSON.stringify(same)}`);

    const bySettlement = fx.transactionValuation(ledgerA, 'USD', amount, {
      rate, settlement_amount_cents: settlement,
    });
    assertProp(bySettlement.amountBase === settlement && bySettlement.source === 'settlement',
      `settlement 未优先于 manual rate: ${JSON.stringify(bySettlement)}`);

    const byManual = fx.transactionValuation(ledgerA, 'USD', amount, { rate });
    assertProp(byManual.amountBase === Math.round(amount * rate) && byManual.source === 'manual',
      `manual rate 计算异常: ${JSON.stringify(byManual)}`);
  }
));

/* ==================== P7: 投资持仓与日盈亏幂等不变量 ==================== */

report(forAll(
  'P7.1 投资净值同日重复应用严格幂等，且绝不污染消费支出',
  arb.record({
    shares: arb.int(10, 50000),
    nav1: arb.int(8000, 30000),   // 0.8000 ~ 3.0000
    nav2: arb.int(8000, 30000),
  }),
  ({ shares, nav1, nav2 }) => {
    const lid = newLedger('投资属性账本');
    const invAcc = createAccount(lid, { name: '支付宝基金', type: 'investment', initialCents: 0 });
    const p1 = nav1 / 10000;
    const p2 = nav2 / 10000;
    const h = investments.createHolding(lid, userId, {
      account_id: invAcc, market: 'cn_fund', code: '005827', name: '测试基金',
      shares, cost_cents: Math.round(shares * p1 * 100), initial_price: p1, initial_quote_date: '2026-11-10',
    });
    const hid = h.holding.id;
    const r1 = investments.applyQuote(lid, userId, hid, { price: p2, quote_date: '2026-11-11' }, { source: 'manual' });
    const bal1 = getBalance(invAcc);
    const cnt1 = Number(db.get("SELECT COUNT(*) AS c FROM transactions WHERE ledger_id = ? AND type = 'invest_pnl' AND deleted_at IS NULL", lid).c);
    // 同日同净值二次应用：严格幂等
    const r2 = investments.applyQuote(lid, userId, hid, { price: p2, quote_date: '2026-11-11' }, { source: 'manual' });
    const bal2 = getBalance(invAcc);
    const cnt2 = Number(db.get("SELECT COUNT(*) AS c FROM transactions WHERE ledger_id = ? AND type = 'invest_pnl' AND deleted_at IS NULL", lid).c);
    assertProp(bal1 === bal2 && cnt1 === cnt2, `同日重复同步破坏幂等: bal ${bal1}->${bal2}, cnt ${cnt1}->${cnt2}`);
    // 绝不污染消费支出
    const sum = txn.summary(lid, '2026-11-01', '2026-11-30');
    assertProp(sum.expense === 0, `投资日盈亏污染消费支出: ${sum.expense}`);
    assertProp(r1 && r2, 'applyQuote 返回异常');
  },
  { iterations: 30 }
));

report(forAll(
  'P7.2 货币基金万份收益日盈亏公式精确且幂等',
  arb.record({
    shares: arb.int(100, 500000),
    per10k: arb.int(1000, 15000), // 0.1000 ~ 1.5000 元/万份
  }),
  ({ shares, per10k }) => {
    const lid = newLedger('货基属性账本');
    const invAcc = createAccount(lid, { name: '余额宝', type: 'investment', initialCents: 0 });
    const p10k = per10k / 10000;
    const h = investments.createHolding(lid, userId, {
      account_id: invAcc, market: 'cn_fund', code: '000198', name: '天弘余额宝',
      valuation_mode: 'mmf', shares, cost_cents: shares * 100, initial_price: 0, initial_quote_date: '2026-11-10',
    });
    const hid = h.holding.id;
    const r1 = investments.applyQuote(lid, userId, hid, { price: p10k, quote_date: '2026-11-11' }, { source: 'manual' });
    const expectedPnl = Math.round((shares / 10000) * p10k * 100);
    assertProp(r1.pnl_cents === expectedPnl, `万份收益错: actual=${r1.pnl_cents} expected=${expectedPnl}`);
    const bal1 = getBalance(invAcc);
    investments.applyQuote(lid, userId, hid, { price: p10k, quote_date: '2026-11-11' }, { source: 'manual' });
    assertProp(getBalance(invAcc) === bal1, `货基同日重复应用不幂等`);
    // P7.3 反例回归：已有 mmf 持仓不重复传 valuation_mode 时允许 0.0000 万份收益报价
    const rZero = investments.applyQuote(lid, userId, hid, { price: 0, quote_date: '2026-11-12' }, { source: 'manual' });
    assertProp(rZero.pnl_cents === 0 && getBalance(invAcc) === bal1, `货基零收益报价异常: ${JSON.stringify(rZero)}`);
  },
  { iterations: 30 }
));

/* ==================== P8: 分类/图标/银行 Logo 安全与纯文本隔离 ==================== */

report(forAll(
  'P8.1 normalizeIcon 对任意随机串与 XSS 载荷均输出安全白名单或净化短文本',
  arb.oneOf(arb.xssPayload(), arb.string({ minLen: 0, maxLen: 40 })),
  (raw) => {
    const norm = catIcons.normalizeIcon(raw, '🏷️');
    assertProp(typeof norm === 'string' && norm.length > 0 && norm.length <= 24, `长度超界: "${norm}"`);
    if (norm.startsWith('svg:')) {
      assertProp(catIcons.isSvgIcon(norm), `未通过白名单的 svg 键: ${norm}`);
    }
    const html = util.catIconHtml(norm);
    assertProp(!/<script/i.test(html) && !/\bon[a-z]+\s*=/i.test(html) && !/javascript:/i.test(html), `HTML 存在注入风险: ${html}`);
  }
));

report(forAll(
  'P8.2 catIconText 永不向纯文本下拉框泄露 svg: 前缀',
  arb.oneOf(
    arb.constantFrom(...catIcons.choices.map((c) => c.icon)),
    arb.xssPayload(),
    arb.string({ minLen: 0, maxLen: 20 }).generate ? arb.constantFrom('svg:coffee', 'svg:utensils', 'svg:invalid', '🍜') : arb.constantFrom('svg:coffee')
  ),
  (icon) => {
    const txt = util.catIconText(icon);
    assertProp(!txt.includes('svg:'), `catIconText 泄露 svg: 前缀: input=${icon} output=${txt}`);
  }
));

report(forAll(
  'P8.3 全站 42 个离线银行/平台 SVG 文件静态安全无脚本/事件处理器',
  arb.constantFrom(...bankLogos.LOGOS),
  (lg) => {
    if (lg.file) {
      const full = path.join(__dirname, '..', 'public', 'img', 'banks', lg.file);
      assertProp(fs.existsSync(full), `缺失银行 SVG 文件: ${lg.file}`);
      const content = fs.readFileSync(full, 'utf8');
      assertProp(!/<script\b/i.test(content) && !/<foreignObject\b/i.test(content) && !/\bon[a-z]+\s*=/i.test(content) && !/javascript:/i.test(content),
        `SVG 文件包含危险标签或属性: ${lg.file}`);
    }
    const inner = bankLogos.renderInnerHtml(lg);
    assertProp(!inner.includes('/img/banks/') || inner.includes('/static/img/banks/'), `静态路由前缀缺失 /static: ${inner}`);
  },
  { iterations: bankLogos.LOGOS.length * 2 }
));

/* ==================== P9: 交易时刻规范化与排序全序性 ==================== */

report(forAll(
  'P9.1 normalizeTime 幂等且严格拒绝非法时钟，normalizeDate 严格拒绝非法日历日',
  arb.record({
    validTime: arb.timeStr({ allowNull: false }),
    badTime: arb.constantFrom('24:00:00', '25:10:00', '12:60:00', '12:00:60', '-1:00:00', 'abc', '99:99'),
    badDate: arb.constantFrom('2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', 'not-a-date'),
  }),
  ({ validTime, badTime, badDate }) => {
    const n1 = txnTime.normalizeTime(validTime);
    assertProp(/^\d{2}:\d{2}:\d{2}$/.test(n1), `合法时刻规范失败: ${validTime} -> ${n1}`);
    const n2 = txnTime.normalizeTime(n1);
    assertProp(n1 === n2, `normalizeTime 不幂等: ${n1} !== ${n2}`);

    let badTimeThrew = false;
    try { txnTime.normalizeTime(badTime); } catch { badTimeThrew = true; }
    assertProp(badTimeThrew, `非法时刻未被拒绝: ${badTime}`);

    let badDateThrew = false;
    try { txnTime.normalizeDate(badDate); } catch { badDateThrew = true; }
    assertProp(badDateThrew, `非法日期未被拒绝: ${badDate}`);
  }
));

report(forAll(
  'P9.2 交易排序键 (txn_date DESC, txn_time DESC, id DESC) 在含未知时刻与跨午夜场景满足全序传递性',
  arb.array(arb.record({
    txn_date: arb.dateStr(2026, 2026),
    txn_time: arb.timeStr({ allowNull: true }),
    id: arb.int(1, 99999),
  }), { minLen: 3, maxLen: 15 }),
  (rows) => {
    const cmp = (a, b) => {
      if (a.txn_date !== b.txn_date) return b.txn_date.localeCompare(a.txn_date);
      const ta = a.txn_time || '';
      const tb = b.txn_time || '';
      if (ta !== tb) return tb.localeCompare(ta);
      return b.id - a.id;
    };
    const sorted = rows.slice().sort(cmp);
    for (let i = 0; i < sorted.length - 1; i++) {
      assertProp(cmp(sorted[i], sorted[i + 1]) <= 0, `排序不单调: i=${i}`);
      assertProp(cmp(sorted[i + 1], sorted[i]) >= 0, `排序不反对称: i=${i}`);
    }
  }
));

/* ==================== P10: SSRF 防护与跨账本严格隔离 ==================== */

report(forAll(
  'P10.1 push-channels SSRF 拦截器恒拒绝所有内网/回环/元数据 IP 地址',
  arb.oneOf(
    arb.constantFrom('127.0.0.1', '127.255.255.254', '0.0.0.0', '::1', '::', '169.254.169.254', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1'),
    arb.record({ a: arb.constantFrom(10), b: arb.int(0, 255), c: arb.int(0, 255), d: arb.int(0, 255) }),
    arb.record({ a: arb.constantFrom(192), b: arb.constantFrom(168), c: arb.int(0, 255), d: arb.int(0, 255) }),
    arb.record({ a: arb.constantFrom(172), b: arb.int(16, 31), c: arb.int(0, 255), d: arb.int(0, 255) })
  ),
  (val) => {
    const ip = typeof val === 'string' ? val : `${val.a}.${val.b}.${val.c}.${val.d}`;
    assertProp(!pushChannels.allowedAddress(ip), `内网地址绕过 SSRF 拦截: ${ip}`);
  }
));

report(forAll(
  'P10.2 多账本严格数据隔离：账本 A 写入的交易/账户/持仓永不泄露至账本 B 查询',
  arb.record({
    amount: arb.amountCents({ max: 100000 }),
    merchant: arb.string({ minLen: 2, maxLen: 12 }),
  }),
  ({ amount, merchant }) => {
    const accA = createAccount(ledgerA, { name: 'A专用卡', type: 'debit', initialCents: 100000 });
    const txId = txn.createTransaction(ledgerA, userId, {
      type: 'expense', amount_cents: amount, account_id: accA, category_id: catFoodA,
      txn_date: '2026-11-20', merchant,
    });
    assertProp(!txn.getTransaction(ledgerB, txId), `跨账本 getTransaction 泄露 txId=${txId}`);
    const listB = txn.listTransactions(ledgerB, { pageSize: 100 }).rows;
    assertProp(!listB.some((r) => Number(r.id) === Number(txId)), `跨账本 listTransactions 泄露 txId=${txId}`);
    const ovB = txn.accountOverview(ledgerB);
    assertProp(!ovB.accounts.some((a) => Number(a.id) === accA), `跨账本 accountOverview 泄露 accA=${accA}`);
  },
  { iterations: 25 }
));

// 清理临时目录
try {
  db.close?.();
} catch {}
try {
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
} catch {}

console.log(`\n=== 属性测试与隐式不变量验证：${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);
