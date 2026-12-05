'use strict';
/** 账户 / 分类 / 标签管理 */
const express = require('express');
const { all, get, run, nowStr, todayStr, ACCOUNT_TYPE_MAP, isCreditAccountType } = require('../db');
const auth = require('../lib/auth');
const txn = require('../lib/txn');
const fd = require('../lib/formdata');
const u = require('../lib/util');
const categories = require('../lib/categories');
const bankLogos = require('../lib/bank-logos');

const ASSET_PRESETS = [
  { key: 'debit_bank', name: '招商银行储蓄卡', institution: '招商银行', type: 'debit', typeLabel: '储蓄卡', icon: '🏦', logo_key: 'cmb', hint: '日常工资卡 · 正数资产账户' },
  { key: 'wechat_pay', name: '微信零钱', institution: '财付通', type: 'virtual', typeLabel: '支付账户', icon: '📱', logo_key: 'wechat', hint: '微信余额/零钱通 · 资产账户' },
  { key: 'alipay_pay', name: '支付宝', institution: '支付宝', type: 'virtual', typeLabel: '支付账户', icon: '📱', logo_key: 'alipay', hint: '支付宝余额/余额宝 · 资产账户' },
  { key: 'invest_fund', name: '基金 / 证券账户', institution: '', type: 'investment', typeLabel: '投资账户', icon: '📈', logo_key: null, hint: '支持绑定基金/股票代码自动日盈亏' },
];

const router = express.Router();

/* ---------------------------------- 账户 ---------------------------------- */

router.get('/accounts', auth.requireLogin, (req, res) => {
  const ledger = res.locals.ledger;
  if (!ledger) return res.redirect('/');
  const ledgerId = Number(ledger.id);
  const overview = txn.accountOverview(ledgerId);
  const archived = fd.archivedAccounts(ledgerId);
  // 最近 30 天各账户流水
  const flows = all(
    `SELECT account_id, COALESCE(SUM(CASE WHEN type IN ('expense','lend','repay_pay','fee') THEN amount_base_cents ELSE 0 END),0) AS out,
            COALESCE(SUM(CASE WHEN type IN ('income','borrow','repay_receive','reimburse','refund','interest') THEN amount_base_cents ELSE 0 END),0) AS inflow
     FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND txn_date >= date(?, '-30 day')
     GROUP BY account_id`,
    ledgerId, todayStr()
  );
  const flowMap = new Map(flows.map((f) => [Number(f.account_id), f]));
  const financeLinks=new Map(all('SELECT id,account_id FROM finance_contracts WHERE ledger_id=?',ledgerId).map(f=>[Number(f.account_id),'/finance/loans/'+f.id]));
  const profileSet = new Set(all('SELECT account_id FROM credit_profiles WHERE ledger_id=?',ledgerId).map(p=>Number(p.account_id)));
  for(const aid of profileSet)financeLinks.set(aid,'/finance/cards/'+aid);
  const managedAdvances=new Set(all('SELECT account_id FROM advance_accounts WHERE ledger_id=?',ledgerId).map(a=>Number(a.account_id)));
  for(const id of managedAdvances)financeLinks.set(id,'/advances');
  const invHoldingCounts = new Map(
    all('SELECT account_id, COUNT(*) AS cnt FROM investment_holdings WHERE ledger_id = ? AND is_archived = 0 GROUP BY account_id', ledgerId)
      .map((r) => [Number(r.account_id), Number(r.cnt)])
  );
  const recentRows = all(
    `SELECT t.id, t.type, t.amount_cents, t.currency, t.txn_date, t.txn_time, t.merchant, t.note, t.account_id, t.to_account_id,
            c.name AS category_name
     FROM transactions t LEFT JOIN categories c ON c.id = t.category_id
     WHERE t.ledger_id = ? AND t.deleted_at IS NULL
     ORDER BY t.txn_date DESC, COALESCE(t.txn_time, substr(t.created_at, 12, 8)) DESC, t.id DESC
     LIMIT 300`,
    ledgerId
  );
  const recentByAccount = new Map();
  for (const r of recentRows) {
    for (const aid of [r.account_id, r.to_account_id]) {
      if (!aid) continue;
      const list = recentByAccount.get(Number(aid)) || [];
      if (list.length < 4) { list.push(r); recentByAccount.set(Number(aid), list); }
    }
  }
  const accounts = overview.accounts.map((a) => {
    const aid = Number(a.id);
    const isRevolvingCredit = isCreditAccountType(a.type) && a.billing_mode === 'revolving';
    const financeBound = financeLinks.has(aid);
    const repayUrl = financeLinks.get(aid) || (isRevolvingCredit ? '/finance/cards/' + aid : (isCreditAccountType(a.type) ? '/finance' : null));
    return {
      managed_advance: managedAdvances.has(aid),
      ...a,
      finance_bound: financeBound,
      finance_url: financeLinks.get(aid) || (isRevolvingCredit ? '/finance/cards/' + aid : null),
      investment_url: a.type === 'investment' ? '/investments?account_id=' + aid : null,
      holding_count: invHoldingCounts.get(aid) || 0,
      repay_url: repayUrl,
      flow: flowMap.get(aid) || { out: 0, inflow: 0 },
      recent_txns: recentByAccount.get(aid) || [],
      typeLabel: ACCOUNT_TYPE_MAP[a.type]?.label || a.type,
      isLiability: ['credit', 'credit_line', 'loan', 'payable'].includes(a.type),
    };
  });
  // 按类型分组
  const groups = {};
  for (const a of accounts) {
    (groups[a.type] = groups[a.type] || []).push(a);
  }
  const budgetsByAccount = all("SELECT * FROM budgets WHERE ledger_id = ? AND scope = 'account' AND is_active = 1", ledgerId);
  const creditPresets = require('../lib/finance/cards').CREDIT_PRESETS.map((p) => ({
    ...p,
    typeLabel: ACCOUNT_TYPE_MAP[p.type]?.label || p.type,
    logo_key: bankLogos.detectLogo({ name: p.name, institution: p.institution })?.key || null,
  }));
  res.render('accounts', {
    title: '账户管理', activeNav: 'accounts',
    accounts, archived, groups, overview, budgetsByAccount, creditPresets, assetPresets: ASSET_PRESETS,
    bankLogos, today: todayStr(),
  });
});

router.post('/accounts', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const name = String(req.body.name || '').trim();
  if (!name) { res.flash('error', '请填写账户名称'); return res.redirect('/accounts'); }
  const type = ACCOUNT_TYPE_MAP[req.body.type] ? req.body.type : 'cash';
  const isCredit = isCreditAccountType(type);
  const billingMode = isCredit && req.body.billing_mode === 'revolving' ? 'revolving' : 'statement';
  let initial = u.parseAmountToCents(req.body.initial_balance);
  if (isCredit && req.body.initial_debt !== undefined && String(req.body.initial_debt).trim() !== '') {
    initial = -Math.abs(u.parseAmountToCents(req.body.initial_debt));
  }
  const billDay = isCredit && billingMode === 'statement' && req.body.bill_day ? Number(req.body.bill_day) : null;
  const dueDay = isCredit && billingMode === 'statement' && req.body.due_day ? Number(req.body.due_day) : null;
  const dueOffset = isCredit && req.body.due_month_offset !== undefined && req.body.due_month_offset !== '' ? Number(req.body.due_month_offset) : 1;
  const logoKey = bankLogos.normalizeLogoKey(req.body.logo_key);
  const info = run(
    `INSERT INTO accounts (ledger_id, name, type, icon, logo_key, currency, initial_cents, balance_cents, credit_limit,
      bill_day, due_day, billing_mode, due_month_offset, institution, card_no, note, include_in_net, sort_order, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ledgerId, name.slice(0, 30), type, req.body.icon || ACCOUNT_TYPE_MAP[type].icon, logoKey, req.body.currency || 'CNY',
    initial, initial,
    req.body.credit_limit ? u.parseAmountToCents(req.body.credit_limit) : null,
    billDay, dueDay, billingMode, Number.isInteger(dueOffset) && dueOffset >= 0 && dueOffset <= 2 ? dueOffset : 1,
    req.body.institution ? String(req.body.institution).slice(0, 40) : null,
    req.body.card_no ? String(req.body.card_no).slice(-4) : null,
    req.body.note ? String(req.body.note).slice(0, 200) : null,
    req.body.include_in_net === undefined ? 1 : (req.body.include_in_net ? 1 : 0),
    Number(req.body.sort_order) || 50, nowStr()
  );
  if (isCredit && billingMode === 'statement' && billDay && dueDay && (req.body.auto_enable_billing === '1' || req.body.auto_enable_billing === 'true')) {
    try {
      require('../lib/finance/cards').configure(ledgerId, info.lastInsertRowid, { bill_day: billDay, due_day: dueDay, due_month_offset: dueOffset, remind_enabled: 1 });
    } catch (_) { /* 异币种或非法账期组合时不阻断账户创建，用户可在金融中心调整 */ }
  }
  auth.audit(req, 'account.create', { entity: 'account', entityId: info.lastInsertRowid, ledgerId });
  res.flash('success', `账户「${name}」已创建`);
  res.redirect('/accounts');
});

router.post('/accounts/:id', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const id = Number(req.params.id);
  const acc = get('SELECT * FROM accounts WHERE id = ? AND ledger_id = ?', id, ledgerId);
  if (!acc) { res.flash('error', '账户不存在'); return res.redirect('/accounts'); }
  const nextType = ACCOUNT_TYPE_MAP[req.body.type] ? req.body.type : acc.type;
  const isCredit = isCreditAccountType(nextType);
  let initial = req.body.initial_balance !== undefined ? u.parseAmountToCents(req.body.initial_balance) : Number(acc.initial_cents);
  if (isCredit && req.body.initial_debt !== undefined && String(req.body.initial_debt).trim() !== '') {
    initial = -Math.abs(u.parseAmountToCents(req.body.initial_debt));
  }
  try { require('../lib/finance/account-guard').update(ledgerId,acc,{...req.body,initial_cents:initial,include_in_net:req.body.include_in_net?1:0}); } catch(e) { res.flash('error',e.message); return res.redirect('/accounts'); }
  const billingMode = isCredit ? (req.body.billing_mode === 'revolving' ? 'revolving' : (req.body.billing_mode === 'statement' ? 'statement' : (acc.billing_mode || 'statement'))) : 'statement';
  const dueOffset = req.body.due_month_offset === undefined ? (acc.due_month_offset ?? 1) : (Number.isInteger(Number(req.body.due_month_offset)) ? Number(req.body.due_month_offset) : 1);
  const nextLogoKey = req.body.logo_key !== undefined
    ? bankLogos.normalizeLogoKey(req.body.logo_key)
    : (acc.logo_key || null);
  run(
    `UPDATE accounts SET name=?, type=?, icon=?, logo_key=?, currency=?, initial_cents=?, credit_limit=?, bill_day=?, due_day=?,
      billing_mode=?, due_month_offset=?, institution=?, note=?, include_in_net=?, sort_order=? WHERE id=?`,
    String(req.body.name || acc.name).slice(0, 30),
    nextType,
    req.body.icon || acc.icon,
    nextLogoKey,
    req.body.currency || acc.currency,
    initial,
    req.body.credit_limit ? u.parseAmountToCents(req.body.credit_limit) : null,
    billingMode === 'revolving' ? null : (req.body.bill_day === undefined ? acc.bill_day : (req.body.bill_day ? Number(req.body.bill_day) : null)),
    billingMode === 'revolving' ? null : (req.body.due_day === undefined ? acc.due_day : (req.body.due_day ? Number(req.body.due_day) : null)),
    billingMode,
    dueOffset,
    req.body.institution !== undefined ? (req.body.institution ? String(req.body.institution).slice(0, 40) : null) : acc.institution,
    req.body.note !== undefined ? (req.body.note ? String(req.body.note).slice(0, 200) : null) : acc.note,
    req.body.include_in_net ? 1 : 0,
    Number(req.body.sort_order) || acc.sort_order,
    id
  );
  require('../db').recalcBalances(ledgerId);
  auth.audit(req, 'account.update', { entity: 'account', entityId: id, ledgerId });
  res.flash('success', '账户已更新');
  res.redirect('/accounts');
});

router.post('/accounts/:id/archive', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const id = Number(req.params.id);
  const acc = get('SELECT * FROM accounts WHERE id = ? AND ledger_id = ?', id, ledgerId);
  if (acc) {
    try { require('../lib/finance/account-guard').archive(ledgerId,id); } catch(e) { res.flash('error',e.message); return res.redirect('/accounts'); }
    run('UPDATE accounts SET is_archived = ? WHERE id = ?', acc.is_archived ? 0 : 1, id);
    res.flash('success', acc.is_archived ? '账户已恢复' : '账户已停用（历史记录保留）');
  }
  res.redirect('/accounts');
});

router.post('/accounts/:id/delete', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const id = Number(req.params.id);
  const used = Number(get('SELECT COUNT(*) AS c FROM transactions WHERE ledger_id = ? AND (account_id = ? OR to_account_id = ?)', ledgerId, id, id)?.c || 0);
  try { require('../lib/finance/account-guard').remove(ledgerId,id); } catch(e) { res.flash('error',e.message); return res.redirect('/accounts'); }
  if (used > 0) {
    res.flash('error', `该账户下有 ${used} 笔记录，无法删除。可改为「停用」。`);
    return res.redirect('/accounts');
  }
  run('DELETE FROM accounts WHERE id = ? AND ledger_id = ?', id, ledgerId);
  auth.audit(req, 'account.delete', { entity: 'account', entityId: id, ledgerId });
  res.flash('success', '账户已删除');
  res.redirect('/accounts');
});

/** 余额调整：生成一笔 adjust 交易，把账面余额拉平到实际值 */
router.post('/accounts/:id/adjust', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const id = Number(req.params.id);
  const acc = get('SELECT * FROM accounts WHERE id = ? AND ledger_id = ?', id, ledgerId);
  if (!acc) { res.flash('error', '账户不存在'); return res.redirect('/accounts'); }
  const actual = u.parseAmountToCents(req.body.actual_balance);
  const delta = actual - Number(acc.balance_cents);
  if (delta === 0) { res.flash('info', '余额一致，无需调整'); return res.redirect('/accounts'); }
  try {
    txn.createTransaction(ledgerId, req.session.userId, {
      type: 'adjust',
      amount_cents: delta,
      currency: acc.currency,
      account_id: id,
      txn_date: req.body.adjust_date || todayStr(),
      note: `余额调整：${u.fmtAmount(acc.balance_cents)} → ${u.fmtAmount(actual)}${req.body.note ? ' · ' + req.body.note : ''}`,
      source: 'manual',
    });
  } catch (error) {
    res.flash('error', error.message);
    return res.redirect('/accounts');
  }
  auth.audit(req, 'account.adjust', { entity: 'account', entityId: id, ledgerId, detail: String(delta) });
  res.flash('success', `已调整 ${u.signedMoney(delta, acc.currency)}，账面余额已对齐`);
  res.redirect('/accounts');
});

/** 账户明细 */
router.get('/accounts/:id', auth.requireLogin, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const acc = get('SELECT * FROM accounts WHERE id = ? AND ledger_id = ?', Number(req.params.id), ledgerId);
  if (!acc) return res.status(404).render('error', { title: '账户不存在', message: '该账户可能已被删除。' });
  const f = {
    accountId: Number(acc.id),
    from: req.query.from || '',
    to: req.query.to || '',
    page: Number(req.query.page) || 1,
    pageSize: 40,
    sort: 'date_desc',
  };
  const result = txn.listTransactions(ledgerId, f);
  const form = fd.txFormData(ledgerId, req.session.userId);
  const prof = get('SELECT * FROM credit_profiles WHERE ledger_id = ? AND account_id = ?', ledgerId, Number(acc.id));
  const creditMeta = require('../lib/finance/cards').creditMetrics(acc, prof);
  const invData = acc.type === 'investment' ? require('../lib/investments').portfolio(ledgerId, { accountId: Number(acc.id) }) : null;
  res.render('account-detail', {
    title: `账户 · ${acc.name}`, activeNav: 'accounts', acc: { ...acc, ...creditMeta, has_credit_profile: !!prof }, f, result,
    groups: txn.groupByDate(result.rows), form, invData,
    typeLabel: ACCOUNT_TYPE_MAP[acc.type]?.label || acc.type,
  });
});

/* ---------------------------------- 分类 ---------------------------------- */

router.get('/categories', auth.requireLogin, (req, res) => {
  if (!res.locals.ledger) return res.redirect('/');
  const ledgerId = Number(res.locals.ledger.id);
  const expenseTree = fd.categoryTree(ledgerId, 'expense');
  const incomeTree = fd.categoryTree(ledgerId, 'income');
  // 每个分类的笔数与金额（近一年）
  const stats = all(
    `SELECT category_id, COUNT(*) AS cnt, COALESCE(SUM(amount_base_cents),0) AS total
     FROM transactions WHERE ledger_id = ? AND deleted_at IS NULL AND txn_date >= date('now','-365 day')
     GROUP BY category_id`,
    ledgerId
  );
  const statMap = new Map(stats.map((s) => [Number(s.category_id), s]));
  const decorate = (node) => {
    const children=(node.children||[]).map(decorate);
    const direct=statMap.get(Number(node.id))||{cnt:0,total:0};
    return {...node,children,stat:{cnt:Number(direct.cnt)+children.reduce((s,c)=>s+Number(c.stat.cnt),0),total:Number(direct.total)+children.reduce((s,c)=>s+Number(c.stat.total),0)}};
  };
  const decoratedExpense=expenseTree.map(decorate), decoratedIncome=incomeTree.map(decorate);
  const categoryKind=req.query.kind==='income'?'income':'expense';
  const activeTree=categoryKind==='income'?decoratedIncome:decoratedExpense;
  const selectedId=categories.resolveId(ledgerId,req.query.group);
  const selectedGroup=activeTree.find(c=>Number(c.id)===selectedId)||activeTree[0]||null;
  const sorting=req.query.sort==='1' && auth.canWrite(res.locals.ledger.role);
  const categorySearch=sorting?'':String(req.query.q||'').trim().slice(0,40);
  const categoryBack='/categories?kind='+categoryKind+(selectedGroup?'&group='+selectedGroup.id:'')+(sorting?'&sort=1':'');
  res.render('categories', {
    categoryIconCatalog:require('../lib/category-icons'),
    title: '分类管理', activeNav: 'categories',
    expenseTree: decoratedExpense,
    incomeTree: decoratedIncome,
    categoryKind, activeTree, selectedGroup, categorySearch, categoryBack, sorting,
    categoryFocus: categories.resolveId(ledgerId,req.query.focus),
    deletedCategories: categories.list(ledgerId, null, true).filter(c => c.is_archived),
    showDeleted: req.query.show === 'deleted',
  });
});

function categoryAction(action, message) {
  return (req,res) => {
    const ledgerId=Number(res.locals.ledger.id);
    let changedId=null;
    try {
      const id=action(ledgerId,req);
      changedId=id;
      auth.audit(req,'category.'+message,{entity:'category',entityId:id,ledgerId});
      res.flash('success',message==='delete'?'分类已移入已删除分类，历史账单保留':message==='restore'?'分类已恢复':message==='reorder'?'分类顺序已保存':'分类已保存');
    } catch(e) { res.flash('error',e.message); }
    const back=String(req.body.return_to||'');
    const target=/^\/categories(?:\?|$)/.test(back)?back:(message==='restore'?'/categories?show=deleted':'/categories');
    const destination=new URL(target,'http://localhost');
    if(changedId && ['create','update','reorder'].includes(message)) {
      destination.searchParams.set('focus',String(changedId));
      const c=categories.find(ledgerId,changedId);
      destination.searchParams.set('kind',c.kind);
      destination.searchParams.set('group',String(c.parent_id||c.id));
      destination.searchParams.delete('q');
      if(message==='reorder')destination.hash='category-order-'+changedId;
    }
    res.redirect(destination.pathname+destination.search+destination.hash);
  };
}
router.post('/categories',auth.requireLogin,auth.requireLedgerWrite,categoryAction((lid,req)=>categories.create(lid,req.body),'create'));
router.post('/categories/reorder',auth.requireLogin,auth.requireLedgerWrite,categoryAction((lid,req)=>{
  const ids=categories.reorder(lid,{kind:req.body.kind,parent_id:req.body.parent_id,ids:JSON.parse(req.body.ids||'null'),expected_ids:JSON.parse(req.body.expected_ids||'null')});
  const focus=categories.resolveId(lid,req.body.focus_id);
  return ids.includes(focus)?focus:ids[0];
},'reorder'));
router.post('/categories/:id',auth.requireLogin,auth.requireLedgerWrite,categoryAction((lid,req)=>categories.update(lid,req.params.id,req.body),'update'));
router.post('/categories/:id/delete',auth.requireLogin,auth.requireLedgerWrite,categoryAction((lid,req)=>categories.archive(lid,req.params.id),'delete'));
router.post('/categories/:id/restore',auth.requireLogin,auth.requireLedgerWrite,categoryAction((lid,req)=>categories.restore(lid,req.params.id),'restore'));

/* ---------------------------------- 标签 ---------------------------------- */

router.get('/tags', auth.requireLogin, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const tags = all(
    `SELECT t.*, (SELECT COUNT(*) FROM transaction_tags tt WHERE tt.tag_id = t.id) AS cnt,
       (SELECT COALESCE(SUM(x.amount_base_cents),0) FROM transaction_tags tt JOIN transactions x ON x.id = tt.transaction_id
         WHERE tt.tag_id = t.id AND x.deleted_at IS NULL) AS total
     FROM tags t WHERE t.ledger_id = ? ORDER BY cnt DESC, t.id`,
    ledgerId
  );
  res.render('tags', { title: '标签管理', activeNav: 'tags', tags });
});

router.post('/tags', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const name = String(req.body.name || '').trim();
  if (!name) { res.flash('error', '请填写标签名'); return res.redirect('/tags'); }
  if (get('SELECT id FROM tags WHERE ledger_id = ? AND name = ?', ledgerId, name)) {
    res.flash('error', '标签已存在'); return res.redirect('/tags');
  }
  run('INSERT INTO tags (ledger_id, name, color) VALUES (?,?,?)', ledgerId, name.slice(0, 20), u.safeColor(req.body.color, u.colorFor(name)));
  res.flash('success', '标签已创建');
  res.redirect('/tags');
});

router.post('/tags/:id', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const id = Number(req.params.id);
  run('UPDATE tags SET name = ?, color = ? WHERE id = ? AND ledger_id = ?',
    String(req.body.name || '').slice(0, 20), u.safeColor(req.body.color, '#4f7cff'), id, ledgerId);
  res.flash('success', '标签已更新');
  res.redirect('/tags');
});

router.post('/tags/:id/delete', auth.requireLogin, auth.requireLedgerWrite, (req, res) => {
  const ledgerId = Number(res.locals.ledger.id);
  const id = Number(req.params.id);
  run('DELETE FROM transaction_tags WHERE tag_id = ?', id);
  run('DELETE FROM tags WHERE id = ? AND ledger_id = ?', id, ledgerId);
  res.flash('success', '标签已删除');
  res.redirect('/tags');
});

module.exports = router;
